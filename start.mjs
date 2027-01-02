// The public site: its pages, and live matches under /game, on one port.
// On Heroku's small machines there is room for one thinking bot thread and two pictures at a time; most pictures come shrunk.
import { createServer } from 'node:http';
import next from 'next';

if (process.env.DYNO) { process.env.BOT_THREADS ??= '1'; process.env.IMAGE_JOBS ??= '2'; process.env.IMAGE_PACK ??= 'https://github.com/netn10/custom-cube-website/releases/download/cube-art-small/images.tar'; }
const port = Number(process.env.PORT ?? 3000), site = next({ dev: false, port }), pages = site.getRequestHandler();
await site.prepare();
// The site must stay up even if the game can't start.
const game = await import('./game/server/main.ts').catch(e => { console.error('The game server did not start:', e); return null; });
const server = createServer((q, r) => (game && /^\/game\/(img|health)\b/.test(q.url ?? '') ? game.answer(q, r, '/game') : pages(q, r)));
game?.attach(server, '/game');
server.listen(port, () => console.log(`site on port ${port}${game ? ', with the game server' : ''}`));
