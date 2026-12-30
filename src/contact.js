// Kontrola e-mailu a telefonu. Nic neopravuje samo, jen navrhuje.
import { Resolver } from 'node:dns/promises';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { prefixDistance } from './text.js';

const strip = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ---------- E-mail ----------
const KNOWN = ['seznam.cz', 'gmail.com', 'email.cz', 'centrum.cz', 'post.cz', 'volny.cz', 'atlas.cz', 'icloud.com',
  'outlook.com', 'outlook.cz', 'hotmail.com', 'yahoo.com', 'tiscali.cz', 'azet.sk', 'zoznam.sk', 'centrum.sk',
  'protonmail.com', 'googlemail.com', 'windowslive.com', 'spoluzaci.cz'];
// Skutečné domény, které jen vypadají jako překlep
const REAL = new Set([...KNOWN, 'mail.com', 'mail.cz', 'email.com', 'ymail.com', 'post.sk', 'atlas.sk', 'live.com', 'me.com',
  'proton.me', 'hotmail.cz', 'hotmail.sk', 'outlook.sk', 'yahoo.cz', 'yahoo.co.uk', 'gmx.com', 'gmx.net', 'gmx.de', 'pobox.sk', 'quick.cz', 'iol.cz']);
const WRONG = { 'gmail.cz': 'gmail.com', 'gmail.sk': 'gmail.com', 'seznam.com': 'seznam.cz', 'seznam.sk': 'seznam.cz', 'icloud.cz': 'icloud.com' };
const TLD = { con: 'com', cmo: 'com', ocm: 'com', comm: 'com', vz: 'cz', xz: 'cz', zc: 'cz', czz: 'cz', ccz: 'cz' };

export function guessDomain(d) {
  if (REAL.has(d)) return null;
  if (WRONG[d]) return WRONG[d];
  if (!d.includes('.')) {
    const k = KNOWN.find((x) => x.split('.')[0] === d);
    if (k) return k;
  }
  const near = KNOWN.map((k) => [prefixDistance(d, k, 2).full, k]).sort((a, b) => a[0] - b[0])[0];
  if (near[0] === 1 || (near[0] === 2 && near[1].length >= 9)) return near[1];
  const i = d.lastIndexOf('.');
  const t = TLD[d.slice(i + 1)];
  return t && i > 0 ? d.slice(0, i + 1) + t : null;
}

const resolver = new Resolver({ timeout: 1200, tries: 1 });
const cache = new Map();
// true = přijímá poštu, false = nepřijímá nebo neexistuje, null = nepodařilo se zjistit
export async function acceptsMail(domain, dns = resolver) {
  const hit = cache.get(domain);
  if (hit && hit.until > Date.now()) return hit.v;
  let v = null;
  try {
    const mx = await dns.resolveMx(domain);
    v = mx.some((m) => m.exchange && m.exchange !== '.');
  } catch (e) {
    if (e.code === 'ENOTFOUND') v = false;
    else if (e.code === 'ENODATA') {
      // Bez MX se pošta doručuje přímo na adresu domény.
      const r = await Promise.allSettled([dns.resolve4(domain), dns.resolve6(domain)]);
      if (r.some((x) => x.status === 'fulfilled')) v = true;
      else if (r.every((x) => ['ENODATA', 'ENOTFOUND'].includes(x.reason?.code))) v = false;
    }
  }
  if (v !== null) {
    if (cache.size > 5000) cache.clear();
    cache.set(domain, { v, until: Date.now() + (v ? 3600e3 : 300e3) });
  }
  return v;
}

const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/;
const wellFormed = (l, d) => LOCAL.test(l) && l.length <= 64 && DOMAIN.test(d) && d.length <= 253;

