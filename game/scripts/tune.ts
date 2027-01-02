// Tries different learning settings on the same saved games and reports the error on games not learned from.
// Usage: node scripts/tune.ts data.bin '{"lr":0.001}' '{"lr":0.0003}' ...
import { readFileSync } from 'node:fs';
import { deserialize } from 'node:v8';
import { isMainThread, Worker, workerData } from 'node:worker_threads';
import { load } from '../cards/load.ts';
import { Net, type Sample } from '../bot/net.ts';
load();
if (isMainThread) for (const o of process.argv.slice(3)) new Worker(new URL(import.meta.url), { workerData: { file: process.argv[2], o } });
else {
  const { fresh, held } = deserialize(readFileSync(workerData.file)) as { fresh: Sample[]; held: Sample[] }, o = JSON.parse(workerData.o), t0 = Date.now();
  const net = new Net(), zero = new Net(), base = zero.test(held), part = o.part ?? 1, seen: string[] = [];
  net.train(part < 1 ? fresh.filter((_, i) => (i * 7919) % 1000 < part * 1000) : fresh, { epochs: 4, held, ...o, each: (_e, a, b) => seen.push(`${a.toFixed(4)}/${b.toFixed(4)}`) });
  const t = net.test(held); if (o.save) net.save(o.save);
  console.log(`${workerData.o}\n   judge alone ${base.loss.toFixed(4)} ${(base.right * 100).toFixed(1)}%  ->  ${t.loss.toFixed(4)} ${(t.right * 100).toFixed(1)}%   learned/unseen by epoch: ${seen.join(' ')}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
