// Vyhledávání a ověřování. Ulice/obce drží v paměti, čísla domů čte ze SQLite.
import { DatabaseSync } from 'node:sqlite';
import { fold, dataWords, parseQuery, parseNumber, prefixDistance } from './text.js';

const split = (s) => (s ? s.split('|') : []);
const fmtZip = (n) => String(n).padStart(5, '0').replace(/^(\d{3})/, '$1 ');
// Bitová mapa znaků: rychlé vyřazení slov, která překlepem být nemohou
const mask = (w) => { let m = 0; for (let i = 0; i < w.length; i++) { const c = w.charCodeAt(i); m |= 1 << (c >= 97 ? c - 97 : 26 + (c % 5)); } return m; };
const bits = (n) => { let c = 0; while (n) { n &= n - 1; c++; } return c; };
const allowed = (len) => (len < 4 ? 0 : len < 8 ? 1 : 2);

export class Engine {
  constructor(file) {
    this.db = new DatabaseSync(file, { readOnly: true });
    this.meta = Object.fromEntries(this.db.prepare('SELECT k,v FROM meta').all().map((r) => [r.k, r.v]));
    this.country = this.meta.country ?? 'CZ';
    this.sk = this.country === 'SK';
    this.places = [null];
    this.obce = new Map();
    const index = new Map();
    for (const r of this.db.prepare('SELECT * FROM place ORDER BY id').iterate()) {
      const p = { id: r.id, obec: r.obec, obecKod: r.obec_kod, ulice: r.ulice, casti: split(r.casti),
        mop: split(r.mop), psc: split(r.psc), n: r.n };
      const main = dataWords(p.ulice || p.casti[0], this.sk);
      p.main = main.length;
      p.mainKey = main.join(' ');
      p.obecKey = dataWords(p.obec, this.sk).join(' ');
      p.partKeys = p.casti.map((x) => dataWords(x, this.sk).join(' '));
      this.places[r.id] = p;
      const o = this.obce.get(p.obecKod) ?? { obec: p.obec, key: dataWords(p.obec, this.sk).join(' '), n: 0, psc: new Map() };
      o.n += p.n;
      this.obce.set(p.obecKod, o);
      // kind: 1 = ulice (nebo část obce bez ulic), 2 = obec, 3 = část / městská část
      const add = (ws, kind) => {
        for (const w of ws) {
          let l = index.get(w);
          if (!l) index.set(w, (l = new Map()));
          if (!l.has(p.id) || l.get(p.id) > kind) l.set(p.id, kind);
        }
      };
      add(main, 1);
      add(dataWords(p.obec, this.sk), 2);
      for (const x of p.casti) add(dataWords(x, this.sk), 3);
      for (const x of split(r.momc)) add(dataWords(x, this.sk), 3);
    }
    // Zhuštění indexu do typovaných polí
    this.vocab = [...index.keys()].sort();
    this.post = this.vocab.map((w) => {
      const m = index.get(w);
      index.delete(w);
      return { ids: Int32Array.from(m.keys()), kinds: Uint8Array.from(m.values()) };
    });
    this.masks = Int32Array.from(this.vocab, mask);
    for (const r of this.db.prepare(
      'SELECT p.obec_kod o, a.psc z, count(*) n FROM adr a JOIN place p ON p.id=a.place GROUP BY 1,2').iterate()) {
      this.obce.get(r.o).psc.set(r.z, r.n);
    }
    this.zips = new Set([...this.obce.values()].flatMap((o) => [...o.psc.keys()].map((z) => String(z).padStart(5, '0'))));
    this.isZip = (z) => this.zips.has(z);
    this.byPlace = this.db.prepare('SELECT * FROM adr WHERE place=?');
  }

  lower(w) {
    let a = 0, b = this.vocab.length;
    while (a < b) { const m = (a + b) >> 1; if (this.vocab[m] < w) a = m + 1; else b = m; }
    return a;
  }

