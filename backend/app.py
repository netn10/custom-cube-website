from flask import Flask, jsonify, request, Response
import logging
import hashlib
from flask_cors import CORS
from pymongo import MongoClient
import os
from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
import json
import glob
import ipaddress
import random
import re
import secrets
import socket
from datetime import datetime, timedelta
import requests
from requests.adapters import HTTPAdapter
import jwt
from functools import wraps
from werkzeug.security import generate_password_hash, check_password_hash
import time
from urllib.parse import unquote, urljoin, urlparse
import base64

# Configure logging before anything logs; a later basicConfig() call is a no-op.
logging.basicConfig(level=logging.INFO)

# Load environment variables
load_dotenv()

# True for the local dev server (`python app.py`). Under gunicorn this module is
# imported as "app", so this is False in production.
RUNNING_DEV_SERVER = __name__ == "__main__"

# Helper function to escape regex special characters
def escape_regex_pattern(pattern):
    """Escape special regex characters in a search pattern to make it safe for MongoDB $regex"""
    if not pattern:
        return pattern
    # Escape all regex special characters: . ^ $ * + ? { } [ ] \ | ( )
    return re.escape(pattern)

# MongoDB connection
MONGO_URI = os.getenv(
    "MONGO_URI", "mongodb+srv://username:password@cluster.mongodb.net/mtgcube"
)

# When MongoDB is unavailable or empty, the backend falls back to an in-memory
# database seeded from the on-disk cube JSON so the site keeps working (reads
# work fully; writes live only for the process lifetime).
_HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(_HERE)
# Prefer a backend-local copy of the cube JSON (public/Cube next to app.py) when
# present — this is what ships in the deployed slug, where only the backend/
# directory is pushed. Fall back to the repo-root public/Cube for local dev.
_CUBE_CANDIDATES = [
    os.path.join(_HERE, "public", "Cube"),
    os.path.join(REPO_ROOT, "public", "Cube"),
]
CUBE_DIR = next((c for c in _CUBE_CANDIDATES if os.path.isdir(c)), _CUBE_CANDIDATES[-1])
# Optional single-file override; when unset, every batch's cards.json is loaded
# (public/Cube/<Batch>/json/cards.json), so each new set is picked up automatically.
CARDS_JSON_PATH = os.getenv("CARDS_JSON_PATH")


def _cards_json_paths():
    if CARDS_JSON_PATH:
        return [CARDS_JSON_PATH]
    return sorted(glob.glob(os.path.join(CUBE_DIR, "*", "json", "cards.json")))


def _load_cube_docs():
    """Load current cards from every batch and derive card-history docs.

    Returns (card_docs, history_docs). Each card's `id` becomes Mongo's `_id`,
    de-duplicated (e.g. the two faces of a DFC that slugify to the same id).

    A card may carry an internal `_supersedes` field holding an earlier-set
    card id it remakes/replaces. That predecessor is pulled out of the current
    cards and turned into a historical version keyed by the newer card's id, so
    historic mode shows the old version while normal browsing shows only the new
    one. The `_supersedes`/`_source` markers are stripped before serving.
    """
    raw = []
    for path in _cards_json_paths():
        try:
            with open(path, encoding="utf-8") as f:
                raw.extend(json.load(f))
        except FileNotFoundError:
            continue

    by_id = {}
    for c in raw:
        by_id.setdefault(c.get("id"), c)

    # Chronological ordering of history entries (by the set a version belongs to),
    # independent of the alphabetical order batches are globbed in.
    _set_order = {"Set 1": 1, "Set 2": 2, "Set 3": 3, "Set 4": 4, "Set 5": 5, "Set 6": 6}

    # Map each superseded card -> the card that directly replaced it, so a lineage
    # spanning several sets (A <- B <- C) can be followed to its current head.
    successor_of = {}
    for c in raw:
        p = c.get("_supersedes")
        if p:
            successor_of[p] = c.get("id")

    def _final_current(cid):
        seen = set()
        while cid in successor_of and cid not in seen:
            seen.add(cid)
            cid = successor_of[cid]
        return cid

    # Resolve supersedes links -> history entries + set of predecessor ids to drop.
    # Every older version in a lineage is keyed to the lineage's *current* head so
    # historic mode can restore it even when the intermediate link was itself
    # later superseded (A <- B <- C: both A and B attach to C).
    history_docs, superseded_ids = [], set()
    for c in raw:
        pred_id = c.get("_supersedes")
        if not pred_id:
            continue
        pred = by_id.get(pred_id)
        if not pred:
            logging.warning(
                f"_supersedes target '{pred_id}' (from '{c.get('id')}') not found; ignoring."
            )
            continue
        version_data = {k: v for k, v in pred.items() if k not in ("_source", "_supersedes")}
        history_docs.append({
            "card_id": _final_current(c.get("id")),  # current head of the lineage
            "timestamp": _set_order.get(version_data.get("set"), 0),  # older set = lower
            "version_data": version_data,            # the older version, incl. its `set`
        })
        superseded_ids.add(pred_id)

    docs, seen = [], {}
    for c in raw:
        cid = c.get("id")
        if cid in superseded_ids:
            continue  # now lives only as history under its successor
        doc = {k: v for k, v in c.items() if k not in ("_source", "_supersedes")}
        _id = doc.pop("id", None) or doc.get("name")
        if _id in seen:
            seen[_id] += 1
            _id = f"{_id}-{seen[_id]}"
        else:
            seen[_id] = 1
        doc["_id"] = _id
        docs.append(doc)
    return docs, history_docs


# The cube's 10 guild archetypes (mirrors src/data/archetypes.ts). Cards tag
# themselves by archetype NAME in their `archetypes` array; the /api/archetypes
# endpoints join on that name.
ARCHETYPES = [
    {"name": "Storm", "colors": ["W", "U"], "description": "Cast multiple spells in a turn to trigger powerful effects."},
    {"name": "Broken Cipher", "colors": ["U", "B"], "description": "Encode secrets onto creatures and gain value when they deal combat damage."},
    {"name": "Token Collection", "colors": ["B", "R"], "description": "Create and collect various token types for different synergies."},
    {"name": "Control", "colors": ["R", "G"], "description": "An unusual take on control using red and green to dominate the board."},
    {"name": "Vehicles", "colors": ["G", "W"], "description": "Crew powerful artifact vehicles with your creatures for strong attacks."},
    {"name": "Blink/ETB/Value", "colors": ["W", "B"], "description": "Flicker creatures in and out of the battlefield to accumulate triggers."},
    {"name": "Artifacts", "colors": ["B", "G"], "description": "Leverage artifacts for value and synergy in an unusual color combination."},
    {"name": "Enchantments", "colors": ["U", "R"], "description": "Use enchantments to control the game and generate value over time."},
    {"name": "Self-mill", "colors": ["R", "W"], "description": "Put cards from your library into your graveyard for value and synergy."},
    {"name": "Prowess", "colors": ["G", "U"], "description": "Cast non-creature spells to trigger bonuses on your creatures."},
]


def _archetype_id(name):
    """Deterministic ObjectId derived from the archetype name.

    In JSON-fallback mode each gunicorn worker seeds its own in-memory
    mongomock db. If archetypes are inserted without an _id, mongomock
    assigns a fresh random _id per worker, so the /api/archetypes list and a
    later /api/archetypes/<id>/cards request — which may be served by
    different workers — disagree on ids and cards intermittently come back
    empty. Deriving the _id from the (stable) name makes every worker agree.
    """
    return ObjectId(hashlib.md5(name.encode("utf-8")).hexdigest()[:24])


def _load_archetype_docs():
    return [{**a, "_id": _archetype_id(a["name"])} for a in ARCHETYPES]


def _token_json_paths():
    return sorted(glob.glob(os.path.join(CUBE_DIR, "*", "json", "tokens.json")))


def _load_token_docs():
    """Load token docs from every batch's tokens.json.

    Mirrors _load_cube_docs: each token's `id` becomes Mongo's `_id`,
    de-duplicated across batches. Cards reference tokens by name via their
    `relatedTokens` array; the /api/tokens endpoints join on that name.
    """
    docs, seen = [], {}
    for path in _token_json_paths():
        try:
            with open(path, encoding="utf-8") as f:
                raw = json.load(f)
        except FileNotFoundError:
            continue
        for t in raw:
            doc = {k: v for k, v in t.items() if k != "_source"}
            _id = doc.pop("id", None) or doc.get("name")
            if _id in seen:
                seen[_id] += 1
                _id = f"{_id}-{seen[_id]}"
            else:
                seen[_id] = 1
            doc["_id"] = _id
            docs.append(doc)
    return docs


def _init_db():
    """Return (db, using_json_fallback).

    Prefer a real MongoDB when MONGO_URI points at a reachable, non-empty
    database. Otherwise serve an in-memory mongomock database seeded from the
    on-disk cube JSON so the site still runs without a database.
    """
    if MONGO_URI and "username:password" not in MONGO_URI:
        try:
            client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=3000)
            client.admin.command("ping")  # force an actual connection check
            real_db = client["mtgcube"]
            if real_db.cards.estimated_document_count() > 0:
                logging.info("Connected to MongoDB.")
                return real_db, False
            logging.warning(
                "MongoDB reachable but empty; using JSON fallback instead."
            )
        except Exception as e:
            logging.warning(f"MongoDB unavailable ({e}); using JSON fallback.")
    else:
        logging.warning("No usable MONGO_URI configured; using JSON fallback.")

    import mongomock

    mock_db = mongomock.MongoClient()["mtgcube"]
    try:
        docs, history_docs = _load_cube_docs()
        token_docs = _load_token_docs()
        if docs:
            mock_db.cards.insert_many(docs)
        if history_docs:
            mock_db.card_history.insert_many(history_docs)
        if token_docs:
            mock_db.tokens.insert_many(token_docs)
        archetype_docs = _load_archetype_docs()
        if archetype_docs:
            mock_db.archetypes.insert_many(archetype_docs)
        logging.info(
            f"JSON fallback active: loaded {len(docs)} cards, "
            f"{len(history_docs)} history entries, {len(token_docs)} tokens and "
            f"{len(archetype_docs)} archetypes from {len(_cards_json_paths())} batch file(s)."
        )
    except Exception as e:
        logging.error(f"Failed to seed JSON fallback: {e}")
    return mock_db, True


db, USING_JSON_FALLBACK = _init_db()

# Accounts need a shared, persistent database. The JSON fallback is an in-memory
# mongomock db private to each gunicorn worker and wiped on restart, so accounts
# there would split across workers and vanish. Only the single-process local dev
# server may use accounts on the fallback.
ACCOUNTS_ENABLED = (not USING_JSON_FALLBACK) or RUNNING_DEV_SERVER

# Per-worker cache of plain data (never Flask Responses) for card lookups.
# Keys are namespaced: "card:<id or name>" for /api/cards/<id>, and
# "cards:<all query params>" for exact-name /api/cards searches.
# Cleared on every card write.
card_cache = {}
CARD_CACHE_TTL = 60  # seconds
CARD_CACHE_MAX_ENTRIES = 200


def get_cached_card(cache_key, query_func):
    """Return query_func()'s result, cached for CARD_CACHE_TTL seconds."""
    now = time.time()
    cached = card_cache.get(cache_key)
    if cached and now - cached["timestamp"] < CARD_CACHE_TTL:
        return cached["data"]

    result = query_func()
    card_cache.pop(cache_key, None)  # re-insert so dict order stays oldest-first
    card_cache[cache_key] = {"data": result, "timestamp": now}

    if len(card_cache) > CARD_CACHE_MAX_ENTRIES:
        expired = [k for k, v in card_cache.items() if now - v["timestamp"] > CARD_CACHE_TTL]
        for key in expired:
            del card_cache[key]
        # Still over the cap with fresh entries: drop the oldest.
        while len(card_cache) > CARD_CACHE_MAX_ENTRIES:
            del card_cache[next(iter(card_cache))]

    return result

# Function to create necessary indexes for performance
def create_indexes():
    """Create database indexes for better performance"""
    try:
        # Indexes for cards collection
        db.cards.create_index([("name", 1)])
        db.cards.create_index([("set", 1)])
        db.cards.create_index([("colors", 1)])
        db.cards.create_index([("type", 1)])
        db.cards.create_index([("facedown", 1)])
        db.cards.create_index([("archetypes", 1)])
        db.cards.create_index([("custom", 1)])
        
        # Compound indexes for common queries
        db.cards.create_index([("set", 1), ("facedown", 1)])
        db.cards.create_index([("colors", 1), ("facedown", 1)])
        db.cards.create_index([("name", "text"), ("text", "text")])  # Text search index
        
        # Indexes for card_history collection (critical for historic mode performance)
        db.card_history.create_index([("card_id", 1)])
        db.card_history.create_index([("timestamp", -1)])
        db.card_history.create_index([("version_data.set", 1)])
        
        # Compound indexes for card_history
        db.card_history.create_index([("card_id", 1), ("timestamp", -1)])
        db.card_history.create_index([("card_id", 1), ("version_data.set", 1), ("timestamp", -1)])
        db.card_history.create_index([("version_data.set", 1), ("timestamp", -1)])
        
        # Indexes for other collections
        db.tokens.create_index([("name", 1)])
        db.tokens.create_index([("colors", 1)])
        db.archetypes.create_index([("name", 1)])
        db.comments.create_index([("cardId", 1)])
        db.comments.create_index([("createdAt", -1)])
        db.users.create_index([("username", 1)], unique=True)
        
        logging.info("Database indexes created successfully")
    except Exception as e:
        logging.error(f"Error creating database indexes: {e}")

# Initialize Flask app
app = Flask(__name__)


app.config["SECRET_KEY"] = os.getenv(
    "SECRET_KEY", "dev_secret_key_change_in_production"
)
def _load_jwt_secret():
    """Return the key that signs login tokens.

    Never fall back to a key published in the repo: anyone could forge tokens.
    Without JWT_SECRET_KEY, a random key is safe only where nobody can log in
    (accounts disabled) or where one process serves every request (dev server).
    """
    global ACCOUNTS_ENABLED
    secret = os.getenv("JWT_SECRET_KEY", "")
    if secret and "change_in_production" not in secret:
        return secret
    if ACCOUNTS_ENABLED and not RUNNING_DEV_SERVER:
        # Several workers can't share a random key, and a published one lets anyone
        # forge logins. Keep the site up (card browsing needs no key) and turn
        # accounts off until a private key is configured.
        logging.error(
            "JWT_SECRET_KEY is not set to a private random value: accounts are disabled "
            "until it is set."
        )
        ACCOUNTS_ENABLED = False
    elif ACCOUNTS_ENABLED:
        logging.warning("JWT_SECRET_KEY not set; using a random key (logins reset on restart).")
    return secrets.token_hex(32)


