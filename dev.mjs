// Local dev server: serves public/ and runs api/token.js. Reads .env. Usage: node dev.mjs  (http://localhost:3000)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from './api/token.js';

const root = path.dirname(fileURLToPath(import.meta.url));
try { for (const l of (await readFile(path.join(root, '.env'), 'utf8')).split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) process.env[m[1]] ??= m[2]; } } catch {}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:3000');
  if (url.pathname === '/api/token') {
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    return handler({ query: Object.fromEntries(url.searchParams) }, res);
  }
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (file.includes('..')) { res.statusCode = 400; return res.end(); }
  try { const b = await readFile(path.join(root, 'public', file)); res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream'); res.end(b); }
  catch { res.statusCode = 404; res.end('Not found'); }
}).listen(3000, () => console.log('Demo on http://localhost:3000'));