  // Slovo → místa se skóre (přesná shoda > prefix > překlep)
  match(token, { fuzzy, exact, nameOnly }) {
    const res = new Map();
    const take = (i, q) => {
      const { ids, kinds } = this.post[i];
      for (let k = 0; k < ids.length; k++) {
        if (nameOnly && kinds[k] !== 1) continue;
        const s = q * (kinds[k] === 1 ? 1.15 : kinds[k] === 2 ? 1 : 0.8);
        if (s > (res.get(ids[k]) ?? 0)) res.set(ids[k], s);
      }
    };
    for (let i = this.lower(token); i < this.vocab.length && this.vocab[i].startsWith(token); i++) {
      if (this.vocab[i] === token) take(i, 1);
      else if (!exact) take(i, 0.75 + 0.2 * (token.length / this.vocab[i].length));
    }
    const max = allowed(token.length);
    if (fuzzy && max) {
      const tm = mask(token);
      for (let i = 0; i < this.vocab.length; i++) {
        if (bits(tm & ~this.masks[i]) > max) continue;
        const w = this.vocab[i];
        if (w.length < token.length - max || w.startsWith(token)) continue;
        const d = prefixDistance(token, w, max);
        const best = Math.min(d.full, d.prefix + 0.4);
        if (best <= max + 0.4) take(i, 0.6 - 0.15 * best);
      }
    }
    return res;
  }

  findPlaces(q, limit = 40) {
    for (const fuzzy of [false, true]) {
      const found = this.scan(q, fuzzy);
      if (found.length) return found.slice(0, limit);
    }
    return [];
  }

  scan({ tokens, zip, district, cityKey }, fuzzy) {
    const text = tokens.filter((t) => /^[a-z]/.test(t));
    const nums = tokens.filter((t) => /^\d/.test(t));
    if (!text.length) return [];
    let acc = null;
    for (const t of text) {
      const m = this.match(t, { fuzzy });
      if (acc) for (const [id, s] of acc) { if (m.has(id)) acc.set(id, s + m.get(id)); else acc.delete(id); }
      else acc = m;
      if (!acc.size) return [];
    }
    // Číslo může být součást názvu (28. října) – pak se nebere jako číslo domu.
    const inName = nums.map((t) => (/^\d+$/.test(t) ? this.match(t, { exact: true, nameOnly: true }) : new Map()));
    const joined = tokens.join(' ');
    const out = [];
    for (const [id, s] of acc) {
      const p = this.places[id];
      if (zip && !p.psc.includes(zip)) continue;
      if (district && !p.mop.some((x) => fold(x) === district)) continue;
      let score = s / text.length;
      const rest = [];
      nums.forEach((t, i) => { if (inName[i].has(id)) score += 0.3; else rest.push(t); });
      if (joined.startsWith(p.mainKey)) score += 0.35;
      else if (fold(tokens[0])[0] === p.mainKey[0]) score += 0.05;
      if (!p.ulice && p.mainKey === p.obecKey) score += 0.05;
      // Vyplněné město má váhu: ulice stejného jména jinde ho nesmí přebít.
      if (cityKey) score += p.obecKey === cityKey ? 0.6 : p.partKeys.includes(cityKey) ? 0.4 : 0;
      score -= 0.03 * Math.max(0, p.main - text.length);
      score += 0.02 * Math.log10(p.n) + 0.05 * Math.log10(this.obce.get(p.obecKod).n);
      out.push({ p, score, rest });
    }
    return out.sort((a, b) => b.score - a.score || a.p.id - b.p.id);
  }

  address(p, a) {
    const number = a.co ? `${a.cd}/${a.co}${this.sk ? a.zn.toUpperCase() : a.zn}` : String(a.cd);
    const label = a.ev ? `č. ev. ${a.cd}` : number;
    const name = p.ulice || a.cast;
    const city = a.mop || p.obec;
    const sameVillage = !p.ulice && fold(a.cast) === fold(p.obec);
    const street = p.ulice ? `${name} ${label}` : sameVillage && !a.ev ? (this.sk ? `${p.obec} ${number}` : `č. p. ${number}`) : sameVillage ? label : `${name} ${label}`;
    const zip = fmtZip(a.psc);
    return { type: 'address', label: `${street}, ${zip} ${city}`, street, streetName: p.ulice || null,
      number, evidence: !!a.ev, part: a.cast, city, zip, country: this.country, code: a.adm };
  }