app.config["JWT_SECRET_KEY"] = _load_jwt_secret()
app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=24)

# Configure CORS to allow specific origins and credentials
CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [
                "https://netn10-custom-cube-885947dcd6aa.herokuapp.com",
                # Local development on any port (3000, 3001, ...)
                re.compile(r"^http://localhost:\d+$"),
                re.compile(r"^http://127\.0\.0\.1:\d+$"),
            ],
            "methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            "allow_headers": ["Content-Type", "Authorization", "X-Requested-With"],
            "supports_credentials": True,
            "expose_headers": ["Authorization"],
            "send_wildcard": False,
            "always_send": True,
            "automatic_options": True
        }
    }
)


# Custom JSON encoder to handle MongoDB ObjectId
class MongoJSONEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, ObjectId):
            return str(obj)
        return super().default(obj)


# Set the custom JSON encoder for Flask
app.json_encoder = MongoJSONEncoder


# Authentication
def _user_from_request():
    """Resolve the request's Bearer token to a user record.

    Returns (user, None) on success or (None, error_response). Identity and
    admin rights always come from the database, never from token claims.
    """
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None, (jsonify({"error": "Authentication token is missing!"}), 401)
    token = auth_header.split(" ", 1)[1]

    try:
        data = jwt.decode(token, app.config["JWT_SECRET_KEY"], algorithms=["HS256"])
        user = db.users.find_one({"_id": ObjectId(data["user_id"])})
    except jwt.ExpiredSignatureError:
        return None, (jsonify({"error": "Token expired!"}), 401)
    except (jwt.InvalidTokenError, KeyError, TypeError, InvalidId):
        return None, (jsonify({"error": "Invalid token!"}), 401)

    if not user:
        return None, (jsonify({"error": "User not found!"}), 401)
    return user, None


def admin_required(f):
    """Decorator for endpoints that require admin privileges"""
    @wraps(f)
    def decorated(*args, **kwargs):
        user, error = _user_from_request()
        if error:
            return error
        if not user.get("is_admin", False):
            return jsonify({"error": "Admin privileges required!"}), 403
        return f(*args, **kwargs)

    return decorated


def _accounts_unavailable():
    return jsonify({
        "error": "Accounts are unavailable: this server has no database to store them."
    }), 503


# Function to get default image URL based on card colors
def get_default_image_for_colors(colors):
    """Return a custom placeholder image URL based on card colors"""
    # Use imgur placeholder images based on colors
    if not colors:
        # Colorless
        return "https://i.imgur.com/QrFDrPv.png"

    # For single colors
    if len(colors) == 1:
        color_map = {
            "W": "https://i.imgur.com/KwNKcbO.png",  # White placeholder
            "U": "https://i.imgur.com/fVuTogB.png",  # Blue placeholder
            "B": "https://i.imgur.com/G2qmCPY.png",  # Black placeholder
            "R": "https://i.imgur.com/AlnmKYi.png",  # Red placeholder
            "G": "https://i.imgur.com/rBLUUDl.png",  # Green placeholder
        }
        return color_map.get(colors[0], "https://i.imgur.com/QrFDrPv.png")

    # For color pairs
    if len(colors) == 2:
        # We'll use a generic multi-color placeholder for pairs
        return "https://i.imgur.com/MNDyDPT.png"  # Example color pair placeholder

    # For 3+ colors
    return "https://i.imgur.com/MNDyDPT.png"  # Generic multicolor placeholder


# Health check
@app.route("/api/health", methods=["GET"])
def health_check():
    return jsonify({
        "status": "ok",
        "data_source": "json-fallback" if USING_JSON_FALLBACK else "mongodb",
    }), 200

# Auth routes
@app.route("/api/auth/register", methods=["POST"])
def register():
    """Register a new user"""
    if not ACCOUNTS_ENABLED:
        return _accounts_unavailable()

    data = request.get_json(silent=True)

    # Validate required fields. Strings only: a JSON object here would reach the
    # database query as an operator (e.g. {"$ne": ""}).
    if not data or not data.get("username") or not data.get("password"):
        return jsonify({"error": "Missing username or password"}), 400
    if not isinstance(data["username"], str) or not isinstance(data["password"], str):
        return jsonify({"error": "Username and password must be text"}), 400

    # Check if username already exists
    if db.users.find_one({"username": data["username"]}):
        return jsonify({"error": "Username already exists"}), 409

    # Create new user. Admin rights are never taken from the request; grant them
    # by setting is_admin on the user record in the database.
    new_user = {
        "username": data["username"],
        "password": generate_password_hash(data["password"]),
        "email": data.get("email"),
        "is_admin": False,
        "created_at": datetime.utcnow(),
    }

    # Local dev convenience only: on the dev server's throwaway in-memory db,
    # the first account becomes admin so admin pages can be tested.
    if RUNNING_DEV_SERVER and USING_JSON_FALLBACK and db.users.count_documents({}) == 0:
        new_user["is_admin"] = True

    user_id = db.users.insert_one(new_user).inserted_id

    return (
        jsonify({"message": "User registered successfully", "user_id": str(user_id)}),
        201,
    )


@app.route("/api/auth/login", methods=["POST"])
def login():
    """Login and get authentication token"""
    if not ACCOUNTS_ENABLED:
        return _accounts_unavailable()

    data = request.get_json(silent=True)

    # Validate required fields. Strings only: a JSON object here would reach the
    # database query as an operator (e.g. {"$ne": ""}).
    if not data or not data.get("username") or not data.get("password"):
        return jsonify({"error": "Missing username or password"}), 400
    if not isinstance(data["username"], str) or not isinstance(data["password"], str):
        return jsonify({"error": "Username and password must be text"}), 400

    # Check if user exists
    user = db.users.find_one({"username": data["username"]})
    if not user or not check_password_hash(user["password"], data["password"]):
        return jsonify({"error": "Invalid username or password"}), 401

    # Generate JWT token
    token = jwt.encode(
        {
            "user_id": str(user["_id"]),
            "username": user["username"],
            "is_admin": user.get("is_admin", False),
            "exp": datetime.utcnow() + app.config["JWT_ACCESS_TOKEN_EXPIRES"],
        },
        app.config["JWT_SECRET_KEY"],
        algorithm="HS256",
    )

    return jsonify(
        {
            "token": token,
            "user": {
                "id": str(user["_id"]),
                "username": user["username"],
                "is_admin": user.get("is_admin", False),
            },
        }
    )


@app.route("/api/auth/profile", methods=["GET"])
def get_profile():
    """Get current user profile"""
    current_user, error = _user_from_request()
    if error:
        return error

    # Return user profile without password
    return jsonify(
        {
            "id": str(current_user["_id"]),
            "username": current_user["username"],
            "email": current_user.get("email"),
            "is_admin": current_user.get("is_admin", False),
            "created_at": current_user.get("created_at"),
        }
    )


@app.route("/", methods=["GET"])
def index():
    """Root route that provides API information"""
    return jsonify(
        {
            "name": "Custom Cube API",
            "version": "1.0.0",
            "description": "API for Custom Cube website",
            "endpoints": [
                "/api/auth/register",
                "/api/auth/login",
                "/api/auth/profile",
                "/api/cards",
                "/api/cards/<card_id>",
                "/api/archetypes",
                "/api/archetypes/<archetype_id>",
                "/api/archetypes/<archetype_id>/cards",
                "/api/archetypes/random-cards",
                "/api/tokens",
                "/api/draft/pack",
                "/api/draft/bot-pick",
                "/api/suggestions",
                "/api/chatgpt/cards",
                "/api/chatgpt/response",
                "/api/gemini/response",
                "/api/image-proxy",
                "/api/random-pack",
                "/api/health",
            ]
        }
    )


# Two or more colors. (`$not: {$size: 1}` would also match colorless cards.)
MULTICOLOR_QUERY = {"colors.1": {"$exists": True}}


def _history_recency(timestamp):
    """Sort key for card_history timestamps, which mix two kinds: set-order ints
    (1-6) seeded from the JSON files and datetimes written by edits. Mirrors
    MongoDB's BSON ordering (numbers before dates), so both db paths agree that
    a runtime edit is newer than any seeded version."""
    if isinstance(timestamp, datetime):
        return (1, timestamp.timestamp())
    if isinstance(timestamp, (int, float)):
        return (0, float(timestamp))
    return (-1, 0.0)


def _color_matches(card_colors, colors, color_match):
    """Python mirror of the color post-filter used in the historic-mode pipeline."""
    if not colors or not colors[0]:
        return True
    cc = set(card_colors or [])
    conds, remaining = [], list(colors)
    if "colorless" in remaining:
        conds.append(len(cc) == 0)
        remaining = [c for c in remaining if c != "colorless"]
    if "multicolor" in remaining:
        conds.append(len(cc) > 1)  # matches MULTICOLOR_QUERY
        remaining = [c for c in remaining if c != "multicolor"]
    if remaining:
        want = set(remaining)
        if color_match == "exact":
            conds.append(cc == want)
        elif color_match == "at-most":
            conds.append(cc.issubset(want))
        else:  # includes (default)
            conds.append(want.issubset(cc))
    if not conds:
        return True
    return any(conds) if len(conds) > 1 else conds[0]


def rarity_rank(rarity):
    """Return a number that puts rarities in order: lower numbers sort first"""
    return {"Common": 0, "Uncommon": 1, "Rare": 2, "Mythic Rare": 3, "Special": 4}.get(rarity, 0)


def _sort_cards(cards, sort_by, sort_dir):
    """Sort a list of cards in place by one or more comma-separated fields."""
    fields = [f for f in (sort_by.split(",") if sort_by else ["name"]) if f]
    dirs = sort_dir.split(",") if sort_dir else []
    for i, f in reversed(list(enumerate(fields))):  # stable multi-key sort
        reverse = i < len(dirs) and dirs[i].lower() == "desc"
        if f == "rarity":
            cards.sort(key=lambda c: rarity_rank(c.get("rarity")), reverse=reverse)
        else:
            cards.sort(key=lambda c: str(c.get(f, "")).lower(), reverse=reverse)


def _historic_mode_fallback(name_pattern, body_search, colors, color_match, card_type,
                            custom, include_facedown, has_history, sort_by,
                            sort_dir, sets_to_include, skip, limit):
    """Historic-mode set browsing without aggregation `$lookup` (mongomock can't
    run it). Replaces each current card with its latest historical version whose
    `version_data.set` falls in `sets_to_include`, then filters to those sets so
    a set view shows the cube as it stood then. `name_pattern` is an
    already-escaped regex. Returns (cards, total)."""
    q = {}
    if not include_facedown:
        q["facedown"] = {"$ne": True}
    if name_pattern:
        q["name"] = {"$regex": name_pattern, "$options": "i"}
    if body_search:
        q["$or"] = [
            {"name": {"$regex": escape_regex_pattern(body_search), "$options": "i"}},
            {"text": {"$regex": escape_regex_pattern(body_search), "$options": "i"}},
        ]
    if custom:
        q["custom"] = custom.lower() == "true"
    if card_type:
        q["type"] = {"$regex": escape_regex_pattern(card_type), "$options": "i"}
    if has_history:
        q["_id"] = {"$in": db.card_history.distinct("card_id")}

    # Latest history entry per card within the included sets.
    latest = {}
    for h in db.card_history.find({"version_data.set": {"$in": sets_to_include}}):
        cid, recency = h.get("card_id"), _history_recency(h.get("timestamp"))
        if cid not in latest or recency >= _history_recency(latest[cid].get("timestamp")):
            latest[cid] = h

    results = []
    for c in db.cards.find(q):
        cid = c.get("_id")
        h = latest.get(cid)
        # The current card is the newest version of its lineage. If its own set is
        # within the viewed range, it's what stood then -> keep it. Only fall back
        # to an older stored version when the current one is from a later set than
        # the range (so it wouldn't have existed yet).
        if h and c.get("set") not in sets_to_include:
            doc = dict(h.get("version_data", {}))
            doc["id"], doc["historical_version"] = cid, True
        else:
            doc = dict(c)
            doc["id"] = doc.pop("_id")
        results.append(doc)

    results = [r for r in results if r.get("set") in sets_to_include
               and _color_matches(r.get("colors"), colors, color_match)]
    total = len(results)

    _sort_cards(results, sort_by, sort_dir)

    return results[skip:skip + limit], total


@app.route("/api/cards", methods=["GET"])
def get_cards():
    """Get all cards with optional filtering"""
    # Get query parameters
    search = request.args.get("search", "")
    body_search = request.args.get("body_search", "")
    colors = (
        request.args.get("colors", "").split(",") if request.args.get("colors") else []
    )
    color_match = request.args.get(
        "color_match", "includes"
    )
    exclude_colorless = request.args.get("exclude_colorless", "").lower() == "true"
    card_type = request.args.get("type", "")
    card_set = request.args.get("set", "")
    custom = request.args.get("custom", "")
    facedown = request.args.get("facedown", "")
    include_facedown = request.args.get("include_facedown", "").lower() == "true"
    has_history = request.args.get("has_history", "").lower() == "true"
    page = int(request.args.get("page", 1))
    limit = int(request.args.get("limit", 50))
    sort_by = request.args.get("sort_by", "name")
    sort_dir = request.args.get("sort_dir", "asc")
    historic_mode = request.args.get("historic_mode", "").lower() == "true"

    # A search wrapped in double quotes is an exact (case-insensitive) name match.
    # An empty name ("") is not: it would match no filter and return every card.
    quoted = len(search) >= 2 and search.startswith('"') and search.endswith('"')
    exact_name = quoted and bool(search[1:-1].strip())
    if exact_name:
        search = search[1:-1]

    def run_query():
        return get_cards_internal(
            search, exact_name, body_search, colors, color_match, exclude_colorless,
            card_type, card_set, custom, facedown, include_facedown, has_history,
            page, limit, sort_by, sort_dir, historic_mode
        )

    # Exact-name lookups with a small limit are card detail pages: cache them.
    # The key is built from the parsed parameters only, so made-up extra query
    # parameters can't create new cache entries. (limit 0 means "no limit".)
    if exact_name and 1 <= limit <= 10:
        cache_key = "cards:" + json.dumps([
            search.lower(), body_search, colors, color_match, exclude_colorless,
            card_type, card_set, custom, facedown, include_facedown, has_history,
            page, limit, sort_by, sort_dir, historic_mode,
        ])
        return jsonify(get_cached_card(cache_key, run_query))

    return jsonify(run_query())

