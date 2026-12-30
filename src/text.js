// Normalizace textu: stejná pro data i pro dotaz.
const EXPAND = {
  nam: 'namesti', tr: 'trida', nabr: 'nabrezi', gen: 'generala', dr: 'doktora',
  sv: 'svateho', mjr: 'majora', kpt: 'kapitana', plk: 'plukovnika', prof: 'profesora',
  ing: 'inzenyra', arm: 'armady', cs: 'ceskoslovenske', p: 'pod', n: 'nad',
};
// Zkratky, které lidé píšou i bez tečky.
const SK = { nam: 'namestie', tr: 'trieda', nabr: 'nabrezie', cs: 'ceskoslovenskej', csl: 'ceskoslovenskej' };
const ALIAS = { cs: 'ceskoslovenske', csl: 'ceskoslovenske', kpt: 'kapitana', mjr: 'majora', plk: 'plukovnika', sv: 'svateho', dr: 'doktora' };
export const fold = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

const expand = (w, sk) => (sk && SK[w]) || (EXPAND[w] ?? w);
const alias = (w, sk) => (ALIAS[w] ? (sk && SK[w]) || ALIAS[w] : w);
const STREET = new Set(['ulice', 'ulica', 'ul']);

// Slova z názvu v datech: zkratky rozepsat (jen když za nimi byla tečka), slovo „ulice“ vynechat.
export const dataWords = (s, sk) => {
  const all = words(fold(s).replace(/([a-z]+)\./g, (m, w) => expand(w, sk) + ' ')).map((w) => alias(w, sk));
  const rest = all.filter((w) => !STREET.has(w));
  return rest.length ? rest : all;
};

// isZip rozhodne, jestli pětimístné číslo je PSČ, nebo číslo domu (na Slovensku běžné).
export function parseQuery(input, sk, isZip = () => true) {
  let q = fold(input).slice(0, 200);
  let zip = null;
  let district = null;
  q = q.replace(/\b(\d{3})\s?(\d{2})\b(?!\s*\/)/, (m, a, b) => {
    if (!isZip(a + b)) return m;
    zip = a + b; return ' , ';
  });
  if (!sk) q = q.replace(/\bpraha\s*[- ]?\s*(\d{1,2})\b(?!\s*[/.])/, (m, d) => {
    if (+d < 1 || +d > 22) return m;
    district = 'praha ' + +d; return ' praha , ';
  });
  let evidence = false;
  q = q.replace(/\bc(?:islo)?\.?\s*(?:p(?:opisne)?|(ev)(?:idencni)?)\b\.?/g, (m, ev) => {
    if (ev) evidence = true; return ' ';
  });
  q = q.replace(/\b(?:s\.?\s?c|c\.?\s?d|c)\.?\s*(?=\d)/g, ' '); // s. č., č. d., č.
  q = q.replace(/\b(ulice|ulica|ul)\b\.?/g, ' ');
  q = q.replace(/([a-z]+)\./g, (m, w) => expand(w, sk) + ' ');
  q = q.replace(/(\d)\s*\/\s*(\d)/g, '$1/$2').replace(/(\d)\s+([a-z])(?=\s*(,|$))/g, '$1$2');
  const tokens = q.match(/\d+[a-z]?(?:\/\d+[a-z]?)?|[a-z][a-z0-9]*/g) ?? [];
  return { tokens: tokens.slice(0, 12).map((t) => alias(t, sk)), zip, district, evidence };
}

export function parseNumber(t) {
  const m = /^(\d+)([a-z])?(?:\/(\d+)([a-z])?)?$/.exec(t ?? '');
  if (!m) return null;
  if (m[3]) return { slash: true, cd: +m[1], co: +m[3], zn: m[4] ?? '' };
  return { slash: false, n: +m[1], zn: m[2] ?? '' };
}

// Damerau-Levenshtein s limitem; vrací i nejlepší shodu s prefixem slova b.
export function prefixDistance(a, b, max) {
  let pp = null;
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (pp && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
      c[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return { full: 99, prefix: 99 };
    pp = p; p = c;
  }
  return { full: p[b.length], prefix: Math.min(...p) };
}