  // Shoda čísla: 3 přesná, 2 přesná bez písmene, 1 rozepsané číslo
  numberMatch(a, n, evidence) {
    if (evidence && !a.ev) return 0;
    const zn = a.zn ?? '';
    if (n.slash) {
      if (a.cd !== n.cd) return 0;
      if (a.co === n.co) return zn === n.zn ? 3 : n.zn ? 0 : 2;
      return !n.zn && a.co && String(a.co).startsWith(String(n.co)) ? 1 : 0;
    }
    if (a.co === n.n) { if (zn === n.zn) return 3; if (!n.zn) return 2; }
    if (a.cd === n.n && !n.zn) return 3;
    if (n.zn) return 0;
    const s = String(n.n);
    return String(a.cd).startsWith(s) || (a.co && String(a.co).startsWith(s)) ? 1 : 0;
  }

  suggest(input, { city, zip, limit = 8 } = {}) {
    const q = this.query(input, city, zip);
    let found = this.findPlaces(q);
    // Město/PSČ z formuláře může být špatně – radši nabídnout i bez něj.
    if (!found.length && (city || zip)) found = this.findPlaces(parseQuery(input, this.sk, this.isZip));
    // Pětimístné číslo, které vypadá jako PSČ, může být číslo domu.
    if (!found.length && /\d{5}/.test(input)) found = this.findPlaces({ ...parseQuery(input, this.sk, () => false), cityKey: q.cityKey });
    const out = [];
    const streets = [];
    for (const { p, score, rest } of found) {
      const n = parseNumber(rest[0]);
      if (!n) { streets.push(this.placeItem(p, score)); continue; }
      const hits = [];
      for (const a of this.byPlace.all(p.id)) {
        if (q.zip && +q.zip !== a.psc && p.psc.includes(q.zip)) continue;
        const m = this.numberMatch(a, n, q.evidence);
        if (m) hits.push([score + m * 0.4 + (n.slash || a.co !== n.n ? 0 : 0.1), a]); // lidé píšou spíš orientační číslo
      }
      hits.sort((x, y) => y[0] - x[0] || (x[1].co ?? x[1].cd) - (y[1].co ?? y[1].cd) || x[1].cd - y[1].cd);
      for (const [s, a] of hits.slice(0, limit)) out.push({ s, ...this.address(p, a) });
      if (!hits.length) streets.push(this.placeItem(p, score - 0.5));
    }
    return [...out.sort((a, b) => b.s - a.s), ...(out.length ? [] : streets)].slice(0, limit).map(({ s, ...x }) => x);
  }

  placeItem(p, s) {
    const name = p.ulice || p.casti[0];
    const city = p.mop.length === 1 ? p.mop[0] : p.obec;
    const zip = p.psc.length === 1 ? fmtZip(p.psc[0]) : null;
    const hint = p.ulice && p.casti.length === 1 && fold(p.casti[0]) !== fold(p.obec) ? ` – ${p.casti[0]}` : '';
    return { s, type: 'street', label: `${name}, ${zip ? zip + ' ' : ''}${city}${hint}`, street: name, city, zip };
  }

  suggestCity(input, limit = 8) {
    const q = dataWords(String(input ?? '').slice(0, 80), this.sk).join(' ');
    const digits = q.replace(/ /g, '');
    if (/^\d{3,5}$/.test(digits)) {
      const out = [];
      for (const o of this.obce.values()) for (const [z, n] of o.psc) {
        if (String(z).startsWith(digits)) out.push({ n, city: o.obec, zip: fmtZip(z) });
      }
      return out.sort((a, b) => b.n - a.n).slice(0, limit).map(({ n, ...x }) => x);
    }
    if (q.length < 2) return [];
    return [...this.obce.values()].filter((o) => o.key.startsWith(q) || o.key.includes(' ' + q))
      .sort((a, b) => (b.key === q) - (a.key === q) || b.key.startsWith(q) - a.key.startsWith(q) || b.n - a.n)
      .slice(0, limit)
      .map((o) => ({ city: o.obec, zip: o.psc.size === 1 ? fmtZip([...o.psc.keys()][0]) : null }));
  }

  query(street, city, zip) {
    const z = String(zip ?? '').replace(/\D/g, '');
    const a = parseQuery(street, this.sk, z.length === 5 ? () => false : this.isZip);
    const b = parseQuery(city ?? '', this.sk);
    return { cityKey: b.tokens.filter((t) => /^[a-z]/.test(t)).join(' '), tokens: [...a.tokens, ...b.tokens.filter((t) => /^[a-z]/.test(t))],
      zip: z.length === 5 ? z : a.zip ?? b.zip, district: a.district ?? b.district, evidence: a.evidence };
  }

