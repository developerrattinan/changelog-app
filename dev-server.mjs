// Local test server: serves public/ and runs api/*.js like Vercel does.
// Without DATABASE_URL, data goes to .dev-data.json (local testing only).
// Usage: copy .env.example to .env.local, set APP_PASSWORD, then: npm run dev
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root, '.env.local')); } catch { /* no .env.local */ }
if (!process.env.APP_PASSWORD) { console.error('Set APP_PASSWORD in .env.local first (see .env.example).'); process.exit(1); }

const PORT = Number(process.env.PORT || 3000);
const TYPES = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.ico':'image/x-icon' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.status = c => { res.statusCode = c; return res; };
  res.json = o => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
  try {
    const api = url.pathname.match(/^\/api\/([a-z-]+)$/);
    if (api){
      const file = path.join(root, 'api', api[1] + '.js');
      await fs.access(file);
      let raw = ''; for await (const chunk of req) raw += chunk;
      req.query = Object.fromEntries(url.searchParams);
      req.body = raw && (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : raw;
      const mod = await import(pathToFileURL(file).href);
      return await mod.default(req, res);
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(root, 'public', rel);
    if (!file.startsWith(path.join(root, 'public'))) return res.status(403).end();
    const data = await fs.readFile(file);
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch (e){
    if (e.code === 'ENOENT') { res.statusCode = 404; return res.end('Not found'); }
    console.error(e); res.statusCode = 500; res.end('Server error');
  }
}).listen(PORT, '127.0.0.1', async () => console.log(`Changelog dev server: http://127.0.0.1:${PORT}  (data: ${(await import('./api/_lib.js')).databaseUrl() ? 'Neon Postgres' : '.dev-data.json'})`));