export async function checkEmail(input, dns) {
  const raw = String(input ?? '').trim();
  const at = raw.lastIndexOf('@');
  const domain = raw.slice(at + 1).toLowerCase();
  const email = at > 0 ? raw.slice(0, at + 1) + domain : raw;
  const res = (status, extra) => ({ status, email, suggestion: null, domainChecked: false, ...extra });
  if (!raw) return res('invalid', { reason: 'empty' });

  // Návrh opravy zápisu: mezery, čárky, diakritika, zdvojený zavináč, překlep v doméně
  const c = strip(raw).replace(/^mailto:/i, '').replace(/[\s<>"]/g, '').replace(/,/g, '.').replace(/@+/g, '@').replace(/\.{2,}/g, '.').replace(/\.?@\.?/g, '@').replace(/^\.+|\.+$/g, '');
  const parts = c.split('@');
  let fixed = null;
  if (parts.length === 2 && parts[0]) {
    let d = parts[1].toLowerCase();
    d = guessDomain(d) ?? d;
    if (wellFormed(parts[0], d)) fixed = `${parts[0]}@${d}`;
  }
  const good = at > 0 && wellFormed(raw.slice(0, at), domain);
  if (!good) return fixed ? res('suggestion', { suggestion: fixed, reason: 'format' }) : res('invalid', { reason: at < 0 ? 'no_at' : 'format' });
  if (fixed && fixed !== email) return res('suggestion', { suggestion: fixed, reason: 'domain_typo' });
  const ok = REAL.has(domain) ? true : await acceptsMail(domain, dns);
  if (ok === false) return res('domain_not_found', { reason: 'domain', domainChecked: true });
  return res('valid', { reason: null, domainChecked: ok === true });
}

// ---------- Telefon ----------
const USABLE = new Set(['MOBILE', 'FIXED_LINE', 'FIXED_LINE_OR_MOBILE', 'VOIP', 'PERSONAL_NUMBER']);
export const COUNTRY = { cz: 'CZ', cze: 'CZ', cesko: 'CZ', 'ceska republika': 'CZ', sk: 'SK', svk: 'SK', slovensko: 'SK', 'slovenska republika': 'SK' };

// Česko, CZ, CZE… → CZ; prázdné = CZ; neznámý název = null → u telefonu se počítá s Českem
export function countryCode(c) {
  const s = strip(String(c ?? '')).toLowerCase().trim();
  return COUNTRY[s] ?? (/^[a-z]{2}$/.test(s) ? s.toUpperCase() : s ? null : 'CZ');
}

export function checkPhone(input, country) {
  const raw = String(input ?? '').trim();
  const home = countryCode(country) ?? 'CZ';
  const none = { phone: null, formatted: null, country: null, mobile: false, suggestion: null };
  if (!raw) return { status: 'invalid', ...none, reason: 'empty' };
  if (/[a-z]/i.test(strip(raw).replace(/^(tel|mobil|mob)\b[.:]?/i, ''))) return { status: 'invalid', ...none, reason: 'format' };
  const text = raw.replace(/^[^\d+]+/, '').replace(/^00/, '+').replace(/\(0\)/, '');
  const digits = text.replace(/\D/g, '');
  const parse = (t, c) => {
    const p = parsePhoneNumberFromString(t, c);
    return p && p.isValid() && USABLE.has(p.getType()) ? p : null;
  };
  const out = (p) => ({ phone: p.number, formatted: p.formatInternational(), country: p.country ?? null,
    mobile: ['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(p.getType()) });
  let p = parse(text, home);
  // Předvolba bez plus (420777123456)
  if (!p && !text.startsWith('+') && /^42[01]\d{9}$/.test(digits)) p = parse('+' + digits);
  if (p) return { status: 'valid', ...out(p), suggestion: null, reason: null };
  // Zdvojená předvolba, nebo číslo ze sousední země bez předvolby
  const twice = /^(42[01])\1(\d{9})$/.exec(digits);
  const alt = (twice && parse(`+${twice[1]}${twice[2]}`))
    ?? (!text.startsWith('+') ? parse(digits, home === 'SK' ? 'CZ' : 'SK') : null);
  if (alt) return { status: 'suggestion', ...none, suggestion: alt.formatInternational(), reason: twice ? 'prefix' : 'country' };
  const len = digits.replace(/^42[01]/, '').length;
  return { status: 'invalid', ...none, reason: len < 9 ? 'too_short' : len > 9 && ['CZ', 'SK'].includes(home) ? 'too_long' : 'not_assigned' };
}
