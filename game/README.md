# Playing the cube online

The rules engine, the bots and the game server behind the site's **Play** page.

## Run it on your own computer

1. In `game/`: `npm install`, then `npm start`. The game server listens on port 4400. Needs Node 22.18 or newer.
2. In the site's folder: `npm run dev`, then open `/play`.
3. For cards that ask ChatGPT, have a local model running with an OpenAI-style API at `http://localhost:8080/v1`. Without one, those cards get a simple fallback.

Card pictures are shrunk the first time they are needed and kept in `data/images`. To prepare all of them at once (one download of about 4.5 GB): `npm run images`.

## Settings (environment variables)

| Name | Default | What it does |
|---|---|---|
| `PORT` | `4400` | Port of the game server |
| `ALLOW_ORIGIN` | every site | Sites that may connect, separated by commas |
| `MODEL_URL`, `MODEL_NAME`, `MODEL_KEY` | `http://localhost:8080/v1`, `nano`, none | The model that writes cards |
| `MODEL_TIMEOUT` | see `server/model.ts` | How long to wait for it |
| `BOT_THREADS` | up to 6 | Threads for thinking bots |
| `IMAGE_JOBS` | `6` | Pictures prepared at the same time |
| `NEXT_PUBLIC_GAME_URL` | port 4400 on `localhost`, `/game` elsewhere | Set for the **site**, when it is built: where players reach the game server |

## On the public site

The site's Heroku app runs everything: `start.mjs` in the site's folder serves the pages, and live matches under `/game` on the same address. Pushing to Heroku deploys both.

- On Heroku one thread thinks for the bots and two pictures are prepared at a time, to fit in 512 MB. `BOT_THREADS` and `IMAGE_JOBS` change that.
- A restart ends the matches in progress. Heroku restarts an app about once a day and with every deploy.
- Heroku can't reach a model on your own computer, so cards that ask ChatGPT use their simple fallback there. To change that, give the model a secure public address and set `MODEL_URL` and `MODEL_KEY`.

To run the game server on another machine instead, start it there with `ALLOW_ORIGIN` set to the site's address, give it a `wss://` address, and build the site with `NEXT_PUBLIC_GAME_URL` set to that address.

## After changing the cube

`npm run cards` exports the current cards, `node scripts/art.ts` picks pictures for basic lands and plain tokens (the cube's own first, then Scryfall's), and `node scripts/coverage.ts --list` shows any line the engine can't read. Lines it can't read are written by hand in `cards/`.

## Checks

| Command | What it does |
|---|---|
| `npm test` | All tests |
| `node scripts/fuzz.ts 952 0 each` | Random games, looking for crashes and freezes |
| `node scripts/audit.ts "Card name"` | How the engine understood a card |
| `node scripts/match.ts hand+ random 40` | One bot against another |
| `node scripts/fit.ts 9 20` | Train the bot's judgement: 9 minutes of "what if" playouts on 20 threads. Test the result with `match.ts` before using it as `bot/trained/best.json` |
