// Prepares small copies of every card picture ahead of time. Downloads about 4.5 GB once; safe to stop and run again.
// Usage: node scripts/images.ts
// For the live site, pack them afterwards (in Git Bash) and replace the file in the cube-art-small release:
//   tar -cf data/images.tar --format=ustar -C data/images .
//   gh release upload cube-art-small data/images.tar --clobber -R netn10/custom-cube-website
import '../server/view.ts';
import { allPictures, prepare } from '../server/images.ts';
const all = allPictures(); let done = 0, bad = 0;
await Promise.all(all.map(p => prepare(p).catch(() => { bad++; }).then(() => { if (++done % 50 === 0 || done === all.length) console.log(`${done} of ${all.length}${bad ? `, ${bad} failed` : ''}`); })));
