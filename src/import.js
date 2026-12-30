// Import adresních míst RÚIAN (CSV od ČÚZK) do SQLite.
//   node src/import.js [složka | soubor.zip | soubor.csv] [--out data/adresy.db] [--min 2500000]
// Bez cesty stáhne poslední měsíční export přímo z ČÚZK.
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i < 0 ? def : args.splice(i, 2)[1];
};
const out = opt('--out', 'data/adresy.db');
const min = Number(opt('--min', 2_500_000));
let source = args[0];
const work = mkdtempSync(join(tmpdir(), 'ruian-'));

async function download() {
  const now = new Date();
  for (let back = 0; back < 3; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 0));
    const stamp = d.toISOString().slice(0, 10).replaceAll('-', '');
    const url = `https://vdp.cuzk.gov.cz/vymenny_format/csv/${stamp}_OB_ADR_csv.zip`;
    console.log('Stahuji', url);
    const res = await fetch(url).catch((e) => ({ ok: false, status: e.cause?.code ?? e.message }));
    if (!res.ok) { console.log('  není k dispozici:', res.status); continue; }
    const file = join(work, 'ruian.zip');
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
    return { file, stamp };
  }
  throw new Error('Export RÚIAN se nepodařilo stáhnout.');
}

const COLS = {
  adm: 'Kód ADM', obecKod: 'Kód obce', obec: 'Název obce', momc: 'Název MOMC',
  mop: 'Název obvodu Prahy', castKod: 'Kód části obce', cast: 'Název části obce',
  uliceKod: 'Kód ulice', ulice: 'Název ulice', typ: 'Typ SO', cd: 'Číslo domovní',
  co: 'Číslo orientační', zn: 'Znak čísla orientačního', psc: 'PSČ',
};
function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1250').decode(buf); }
}
const csvFiles = (p) => (statSync(p).isDirectory()
  ? readdirSync(p).sort().flatMap((f) => csvFiles(join(p, f)))
  : /\.csv$/i.test(p) ? [p] : []);

try {
  let stamp = '';
  if (!source) { const d = await download(); source = d.file; stamp = d.stamp; }
  stamp ||= /(\d{8})_OB_/.exec(source)?.[1] ?? '';
  if (/\.zip$/i.test(source)) {
    execFileSync('unzip', ['-q', '-o', source, '-d', join(work, 'csv')]);
    source = join(work, 'csv');
  }
  mkdirSync(dirname(out), { recursive: true });
  const tmp = out + '.tmp';
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec(`PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
    CREATE TABLE place(id INTEGER PRIMARY KEY, obec_kod INT, obec TEXT, ulice TEXT, casti TEXT,
      momc TEXT, mop TEXT, psc TEXT, n INT);
    CREATE TABLE adr(place INT, adm INT, ev INT, cd INT, co INT, zn TEXT, psc INT, cast TEXT, mop TEXT,
      PRIMARY KEY(place, adm)) WITHOUT ROWID;
    CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    BEGIN`);
  const ins = db.prepare('INSERT OR REPLACE INTO adr VALUES(?,?,?,?,?,?,?,?,?)');
  const places = new Map();
  let rows = 0;
  let bad = 0;
  for (const file of csvFiles(source)) {
    const lines = decode(readFileSync(file)).replace(/^\uFEFF/, '').split(/\r?\n/);
    const head = lines[0].split(';').map((h) => h.trim().toLowerCase());
    const ix = {};
    for (const [k, name] of Object.entries(COLS)) {
      ix[k] = head.indexOf(name.toLowerCase());
      if (ix[k] < 0) throw new Error(`${file}: chybí sloupec „${name}“`);
    }
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i]) continue;
      const c = lines[i].split(';');
      const g = (k) => (c[ix[k]] ?? '').trim();
      const psc = g('psc').replace(/\s/g, '');
      if (!+g('adm') || !+g('cd') || !/^\d{5}$/.test(psc)) { bad++; continue; }
      // Místo = ulice v obci; tam, kde ulice nejsou, část obce.
      const key = g('ulice') ? `${g('obecKod')}|u${g('uliceKod')}` : `${g('obecKod')}|c${g('castKod')}`;
      let p = places.get(key);
      if (!p) {
        p = { id: places.size + 1, obecKod: +g('obecKod'), obec: g('obec'), ulice: g('ulice'),
          casti: new Set(), momc: new Set(), mop: new Set(), psc: new Set(), n: 0 };
        places.set(key, p);
      }
      p.casti.add(g('cast')); p.psc.add(psc); p.n++;
      if (g('momc')) p.momc.add(g('momc'));
      if (g('mop')) p.mop.add(g('mop'));
      ins.run(p.id, +g('adm'), /ev/i.test(g('typ')) ? 1 : 0, +g('cd'), +g('co') || null,
        g('zn').toLowerCase(), +psc, g('cast'), g('mop'));
      rows++;
    }
  }
  if (rows < min) throw new Error(`Jen ${rows} adres, čekám aspoň ${min}. Databázi neměním.`);
  const insP = db.prepare('INSERT INTO place VALUES(?,?,?,?,?,?,?,?,?)');
  const j = (s) => [...s].join('|');
  for (const p of places.values()) {
    insP.run(p.id, p.obecKod, p.obec, p.ulice, j(p.casti), j(p.momc), j(p.mop), j(p.psc), p.n);
  }
  const meta = db.prepare('INSERT INTO meta VALUES(?,?)');
  meta.run('data', stamp); meta.run('rows', String(rows)); meta.run('created', new Date().toISOString());
  db.exec('COMMIT');
  db.close();
  renameSync(tmp, out);
  console.log(`Hotovo: ${rows} adres, ${places.size} ulic a míst, přeskočeno ${bad}. → ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
