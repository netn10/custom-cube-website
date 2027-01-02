// A small neural network that guesses who is winning. Cards get learned numbers of their own, so it can
// find out that one four-mana card is better than another. Plain arrays, so it runs anywhere Node does.
import { readFileSync, writeFileSync } from 'node:fs';
import type { Game } from '../engine/game.ts';
import { BAGS, cardIndex, DENSE, encode, TABLE, type Encoded } from './features.ts';

export const D = 10, H1 = 64, H2 = 32, TABLES = 3, IN = DENSE + BAGS * D;
export interface Sample { x: Encoded; y: number; w?: number }

export class Net {
  cards: number;
  emb: Float32Array; w1: Float32Array; b1: Float32Array; w2: Float32Array; b2: Float32Array; w3: Float32Array; b3: Float32Array;
  constructor(cards = cardIndex().size, rnd: () => number = Math.random) {
    this.cards = cards;
    const init = (n: number, s: number) => Float32Array.from({ length: n }, () => (rnd() + rnd() + rnd() - 1.5) * s);
    this.emb = init(TABLES * cards * D, 0.02);
    this.w1 = init(IN * H1, 1.4 / Math.sqrt(IN)); this.b1 = new Float32Array(H1);
    this.w2 = init(H1 * H2, 1.4 / Math.sqrt(H1)); this.b2 = new Float32Array(H2);
    this.w3 = init(H2, 0.01); this.b3 = new Float32Array(1);
  }
  get parts() { return { emb: this.emb, w1: this.w1, b1: this.b1, w2: this.w2, b2: this.b2, w3: this.w3, b3: this.b3 }; }

  private x = new Float32Array(IN); private h1 = new Float32Array(H1); private h2 = new Float32Array(H2);
  /** Chance to win, from 0 to 1. */
  forward(e: Encoded, scale = 1): number {
    const { x, h1, h2 } = this;
    x.set(e.dense);
    x.fill(0, DENSE);
    for (let b = 0; b < BAGS; b++) { const at = DENSE + b * D, t = TABLE[b] * this.cards; for (const c of e.bags[b]) { const k = (t + c) * D; for (let i = 0; i < D; i++) x[at + i] += this.emb[k + i] * scale; } }
    for (let j = 0; j < H1; j++) { let v = this.b1[j]; const r = j * IN; for (let i = 0; i < IN; i++) v += this.w1[r + i] * x[i]; h1[j] = v > 0 ? v : v * 0.01; }
    for (let j = 0; j < H2; j++) { let v = this.b2[j]; const r = j * H1; for (let i = 0; i < H1; i++) v += this.w2[r + i] * h1[i]; h2[j] = v > 0 ? v : v * 0.01; }
    let z = this.b3[0] + e.prior; for (let i = 0; i < H2; i++) z += this.w3[i] * h2[i];
    return 1 / (1 + Math.exp(-z));
  }
  value = (g: Game, p: number): number => this.forward(encode(g, p));