def get_cards_internal(search, exact_name, body_search, colors, color_match, exclude_colorless,
                      card_type, card_set, custom, facedown, include_facedown, has_history,
                      page, limit, sort_by, sort_dir, historic_mode):
    """Run a card query and return {"cards": [...], "total": n}."""

    query = {}
    cards_to_include = set()

    # The color block below narrows `colors`; the historic paths need the original.
    requested_colors = list(colors)

    name_pattern = None
    if search:
        name_pattern = f"^{re.escape(search)}$" if exact_name else escape_regex_pattern(search)

    # Basic filter for facedown cards - exclude them unless include_facedown is true
    if not include_facedown:
        query["facedown"] = {"$ne": True}

    # Add name search if provided
    if name_pattern:
        query["name"] = {"$regex": name_pattern, "$options": "i"}

    # Add body text search if provided
    if body_search:
        # We need to search in both name and text fields
        body_query = {
            "$or": [
                {"name": {"$regex": escape_regex_pattern(body_search), "$options": "i"}},
                {"text": {"$regex": escape_regex_pattern(body_search), "$options": "i"}},
            ]
        }

        # If we already have a name filter, we need to preserve it
        if "name" in query:
            existing_name_filter = query["name"]
            # Remove the existing name filter as we'll include it in the $and
            del query["name"]
            # Create an $and condition that combines the name filter with the body search
            query["$and"] = [{"name": existing_name_filter}, body_query]
        else:
            # No existing name filter, just add the body query directly
            for key, value in body_query.items():
                query[key] = value

    if colors and colors[0]:  # Check if colors is not empty
        color_query_conditions = [] 

        # Handle special color filters
        if "colorless" in colors:
            # Colorless means the colors array is empty
            color_query_conditions.append({"colors": {"$size": 0}})
            # Remove 'colorless' from the colors array to avoid confusion
            colors = [c for c in colors if c != "colorless"]

        if "multicolor" in colors:
            color_query_conditions.append(MULTICOLOR_QUERY)
            # Remove 'multicolor' from the colors array to avoid confusion
            colors = [c for c in colors if c != "multicolor"]

        # Add regular color filters if any remain
        if colors:
            if color_match == "exact":
                color_query_conditions.append({"colors": {"$all": colors, "$size": len(colors)}})
            elif color_match == "includes":
                color_query_conditions.append({"colors": {"$all": colors}})
            elif color_match == "at-most":
                color_query_conditions.append(
                    {"colors": {"$not": {"$elemMatch": {"$nin": colors}}}}
                )
            else:
                # Default to includes behavior
                color_query_conditions.append({"colors": {"$all": colors}})

        # Combine all color queries with OR if there are conditions
        if color_query_conditions:
            # If we have multiple color conditions, we need to use $or to combine them
            if len(color_query_conditions) > 1:
                if "$or" in query:
                    # If there's already an $or, we need to use $and to combine with our new $or
                    existing_or = query.pop("$or")
                    query["$and"] = query.get("$and", []) + [{"$or": existing_or}, {"$or": color_query_conditions}]
                else:
                    # No existing $or, just add our color conditions as $or
                    query["$or"] = color_query_conditions
            else:
                # Only one color condition, add it directly to the query
                query.update(color_query_conditions[0])

    if card_type:
        # For all card types, including "Creature", just do a simple case-insensitive search
        # This will match any card that has the type string anywhere in its type field
        query["type"] = {"$regex": escape_regex_pattern(card_type), "$options": "i"}

    # Handle Set filtering with historic mode if enabled
    if card_set and historic_mode:
        # In historic mode, we need to fetch cards based on their historical versions too
        # For Set 1, we show all cards currently in Set 1 plus any cards that have a historical version in Set 1
        # For Set 2, we show all cards from Set 1 and Set 2, plus cards with historical versions in Set 1 or Set 2
        # For Set 3, we show all cards from Set 1, Set 2, and Set 3, plus cards with historical versions in Set 1, Set 2, or Set 3
        # For Set 4, we show all cards from Set 1, Set 2, Set 3, and Set 4, plus cards with historical versions in Set 1, Set 2, Set 3, or Set 4
        # For Set 5, we show all cards from Set 1, Set 2, Set 3, Set 4, and Set 5, plus cards with historical versions in any of these sets

        # First, create a list of sets to include based on the selected set
        sets_to_include = []
        if card_set == "Set 1":
            sets_to_include = ["Set 1"]
        elif card_set == "Set 2":
            sets_to_include = ["Set 1", "Set 2"]
        elif card_set == "Set 3":
            sets_to_include = ["Set 1", "Set 2", "Set 3"]
        elif card_set == "Set 4":
            sets_to_include = ["Set 1", "Set 2", "Set 3", "Set 4"]
        elif card_set == "Set 5":
            sets_to_include = ["Set 1", "Set 2", "Set 3", "Set 4", "Set 5"]
        elif card_set == "Set 6":
            sets_to_include = ["Set 1", "Set 2", "Set 3", "Set 4", "Set 5", "Set 6"]

        # Apply the filter to show cards from the included sets
        if sets_to_include:
            query["set"] = {"$in": sets_to_include}

            # If we're looking at an earlier set (i.e., not showing all sets), get cards from later sets with historical versions
            if card_set != "Set 6":  # Don't need to do this for Set 6 (the latest) as it already includes everything
                # Find all card_history entries for cards that have versions in the sets we're interested in
                history_query = {"version_data.set": {"$in": sets_to_include}}
                history_cards = db.card_history.find(history_query)
                
                # Collect card_ids from history that match our criteria
                for history_card in history_cards:
                    # Convert ObjectId to string if needed
                    card_id = history_card["card_id"]
                    cards_to_include.add(card_id)
    elif card_set:  # Regular set filtering (non-historic mode)
        query["set"] = card_set

    if custom:
        query["custom"] = custom.lower() == "true"

    # Filter cards that have history entries if requested
    if has_history:
        # Get all card IDs that have history entries
        history_card_ids = db.card_history.distinct("card_id")
        
        # Convert string IDs to ObjectIds where possible
        card_ids_with_history = []
        for card_id in history_card_ids:
            if isinstance(card_id, str):
                try:
                    # Try to convert to ObjectId
                    card_ids_with_history.append(ObjectId(card_id))
                except:
                    # If it's already an ObjectId or conversion fails, add as is
                    card_ids_with_history.append(card_id)
            else:
                card_ids_with_history.append(card_id)
        
        # Add to query - only include cards whose _id is in the history list
        query["_id"] = {"$in": card_ids_with_history}

    # Prepare final query - either use the original query or expand it to include historic cards
    final_query = query.copy()
    if cards_to_include and historic_mode:
        # Create a query that gets either the cards matching our original criteria
        # OR cards whose IDs are in our list of historical cards to include
        object_ids = []
        string_ids = []
        
        # Separate ObjectIds and string IDs
        for card_id in cards_to_include:
            if isinstance(card_id, ObjectId):
                object_ids.append(card_id)
            elif isinstance(card_id, str):
                try:
                    # Try to convert string to ObjectId
                    object_ids.append(ObjectId(card_id))
                except:
                    # If conversion fails, keep as string
                    string_ids.append(card_id)
        
        # Build the combined query
        or_conditions = [query]
        
        # Add ObjectId query if we have any
        if object_ids:
            or_conditions.append({"_id": {"$in": object_ids}})
            
        # Add string ID query if we have any
        if string_ids:
            or_conditions.append({"_id": {"$in": string_ids}})
            
        # Combine with OR
        final_query = {"$or": or_conditions}

    # Get total count - this will exclude facedown cards due to the query
    # Make sure we're counting with the exact same query used for fetching
    total = db.cards.count_documents(final_query)

    # Calculate skip for pagination
    skip = (page - 1) * limit

    # If using historic mode with a set filter, we need a different approach
    # because we need to apply filtering and sorting AFTER replacing with historical data
    if historic_mode and card_set and USING_JSON_FALLBACK:
        # mongomock can't run the aggregation `$lookup` below, so do it in Python.
        cards, total = _historic_mode_fallback(
            name_pattern, body_search, requested_colors, color_match, card_type, custom,
            include_facedown, has_history, sort_by, sort_dir,
            sets_to_include, skip, limit,
        )
    elif historic_mode and card_set:
        # OPTIMIZED APPROACH: Use aggregation pipeline for better performance
        
        # Build aggregation pipeline for historical data
        pipeline = []
        
        # First stage: Match current cards with basic filters (excluding set filter for now)
        match_stage = {}
        if not include_facedown:
            match_stage["facedown"] = {"$ne": True}
        if name_pattern:
            match_stage["name"] = {"$regex": name_pattern, "$options": "i"}
        if body_search:
            match_stage["$or"] = [
                {"name": {"$regex": escape_regex_pattern(body_search), "$options": "i"}},
                {"text": {"$regex": escape_regex_pattern(body_search), "$options": "i"}}
            ]
        if custom:
            match_stage["custom"] = custom.lower() == "true"
        if card_type:
            match_stage["type"] = {"$regex": escape_regex_pattern(card_type), "$options": "i"}
        
        # Filter cards that have history entries if requested
        if has_history:
            history_card_ids = db.card_history.distinct("card_id")
            card_ids_with_history = []
            for card_id in history_card_ids:
                if isinstance(card_id, str):
                    try:
                        card_ids_with_history.append(ObjectId(card_id))
                    except:
                        card_ids_with_history.append(card_id)
                else:
                    card_ids_with_history.append(card_id)
            match_stage["_id"] = {"$in": card_ids_with_history}
            
        if match_stage:
            pipeline.append({"$match": match_stage})
        
        # Add lookup stage to get historical data in a single query
        pipeline.extend([
            # Convert _id to string for lookup
            {"$addFields": {"card_id_str": {"$toString": "$_id"}}},
            
            # Lookup historical versions
            {"$lookup": {
                "from": "card_history",
                "let": {"card_id": "$card_id_str"},
                "pipeline": [
                    {"$match": {
                        "$expr": {"$eq": ["$card_id", "$$card_id"]},
                        "version_data.set": {"$in": sets_to_include}
                    }},
                    {"$sort": {"timestamp": -1}},
                    {"$limit": 1}
                ],
                "as": "history"
            }},
            
            # Replace card data with its historical version only when the
            # current card is from a later set than the viewed range (so it
            # didn't exist yet). Same rule as _historic_mode_fallback.
            {"$addFields": {
                "final_data": {
                    "$cond": {
                        "if": {"$and": [
                            {"$gt": [{"$size": "$history"}, 0]},
                            {"$not": [{"$in": [{"$ifNull": ["$set", None]}, sets_to_include]}]},
                        ]},
                        "then": {"$mergeObjects": [
                            {"$arrayElemAt": ["$history.version_data", 0]},
                            {"id": "$card_id_str", "historical_version": True}
                        ]},
                        "else": {"$mergeObjects": ["$$ROOT", {"id": "$card_id_str"}]}
                    }
                }
            }},
            
            # Replace root with final_data
            {"$replaceRoot": {"newRoot": "$final_data"}},
            
            # Remove the _id field and history field
            {"$project": {"_id": 0, "history": 0, "card_id_str": 0}}
        ])
        
        # Apply set filter and other post-historical filters
        post_filters = {}
        if sets_to_include:
            post_filters["set"] = {"$in": sets_to_include}
            
        # Apply color filters
        hist_colors = list(requested_colors)
        if hist_colors and hist_colors[0]:
            color_conditions = []

            if "colorless" in hist_colors:
                color_conditions.append({"colors": {"$size": 0}})
                hist_colors = [c for c in hist_colors if c != "colorless"]

            if "multicolor" in hist_colors:
                color_conditions.append(MULTICOLOR_QUERY)
                hist_colors = [c for c in hist_colors if c != "multicolor"]

            if hist_colors:
                if color_match == "exact":
                    color_conditions.append({"colors": {"$all": hist_colors, "$size": len(hist_colors)}})
                elif color_match == "includes":
                    color_conditions.append({"colors": {"$all": hist_colors}})
                elif color_match == "at-most":
                    color_conditions.append({"colors": {"$not": {"$elemMatch": {"$nin": hist_colors}}}})
                else:
                    color_conditions.append({"colors": {"$all": hist_colors}})
                    
            if color_conditions:
                if len(color_conditions) > 1:
                    post_filters["$or"] = color_conditions
                else:
                    post_filters.update(color_conditions[0])
        
        if post_filters:
            pipeline.append({"$match": post_filters})
        
        # Get total count with a separate pipeline
        count_pipeline = pipeline + [{"$count": "total"}]
        count_result = list(db.cards.aggregate(count_pipeline))
        total = count_result[0]["total"] if count_result else 0
        
        # Add sorting and pagination
        sort_spec = []
        sort_fields = sort_by.split(",") if sort_by else ["name"]
        sort_directions = sort_dir.split(",") if sort_dir else ["asc"]
        
        while len(sort_directions) < len(sort_fields):
            sort_directions.append("asc")
            
        for i, field in enumerate(sort_fields):
            if field:
                direction = 1 if sort_directions[i].lower() == "asc" else -1
                sort_spec.append((field, direction))
                
        if sort_spec:
            pipeline.append({"$sort": dict(sort_spec)})
            
        # Add pagination
        pipeline.extend([
            {"$skip": skip},
            {"$limit": limit}
        ])
        
        # Execute the optimized aggregation
        cards = list(db.cards.aggregate(pipeline))
        
        # Also get history-only cards that don't exist in current collection
        # (This is a smaller, separate query for cards that were completely removed)
        if total < limit:  # Only do this if we have space for more cards
            history_only_pipeline = [
                {"$match": {"version_data.set": {"$in": sets_to_include}}},
                {"$sort": {"card_id": 1, "timestamp": -1}},
                {"$group": {
                    "_id": "$card_id",
                    "latest_history": {"$first": "$$ROOT"}
                }},
                {"$lookup": {
                    "from": "cards",
                    "let": {"card_id_str": "$_id"},
                    "pipeline": [
                        {"$match": {"$expr": {"$eq": [{"$toString": "$_id"}, "$$card_id_str"]}}}
                    ],
                    "as": "current_card"
                }},
                {"$match": {"current_card": {"$size": 0}}},  # Only cards not in current collection
                {"$replaceRoot": {
                    "newRoot": {"$mergeObjects": [
                        "$latest_history.version_data",
                        {"id": "$_id", "historical_version": True}
                    ]}
                }},
                {"$project": {"_id": 0}},
                {"$limit": limit - len(cards)}  # Only get what we need
            ]
            
            # Apply the same post-filters to history-only cards
            if post_filters:
                history_only_pipeline.insert(-1, {"$match": post_filters})
                
            history_only_cards = list(db.card_history.aggregate(history_only_pipeline))
            cards.extend(history_only_cards)
            
            # Update total count to include history-only cards
            if history_only_cards:
                history_only_count_pipeline = history_only_pipeline[:-1] + [{"$count": "total"}]
                history_count_result = list(db.card_history.aggregate(history_only_count_pipeline))
                if history_count_result:
                    total += history_count_result[0]["total"]
    else:
        # Standard flow for non-historic mode
        
        # Define sort fields and directions (same as in historic mode)
        sort_fields = sort_by.split(",") if sort_by else ["name"]
        sort_directions = sort_dir.split(",") if sort_dir else ["asc"]
        
        # Create sort specification
        sort_spec = []
        for i, field in enumerate(sort_fields):
            # Skip empty fields
            if not field:
                continue
                
            # Get corresponding direction or default to asc
            direction = (
                1
                if i >= len(sort_directions) or sort_directions[i].lower() == "asc"
                else -1
            )
            sort_spec.append((field, direction))

        # Execute query with sorting
        try:
            if "rarity" in sort_fields:
                # The database can only sort rarity alphabetically, so sort here
                cursor = list(db.cards.find(final_query))
                _sort_cards(cursor, sort_by, sort_dir)
                cursor = cursor[skip:skip + limit] if limit else cursor[skip:]
            # Make sure we have a valid sort specification
            elif sort_spec:
                cursor = db.cards.find(final_query).sort(sort_spec).skip(skip).limit(limit)
            else:
                # Default sort by name if no valid sort fields
                cursor = db.cards.find(final_query).sort([("name", 1)]).skip(skip).limit(limit)
            cards = list(cursor)
        except Exception as e:
            # Log the error and fall back to a simple query without sorting
            print(f"Error executing MongoDB query with sorting: {e}")
            cursor = db.cards.find(final_query).skip(skip).limit(limit)
            cards = list(cursor)

        # Convert ObjectId to string for each card
        for card in cards:
            card["id"] = str(card.pop("_id"))
    
    # Return the cards with pagination info
    return {
        "cards": cards,
        "total": total
    }


