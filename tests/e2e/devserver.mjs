// Server dev untuk tes: menjalankan src/worker.js di Node dengan ASSETS dari ./public (meniru wrangler dev).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../../src/worker.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const env = {
  ...JSON.parse(process.env.WORKER_ENV || '{}'),
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      let p = path.normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (p.endsWith('/')) p += 'index.html';
      try { return new Response(await readFile(path.join(root, p)), { headers: { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' } }); }
      catch { return new Response(await readFile(path.join(root, 'index.html')), { headers: { 'Content-Type': TYPES['.html'] } }); } // SPA fallback
    },
  },
};
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request('http://localhost' + req.url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(Number(process.env.PORT || 8787), () => console.log('dev server', process.env.PORT || 8787));