  /** Learn from positions whose result is known. Returns the average error on the samples. */
  train(data: Sample[], o: { epochs: number; lr?: number; batch?: number; decay?: number; embDecay?: number; embRate?: number; drop?: number; held?: Sample[]; rnd?: () => number; each?: (epoch: number, loss: number, held: number) => void }) {
    const { epochs, lr = 1e-3, batch = 128, decay = 0.1, embDecay = 1, embRate = 0.3, drop = 0.5, rnd = Math.random } = o;
    let best = Infinity, kept: Record<string, Float32Array> | undefined;
    const look = () => { const l = o.held?.length ? this.test(o.held).loss : 0; if (o.held?.length && l < best) { best = l; kept = Object.fromEntries(Object.entries(this.parts).map(([k, a]) => [k, a.slice()])); } return l; };
    look();
    const P = this.parts, names = Object.keys(P) as (keyof typeof P)[];
    const grad: any = {}, m: any = {}, v: any = {};
    for (const n of names) { grad[n] = new Float32Array(P[n].length); m[n] = new Float32Array(P[n].length); v[n] = new Float32Array(P[n].length); }
    const order = data.map((_, i) => i), g1 = new Float32Array(H1), g2 = new Float32Array(H2), gx = new Float32Array(IN);
    let step = 0;
    for (let ep = 0; ep < epochs; ep++) {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      let loss = 0;
      const total = Math.ceil(order.length / batch) * epochs;
      for (let at = 0; at < order.length; at += batch) {
        const n = Math.min(batch, order.length - at), rows = new Set<number>();
        for (let q = 0; q < n; q++) {
          const s0 = data[order[at + q]], s = drop ? { ...s0, x: { ...s0.x, bags: s0.x.bags.map(b => b.filter(() => rnd() >= drop)) } } : s0, y = this.forward(s.x, 1 / (1 - drop)), d = (y - s.y) * (s.w ?? 1) / n;
          loss += -(s.y * Math.log(y + 1e-7) + (1 - s.y) * Math.log(1 - y + 1e-7));
          const { x, h1, h2 } = this;
          grad.b3[0] += d;
          for (let i = 0; i < H2; i++) { grad.w3[i] += d * h2[i]; g2[i] = d * this.w3[i] * (h2[i] > 0 ? 1 : 0.01); }
          g1.fill(0);
          for (let j = 0; j < H2; j++) { const e = g2[j]; grad.b2[j] += e; const r = j * H1; for (let i = 0; i < H1; i++) { grad.w2[r + i] += e * h1[i]; g1[i] += e * this.w2[r + i]; } }
          gx.fill(0);
          for (let j = 0; j < H1; j++) { const e = g1[j] * (h1[j] > 0 ? 1 : 0.01); grad.b1[j] += e; const r = j * IN; for (let i = 0; i < IN; i++) { grad.w1[r + i] += e * x[i]; gx[i] += e * this.w1[r + i]; } }
          for (let b = 0; b < BAGS; b++) { const from = DENSE + b * D, t = TABLE[b] * this.cards; for (const c of s.x.bags[b]) { const k = t + c; rows.add(k); for (let i = 0; i < D; i++) grad.emb[k * D + i] += gx[from + i] / (1 - drop); } }
        }
        step++;
        const rate = lr * Math.min(1, step / 200) * (1 - 0.9 * (step / total)), c1 = 1 - Math.pow(0.9, step), c2 = 1 - Math.pow(0.999, step);
        const adam = (w: Float32Array, G: Float32Array, M: Float32Array, V: Float32Array, a: number, b: number, dec: number, rate: number) => {
          for (let i = a; i < b; i++) { const gr = G[i]; M[i] = 0.9 * M[i] + 0.1 * gr; V[i] = 0.999 * V[i] + 0.001 * gr * gr; w[i] -= rate * ((M[i] / c1) / (Math.sqrt(V[i] / c2) + 1e-8) + dec * w[i]); G[i] = 0; }
        };
        for (const nme of names) if (nme !== 'emb') adam(P[nme], grad[nme], m[nme], v[nme], 0, P[nme].length, nme[0] === 'w' ? decay : 0, rate);
        for (const k of rows) adam(this.emb, grad.emb, m.emb, v.emb, k * D, k * D + D, embDecay, rate * embRate);
      }
      const l = look(); o.each?.(ep, loss / order.length, l);
    }
    if (kept) for (const [k, a] of Object.entries(kept)) (this.parts as any)[k].set(a); // the version that did best on games it has not seen
  }

  /** Average error and how often it picks the right winner. */
  test(data: Sample[]) { let loss = 0, right = 0; for (const s of data) { const y = this.forward(s.x); loss += -(s.y * Math.log(y + 1e-7) + (1 - s.y) * Math.log(1 - y + 1e-7)); if ((y > 0.5) === (s.y > 0.5)) right++; } return { loss: loss / data.length, right: right / data.length }; }

  save(file: string, note: any = {}) {
    const parts = Object.fromEntries(Object.entries(this.parts).map(([k, a]) => [k, Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')]));
    writeFileSync(file, JSON.stringify({ note, shape: [IN, H1, H2, D], cards: [...cardIndex().keys()], parts }));
  }
  /** Cards are matched by name, so a saved network still works after cards are added to the cube. */
  static load(file: string): Net {
    const j = JSON.parse(readFileSync(file, 'utf8')), net = new Net(), ix = cardIndex();
    if (j.shape.join() !== [IN, H1, H2, D].join()) throw new Error(`${file} was trained with a different layout`);
    const read = (k: string) => { const b = Buffer.from(j.parts[k], 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
    for (const k of ['w1', 'b1', 'w2', 'b2', 'w3', 'b3'] as const) net[k].set(read(k));
    const old = read('emb'), n = j.cards.length;
    net.emb.fill(0);
    (j.cards as string[]).forEach((name, i) => { const to = ix.get(name); if (to !== undefined) for (let t = 0; t < TABLES; t++) net.emb.set(old.subarray((t * n + i) * D, (t * n + i + 1) * D), (t * net.cards + to) * D); });
    return net;
  }
}