@app.route("/api/cards/<card_id>", methods=["GET"])
def get_card(card_id):
    """Get a single card by ID or name"""
    try:
        # Use caching for better performance
        def query_card():
            # First try to find by string ID
            card = db.cards.find_one({"_id": card_id})

            # If not found, try with ObjectId
            if not card:
                try:
                    card = db.cards.find_one({"_id": ObjectId(card_id)})
                except:
                    pass

            # If still not found, try to find by name (case-insensitive)
            if not card:
                # URL decode the card_id in case it's an encoded card name
                decoded_name = unquote(card_id)
                # Try exact match first
                card = db.cards.find_one({"name": decoded_name})
                
                # If still not found, try case-insensitive search
                if not card:
                    card = db.cards.find_one({"name": {"$regex": f"^{re.escape(decoded_name)}$", "$options": "i"}})

            if card:
                # Convert ObjectId to string if needed
                if isinstance(card.get("_id"), ObjectId):
                    card["id"] = str(card.pop("_id"))
                else:
                    card["id"] = card.pop("_id")
                return card
            else:
                return None

        # Use cached lookup or execute query
        card = get_cached_card(f"card:{card_id.lower()}", query_card)

        if card:
            return jsonify(card)
        else:
            logging.info(f"Card not found with ID/name: {card_id}")
            return jsonify({"error": "Card not found"}), 404
    except Exception as e:
        logging.error(f"Error fetching card with ID/name {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/archetypes", methods=["GET"])
def get_archetypes():
    """Get all archetypes"""
    archetypes = list(db.archetypes.find())

    # Convert ObjectId to string for each archetype
    for archetype in archetypes:
        # Convert MongoDB ObjectID to a string ID
        if "_id" in archetype:
            archetype["id"] = str(archetype["_id"])
            archetype.pop("_id")

    return jsonify(archetypes)


@app.route("/api/archetypes/<archetype_id>", methods=["GET"])
def get_archetype(archetype_id):
    """Get a single archetype by ID"""
    try:
        # Try to find by ObjectId first
        try:
            archetype = db.archetypes.find_one({"_id": ObjectId(archetype_id)})
        except:
            # If not a valid ObjectId, try to find by string id
            archetype = db.archetypes.find_one({"id": archetype_id})

        if archetype:
            # Convert ObjectId to string if present
            if "_id" in archetype:
                archetype["id"] = str(archetype.pop("_id"))
            return jsonify(archetype)
        else:
            logging.info(f"Archetype not found with ID: {archetype_id}")
            return jsonify({"error": "Archetype not found"}), 404
    except Exception as e:
        logging.error(f"Error fetching archetype with ID {archetype_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/archetypes/<archetype_id>/cards", methods=["GET"])
def get_archetype_cards(archetype_id):
    """Get all cards for a specific archetype"""
    try:
        # Get pagination parameters
        page = int(request.args.get("page", 1))
        limit = int(request.args.get("limit", 50))

        # Calculate skip for pagination
        skip = (page - 1) * limit

        # Resolve the archetype by ObjectId, falling back to a string "id" or
        # the name. This keeps the lookup working even if the id doesn't parse
        # as an ObjectId or was generated by a different worker.
        archetype = None
        try:
            archetype = db.archetypes.find_one({"_id": ObjectId(archetype_id)})
        except Exception:
            archetype = None
        if not archetype:
            archetype = db.archetypes.find_one(
                {"$or": [{"id": archetype_id}, {"name": archetype_id}]}
            )
        archetype_name = archetype.get("name", "") if archetype else ""
        arch_colors = archetype.get("colors", []) if archetype else []

        # Find cards that have this archetype ID OR name in their archetypes array,
        # excluding facedown cards.
        query = {
            "$and": [
                {"$or": [{"archetypes": archetype_id}, {"archetypes": archetype_name}]},
                {"$or": [{"facedown": False}, {"facedown": {"$exists": False}}]},
            ]
        }

        cards = list(db.cards.find(query))

        # Only show cards whose colors fit the archetype: every color of the card
        # must be one of the archetype's colors (colorless cards are allowed).
        arch_set = set(arch_colors)
        cards = [c for c in cards
                 if all(col in arch_set for col in (c.get("colors") or []))]

        total = len(cards)
        cards = cards[skip:skip + limit]

        for card in cards:
            card["id"] = str(card.pop("_id"))

        return jsonify({"cards": cards, "total": total})
    except Exception as e:
        logging.error(f"Error fetching cards for archetype {archetype_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/archetypes/random-cards", methods=["GET"])
def get_random_archetype_cards():
    """Get one random card from each archetype in the database"""
    try:
        # Check if we should exclude facedown cards
        exclude_facedown = (
            request.args.get("exclude_facedown", "false").lower() == "true"
        )

        # Get all archetypes from the database
        all_archetypes = list(db.archetypes.find())

        # Process all archetypes and find a random card for each
        result = []
        for archetype in all_archetypes:
            # Make sure we have a valid ID
            if "_id" in archetype:
                archetype["id"] = str(archetype["_id"])

            archetype_id = archetype.get("id")
            archetype_name = archetype.get("name", "Unknown")

            # Build the query for cards in this archetype
            query = {
                "$and": [
                    {
                        "$or": [
                            {"archetypes": archetype_id},
                            {"archetypes": archetype_name},
                        ]
                    }
                ]
            }

            # Add facedown filter if needed
            if exclude_facedown:
                query["$and"].append(
                    {"$or": [{"facedown": False}, {"facedown": {"$exists": False}}]}
                )

            # Find all cards for this archetype by checking the archetypes array
            cards = list(db.cards.find(query))

            # Only cards whose colors fit the archetype (colorless allowed).
            arch_set = set(archetype.get("colors", []))
            cards = [c for c in cards
                     if all(col in arch_set for col in (c.get("colors") or []))]

            # Debug logging
            if cards and len(cards) > 0:
                # Find cards with images first
                cards_with_images = [card for card in cards if card.get("imageUrl")]

                # If we have cards with images, use those; otherwise, use any card
                card_pool = cards_with_images if cards_with_images else cards

                # Select a random card
                random_card = random.choice(card_pool)

                # Convert ObjectId to string
                random_card["id"] = str(random_card.pop("_id"))

                # Add archetype info to the card
                random_card["archetype"] = {
                    "id": archetype_id,
                    "name": archetype_name,
                    "colors": archetype.get("colors", []),
                    "description": archetype.get("description", ""),
                }

                # Make sure archetypes is a list
                if "archetypes" not in random_card or not random_card["archetypes"]:
                    random_card["archetypes"] = [archetype_id]

                result.append(random_card)
        
        return jsonify(result)
    except Exception as e:
        logging.error(f"Error fetching random archetype cards: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/tokens", methods=["GET"])
def get_tokens():
    """Get all tokens with optional filtering"""
    # Get query parameters
    search = request.args.get("search", "")
    body_search = request.args.get("body_search", "")
    colors = (
        request.args.get("colors", "").split(",") if request.args.get("colors") else []
    )
    color_match = request.args.get(
        "color_match", "includes"
    )  # 'exact', 'includes', or 'at-most'
    page = int(request.args.get("page", 1))
    limit = int(request.args.get("limit", 20))
    sort_by = request.args.get("sort_by", "name")
    sort_dir = request.args.get("sort_dir", "asc")

    # Build query
    query = {}

    if search:
        # Ensure partial matching for card names
        query["name"] = {"$regex": escape_regex_pattern(search), "$options": "i"}

    if body_search:
        # Search in both name and text fields
        name_query = {"name": {"$regex": escape_regex_pattern(body_search), "$options": "i"}}
        text_query = {"text": {"$regex": escape_regex_pattern(body_search), "$options": "i"}}

        # Use $or to match either field
        if "name" in query:
            # Keep the name filter and require the body term in name or text
            # (same as /api/cards).
            query = {"$and": [{"name": query["name"]}, {"$or": [name_query, text_query]}]}
        else:
            # Otherwise just search in either field
            query["$or"] = [name_query, text_query]

    if colors and colors[0]:  # Check if colors is not empty
        color_query_conditions = [] # Renamed

        # Handle special color filters
        if "colorless" in colors:
            # Colorless means the colors array is empty
            color_query_conditions.append({"colors": {"$size": 0}})
            # Remove 'colorless' from the colors array to avoid confusion
            colors = [c for c in colors if c != "colorless"]

        if "multicolor" in colors:
            color_query_conditions.append(MULTICOLOR_QUERY)
            # Remove 'multicolor' from the colors array to avoid confusion
            colors = [c for c in colors if c != "multicolor"]

        # Add regular color filters if any remain
        if colors:
            if color_match == "exact":
                color_query_conditions.append({"colors": {"$all": colors, "$size": len(colors)}})
            elif color_match == "includes":
                color_query_conditions.append({"colors": {"$all": colors}})
            elif color_match == "at-most":
                color_query_conditions.append(
                    {"colors": {"$not": {"$elemMatch": {"$nin": colors}}}}
                )
            else:
                # Default to includes behavior
                color_query_conditions.append({"colors": {"$all": colors}})

        # Combine all color queries with OR
        if color_query_conditions:
            # Create a color filter condition that combines all color conditions with OR
            color_filter = {"$or": color_query_conditions}
            
            # If there are existing query conditions, combine them with the color filter using AND
            if query:
                # Create a new AND condition that includes both the existing query and the color filter
                query = {"$and": [query, color_filter]}
            else:
                # If no other conditions, just use the color filter
                query = color_filter

    # Get total count
    total = db.tokens.count_documents(query)

    # Calculate skip for pagination
    skip = (page - 1) * limit

    # Execute query with pagination and sorting

    # Handle multiple sort fields
    sort_fields = sort_by.split(",") if sort_by else ["name"]
    sort_directions = sort_dir.split(",") if sort_dir else ["asc"]

    # Ensure we have a direction for each field
    while len(sort_directions) < len(sort_fields):
        sort_directions.append("asc")

    # Create sort specification
    sort_spec = []
    for i, field in enumerate(sort_fields):
        # Get corresponding direction or default to asc
        direction = (
            1
            if i >= len(sort_directions) or sort_directions[i].lower() == "asc"
            else -1
        )
        sort_spec.append((field, direction))

    # Execute query with sorting
    tokens = list(db.tokens.find(query).sort(sort_spec).skip(skip).limit(limit))

    # Convert ObjectId to string for each token
    for token in tokens:
        token["id"] = str(token.pop("_id"))

    return jsonify({"tokens": tokens, "total": total})


@app.route("/api/token", methods=["GET"])
def get_token_singular():
    """Get a single token by name via query param (?name=...).

    Preferred over the path route for tokens whose names contain characters like
    '/' (e.g. "1/1 green Island Dryad") — query strings carry slashes safely,
    whereas an encoded slash in the URL path is rejected by the router.
    """
    name = request.args.get("name")
    if not name:
        return jsonify({"error": "Token name not provided"}), 400
    return get_token_by_name(name.strip())


@app.route("/api/tokens/<string:token_name>", methods=["GET"])
def get_token(token_name):
    """Get a single token by name"""
    try:
        # URL decode the token name
        import urllib.parse

        token_name = urllib.parse.unquote(token_name).strip()
        return get_token_by_name(token_name)
    except Exception as e:
        logging.error(f"Error fetching token '{token_name}': {str(e)}")
        return jsonify({"error": str(e)}), 500


def get_token_by_name(token_name):
    """Helper function to get token by name - used by both routes"""

    # Find token by name (case-insensitive)
    # Using exact match rather than regex to avoid issues with special characters
    token = db.tokens.find_one(
        {"name": {"$regex": f"^{re.escape(token_name)}$", "$options": "i"}}
    )

    if not token:
        logging.info(f"Token not found: {token_name}")
        return jsonify({"error": f"Token not found: {token_name}"}), 404

    # Convert ObjectId to string
    token["id"] = str(token.pop("_id"))

    # Find cards that create this token
    creator_cards = list(
        db.cards.find(
            {"relatedTokens": {"$regex": f"^{re.escape(token_name)}$", "$options": "i"}}
        )
    )

    # If no exact match found, try a more flexible search
    if not creator_cards:
        creator_cards = list(
            db.cards.find(
                {"relatedTokens": {"$regex": re.escape(token_name), "$options": "i"}}
            )
        )

    for card in creator_cards:
        card["id"] = str(card.pop("_id"))

    # Add the creator cards to the token response
    token["creatorCards"] = creator_cards

    return jsonify(token)


