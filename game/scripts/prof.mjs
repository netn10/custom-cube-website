import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2], p = JSON.parse(readFileSync(`${dir}/${readdirSync(dir)[0]}`, 'utf8'));
const self = new Map(), dt = p.timeDeltas, by = new Map(p.nodes.map(n => [n.id, n]));
p.samples.forEach((id, i) => { const c = by.get(id).callFrame, k = `${c.functionName || '(anon)'} ${c.url.split('/').pop()}:${c.lineNumber + 1}`; self.set(k, (self.get(k) ?? 0) + dt[i]); });
const total = [...self.values()].reduce((a, b) => a + b, 0);
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 28)) console.log((v / total * 100).toFixed(1).padStart(5) + '%', k);