  // valid | corrected | ambiguous | unknown_number | missing_number | not_found
  validate({ street, city, zip }) {
    const base = this.query(street, city, zip);
    const own = parseQuery(street, this.sk, base.zip ? () => false : this.isZip).tokens;
    if (!own.some((t) => /^[a-z]/.test(t)) && own.length) base.tokens = [...own, ...base.tokens.slice(own.length)];
    const attempts = [base, { ...base, zip: null }, { ...base, zip: null, district: null }];
    // Poslední pokus: město nesedí, ale PSČ ano.
    if (base.zip && city) attempts.push({ ...parseQuery(street, this.sk, () => false), zip: base.zip });
    let near = [];
    let missing = false;
    for (const q of attempts) {
      const found = this.findPlaces(q, 15);
      if (!found.length) continue;
      const exact = [];
      for (const f of found) {
        const n = parseNumber(f.rest[0]);
        if (!n) { missing = true; if (near.length < 5) near.push(this.placeItem(f.p, f.score)); continue; }
        for (const a of this.byPlace.all(f.p.id)) {
          if (q.zip && +q.zip !== a.psc) continue;
          const m = this.numberMatch(a, n, base.evidence);
          if (m === 3) exact.push({ s: f.score, ...this.address(f.p, a) });
          else if (m && near.length < 5) near.push({ s: f.score, ...this.address(f.p, a) });
        }
      }
      if (!exact.length) continue;
      exact.sort((a, b) => b.s - a.s);
      let top = exact.filter((x) => x.s > exact[0].s - 0.12);
      // Bez výslovného „č. ev.“ má přednost číslo popisné.
      if (!base.evidence && top.some((x) => !x.evidence)) top = top.filter((x) => !x.evidence);
      // Stejně znějící adresy zákazník nerozliší, stačí mu jedna.
      top = top.filter((x, i) => top.findIndex((y) => y.label === x.label) === i);
      const strip = ({ s, ...x }) => x;
      if (top.length > 1) return { status: 'ambiguous', address: null, suggestions: top.slice(0, 5).map(strip) };
      const best = strip(top[0]);
      const changes = this.changes({ street, city, zip }, best);
      return { status: changes.length ? 'corrected' : 'valid', address: best, changes, suggestions: [] };
    }
    const status = missing ? 'missing_number' : near.length || this.findPlaces({ ...base, zip: null }, 1).length
      ? 'unknown_number' : 'not_found';
    return { status, address: null, suggestions: near.map(({ s, ...x }) => x) };
  }

  // Co se liší věcně (diakritiku, velikost písmen a doplnění čísla 13 → 1304/13 nepočítáme jako chybu).
  changes(input, a) {
    const out = [];
    const nameIn = parseQuery(input.street, this.sk).tokens.filter((t) => /^[a-z]/.test(t)).join(' ');
    const nameOut = dataWords(a.streetName ?? a.part, this.sk).filter((t) => /^[a-z]/.test(t)).join(' ');
    // Bez názvu části obce, nebo s evidenčním číslem, které zákazník neuvedl, ať si to raději potvrdí.
    const partOnly = !a.streetName && fold(a.part) !== fold(a.city) && !nameIn && fold(input.city) !== fold(a.part);
    if ((nameIn && nameIn !== nameOut) || partOnly || (a.evidence && !parseQuery(input.street, this.sk).evidence)) out.push('street');
    const cityIn = dataWords(input.city, this.sk).filter((t) => /^[a-z]/.test(t)).join(' ');
    const cityOut = dataWords(a.city, this.sk).filter((t) => /^[a-z]/.test(t)).join(' ');
    const partOut = dataWords(a.part, this.sk).join(' ');
    const d = parseQuery(input.city ?? '', this.sk).district;
    if (![cityOut, `${cityOut} ${partOut}`].includes(cityIn) || (d && d !== fold(a.city))) out.push('city');
    if (String(input.zip ?? '').replace(/\D/g, '') !== a.zip.replace(' ', '')) out.push('zip');
    return out;
  }
}