@app.route("/api/tokens/add", methods=["POST"])
@admin_required
def add_token():
    """Add a new token to the database"""
    try:
        # Get token data from request
        token_data = request.get_json()

        # Validate required fields
        if not token_data.get("name"):
            return jsonify({"error": "Token name is required"}), 400
        if not token_data.get("type"):
            return jsonify({"error": "Token type is required"}), 400
        if token_data.get("colors") is not None and not isinstance(
            token_data.get("colors"), list
        ):
            return jsonify({"error": "Colors must be provided as an array"}), 400

        # Ensure colors is an array even if not provided (colorless token)
        if "colors" not in token_data or token_data.get("colors") is None:
            token_data["colors"] = []

        # Prepare token document
        new_token = {
            "name": token_data.get("name"),
            "type": token_data.get("type"),
            "colors": token_data.get("colors", []),
            "power": token_data.get("power"),
            "toughness": token_data.get("toughness"),
            "abilities": token_data.get("abilities", []),
            "imageUrl": token_data.get("imageUrl"),
            "artist": token_data.get("artist"),
        }

        # Insert token into database
        result = db.tokens.insert_one(new_token)

        # Get the inserted token with its ID
        inserted_token = db.tokens.find_one({"_id": result.inserted_id})
        inserted_token["id"] = str(inserted_token.pop("_id"))

        return jsonify(inserted_token), 201
    except Exception as e:
        logging.error(f"Error adding token: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/draft/pack", methods=["GET"])
def get_draft_pack():
    """Generate a random draft pack of 15 unique cards, excluding facedown cards"""
    try:
        # Get all cards from the database that are not facedown
        all_cards = list(db.cards.find({"facedown": {"$ne": True}}))

        # Convert ObjectIds to strings
        for card in all_cards:
            card["id"] = str(card.pop("_id"))
            card["cmc"] = mana_value(card.get("manaCost"))

        # Ensure we have enough cards
        if len(all_cards) < 15:
            return (
                jsonify(
                    {
                        "error": "Not enough visible cards in database to create a draft pack"
                    }
                ),
                400,
            )

        # Shuffle the cards and take 15 for the pack
        random.shuffle(all_cards)
        pack = all_cards[:15]

        return jsonify(pack)
    except Exception as e:
        logging.error(f"Error generating draft pack: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/draft/packs", methods=["GET"])
def get_multiple_draft_packs():
    """Generate multiple random draft packs in a single request with no duplicate cards across all packs, excluding facedown cards"""
    try:
        # Get the count parameter (default to 1 if not provided)
        count = request.args.get("count", default=1, type=int)

        # Limit the maximum number of packs to avoid abuse
        if count > 50:
            count = 50

        # Get all cards from the database once, excluding facedown cards
        all_cards = list(db.cards.find({"facedown": {"$ne": True}}))

        # Convert ObjectIds to strings
        for card in all_cards:
            card["id"] = str(card.pop("_id"))
            card["cmc"] = mana_value(card.get("manaCost"))

        # Calculate total cards needed (15 cards per pack)
        total_cards_needed = count * 15

        # Ensure we have enough unique cards in the database
        if len(all_cards) < total_cards_needed:
            return (
                jsonify(
                    {
                        "error": f"Not enough unique visible cards in database. Have {len(all_cards)}, need {total_cards_needed}"
                    }
                ),
                400,
            )

        # Shuffle all cards once
        random.shuffle(all_cards)

        # Generate the requested number of packs without duplicates
        packs = []
        for i in range(count):
            # Take the next 15 cards for this pack
            start_idx = i * 15
            end_idx = start_idx + 15
            pack = all_cards[start_idx:end_idx]
            packs.append(pack)

        return jsonify(packs)
    except Exception as e:
        logging.error(f"Error generating multiple draft packs: {str(e)}")
        return jsonify({"error": str(e)}), 500


def mana_value(mana_cost):
    """Return the total mana value of a cost string, e.g. '{2}{W/U}{B}' -> 4"""
    # '{2}{W/U}{B}' -> ['2', 'W/U', 'B']
    symbols = re.findall(r"\{([^}]*)\}", mana_cost or "")
    variable_symbols = ['X', 'Y']
    total = 0   
    for symbol in symbols:
        if symbol.isdigit():
            total += int(symbol)
        elif symbol in variable_symbols:
            total += 0  # X and Y are variable, count as 0 for mana value
        else:
            total += 1  # Each colored or hybrid symbol counts as 1
    return total


def _pick_colors(picks):
    """Count how many of a bot's picks use each color, e.g. {'U': 6, 'R': 4}"""
    counts = {}
    for pick in picks:
        for color in pick.get("colors") or []:
            counts[color] = counts.get(color, 0) + 1
    return counts


def _color_fit(card, picks):
    """How well a card's colors match the bot's picks: 0 (not at all) to 1 (perfectly)"""
    card_colors = card.get("colors") or []
    if not card_colors:
        return 0.5  # Colorless cards go in any deck, but aren't a reason to pick a color

    counts = _pick_colors(picks)
    if not counts:
        return 0
    # A card needs all of its colors, so its weakest color decides
    return min(counts.get(color, 0) for color in card_colors) / max(counts.values())


def _archetype_fit(card, picks):
    """How well a card's archetypes match the bot's picks: 0 (not at all) to 1 (perfectly)"""
    archetypes_of_card = card.get("archetypes") or []
    all_picks_archetypes = []
    for pick in picks:
        all_picks_archetypes.extend(pick.get("archetypes") or [])

    if not archetypes_of_card or not all_picks_archetypes:
        return 0

    biggest_count = max(all_picks_archetypes.count(name) for name in all_picks_archetypes)
    card_count = max(all_picks_archetypes.count(name) for name in archetypes_of_card)
    return card_count / biggest_count


def _score_card(card, picks):
    """Score a card for a bot by how well it fits the cards the bot already has"""
    # Stay open early on, be fully committed after 10 picks
    commitment = min(len(picks) / 10, 1)
    fit = 10 * _color_fit(card, picks) + 10 * _archetype_fit(card, picks)

    # Some randomness so bots start in different places and don't all draft alike
    return commitment * fit + random.uniform(0, 2)

@app.route("/api/draft/bot-pick", methods=["POST"])
def bot_draft_pick():
    """Pick the card that best fits the colors and archetypes a bot already has"""
    try:
        data = request.json
        if not data:
            return jsonify({"error": "No JSON data received"}), 400

        available_cards = data.get("availableCards", [])
        picks = data.get("botPicks") or []

        if not available_cards:
            return jsonify({"error": "No cards available"}), 400

        # Score all available cards
        scored_cards = [
            {"card": card, "score": _score_card(card, picks)}
            for card in available_cards
        ]

        # Sort by score and pick the highest
        scored_cards.sort(key=lambda x: x["score"], reverse=True)
        picked_card = scored_cards[0]["card"]

        # The bot's colors are the two it has picked most
        counts = _pick_colors(picks + [picked_card])
        bot_colors = sorted(counts, key=counts.get, reverse=True)[:2]

        return jsonify({"pickedCard": picked_card, "botColors": bot_colors})
    except Exception as e:
        logging.error(f"Error in bot draft pick: {str(e)}")
        return jsonify({"error": str(e)}), 500


# Card Suggestions API
@app.route("/api/suggestions", methods=["GET"])
def get_suggestions():
    """Get all card suggestions"""
    try:
        # Get pagination parameters
        page = int(request.args.get("page", 1))
        limit = int(request.args.get("limit", 50))

        # Calculate skip for pagination
        skip = (page - 1) * limit

        # Get total count
        total = db.suggestions.count_documents({})

        # Get paginated suggestions
        suggestions = list(db.suggestions.find().skip(skip).limit(limit))

        # Convert ObjectId to string for each suggestion
        for suggestion in suggestions:
            suggestion["id"] = str(suggestion.pop("_id"))

        return jsonify({"suggestions": suggestions, "total": total})
    except Exception as e:
        logging.error(f"Error fetching card suggestions: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/suggestions", methods=["POST"])
def add_suggestion():
    """Add a new card suggestion"""
    try:
        data = request.json

        # Validate required fields
        if not data.get("name"):
            return jsonify({"error": "Card name is required"}), 400

        # Create suggestion document
        suggestion = {
            "name": data.get("name"),
            "description": data.get("description", ""),
            "imageUrl": data.get("imageUrl", ""),
            "createdBy": data.get("createdBy", "Anonymous"),
            "submittedAt": datetime.now(),
            "status": "pending",  # pending, approved, rejected
        }

        # Insert into database
        result = db.suggestions.insert_one(suggestion)

        # Return the created suggestion with properly serialized ID
        created_suggestion = {
            "id": str(result.inserted_id),
            "name": suggestion["name"],
            "description": suggestion["description"],
            "imageUrl": suggestion["imageUrl"],
            "createdBy": suggestion["createdBy"],
            "submittedAt": suggestion["submittedAt"].isoformat(),
            "status": suggestion["status"],
        }
        return jsonify(created_suggestion), 201
    except Exception as e:
        logging.error(f"Error adding card suggestion: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/suggestions/upload", methods=["POST"])
def upload_suggestion_image():
    """Upload an image for a card suggestion"""
    try:
        if "image" not in request.files:
            return jsonify({"error": "No image file provided"}), 400

        image_file = request.files["image"]

        if image_file.filename == "":
            return jsonify({"error": "No image selected"}), 400

        # For simplicity, we'll store the image in a base64 format
        # In a production environment, you would likely use cloud storage
        import base64

        image_data = base64.b64encode(image_file.read()).decode("utf-8")

        # Return the image data to be stored with the suggestion
        # logging.info(f"Image uploaded successfully for suggestion.")
        return (
            jsonify(
                {
                    "imageUrl": f"data:image/{image_file.filename.split('.')[-1]};base64,{image_data}"
                }
            ),
            200,
        )
    except Exception as e:
        logging.error(f"Error uploading suggestion image: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/chatgpt_cards", methods=["GET"])
def get_chatgpt_cards():
    """Get cards that instruct users to ask ChatGPT for something"""
    try:
        # Find cards that have a 'prompt' field
        query = {"prompt": {"$exists": True}}

        # Execute query
        cards = list(db.cards.find(query))

        # Convert ObjectId to string for each card
        for card in cards:
            card["id"] = str(card.pop("_id"))
        
        return jsonify(cards)
    except Exception as e:
        logging.error(f"Error fetching ChatGPT cards: {str(e)}")
        return jsonify({"error": str(e)}), 500


# Seconds to wait for an AI provider before giving up (keeps a hung upstream
# from tying up a gunicorn worker).
AI_REQUEST_TIMEOUT = 60
AI_ERROR_MESSAGE = "The AI service request failed. Please try again later."


def _log_ai_error(provider, err):
    """Log an AI provider failure server-side. Keys travel in headers, never in
    URLs, so the exception text is safe to log; it is never sent to clients."""
    body = getattr(getattr(err, "response", None), "text", "")
    logging.error(f"{provider} API request failed: {err} {body}")


def _find_card_by_id(card_id):
    """Find a card by its string _id, then by ObjectId."""
    card = db.cards.find_one({"_id": card_id})
    if not card:
        try:
            card = db.cards.find_one({"_id": ObjectId(card_id)})
        except (InvalidId, TypeError):
            card = None
    return card


def _archetype_analysis_prompt(card):
    """Prompt asking which cube archetypes fit `card` (built server-side so the
    endpoint can't be used for arbitrary prompts)."""
    archetypes = list(db.archetypes.find()) or ARCHETYPES
    archetype_lines = "\n".join(
        f"{a.get('name', '')} ({'/'.join(a.get('colors', []))}): {a.get('description', '')}"
        for a in archetypes
    )

    description = f"{card.get('name', '')} - {card.get('type', '')}"
    if card.get("manaCost"):
        description += f" - Mana Cost: {card['manaCost']}"
    if card.get("power") and card.get("toughness"):
        description += f" ({card['power']}/{card['toughness']})"
    if card.get("colors"):
        description += f" - Colors: {'/'.join(card['colors'])}"
    if card.get("text"):
        description += f"\nCard Text: {card['text']}"

    return (
        "You are an expert Magic: The Gathering card analyst. Based on the following card "
        "description, determine which archetype(s) from our custom cube would be the best fit "
        "for this card. Explain why the card fits into these archetypes and how it could be "
        "used strategically. Be specific and detailed in your analysis.\n\n"
        f'Card: "{description}"\n\n'
        f"Available archetypes in our cube:\n{archetype_lines}\n\n"
        "Provide your analysis in a concise format with clear recommendations."
    )


# Answers to the public card tasks, keyed by (task, card id, prompt). Per worker,
# oldest entry dropped first.
_card_ai_cache = {}
_CARD_AI_CACHE_MAX = 2000


@app.route("/api/chatgpt/response", methods=["POST"])
def get_chatgpt_response():
    """Get a ChatGPT response about a card.

    Public requests name a card and a task; the server builds the prompt, so the
    OpenAI key can't be used as a free general-purpose proxy:
      {"card_id": ..., "task": "card_prompt"}        -> the card's own `prompt`
      {"card_id": ..., "task": "archetype_analysis"} -> which archetypes fit it
    A free-form {"prompt": ...} is admin-only.
    """
    data = request.get_json(silent=True) or {}
    task = data.get("task")
    cache_key = None

    if task in ("card_prompt", "archetype_analysis"):
        card = _find_card_by_id(str(data.get("card_id", "")))
        if not card:
            return jsonify({"error": "Card not found"}), 404
        if task == "card_prompt":
            prompt = card.get("prompt")
            if not prompt:
                return jsonify({"error": "This card has no ChatGPT prompt"}), 400
        else:
            prompt = _archetype_analysis_prompt(card)
        # Public requests are answered once per card and prompt, so repeating a
        # request can't be used to run up the OpenAI bill.
        cache_key = (task, str(card.get("_id", card.get("id"))), prompt)
        cached = _card_ai_cache.get(cache_key)
        if cached:
            return jsonify(cached)
    elif data.get("prompt"):
        user, error = _user_from_request()
        if error:
            return error
        if not user.get("is_admin", False):
            return jsonify({"error": "Admin privileges required!"}), 403
        prompt = data["prompt"]
    else:
        return jsonify({"error": "No prompt provided"}), 400

    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        return jsonify({"error": "OpenAI API key not configured"}), 500

    try:
        response = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            json={
                "model": "gpt-4o-mini",
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 1000,
                "temperature": 0.7,
            },
            timeout=AI_REQUEST_TIMEOUT,
        )
        response.raise_for_status()
        result = response.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        _log_ai_error("OpenAI", e)
        return jsonify({"error": AI_ERROR_MESSAGE}), 502

    # Extract the text from the response
    chatgpt_response = "Error: Could not parse ChatGPT response."
    if result.get("choices"):
        choice = result["choices"][0]
        if choice.get("message") and choice["message"].get("content"):
            chatgpt_response = choice["message"]["content"]

    payload = {"response": chatgpt_response, "timestamp": datetime.now().isoformat()}
    if cache_key and result.get("choices"):
        if len(_card_ai_cache) >= _CARD_AI_CACHE_MAX:
            _card_ai_cache.pop(next(iter(_card_ai_cache)))
        _card_ai_cache[cache_key] = payload
    return jsonify(payload)


