// Gets answers for the "ask ChatGPT" cards from a model running on this computer (any server that speaks
// the OpenAI chat format, such as llama.cpp). Replies the engine can't play are sent back with the reason.
import { check, type AskKind } from '../cards/ask.ts';

export interface Ask { kind: AskKind; question: string; n?: number; cost?: string }
export interface ModelOptions { url?: string; model?: string; key?: string; tries?: number; think?: number; timeout?: number; log?: (line: string) => void }

const text = { type: 'string', maxLength: 300 };
const object = (properties: Record<string, any>, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const schema = (a: Ask) => ({
  effect: () => object({ text }), ability: () => object({ text }), companion: () => object({ text }),
  charm: () => object({ options: { type: 'array', items: text, minItems: a.n ?? 3, maxItems: a.n ?? 3 } }),
  pact: () => object({ price: { type: 'string', pattern: '^(\\{[0-9WUBRG]\\}){1,5}$' }, effect: text }),
  card: () => object({ name: { type: 'string', maxLength: 40 }, type: { type: 'string', maxLength: 60 }, text: { type: 'string', maxLength: 400 }, power: { type: 'string', pattern: '^[0-9]{0,2}$' }, toughness: { type: 'string', pattern: '^[0-9]{0,2}$' } }),
}[a.kind]());

const EFFECTS = `Destroy target creature. | Exile target nonland permanent. | Draw three cards. | Target opponent discards two cards. | Create two 3/3 green Beast creature tokens. | Target creature gets +4/+4 until end of turn. | Target creature gains flying until end of turn. | It deals 5 damage to any target. | Return target creature card from your graveyard to the battlefield. | Return target permanent to its owner's hand. | Each opponent loses 4 life. | You gain 6 life. | Put three +1/+1 counters on target creature. | Counter target spell. | Create a Treasure token. | Tap all creatures your opponents control. | Scry 2. | Mill four cards.`;
const ABILITIES = `Creatures you control get +1/+1. | Creatures you control have vigilance. | At the beginning of your upkeep, draw a card. | Whenever you cast a creature spell, you gain 2 life. | Whenever a creature you control dies, each opponent loses 1 life. | At the beginning of your end step, create a 1/1 white Soldier creature token. | {2}: Scry 1. | Whenever a land you control enters, put a +1/+1 counter on target creature you control.`;
const HELP: Record<AskKind, string> = {
  effect: `Write one effect that happens right now. Wordings that work: ${EFFECTS}`,
  charm: `Write the effects, all different. Each is exactly ONE short sentence with one thing happening, like a mode of a charm. Wordings that work: ${EFFECTS}`,
  pact: `"price" is a mana cost like {3}{B}{B}. "effect" is one strong effect. Wordings that work: ${EFFECTS}`,
  ability: `Write exactly one ability of a permanent: a triggered, activated or static ability, not a one-time effect. Wordings that work: ${ABILITIES}`,
  card: `"type" is a type line such as "Creature — Elf Druid", "Instant", "Sorcery", "Artifact" or "Enchantment". Leave power and toughness empty unless it is a creature. Make the strength fit the mana cost. "text" is the rules text, one ability per line, with no flavor text. Keywords such as Flying, Trample, Haste, Lifelink, Deathtouch and Vigilance work. Effects that work: ${EFFECTS} Abilities that work: ${ABILITIES}`,
  companion: `The condition must be one sentence in one of these forms: "Each nonland card in your starting deck has mana value 3 or less." | "Each creature card in your starting deck has mana value 3 or greater." | "Each nonland card in your starting deck has an odd mana value." | "Each creature card in your starting deck is red or green." | "Each nonland card in your starting deck is custom."`,
};

/** One usable answer, or null so that the game falls back to a stock one. */
export async function askModel(ask: Ask, o: ModelOptions = {}): Promise<any | null> {
  const url = o.url ?? process.env.MODEL_URL ?? 'http://localhost:8080/v1', key = o.key ?? process.env.MODEL_KEY;
  const messages = [
    { role: 'system', content: `You design Magic: The Gathering cards for a computer game. A strict program reads your rules text, so copy the style of the example wordings closely, but be creative with what happens. Use official Magic templating. Never use flavor text, ability words, reminder text or words the examples don't explain. ${HELP[ask.kind]} Answer with JSON only.` },
    { role: 'user', content: ask.question },
  ];
  const end = Date.now() + (o.timeout ?? Number(process.env.MODEL_TIMEOUT ?? 45_000));
  for (let i = 0; i < (o.tries ?? 3) && Date.now() < end; i++) {
    try {
      const r: any = await fetch(`${url}/chat/completions`, {
        method: 'POST', signal: AbortSignal.timeout(Math.max(1, end - Date.now())),
        headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
        body: JSON.stringify({ model: o.model ?? process.env.MODEL_NAME ?? 'nano', messages, temperature: 0.9, max_tokens: 900, reasoning_effort: 'low', thinking_budget_tokens: o.think ?? 120, reasoning_budget_tokens: o.think ?? 120, chat_template_kwargs: { reasoning_effort: 'low' }, response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: schema(ask) } } }),
      });
      if (!r.ok) { o.log?.(`model error ${r.status}: ${(await r.text()).slice(0, 200)}`); return null; }
      const said = String((await r.json()).choices?.[0]?.message?.content ?? '');
      let got: any = null;
      try { got = JSON.parse(said.slice(said.indexOf('{'), said.lastIndexOf('}') + 1)); } catch { /* reported below */ }
      const wrong = check(ask.kind, got, ask);
      if (!wrong) return got;
      o.log?.(`try ${i + 1}: ${wrong}`);
      messages.push({ role: 'assistant', content: said }, { role: 'user', content: `The program can't use that: ${wrong}. Use simpler wording, closer to the examples, and answer with the whole JSON again.` });
    } catch (e) { o.log?.(`model: ${(e as Error).message}`); return null; }
  }
  return null;
}
