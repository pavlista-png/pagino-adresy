import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Engine } from './engine.js';
import { checkEmail, checkPhone } from './contact.js';

const PORT = process.env.PORT ?? 8080;
// Weby, které smí službu volat z prohlížeče.
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? 'https://pagino.cz,https://www.pagino.cz').split(',').map((s) => s.trim());
const SANDBOX = process.env.SANDBOX === '1'; // zapne zkušební stránku /demo
const LIMIT = Number(process.env.RATE_LIMIT ?? 300); // dotazů za minutu z jedné IP
const engine = new Engine(process.env.DB ?? 'data/adresy.db');
const file = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url));
const STATIC = {
  '/adresy.js': [file('adresy.js'), 'text/javascript; charset=utf-8'],
  ...(SANDBOX && { '/demo': [file('demo.html'), 'text/html; charset=utf-8'] }),
};
// Adresy chodí jen v těle POST, aby se neobjevily v URL a tím v logu hostingu.
async function body(req) {
  let text = '';
  for await (const c of req) { text += c; if (text.length > 4000) throw Object.assign(new Error('moc dat'), { code: 413 }); }
  try { const o = JSON.parse(text || '{}'); if (o && typeof o === 'object') return o; } catch {}
  throw Object.assign(new Error('neplatný JSON'), { code: 400 });
}
let hits = new Map();
setInterval(() => { hits = new Map(); }, 60_000).unref();

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const origin = req.headers.origin;
  if (ORIGINS.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
  else if (origin && ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  const send = (code, body, cache = 'no-store') => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400' });
      return res.end();
    }
    const s = req.method === 'GET' && STATIC[url.pathname];
    if (s) { res.writeHead(200, { 'Content-Type': s[1], 'Cache-Control': 'public, max-age=3600' }); return res.end(s[0]); }
    if (url.pathname === '/health' && req.method === 'GET') {
      const d = engine.meta.data;
      const days = d ? Math.floor((Date.now() - Date.parse(d.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3'))) / 864e5) : null;
      // Export vychází měsíčně; starší než 70 dní = automatická aktualizace nejspíš neběží.
      return send(200, { ok: true, ...engine.meta, ageDays: days, stale: days === null || days > 70 });
    }
    if (!['/suggest', '/city', '/validate', '/email', '/phone'].includes(url.pathname)) return send(404, { error: 'not_found' });
    if (req.method !== 'POST') return send(405, { error: 'use_post' });
    // Na Cloud Run je skutečná adresa klienta poslední v X-Forwarded-For.
    const ip = req.headers['x-forwarded-for']?.split(',').at(-1).trim() ?? req.socket.remoteAddress;
    const n = (hits.get(ip) ?? 0) + 1;
    hits.set(ip, n);
    if (n > LIMIT) return send(429, { error: 'rate_limit' });
    const input = await body(req);
    const g = (k) => String(input[k] ?? '').slice(0, 200);
    const limit = Math.min(20, Math.max(1, Number(g('limit')) || 8));
    if (url.pathname === '/suggest') {
      const q = g('q');
      const items = q.trim().length < 2 ? [] : engine.suggest(q, { city: g('city'), zip: g('zip'), limit });
      return send(200, { items });
    }
    if (url.pathname === '/email') return send(200, await checkEmail(g('email')));
    if (url.pathname === '/phone') return send(200, checkPhone(g('phone'), g('country')));
    if (url.pathname === '/city') return send(200, { items: engine.suggestCity(g('q'), limit) });
    send(200, engine.validate({ street: g('street'), city: g('city'), zip: g('zip') }));
  } catch (e) {
    if (e.code === 400 || e.code === 413) return send(e.code, { error: e.message });
    console.error(url.pathname, e.message); // samotnou adresu nelogujeme
    send(500, { error: 'server' });
  }
});
server.listen(PORT, () => console.log(`Adresy běží na :${PORT}, ${engine.meta.rows} adres, data ${engine.meta.data || 'vzorek'}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