@app.route("/api/gemini/response", methods=["POST"])
@admin_required
def get_gemini_response():
    """Get a response from Google's Gemini API for a given prompt (admin only)"""
    try:
        data = request.get_json(silent=True)

        if not data or "prompt" not in data:
            return jsonify({"error": "No prompt provided"}), 400

        prompt = data["prompt"]

        # Get API key from environment variables
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            return jsonify({"error": "Gemini API key not configured"}), 500

        # Call Gemini API. The key goes in a header: a URL can end up in
        # exception messages and logs.
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent"

        headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}

        payload = {"contents": [{"parts": [{"text": prompt}]}]}

        response = requests.post(url, headers=headers, json=payload, timeout=AI_REQUEST_TIMEOUT)
        response.raise_for_status() # Will raise an HTTPError if the HTTP request returned an unsuccessful status code

        data = response.json()

        # Extract the text from the response
        # Check for 'candidates' and then access parts safely
        gemini_response = "Error: Could not parse Gemini response." # Default error message
        if data.get("candidates") and len(data["candidates"]) > 0:
            candidate = data["candidates"][0]
            if candidate.get("content") and candidate["content"].get("parts") and len(candidate["content"]["parts"]) > 0:
                gemini_response = candidate["content"]["parts"][0].get("text", gemini_response)


        result = {"response": gemini_response, "timestamp": datetime.now().isoformat()}

        return jsonify(result)
    except Exception as e:
        _log_ai_error("Gemini", e)
        return jsonify({"error": AI_ERROR_MESSAGE}), 502


IMAGE_PROXY_MAX_BYTES = 20 * 1024 * 1024
IMAGE_PROXY_MAX_REDIRECTS = 5
IMAGE_PROXY_TIMEOUT = 15  # seconds

# Response headers for everything the proxy returns. The CSP and nosniff stop a
# proxied file from ever running as a page on this origin.
_IMAGE_PROXY_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
}


def _sniff_image_type(data):
    """Return the MIME type of a raster image from its first bytes, else None.

    Image hosts often send application/octet-stream (GitHub release assets do),
    so the file signature, not the upstream Content-Type, decides what we serve.
    SVG is deliberately not accepted: it can carry script.
    """
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:12] in (b"ftypavif", b"ftypavis"):
        return "image/avif"
    if data.startswith(b"BM"):
        return "image/bmp"
    return None


def _public_addresses(hostname):
    """The addresses `hostname` resolves to, or None unless every one of them is
    on the public internet (blocks localhost, private networks, link-local cloud
    metadata)."""
    try:
        infos = socket.getaddrinfo(hostname, None)
    except (socket.gaierror, UnicodeError):
        return None
    addresses = []
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0].split("%", 1)[0])
        except ValueError:
            return None
        if not ip.is_global:
            return None
        addresses.append(str(ip))
    return addresses or None


class _PinnedTLSAdapter(HTTPAdapter):
    """Connects to an already-checked IP address while TLS still uses the real
    host name for SNI and certificate verification."""

    def __init__(self, hostname, **kwargs):
        self._hostname = hostname  # set first: HTTPAdapter.__init__ builds the pool
        super().__init__(**kwargs)

    def init_poolmanager(self, *args, **kwargs):
        kwargs["server_hostname"] = self._hostname
        kwargs["assert_hostname"] = self._hostname
        super().init_poolmanager(*args, **kwargs)


def _fetch_public_image(url):
    """Fetch a raster image from a public http(s) URL.

    Redirects are followed by hand so every hop is re-checked. Returns
    (bytes, mime_type), or None if the URL or the response isn't allowed.
    """
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
        "Accept": "image/webp,image/apng,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://scryfall.com/",
    }
    for _ in range(IMAGE_PROXY_MAX_REDIRECTS + 1):
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return None
        addresses = _public_addresses(parsed.hostname)
        if not addresses:
            logging.warning(f"Image proxy refused non-public host: {parsed.hostname}")
            return None

        # Connect to the address that was just checked, not to the name: a second
        # DNS lookup at connect time could return a private address (DNS rebinding).
        def bracket(host):
            return f"[{host}]" if ":" in host else host
        port = f":{parsed.port}" if parsed.port else ""
        pinned_url = parsed._replace(netloc=bracket(addresses[0]) + port).geturl()
        host_header = bracket(parsed.hostname) + port

        session = requests.Session()
        session.trust_env = False  # an environment proxy would connect by name
        if parsed.scheme == "https":
            session.mount("https://", _PinnedTLSAdapter(parsed.hostname))
        with session, session.get(
            pinned_url, headers={**headers, "Host": host_header},
            timeout=IMAGE_PROXY_TIMEOUT, stream=True, allow_redirects=False,
        ) as response:
            if response.is_redirect:
                location = response.headers.get("Location")
                if not location:
                    return None
                url = urljoin(url, location)  # relative to the real URL, not the pinned one
                continue
            if response.status_code != 200:
                return None

            declared = response.headers.get("Content-Length")
            if declared and declared.isdigit() and int(declared) > IMAGE_PROXY_MAX_BYTES:
                return None
            body = bytearray()
            for chunk in response.iter_content(chunk_size=64 * 1024):
                body.extend(chunk)
                if len(body) > IMAGE_PROXY_MAX_BYTES:
                    return None

        mime_type = _sniff_image_type(bytes(body[:16]))
        return (bytes(body), mime_type) if mime_type else None
    return None


def _image_proxy_placeholder(text, max_age):
    svg = f"""
    <svg xmlns="http://www.w3.org/2000/svg" width="265" height="370" viewBox="0 0 265 370">
        <rect width="265" height="370" fill="#eee"/>
        <text x="50%" y="50%" font-family="Arial, sans-serif" font-size="14" text-anchor="middle" fill="#888">
            {text}
        </text>
    </svg>
    """
    return Response(
        svg,
        content_type="image/svg+xml",
        headers={**_IMAGE_PROXY_HEADERS, "Cache-Control": f"public, max-age={max_age}"},
    )


@app.route("/api/image-proxy", methods=["GET"])
def image_proxy():
    """Proxy public images to avoid CORS issues (used for canvas exports)."""
    image_url = request.args.get("url")
    if not image_url:
        return jsonify({"error": "No URL provided"}), 400

    try:
        result = _fetch_public_image(image_url)
    except (requests.exceptions.RequestException, ValueError) as e:
        # ValueError: a malformed URL or redirect target (bad host, bad port)
        logging.error(f"Error proxying image: {e}")
        return _image_proxy_placeholder("Error Loading Image", 3600)

    if not result:
        return _image_proxy_placeholder("Image Not Available", 3600)

    body, mime_type = result
    return Response(
        body,
        content_type=mime_type,
        headers={**_IMAGE_PROXY_HEADERS, "Cache-Control": "public, max-age=86400"},
    )


@app.route("/api/random-pack", methods=["GET"])
def get_random_pack():
    """Generate a random pack: 2 cards of each color (W, U, B, R, G), rest multicolor/colorless/lands, no duplicates"""
    try:
        pack_size = request.args.get("size", default=15, type=int)
        min_size = request.args.get("min_size", default=1, type=int)
        exclude_facedown = (
            request.args.get("exclude_facedown", "false").lower() == "true"
        )
        # Build query to filter cards
        query = {}
        if exclude_facedown:
            query["$or"] = [{"facedown": False}, {"facedown": {"$exists": False}}]

        all_cards = list(db.cards.find(query))
        total_cards = len(all_cards)
        if total_cards < pack_size:
            if total_cards < min_size:
                return (
                    jsonify({
                        "error": f"Not enough cards in database. Found {total_cards}, minimum required is {min_size}"
                    }),
                    400,
                )
            pack_size = total_cards

        # Helper to get color identity
        def card_colors(card):
            return card.get("colors", []) or []
        def is_land(card):
            return "land" in card.get("type", "").lower()
        def is_multicolor(card):
            return len(card_colors(card)) > 1
        def is_colorless(card):
            return len(card_colors(card)) == 0

        # Color codes
        color_codes = ["W", "U", "B", "R", "G"]
        chosen_ids = set()
        pack = []
        rng = random.Random()
        # 1. Pick 2 cards of each color
        for color in color_codes:
            color_pool = [c for c in all_cards if color in card_colors(c) and len(card_colors(c)) == 1]
            rng.shuffle(color_pool)
            selected = []
            for card in color_pool:
                if card.get("_id") not in chosen_ids and len(selected) < 2:
                    selected.append(card)
                    chosen_ids.add(card.get("_id"))
                if len(selected) == 2:
                    break
            pack.extend(selected)
        # 2. Fill the rest with multicolor, colorless, or lands
        needed = pack_size - len(pack)
        # Exclude already chosen
        def not_chosen(card):
            return card.get("_id") not in chosen_ids
        multi_color_pool = [c for c in all_cards if (is_multicolor(c) or is_colorless(c) or is_land(c)) and not_chosen(c)]
        rng.shuffle(multi_color_pool)
        pack.extend(multi_color_pool[:needed])
        # 3. If still not enough, fill with any remaining not-chosen cards
        if len(pack) < pack_size:
            leftovers = [c for c in all_cards if not_chosen(c)]
            rng.shuffle(leftovers)
            pack.extend(leftovers[:(pack_size - len(pack))])
        # 4. Shuffle final pack
        rng.shuffle(pack)
        # 5. Convert ObjectIds to strings for JSON serialization
        for card in pack:
            card["id"] = str(card.pop("_id"))
        response = {
            "pack": pack[:pack_size],
            "metadata": {
                "requested_size": int(request.args.get("size", 15)),
                "actual_size": len(pack[:pack_size]),
                "total_cards_in_database": total_cards,
                "exclude_facedown": exclude_facedown,
                "timestamp": datetime.now().isoformat(),
            },
        }
        return jsonify(response)
    except Exception as e:
        logging.error(f"Error generating random pack: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/cards/add", methods=["POST"])
@admin_required
def add_card():
    """Add a new card to the database"""
    try:
        data = request.json

        # Validate required fields
        if not data.get("name"):
            return jsonify({"error": "Card name is required"}), 400
        if not data.get("manaCost"):
            return jsonify({"error": "Mana cost is required"}), 400
        if not data.get("type"):
            return jsonify({"error": "Card type is required"}), 400
        if not data.get("text"): # Text can sometimes be empty for vanilla creatures. Consider if this is a strict req.
            return jsonify({"error": "Card text is required"}), 400
        if data.get("colors") is not None and not isinstance(data.get("colors"), list):
            return jsonify({"error": "Card colors must be provided as a list"}), 400

        # Ensure colors is an array even if not provided (colorless card)
        if "colors" not in data or data.get("colors") is None:
            data["colors"] = []

        # Create card document with MongoDB ObjectId
        card = {
            "_id": ObjectId(), # Generate new ObjectId
            "name": data.get("name"),
            "manaCost": data.get("manaCost"),
            "type": data.get("type"),
            "rarity": data.get("rarity", "Common"),
            "text": data.get("text"),
            "power": data.get("power") if data.get("power") else None,
            "toughness": data.get("toughness") if data.get("toughness") else None,
            "loyalty": data.get("loyalty"),
            "colors": data.get("colors", []),
            "custom": data.get("custom", True),
            "archetypes": data.get("archetypes", []),
            "imageUrl": data.get("imageUrl", ""),
            "flavorText": data.get("flavorText", ""),
            "artist": data.get("artist", ""),
            "set": data.get("set", "Custom Cube 1"),
            "notes": data.get("notes", ""),
            "relatedTokens": data.get("relatedTokens", []),
            "relatedFace": data.get("relatedFace"),
        }

        # Insert into database
        db.cards.insert_one(card)
        card_cache.clear()  # a cached "not found" for this name is now wrong

        # Return the created card with properly serialized ID
        card_id_str = str(card["_id"]) # Use a different variable name
        # card.pop("_id") # No need to pop, just add 'id' field for response
        card_response = card.copy()
        card_response["id"] = card_id_str
        del card_response["_id"] # Remove ObjectId from response if desired

        # logging.info(f"Card '{card_response['name']}' added successfully with ID: {card_id_str}")
        return jsonify(card_response), 201
    except Exception as e:
        logging.error(f"Error adding card: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/cards/update/<card_id>", methods=["PUT"])
