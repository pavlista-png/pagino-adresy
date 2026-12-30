import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Engine } from './engine.js';
import { checkEmail, checkPhone, countryCode } from './contact.js';

const PORT = process.env.PORT ?? 8080;
// Klíč, bez kterého služba nic nevrátí. Zná ho jen server pagino.cz (integrace/proxy.php) a sandbox.
const API_KEY = (process.env.API_KEY ?? '').trim();
const LOCAL = !process.env.K_SERVICE; // K_SERVICE nastavuje Cloud Run
if (!API_KEY && !LOCAL) throw new Error('Chybí API_KEY, bez klíče službu nespustím.');
const sha = (s) => createHash('sha256').update(s).digest();
const authorized = (req) => !API_KEY || timingSafeEqual(sha(String(req.headers['x-api-key'] ?? '')), sha(API_KEY));
const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000', 'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};
const SANDBOX = process.env.SANDBOX === '1'; // zapne zkušební stránku /demo
const LIMIT = Number(process.env.RATE_LIMIT ?? 300); // dotazů za minutu z jedné IP
const DATA = process.env.DATA ?? 'data';
const engines = { CZ: new Engine(`${DATA}/cz.db`), SK: new Engine(`${DATA}/sk.db`) };
const STALE = { CZ: 70, SK: 300 }; // dní; Slovensko vydává data nepravidelně, zhruba po čtvrtletích
const file = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url));
const STATIC = {
  ...(SANDBOX && {
    '/adresy.js': [file('adresy.js'), 'text/javascript; charset=utf-8'],
    '/demo.js': [file('demo.js'), 'text/javascript; charset=utf-8'],
    '/demo': [file('demo.html'), 'text/html; charset=utf-8'],
  }),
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
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  const send = (code, body, cache = 'no-store') => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache });
    res.end(JSON.stringify(body));
  };
  try {
    const s = req.method === 'GET' && STATIC[url.pathname];
    if (s) { res.writeHead(200, { 'Content-Type': s[1], 'Cache-Control': 'no-cache' }); return res.end(s[0]); }
    if (url.pathname === '/health' && req.method === 'GET') {
      const info = Object.fromEntries(Object.entries(engines).map(([c, e]) => {
        const d = e.meta.data;
        const ageDays = d ? Math.floor((Date.now() - Date.parse(d.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3'))) / 864e5) : null;
        return [c, { rows: +e.meta.rows, data: d, created: e.meta.created, ageDays, stale: ageDays === null || ageDays > STALE[c] }];
      }));
      return send(200, { ok: true, ...info });
    }
    if (!['/suggest', '/city', '/validate', '/email', '/phone'].includes(url.pathname)) return send(404, { error: 'not_found' });
    if (req.method !== 'POST') return send(405, { error: 'use_post' });
    if (!authorized(req)) return send(401, { error: 'unauthorized' });
    // Adresu zákazníka předává server pagino.cz; bez ní platí volající (na Cloud Run poslední v X-Forwarded-For).
    const ip = req.headers['x-client-ip'] ?? req.headers['x-forwarded-for']?.split(',').at(-1).trim() ?? req.socket.remoteAddress;
    const n = (hits.get(ip) ?? 0) + 1;
    hits.set(ip, n);
    if (n > LIMIT) return send(429, { error: 'rate_limit' });
    const input = await body(req);
    const g = (k) => String(input[k] ?? '').slice(0, 200);
    const limit = Math.min(20, Math.max(1, Number(g('limit')) || 8));
    const engine = engines[countryCode(g('country'))];
    if (url.pathname === '/email') return send(200, await checkEmail(g('email')));
    if (url.pathname === '/phone') return send(200, checkPhone(g('phone'), g('country')));
    if (!engine) return send(200, url.pathname === '/validate' ? { status: 'unsupported_country', address: null, suggestions: [] } : { items: [] });
    if (url.pathname === '/suggest') {
      const q = g('q');
      const items = q.trim().length < 2 ? [] : engine.suggest(q, { city: g('city'), zip: g('zip'), limit });
      return send(200, { items });
    }
    if (url.pathname === '/city') return send(200, { items: engine.suggestCity(g('q'), limit) });
    send(200, engine.validate({ street: g('street'), city: g('city'), zip: g('zip') }));
  } catch (e) {
    if (e.code === 400 || e.code === 413) return send(e.code, { error: e.message });
    console.error(url.pathname, e.message); // samotnou adresu nelogujeme
    send(500, { error: 'server' });
  }
});
server.listen(PORT, () => console.log(`Adresy běží na :${PORT}, ${Object.entries(engines).map(([c, e]) => `${c} ${e.meta.rows}`).join(', ')}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
