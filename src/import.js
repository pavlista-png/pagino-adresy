// Import adres do SQLite.
//   node src/import.js cz|sk [složka | soubor.zip | soubor.csv] [--out data/cz.db] [--min počet]
// Bez cesty stáhne nejnovější data: Česko z ČÚZK (RÚIAN), Slovensko z data.slovensko.sk (Register adries).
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
const country = (args.shift() ?? '').toUpperCase();
if (!['CZ', 'SK'].includes(country)) throw new Error('Použití: node src/import.js cz|sk [soubor]');
const SK = country === 'SK';
const out = opt('--out', `data/${country.toLowerCase()}.db`);
const min = Number(opt('--min', SK ? 1_400_000 : 2_500_000));
let source = args[0];
const work = mkdtempSync(join(tmpdir(), 'adresy-'));

async function save(url, name) {
  console.log('Stahuji', url);
  const res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) }).catch((e) => ({ ok: false, status: e.cause?.code ?? e.message }));
  if (!res.ok) { console.log('  není k dispozici:', res.status); return null; }
  const file = join(work, name);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  return { file, name: decodeURIComponent(res.headers.get('content-disposition') ?? '') };
}
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10).replaceAll('-', '');

async function downloadCZ() {
  const now = new Date();
  for (let back = 0; back < 3; back++) {
    const stamp = monthEnd(now.getUTCFullYear(), now.getUTCMonth() - back);
    const r = await save(`https://vdp.cuzk.gov.cz/vymenny_format/csv/${stamp}_OB_ADR_csv.zip`, 'ruian.zip');
    if (r) return { file: r.file, stamp };
  }
  throw new Error('Export RÚIAN se nepodařilo stáhnout.');
}

async function downloadSK() {
  // Odkaz na soubor se s novým vydáním mění, proto se hledá v katalogu.
  const query = `SELECT ?t ?u WHERE { <https://data.gov.sk/set/b27f57f1-7e76-45e0-8968-631f9176b2e9> <http://www.w3.org/ns/dcat#distribution> ?d .
    ?d <http://purl.org/dc/terms/title> ?t ; <http://www.w3.org/ns/dcat#downloadURL> ?u }`;
  const res = await fetch(`https://data.slovensko.sk/api/sparql?query=${encodeURIComponent(query)}`,
    { headers: { Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Katalog data.slovensko.sk odpověděl ${res.status}.`);
  const found = (await res.json()).results.bindings.filter((b) => /všetky kraje/i.test(b.t.value)).map((b) => b.u.value);
  if (found.length !== 1 || new URL(found[0]).hostname !== 'data.slovensko.sk') throw new Error(`Soubor se všemi kraji nenalezen (${found.length}).`);
  const r = await save(found[0], 'sk.csv');
  if (!r) throw new Error('Slovenský Register adries se nepodařilo stáhnout.');
  const m = /_(\d{2})_(20\d{2})\.csv/.exec(r.name);
  return { file: r.file, stamp: m ? monthEnd(+m[2], +m[1]) : '' };
}

const COLS = SK ? {
  adm: 'IDENTIFIKATOR', okres: 'OKRES', obec: 'OBEC', cast: 'CAST_OBCE', ulice: 'ULICA', cd: 'SUPISNE_CISLO',
  co: 'ORIENTACNE_CISLO_CELE', psc: 'PSC',
} : {
  adm: 'Kód ADM', obecKod: 'Kód obce', obec: 'Název obce', momc: 'Název MOMC',
  mop: 'Název obvodu Prahy', castKod: 'Kód části obce', cast: 'Název části obce',
  uliceKod: 'Kód ulice', ulice: 'Název ulice', typ: 'Typ SO', cd: 'Číslo domovní',
  co: 'Číslo orientační', zn: 'Znak čísla orientačního', psc: 'PSČ',
};

// Slovenský řádek převede na stejný tvar, jaký má český.
const obecIds = new Map();
function normalizeSK(r) {
  const city = /^(Bratislava|Košice)\s*-\s*(.+)$/.exec(r.obec);
  const own = `${r.okres}|${r.obec}`;
  const group = city ? city[1] : own;
  if (!obecIds.has(group)) obecIds.set(group, obecIds.size + 1);
  const co = /^(\d+)\s*([A-Za-z]?)$/.exec(r.co);
  const cast = city ? city[2] : r.cast || r.obec;
  return { ...r, obecKod: obecIds.get(group), obec: city ? city[1] : r.obec, cast, momc: '', mop: '',
    castKod: cast, uliceKod: city ? `${cast}|${r.ulice}` : r.ulice, typ: '', co: co?.[1] ?? '', zn: co?.[2] ?? '' };
}

function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1250').decode(buf); }
}
const csvFiles = (p) => (statSync(p).isDirectory()
  ? readdirSync(p).sort().flatMap((f) => csvFiles(join(p, f)))
  : /\.csv$/i.test(p) ? [p] : []);

try {
  let stamp = '';
  if (!source) { const d = await (SK ? downloadSK() : downloadCZ()); source = d.file; stamp = d.stamp; }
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
      let r = {};
      for (const k in ix) r[k] = (c[ix[k]] ?? '').trim();
      if (SK) r = normalizeSK(r);
      const psc = r.psc.replace(/\s/g, '');
      if (!r.adm || !+r.cd || !r.obec || !/^\d{5}$/.test(psc)) { bad++; continue; }
      // Místo = ulice v obci; tam, kde ulice nejsou, část obce.
      const key = r.ulice ? `${r.obecKod}|u${r.uliceKod}` : `${r.obecKod}|c${r.castKod}`;
      let p = places.get(key);
      if (!p) {
        p = { id: places.size + 1, obecKod: +r.obecKod, obec: r.obec, ulice: r.ulice,
          casti: new Set(), momc: new Set(), mop: new Set(), psc: new Set(), n: 0 };
        places.set(key, p);
      }
      p.casti.add(r.cast); p.psc.add(psc); p.n++;
      if (r.momc) p.momc.add(r.momc);
      if (r.mop) p.mop.add(r.mop);
      ins.run(p.id, /^\d+$/.test(r.adm) ? +r.adm : r.adm, // na Slovensku i „432057A“
        /ev/i.test(r.typ) ? 1 : 0, +r.cd, +r.co || null,
        r.zn.toLowerCase(), +psc, r.cast, r.mop);
      rows++;
    }
  }
  if (rows < min) throw new Error(`Jen ${rows} adres, čekám aspoň ${min}. Databázi neměním.`);
  if (bad > rows * 0.01) throw new Error(`Přeskočeno ${bad} adres, to je moc. Nejspíš se změnil formát dat.`);
  const insP = db.prepare('INSERT INTO place VALUES(?,?,?,?,?,?,?,?,?)');
  const j = (s) => [...s].join('|');
  for (const p of places.values()) {
    insP.run(p.id, p.obecKod, p.obec, p.ulice, j(p.casti), j(p.momc), j(p.mop), j(p.psc), p.n);
  }
  const meta = db.prepare('INSERT INTO meta VALUES(?,?)');
  meta.run('country', country); meta.run('data', stamp); meta.run('rows', String(rows)); meta.run('created', new Date().toISOString());
  db.exec('COMMIT');
  db.close();
  renameSync(tmp, out);
  console.log(`Hotovo ${country}: ${rows} adres, ${places.size} ulic a míst, přeskočeno ${bad}. → ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