@admin_required
def update_card(card_id):
    """Update an existing card in the database"""
    try:
        data = request.json

        # Validate required fields
        if not data.get("name"):
            return jsonify({"error": "Card name is required"}), 400
        if not data.get("manaCost"):
            return jsonify({"error": "Mana cost is required"}), 400
        if not data.get("type"):
            return jsonify({"error": "Card type is required"}), 400
        if not data.get("text"): # Consider if text can be empty
            return jsonify({"error": "Card text is required"}), 400
        if data.get("colors") is not None and not isinstance(data.get("colors"), list):
            return jsonify({"error": "Card colors must be provided as a list"}), 400

        # Ensure colors is an array even if not provided (colorless card)
        if "colors" not in data or data.get("colors") is None:
            data["colors"] = []

        # Try to find the card by string ID first
        existing_card_obj_id = None
        try:
            existing_card_obj_id = ObjectId(card_id)
            existing_card = db.cards.find_one({"_id": existing_card_obj_id})
        except: # Invalid ObjectId format
            existing_card = db.cards.find_one({"_id": card_id}) # Try as string
            if existing_card:
                existing_card_obj_id = card_id

        if not existing_card:
            logging.error(f"Card not found for ID: {card_id} during update.")
            return jsonify({"error": "Card not found"}), 404

        update_data = {
            "name": data.get("name"),
            "manaCost": data.get("manaCost"),
            "type": data.get("type"),
            "rarity": data.get("rarity", "Common"),
            "text": data.get("text"),
            "power": data.get("power") if data.get("power") else None,
            "toughness": data.get("toughness") if data.get("toughness") else None,
            "loyalty": data.get("loyalty"),
            "colors": data.get("colors", []),
            "custom": data.get("custom", True),
            "archetypes": data.get("archetypes", []),
            "imageUrl": data.get("imageUrl", ""),
            "flavorText": data.get("flavorText", ""),
            "artist": data.get("artist", ""),
            "set": data.get("set", "Custom Cube 1"),
            "notes": data.get("notes", ""),
            "relatedTokens": data.get("relatedTokens", []),
            "relatedFace": data.get("relatedFace"),
        }

        # Nothing to do if every field already matches: don't write a history row.
        if all(existing_card.get(k) == v for k, v in update_data.items()):
            return jsonify({"warning": "No changes were made to the card", "card_id": card_id}), 200

        # Check for noHistory param in query string
        no_history = request.args.get('noHistory') == '1'

        # Store the current version in card_history before updating, unless noHistory is set
        if not no_history:
            history_version_data = existing_card.copy()
            if isinstance(history_version_data.get("_id"), ObjectId):
                history_version_data["_id"] = str(history_version_data["_id"])
            history_entry = {
                "card_id": str(existing_card["_id"]),
                "timestamp": datetime.utcnow(),
                "version_data": history_version_data
            }
            db.card_history.insert_one(history_entry)

        result = db.cards.update_one(
            {"_id": existing_card_obj_id},
            {"$set": update_data},
        )
        # Cached entries are keyed by id, old name and search params; drop them all.
        card_cache.clear()

        if result.modified_count == 0:
            return jsonify({"warning": "No changes were made to the card", "card_id": card_id}), 200

        updated_card = db.cards.find_one({"_id": existing_card_obj_id})
        if updated_card:
            updated_card["id"] = str(updated_card.pop("_id"))
            return jsonify(updated_card), 200
        else:
            logging.error(f"Card ID: {card_id} not found after update, despite modification count > 0.")
            return jsonify({"error": "Card not found after update"}), 404
    except Exception as e:
        logging.error(f"Error updating card ID {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500


# Comments API
@app.route("/api/comments/card/<card_id>", methods=["GET"])
def get_card_comments(card_id):
    """Get all comments for a specific card.

    Not cached: an indexed query is cheap, and a per-worker cache served
    stale comments after every add or delete.
    """
    try:
        comments = db.comments.find({"cardId": card_id}).sort("createdAt", -1)
        return jsonify([
            {
                "id": str(comment["_id"]),
                "cardId": comment["cardId"],
                "userId": comment.get("userId", "guest"),
                "username": comment.get("username", "Guest"),
                "content": comment["content"],
                "createdAt": comment.get("createdAt", datetime.utcnow().isoformat()) # Default if missing
            }
            for comment in comments
        ]), 200
    except Exception as e:
        logging.error(f"Error fetching comments for card ID {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/comments/card/<card_id>", methods=["POST"])
def add_authenticated_comment(card_id):
    """Add a new comment for a card (authenticated user)"""
    try:
        # Get the comment data from the request
        data = request.get_json()
        
        if not data or not data.get("content"):
            # logging.info(f"Attempted to add comment for card {card_id} with no content.")
            return jsonify({"error": "Comment content is required"}), 400
            
        # Verify authentication; the username comes from the database, not the token
        user, error = _user_from_request()
        if error:
            return error
        user_id = str(user["_id"])
        username = user["username"]

        # Create the comment
        new_comment = {
            "cardId": card_id,
            "userId": user_id,
            "username": username,
            "content": data["content"],
            "createdAt": datetime.utcnow().isoformat()
        }
        
        # Insert the comment into the database
        result = db.comments.insert_one(new_comment)
        
        # Return the created comment
        created_comment = {
            "id": str(result.inserted_id),
            "cardId": new_comment["cardId"],
            "userId": new_comment["userId"],
            "username": new_comment["username"],
            "content": new_comment["content"],
            "createdAt": new_comment["createdAt"]
        }
        
        # logging.info(f"Authenticated comment added to card {card_id} by user {username}.")
        return jsonify(created_comment), 201
    except Exception as e:
        logging.error(f"Error adding authenticated comment for card {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/comments/card/<card_id>/guest", methods=["POST"])
def add_guest_comment(card_id):
    """Add a new comment for a card (guest user)"""
    try:
        # Get the comment data from the request
        data = request.get_json()
        
        if not data or not data.get("content"):
            # logging.info(f"Attempted to add guest comment for card {card_id} with no content.")
            return jsonify({"error": "Comment content is required"}), 400
            
        # Validate guest username
        if not data.get("username"):
            # logging.info(f"Attempted to add guest comment for card {card_id} with no username.")
            return jsonify({"error": "Guest username is required"}), 400
            
        # Create the comment
        new_comment = {
            "cardId": card_id,
            "userId": "guest", # Specific ID for guest
            "username": data["username"],
            "content": data["content"],
            "createdAt": datetime.utcnow().isoformat()
        }
        
        # Insert the comment into the database
        result = db.comments.insert_one(new_comment)
        
        # Return the created comment
        created_comment = {
            "id": str(result.inserted_id),
            "cardId": new_comment["cardId"],
            "userId": new_comment["userId"],
            "username": new_comment["username"],
            "content": new_comment["content"],
            "createdAt": new_comment["createdAt"]
        }
        
        # logging.info(f"Guest comment added to card {card_id} by {new_comment['username']}.")
        return jsonify(created_comment), 201
    except Exception as e:
        logging.error(f"Error adding guest comment for card {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/comments/<comment_id>", methods=["DELETE"])
def delete_comment(comment_id):
    """Delete a comment (only for comment owner or admin)"""
    try:
        # Verify authentication; admin rights come from the database, not the token
        user, error = _user_from_request()
        if error:
            return error
        user_id = str(user["_id"])
        is_admin = user.get("is_admin", False)

        # Find the comment
        comment_obj_id = None
        try:
            comment_obj_id = ObjectId(comment_id)
            comment = db.comments.find_one({"_id": comment_obj_id})
        except Exception as e:
            logging.error(f"Error converting comment ID {comment_id} to ObjectId: {str(e)}")
            return jsonify({"error": "Invalid comment ID format"}), 400
            
        if not comment:
            return jsonify({"error": "Comment not found"}), 404
            
        # Check if user is the comment owner or an admin
        if comment.get("userId") != user_id and not is_admin:
            return jsonify({"error": "You are not authorized to delete this comment"}), 403
            
        # Delete the comment
        result = db.comments.delete_one({"_id": comment_obj_id})
        
        if result.deleted_count == 0:
            # This case should be rare if find_one succeeded unless a race condition.
            return jsonify({"error": "Failed to delete comment"}), 500
            
        return jsonify({"message": "Comment deleted successfully"}), 200
    except Exception as e:
        logging.error(f"Error deleting comment {comment_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

# Card History API
@app.route("/api/cards/<card_id>/history", methods=["GET"])
def get_card_history(card_id):
    """Get the history of a card's iterations.

    Not cached: a per-worker cache kept showing deleted or missing entries
    after every history write.
    """
    try:
        # Get pagination parameters
        page = int(request.args.get('page', 1))
        limit = int(request.args.get('limit', 10))
        skip = (page - 1) * limit
        
        # Query the card_history collection - card_id in history is stored as string
        history_entries = list(db.card_history.find(
            {"card_id": card_id} # Assuming card_id param is string, and history stores it as string
        ).sort("timestamp", -1).skip(skip).limit(limit))
        
        # Count total entries for pagination
        total_entries = db.card_history.count_documents({"card_id": card_id})
        
        # Format the response
        formatted_entries = []
        for entry in history_entries:
            # Convert ObjectId of the history entry itself to string
            entry["_id"] = str(entry["_id"])
            # Format timestamp
            if isinstance(entry.get("timestamp"), datetime):
                entry["timestamp"] = entry["timestamp"].isoformat()
            formatted_entries.append(entry)
        
        return jsonify({
            "history": formatted_entries,
            "total": total_entries,
            "page": page,
            "limit": limit
        })
    except Exception as e:
        logging.error(f"Error fetching history for card ID {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/cards/<card_id>/history", methods=["POST"])
@admin_required
def add_card_history(card_id):
    logging.info(f"Adding history entry for card ID: {card_id}")
    """Manually add a history entry for a card (admin only)"""
    try:
        # Verify the card exists
        card = None
        card_obj_id_to_find = None
        try:
            # Try as ObjectId first
            card_obj_id_to_find = ObjectId(card_id)
            card = db.cards.find_one({"_id": card_obj_id_to_find})
        except Exception as e:
            logging.error(f"Error converting card ID {card_id} to ObjectId: {str(e)}")
             # Try as string ID if ObjectId conversion failed
            card = db.cards.find_one({"_id": card_id})
            if card:
                card_obj_id_to_find = card_id # card_id is already the string _id

        if not card:
            logging.error(f"Card not found for ID: {card_id} when trying to add manual history.")
            return jsonify({"error": "Card not found"}), 404
        
        # Use the string version of the card's actual _id for history's card_id field
        actual_card_id_str = str(card["_id"])

        # Check if custom card data is provided in the request body
        if request.json and request.json.get("custom_card_data"):
            # Use the provided custom card data
            version_data = request.json.get("custom_card_data")
            # Ensure the ID in version_data matches the card's actual ID (as string)
            version_data["_id"] = actual_card_id_str 
            # 'id' field is often used for frontend, so add it too if not present or make it consistent
            version_data["id"] = actual_card_id_str 
        else:
            # Get the current card data to use as version data
            version_data = card.copy()
            # Convert ObjectId to string if it's an ObjectId, otherwise it's already a string
            if isinstance(version_data.get("_id"), ObjectId):
                version_data["_id"] = str(version_data["_id"])
            # Add 'id' field if it's not present
            if "id" not in version_data:
                 version_data["id"] = str(version_data["_id"])

        
        # Create history entry
        history_entry = {
            "card_id": actual_card_id_str, # Store the string ID of the card
            "timestamp": datetime.utcnow(),
            "version_data": version_data,
            "note": request.json.get("note", "Manual history entry") if request.json else "Manual history entry",
            "manual_entry": True
        }
        
        # Insert into card_history collection
        result = db.card_history.insert_one(history_entry)
        
        # Return success response
        logging.info(f"Manual history entry added successfully for card ID: {actual_card_id_str}")
        return jsonify({
            "message": "History entry added successfully",
            "entry_id": str(result.inserted_id)
        }), 201
    except Exception as e:
        logging.error(f"Error manually adding history for card ID {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/cards/<card_id>/history/<history_entry_id>", methods=["DELETE"])
@admin_required
def delete_card_history_entry(card_id, history_entry_id):
    """Delete a specific history entry for a card (admin only)"""
    try:
        # Verify the card exists
        card = None
        try:
            # Try as ObjectId first
            card_obj_id_to_find = ObjectId(card_id)
            card = db.cards.find_one({"_id": card_obj_id_to_find})
        except Exception as e:
            logging.error(f"Error converting card ID {card_id} to ObjectId: {str(e)}")
            # Try as string ID if ObjectId conversion failed
            card = db.cards.find_one({"_id": card_id})

        if not card:
            logging.error(f"Card not found for ID: {card_id} when trying to delete history entry.")
            return jsonify({"error": "Card not found"}), 404

        # Convert history_entry_id to ObjectId for query
        try:
            history_obj_id = ObjectId(history_entry_id)
            logging.info(f"Attempting to delete history entry with _id: {history_obj_id} for card {card_id}")
        except Exception as e:
            logging.error(f"Error converting history entry ID {history_entry_id} to ObjectId: {str(e)}")
            return jsonify({"error": "Invalid history entry ID"}), 400

        # Log the query being used
        card_id_for_query = str(card["_id"])
        logging.info(f"Delete query: _id={history_obj_id}, card_id={card_id_for_query}")
        
        # Count how many entries exist before deletion
        count_before = db.card_history.count_documents({"card_id": card_id_for_query})
        logging.info(f"History entries for card {card_id} before deletion: {count_before}")
        
        # Find and delete the history entry
        result = db.card_history.delete_one({
            "_id": history_obj_id,
            "card_id": card_id_for_query  # Ensure it belongs to the correct card
        })
        
        # Count how many entries exist after deletion
        count_after = db.card_history.count_documents({"card_id": card_id_for_query})
        logging.info(f"History entries for card {card_id} after deletion: {count_after}, deleted: {result.deleted_count}")

        if result.deleted_count == 0:
            logging.warning(f"History entry {history_entry_id} not found for card {card_id}")
            return jsonify({"error": "History entry not found"}), 404

        logging.info(f"History entry {history_entry_id} deleted successfully for card {card_id}")
        return jsonify({
            "message": "History entry deleted successfully",
            "deleted_entry_id": history_entry_id
        }), 200

    except Exception as e:
        logging.error(f"Error deleting history entry {history_entry_id} for card ID {card_id}: {str(e)}")
        return jsonify({"error": str(e)}), 500

# Deck Builder Utility Functions
def build_deck(card_pool, draft_id=None, bot_id=None):
    """
    Convert a 45-card pool into a playable 40-card deck.
    Returns: {
        'bot_id': str,
        'lands': List[Card],
        'non_lands': List[Card], 
        'full_deck': List[Card]
    }
    """
    if len(card_pool) != 45:
        raise ValueError(f"Expected 45 cards in pool, got {len(card_pool)}")

    # Separate lands and non-lands
    lands = [card for card in card_pool if is_land(card)]
    non_lands = [card for card in card_pool if not is_land(card)]

    # Determine primary colors from non-land cards
    color_counts = {}
    for card in non_lands:
        for color in card.get('colors', []):
            color_counts[color] = color_counts.get(color, 0) + 1
    
    # Get top 2 colors, or single color if mono-color
    sorted_colors = sorted(color_counts.items(), key=lambda x: x[1], reverse=True)
    primary_colors = [color for color, count in sorted_colors[:2] if count > 0]
    
    # If no clear colors, default to most common
    if not primary_colors and sorted_colors:
        primary_colors = [sorted_colors[0][0]]
    
    # Only play the drafted lands that help cast the bot's colors
    non_basic_lands = [
        card for card in lands
        if not is_basic_land(card) and land_colors(card) and land_fits(card, primary_colors)
    ]

    # A colorless land makes casting spells harder, so play one only when
    # at least two other lands already help with the bot's colors
    colorless_lands = [card for card in lands if not land_colors(card)]
    if len(non_basic_lands) >= 2:
        non_basic_lands += colorless_lands[:1]
    
    # Select 22-24 non-land cards (prefer cards in primary colors)
    selected_non_lands = select_deck_spells(non_lands, primary_colors, non_basic_lands)
    
    # Calculate lands needed (aim for 40 total cards)
    lands_needed = 40 - len(selected_non_lands)
    
    # Generate basic lands based on color requirements
    basic_lands = generate_basic_lands(selected_non_lands, primary_colors, lands_needed - len(non_basic_lands))
    
    # Combine all lands
    deck_lands = non_basic_lands + basic_lands
    
    # Return structured deck
    full_deck = selected_non_lands + deck_lands
    
    # Calculate sideboard (cards not in the main deck)
    sideboard = [card for card in card_pool if card not in full_deck]
    
    return {
        'bot_id': str(bot_id) if bot_id else 'unknown',
        'lands': deck_lands,
        'non_lands': selected_non_lands,
        'full_deck': full_deck,
        'sideboard': sideboard,
        'colors': primary_colors
    }

def is_land(card):
    """Check if a card is a land"""
    type_line = card.get('type', '').lower()
    return 'land' in type_line

def is_basic_land(card):
    """Check if a card is a basic land"""
    name = card.get('name', '').lower()
    basic_names = ['plains', 'island', 'swamp', 'mountain', 'forest']
    return name in basic_names

def land_colors(land):
    """The colors of mana a land can make or fetch, like ['W', 'U']"""
    text = land.get('text') or ''
    if re.search(r'any (one )?(color|type)|basic land card', text):
        return ['W', 'U', 'B', 'R', 'G']

    made = ' '.join(re.findall(r'[Aa]dd ([^.]*)', text))
    fetched = ' '.join(re.findall(r'[Ss]earch your library for ([^.]*?) card', text))
    land_types = f"{land.get('type', '')} {fetched}"
    basics = {'W': 'Plains', 'U': 'Island', 'B': 'Swamp', 'R': 'Mountain', 'G': 'Forest'}
    return [
        color for color, basic in basics.items()
        if f'{{{color}}}' in made or re.search(rf'\b{basic}\b', land_types)
    ]

def land_fits(land, primary_colors):
    """Should a bot with these colors play this land? True or False"""
    count = 0
    for color in land_colors(land):
        if color in primary_colors:
            count = count+1
    if count == len(primary_colors):
        return True
    return False

def select_deck_spells(non_lands, primary_colors, non_basic_lands):
    """Select 22-24 non-land cards for the deck"""
    target_spells = min(24, max(22, 40 - 16 - len(non_basic_lands)))
    
    # Score cards based on color matching and power level
    scored_cards = []
    for card in non_lands:
        score = calculate_card_score(card, primary_colors)
        scored_cards.append((card, score))
    
    # Sort by score and select top cards
    scored_cards.sort(key=lambda x: x[1], reverse=True)
    selected = [card for card, score in scored_cards[:target_spells]]
    
    return selected

def calculate_card_score(card, primary_colors):
    """Calculate a score for how good a card is for the deck"""
    score = 0
    card_colors = card.get('colors', [])
    
    # Base score from power level (placeholder - could be enhanced)
    score += 50
    
    # Color matching bonus
    if not card_colors:  # Colorless cards
        score += 10
    else:
        matching_colors = len(set(card_colors) & set(primary_colors))
        off_colors = len(set(card_colors) - set(primary_colors))
        
        score += matching_colors * 30  # Bonus for on-color
        score -= off_colors * 20       # Penalty for off-color
    
    # CMC curve considerations (prefer 2-4 mana cards)
    cmc = card.get('cmc', 0)
    if 2 <= cmc <= 4:
        score += 10
    elif cmc == 1 or cmc == 5:
        score += 5
    elif cmc >= 6:
        score -= 5
    
    return score

def generate_basic_lands(non_lands, primary_colors, basic_lands_needed):
    """Generate appropriate basic lands for the deck"""
    if basic_lands_needed <= 0:
        return []
    
    if not primary_colors:
        # Default to Plains if no colors
        primary_colors = ['W']
    
    # Calculate color requirements from selected spells
    color_requirements = {}
    for card in non_lands:
        for color in card.get('colors', []):
            color_requirements[color] = color_requirements.get(color, 0) + 1
    
    # Distribute basic lands proportionally
    total_requirements = sum(color_requirements.values()) or 1
    basic_lands = []
    
    for color in primary_colors:
        if color in color_requirements:
            proportion = color_requirements[color] / total_requirements
            lands_for_color = max(1, int(basic_lands_needed * proportion))
            
            # Create basic land cards
            land_name = get_basic_land_name(color)
            for _ in range(min(lands_for_color, basic_lands_needed - len(basic_lands))):
                basic_land = create_basic_land_card(land_name, color)
                basic_lands.append(basic_land)
    
    # Fill remaining slots with the primary color
    while len(basic_lands) < basic_lands_needed and primary_colors:
        main_color = primary_colors[0]
        land_name = get_basic_land_name(main_color)
        basic_land = create_basic_land_card(land_name, main_color)
        basic_lands.append(basic_land)
    
    return basic_lands

def get_basic_land_name(color):
    """Get the basic land name for a color"""
    land_names = {
        'W': 'Plains',
        'U': 'Island', 
        'B': 'Swamp',
        'R': 'Mountain',
        'G': 'Forest'
    }
    return land_names.get(color, 'Plains')

def create_basic_land_card(name, color):
    """Create a basic land card object"""
    # High-quality Scryfall images for basic lands - using well-known stable URLs
    scryfall_basic_land_images = {
        'Plains': 'https://cards.scryfall.io/large/front/9/d/9dd2d666-7c6b-48ce-93dc-c004ebdd1fe9.jpg?1748706876',
        'Island': 'https://cards.scryfall.io/large/front/b/9/b92ec9f6-a56d-40c6-aee2-7d5e1524c985.jpg?1749278110',
        'Swamp': 'https://cards.scryfall.io/large/front/1/1/1176ebbf-4130-4e4e-ad49-65101a7357b4.jpg?1748707608',
        'Mountain': 'https://cards.scryfall.io/large/front/a/1/a18ef64b-a9de-4548-b4d5-168758442db7.jpg?1748706910',
        'Forest': 'https://cards.scryfall.io/large/front/2/0/2036f825-ef57-4a40-b45f-0668d9c8ec6a.jpg?1748707608'
    }
    
    image_url = scryfall_basic_land_images.get(name, scryfall_basic_land_images['Plains'])
    logging.info(f"Creating basic land {name} with imageUrl: {image_url}")
    
    return {
        'id': f"basic_{name.lower()}_{random.randint(1000, 9999)}",
        'name': name,
        'type': f'Basic Land — {name}',
        'colors': [],
        'cmc': 0,
        'imageUrl': image_url,
        'isBasicLand': True
    }

# Show Decks API Endpoint
@app.route("/api/show-decks", methods=["POST"])
def show_decks():
    """
    Build and return 40-card decks for all bots from their 45-card pools.
    Expects: {
        'draft_id': str,
        'bots': [{'id': int, 'name': str, 'picks': [Card]}]
    }
    """
    try:
        data = request.get_json()
        if not data:
            return jsonify({"error": "No data provided"}), 400
        
        draft_id = data.get('draft_id', 'unknown')
        bots = data.get('bots', [])
        
        if not bots:
            return jsonify({"error": "No bots provided"}), 400
        
        constructed_decks = []
        
        for bot in bots:
            bot_id = bot.get('id')
            bot_name = bot.get('name', f'Bot {bot_id}')
            picks = bot.get('picks', [])
            
            try:
                # Build deck for this bot
                deck = build_deck(picks, draft_id, bot_id)
                deck['bot_name'] = bot_name
                constructed_decks.append(deck)
                
                logging.info(f"Built deck for {bot_name}: {len(deck['full_deck'])} cards")
                
            except Exception as e:
                logging.error(f"Error building deck for bot {bot_name}: {str(e)}")
                # Return error deck for this bot
                constructed_decks.append({
                    'bot_id': str(bot_id),
                    'bot_name': bot_name,
                    'error': str(e),
                    'lands': [],
                    'non_lands': picks[:24] if len(picks) >= 24 else picks,
                    'full_deck': picks[:40] if len(picks) >= 40 else picks,
                    'colors': []
                })
        
        return jsonify({
            'draft_id': draft_id,
            'decks': constructed_decks
        }), 200
        
    except Exception as e:
        logging.error(f"Error in show_decks endpoint: {str(e)}")
        return jsonify({"error": str(e)}), 500

# Health check endpoint
@app.route('/health', methods=['GET'])
def health():
    return jsonify({"status": "healthy"}), 200

# Prompt shared by the card-image analyzers (ChatGPT and Gemini).
CARD_IMAGE_EXTRACTION_PROMPT = (
    "You are an expert at extracting Magic: The Gathering card data from images. "
    "Given the following card image, extract all relevant card information and return it as a JSON object with fields: "
    "name, manaCost, type, rarity, text, power, toughness, loyalty, colors, flavorText, artist, set, imageUrl, archetypes. "
    "For colors, use the standard Magic: The Gathering color codes: W (White), U (Blue), B (Black), R (Red), G (Green). "
    "Return colors as an array of these single-letter codes (e.g., ['W', 'U'] for Azorius). "
    "For archetypes, try to match the card to one of these cube archetypes based on the card's abilities and colors: "
    "WU Storm, UB Cipher, BR Token Collection, RG Control, GW Vehicles, WB ETB/Death Value, BG Artifacts, UR Enchantments, RW Self-Mill, GU Prowess. "
    "Return archetypes as an array of matching archetype names. "
    "Set imageUrl to an empty string (it will be filled later). "
    "set 'set' to 'Set 6', always. "
    "Try to figure out if the card is custom or not. The field name is 'custom' and should be set to true or false. "
    "If a field is not present, use an empty string or null."
)
CARD_IMAGE_MAX_BYTES = 10 * 1024 * 1024
# Image formats OpenAI's vision input accepts.
OPENAI_IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}


def _parse_card_json(text):
    """Pull the card JSON object out of a model reply.

    Returns the parsed object, the raw text if it holds no valid JSON object,
    or None for an empty reply."""
    match = re.search(r"\{[\s\S]*\}", text or "")
    if match:
        try:
            return json.loads(match.group(0))
        except ValueError:
            pass
    return text or None


@app.route("/api/chatgpt-analyze-card", methods=["POST"])
@admin_required
def chatgpt_analyze_card():
    """Extract card JSON from an uploaded card image with ChatGPT (admin only).

    Used by the "Analyze Card Image" box on the add-card page.
    """
    image_file = request.files.get("image")
    if not image_file:
        return jsonify({"error": "No image file provided"}), 400
    image_bytes = image_file.read(CARD_IMAGE_MAX_BYTES + 1)
    if len(image_bytes) > CARD_IMAGE_MAX_BYTES:
        return jsonify({"error": "Image is larger than 10 MB"}), 413
    # Trust the file's bytes, not its name or declared type.
    mime_type = _sniff_image_type(image_bytes[:16])
    if mime_type not in OPENAI_IMAGE_TYPES:
        return jsonify({"error": "Upload a PNG, JPEG, WebP or GIF image"}), 400

    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        return jsonify({"error": "OpenAI API key not configured"}), 500

    image_data_url = f"data:{mime_type};base64,{base64.b64encode(image_bytes).decode('ascii')}"
    try:
        response = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            json={
                "model": "gpt-4o-mini",
                "messages": [{
                    "role": "user",
                    "content": [
                        {"type": "text", "text": CARD_IMAGE_EXTRACTION_PROMPT},
                        {"type": "image_url", "image_url": {"url": image_data_url}},
                    ],
                }],
                "response_format": {"type": "json_object"},
                "max_tokens": 1500,
            },
            timeout=AI_REQUEST_TIMEOUT,
        )
        response.raise_for_status()
        result = response.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        _log_ai_error("OpenAI", e)
        return jsonify({"error": AI_ERROR_MESSAGE}), 502

    choices = result.get("choices") or []
    reply = (choices[0].get("message") or {}).get("content") if choices else None
    card_json = _parse_card_json(reply)
    if card_json is None:
        return jsonify({"error": "Could not read card details from the AI response."}), 502
    return jsonify(card_json)


