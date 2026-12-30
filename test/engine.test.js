import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../src/engine.js';
let e;
let sk;
before(() => {
  const db = join(mkdtempSync(join(tmpdir(), 't-')), 'a.db');
  execFileSync('node', ['src/import.js', 'cz', 'test/data/cz', '--out', db, '--min', '0']);
  e = new Engine(db);
  execFileSync('node', ['src/import.js', 'sk', 'test/data/sk', '--out', db + '2', '--min', '0']);
  sk = new Engine(db + '2');
});
const first = (q, o) => e.suggest(q, o)[0]?.label;
for (const [q, want, o] of [
  ['slezska 13 jes', 'Slezská 160/13, 790 01 Jeseník'], ['Slezská 1304/1a', 'Slezská 1304/1a, 790 01 Jeseník'],
  ['slezska 1a', 'Slezská 1304/1a, 790 01 Jeseník'], ['slezksa 160', 'Slezská 160/13, 790 01 Jeseník'],
  ['28. října 15', '28. října 117/15, 702 00 Ostrava'], ['28 rijna 215', '28. října 900/215, 709 00 Ostrava'],
  ['nam. miru 20', 'náměstí Míru 600/20, 120 00 Praha 2'], ['masarykovo namesti 1', 'Masarykovo nám. 167/1, 790 01 Jeseník'],
  ['Olšanská 4d Praha 3', 'Olšanská 2898/4d, 130 00 Praha 3'], ['slezska 13 praha 3', 'Slezská 2000/13, 130 00 Praha 3'],
  ['slezska 13', 'Slezská 2000/13, 130 00 Praha 3', { city: 'Praha' }], ['horni lipova 12', 'Horní Lipová 12, 790 63 Lipová-lázně'],
  ['lipova lazne 12', 'č. p. 12, 790 61 Lipová-lázně'], ['lipova lazne c.ev. 12', 'č. ev. 12, 790 61 Lipová-lázně'],
  ['hlavni trida 105', 'Hlavní třída 583/105, 708 00 Ostrava'], ['ul. Rudná č.p. 50', 'Rudná 50, 790 01 Jeseník'],
]) test(`našeptání: ${q}${o ? ' ' + JSON.stringify(o) : ''}`, () => assert.equal(first(q, o), want));

for (const [i, status, label, changes] of [
  [['Slezská 1304/1a', 'Jeseník', '79001'], 'valid', 'Slezská 1304/1a, 790 01 Jeseník', []],
  [['slezska 13', 'jesenik', '790 01'], 'valid', 'Slezská 160/13, 790 01 Jeseník', []],
  [['Slezská 1304/1a', 'Jeseník', '79002'], 'corrected', 'Slezská 1304/1a, 790 01 Jeseník', ['zip']],
  [['Slezksá 1304/1a', 'Jeseník', '79001'], 'corrected', 'Slezská 1304/1a, 790 01 Jeseník', ['street']],
  [['Slezská 13', 'Praha', '130 00'], 'valid', 'Slezská 2000/13, 130 00 Praha 3', []],
  [['Thámova 137/16', 'Praha 8', '18600'], 'valid', 'Thámova 137/16, 186 00 Praha 8', []],
  [['Slezská 160/13', 'Šumperk', '79001'], 'corrected', 'Slezská 160/13, 790 01 Jeseník', ['city']],
  [['12', 'Lipová-lázně', '79061'], 'valid', 'č. p. 12, 790 61 Lipová-lázně', []],
  [['12', 'Lipová-lázně', ''], 'corrected', 'č. p. 12, 790 61 Lipová-lázně', ['zip']],
  [['č.p. 12', 'Horní Lipová', '79063'], 'corrected', 'Horní Lipová 12, 790 63 Lipová-lázně', ['city']],
  [['Olšanská 2898/4', 'Praha 3', '13000'], 'unknown_number'], [['Slezská 999', 'Jeseník', '79001'], 'unknown_number'],
  [['Slezská', 'Jeseník', '79001'], 'missing_number'], [['Xqwzová 5', 'Jeseník', '79001'], 'not_found'],
  [['', '', ''], 'not_found'],
]) test(`ověření: ${i.join(', ')}`, () => {
  const r = e.validate({ street: i[0], city: i[1], zip: i[2] });
  assert.equal(r.status, status, JSON.stringify(r));
  if (label) assert.equal(r.address.label, label);
  if (changes) assert.deepEqual(r.changes, changes);
});
test('město', () => {
  assert.deepEqual(e.suggestCity('jes')[0], { city: 'Jeseník', zip: '790 01' });
  assert.equal(e.suggestCity('7906').length, 2);
});

for (const [q, want] of [
  ['banska 2 badin', 'Banská 150/2, 976 32 Badín'], ['jovsa 160', 'Jovsa 160, 072 32 Jovsa'], ['jovsa s.č. 161', 'Jovsa 161, 072 32 Jovsa'],
  ['obchodna 36a', 'Obchodná ulica 500/36A, 811 06 Bratislava'], ['Obchodná ul. 36/A', undefined], ['hlavna 5 kosice', 'Hlavná 12/5, 040 01 Košice'],
  ['hlavna 5 bratislava', 'Hlavná 77/5, 821 05 Bratislava'], ['hlavne nam. 1', 'Hlavné námestie 1/1, 811 01 Bratislava'],
  ['kpt nalepku 7', 'Ul. Kpt. Nálepku 90/7, 080 05 Prešov'], ['nove mesto 10620', 'Nové Mesto 10620, 831 04 Bratislava'], ['jovsa 97632', 'Jovsa 97632, 072 32 Jovsa'], ['namestie snp 3', 'Nám. SNP 91/3, 080 01 Prešov'],
]) test(`SK našeptání: ${q}`, () => { if (want) assert.equal(sk.suggest(q)[0]?.label, want); else sk.suggest(q); });
for (const [i, status, label] of [
  [['Banská 2', 'Badín', '97632'], 'valid', 'Banská 150/2, 976 32 Badín'], [['Jovsa 160', 'Jovsa', '072 32'], 'valid', 'Jovsa 160, 072 32 Jovsa'],
  [['160', 'Jovsa', '07232'], 'valid', 'Jovsa 160, 072 32 Jovsa'], [['Obchodná 500/36A', 'Bratislava', '81106'], 'valid', 'Obchodná ulica 500/36A, 811 06 Bratislava'],
  [['Obchodná 36A', 'Bratislava - Staré Mesto', '81106'], 'valid', 'Obchodná ulica 500/36A, 811 06 Bratislava'],
  [['Obchodna 36A', 'Bratislava', '81101'], 'corrected', 'Obchodná ulica 500/36A, 811 06 Bratislava'], [['Banská 99', 'Badín', '97632'], 'unknown_number'],
]) test(`SK ověření: ${i.join(', ')}`, () => {
  const r = sk.validate({ street: i[0], city: i[1], zip: i[2] });
  assert.equal(r.status, status, JSON.stringify(r)); if (label) assert.equal(r.address.label, label);
});
test('SK identifikátor a město', () => {
  assert.equal(sk.validate({ street: 'Banská 2', city: 'Badín', zip: '97632' }).address.code, 6808021924);
  assert.equal(sk.validate({ street: 'Banská 4', city: 'Badín', zip: '97632' }).address.code, '432057A');
  assert.equal(sk.suggestCity('brat')[0].city, 'Bratislava');
});
