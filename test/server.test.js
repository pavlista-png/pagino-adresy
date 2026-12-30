import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const U = 'http://127.0.0.1:18097';
let p;
let log = '';
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 's-'));
  for (const c of ['cz', 'sk']) execFileSync('node', ['src/import.js', c, `test/data/${c}`, '--out', join(dir, `${c}.db`), '--min', '0']);
  p = spawn('node', ['src/server.js'], { env: { ...process.env, DATA: dir, PORT: 18097, API_KEY: 'tajny-klic', RATE_LIMIT: 10 } });
  p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(U + '/health'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => p.kill());
const post = (path, body, headers = { 'X-Api-Key': 'tajny-klic' }) => fetch(U + path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
test('HTTP rozhraní', async () => {
  const cz = { street: 'Slezská 13', city: 'Jeseník', zip: 79001 };
  assert.equal((await post('/validate', cz, {})).status, 401);
  assert.equal((await post('/validate', cz, { 'X-Api-Key': 'spatny' })).status, 401);
  let r = await post('/validate', cz);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await r.json()).address.code, 9000002);
  r = await post('/validate', { street: 'Banská 2', city: 'Badín', zip: '97632', country: 'Slovensko' });
  assert.equal((await r.json()).address.country, 'SK');
  assert.equal((await (await post('/validate', { ...cz, country: 'DE' })).json()).status, 'unsupported_country');
  assert.equal((await fetch(U + '/validate?street=x')).status, 405);
  assert.equal((await post('/validate', 'nesmysl')).status, 400);
  assert.equal((await post('/validate', { street: 'x'.repeat(5000) })).status, 413);
  for (const f of ['/demo', '/demo.js', '/adresy.js']) assert.equal((await fetch(U + f)).status, 404); // mimo sandbox vypnuté
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await post('/city', { q: 'jes' })).status);
  assert.equal(codes.at(-1), 429);
  // Limit platí pro zákazníka, ne pro celý server pagino.cz
  assert.equal((await post('/city', { q: 'jes' }, { 'X-Api-Key': 'tajny-klic', 'X-Client-IP': '203.0.113.9' })).status, 200);
  const h = await (await fetch(U + '/health')).json();
  assert.equal(h.CZ.rows, 19); assert.equal(h.SK.rows, 10);
  assert.ok(!/Slezsk|Bansk|tajny/.test(log), 'adresa ani klíč nesmí být v logu');
});