@app.route("/api/gemini-analyze-card", methods=["POST"])
@admin_required
def gemini_analyze_card():
    """Analyze a card image using Gemini AI and return generated card JSON (admin only)."""
    try:
        if 'image' not in request.files:
            return jsonify({"error": "No image file provided"}), 400
        image_file = request.files['image']
        image_bytes = image_file.read()

        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            return jsonify({"error": "Gemini API key not configured"}), 500

        # Gemini multimodal endpoint (v1beta). Key in a header, never the URL.
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent"
        headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}

        # Encode image as base64
        image_b64 = base64.b64encode(image_bytes).decode('utf-8')

        payload = {
            "contents": [
                {
                    "parts": [
                        {"text": CARD_IMAGE_EXTRACTION_PROMPT},
                        {
                            "inline_data": {
                                "mime_type": image_file.mimetype,
                                "data": image_b64
                            }
                        }
                    ]
                }
            ]
        }

        response = requests.post(url, headers=headers, json=payload, timeout=AI_REQUEST_TIMEOUT)
        response.raise_for_status()
        data = response.json()

        # Extract the JSON from Gemini's response (assume it's in the text)
        card_json = None
        if data.get("candidates") and len(data["candidates"]) > 0:
            candidate = data["candidates"][0]
            if candidate.get("content") and candidate["content"].get("parts") and len(candidate["content"]["parts"]) > 0:
                card_json = _parse_card_json(candidate["content"]["parts"][0].get("text", ""))
        if card_json is None:
            return jsonify({"error": "Could not extract card JSON from Gemini response."}), 500
        return jsonify(card_json)
    except Exception as e:
        _log_ai_error("Gemini", e)
        return jsonify({"error": AI_ERROR_MESSAGE}), 502

if __name__ == "__main__":
    # Create database indexes for better performance
    create_indexes()
    
    # Consider using Gunicorn or another WSGI server for production
    app.run(debug=True, host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
