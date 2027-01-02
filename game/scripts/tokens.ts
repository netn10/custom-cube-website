// Lists tokens whose text can't be read.
import { defs } from '../engine/lib.ts';
import { load } from '../cards/load.ts';
load();
for (const d of defs.values()) if (d.key.startsWith('token:') && d.problems?.length) console.log(`${d.name}: ${d.problems.join(' || ')}`);
