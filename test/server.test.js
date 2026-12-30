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
  const db = join(mkdtempSync(join(tmpdir(), 's-')), 'a.db');
  execFileSync('node', ['src/import.js', 'test/data', '--out', db, '--min', '0']);
  p = spawn('node', ['src/server.js'], { env: { ...process.env, DB: db, PORT: 18097, ALLOWED_ORIGINS: 'https://pagino.cz', RATE_LIMIT: 10 } });
  p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(U + '/health'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => p.kill());
const post = (path, body, headers = {}) => fetch(U + path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
test('HTTP rozhraní', async () => {
  let r = await post('/validate', { street: 'Slezská 13', city: 'Jeseník', zip: 79001 }, { Origin: 'https://pagino.cz' });
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://pagino.cz');
  assert.equal((await r.json()).address.ruian, 9000002);
  r = await post('/suggest', { q: 'slezska' }, { Origin: 'https://cizi.cz' });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(U + '/validate?street=x')).status, 405);
  assert.equal((await post('/validate', 'nesmysl')).status, 400);
  assert.equal((await post('/validate', { street: 'x'.repeat(5000) })).status, 413);
  assert.equal((await fetch(U + '/demo')).status, 404); // v ostrém provozu vypnuté
  assert.equal((await post('/nic', {})).status, 404);
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await post('/city', { q: 'jes' })).status);
  assert.equal(codes.at(-1), 429);
  assert.ok(!/Slezsk/.test(log), 'adresa nesmí být v logu');
});
