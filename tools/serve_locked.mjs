// Simple password gate in front of the production build (dist/).
// Purpose: let the author open the game in a FULL browser window via the
// public preview URL without exposing it to anyone else.
// Password can be overridden with GATE_PASSWORD env var.
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const ROOT = path.resolve(process.cwd(), 'dist');
const PORT = Number(process.env.GATE_PORT || 4173);
const PASSWORD = process.env.GATE_PASSWORD || 'arms2026';
const TOKEN = crypto.createHash('sha256').update(PASSWORD + '|vast-gate-salt').digest('hex').slice(0, 32);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
};

function authed(req) {
  const m = /(?:^|;\s*)vast_auth=([A-Za-z0-9]+)/.exec(req.headers.cookie || '');
  return !!m && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(TOKEN));
}

const page = (err) => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>VAST — вход</title><style>
  html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;
  background:#0b0d10;color:#e8e4da;font:16px/1.4 system-ui,sans-serif}
  form{background:#14181d;padding:32px 40px;border-radius:12px;border:1px solid #2a3138;text-align:center}
  h1{margin:0 0 6px;font-size:28px;letter-spacing:.35em;color:#e8a33d}p{margin:0 0 20px;color:#8a919b;font-size:13px}
  input{display:block;width:240px;margin:0 auto 14px;padding:10px 14px;border-radius:8px;border:1px solid #2a3138;
  background:#0b0d10;color:#e8e4da;font-size:16px;text-align:center;outline:none}
  input:focus{border-color:#e8a33d}
  button{padding:10px 34px;border-radius:8px;border:0;background:#e8a33d;color:#14181d;font-size:15px;font-weight:600;cursor:pointer}
  button:hover{filter:brightness(1.1)}
  .err{color:#e05555;font-size:13px;margin:0 0 12px;display:${err ? 'block' : 'none'}}
</style></head><body>
<form method="POST" action="/login">
  <h1>VAST</h1><p>закрытый доступ · private build</p>
  <div class="err">Неверный пароль</div>
  <input type="password" name="password" placeholder="Пароль" autofocus autocomplete="current-password">
  <button>Войти</button>
</form></body></html>`;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      const p = new URLSearchParams(body).get('password') || '';
      let ok = false;
      try {
        ok = p.length === PASSWORD.length &&
          crypto.timingSafeEqual(Buffer.from(p), Buffer.from(PASSWORD));
      } catch { ok = false; }
      if (ok) {
        res.writeHead(302, {
          'Set-Cookie': `vast_auth=${TOKEN}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
          'Location': '/',
        });
        res.end();
      } else {
        res.writeHead(302, { 'Location': '/?err=1' });
        res.end();
      }
    });
    return;
  }

  if (!authed(req)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page(url.searchParams.get('err')));
    return;
  }

  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.resolve(ROOT, '.' + p);
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '0.0.0.0', () => console.log(`gate+static on :${PORT}`));
