/* Našeptávač a kontrola adres. Soubor leží přímo na webu, dotazy jdou na jeho vlastní server:
   <script src="/js/adresy.js" data-api="/adresy"></script>
   Adresy.attach({ street: '#ulice', city: '#mesto', zip: '#psc', country: '#zeme', onResult: (r) => {} });
   Adresy.email('#email', { onResult });   Adresy.phone('#telefon', { country: '#zeme', onResult });
   Když služba neodpoví, formulář funguje dál jako obyčejný. */
(() => {
  const script = document.currentScript;
  const BASE = (script?.dataset.api ?? '').replace(/\/$/, '');
  let headers = {}; // doplňuje jen sandbox
  const css = `.adr-list{position:absolute;z-index:99999;margin:2px 0 0;padding:4px;list-style:none;background:#fff;color:#1c1c1c;
border:1px solid #c9c9c9;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.14);max-height:320px;overflow:auto;box-sizing:border-box;font:inherit}
.adr-list li{padding:10px 12px;border-radius:5px;cursor:pointer;line-height:1.3}.adr-list li[aria-selected=true]{background:#eef1f5}
.adr-msg{margin:6px 0 0;font-size:.9em;line-height:1.45;color:#7a4a00}.adr-msg:empty{display:none}
.adr-msg button{font:inherit;color:inherit;background:none;border:0;padding:4px 0;text-decoration:underline;cursor:pointer;text-align:left;display:block}`;
  let uid = 0;
  const el = (s) => (typeof s === 'string' ? document.querySelector(s) : s);
  async function api(path, params, signal) {
    const t = AbortSignal.timeout(3000);
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(params),
      signal: signal ? AbortSignal.any([signal, t]) : t });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  function set(input, value) {
    // Nativní setter, aby změnu zachytily i React/Vue formuláře
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function combo(input, load, pick) {
    const list = document.createElement('ul');
    list.className = 'adr-list'; list.id = `adr-${++uid}`; list.hidden = true; list.setAttribute('role', 'listbox');
    document.body.append(list);
    const attrs = { role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': list.id };
    for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
    let items = [], at = -1, timer, ctl, silent = false;
    const close = () => { clearTimeout(timer); ctl?.abort(); list.hidden = true; at = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const place = () => {
      const r = input.getBoundingClientRect();
      Object.assign(list.style, { left: `${r.left + scrollX}px`, top: `${r.bottom + scrollY}px`, width: `${r.width}px` });
    };
    const mark = (i) => {
      at = i;
      [...list.children].forEach((li, k) => li.setAttribute('aria-selected', k === i));
      if (i >= 0) { input.setAttribute('aria-activedescendant', list.children[i].id); list.children[i].scrollIntoView({ block: 'nearest' }); }
    };
    const choose = (i) => { const x = items[i]; close(); silent = true; pick(x); silent = false; };
    const run = async () => {
      ctl?.abort(); const mine = (ctl = new AbortController());
      try {
        const got = await load(input.value, mine.signal);
        if (mine.signal.aborted || document.activeElement !== input) return;
        items = got;
        list.replaceChildren(...items.map((x, i) => {
          const li = document.createElement('li');
          li.id = `${list.id}-${i}`; li.setAttribute('role', 'option'); li.textContent = x.label ?? [x.zip, x.city].filter(Boolean).join(' ');
          li.addEventListener('pointerdown', (e) => e.preventDefault());
          li.addEventListener('click', () => choose(i));
          return li;
        }));
        list.hidden = !items.length; input.setAttribute('aria-expanded', String(!!items.length)); place(); mark(-1);
      } catch { if (!mine.signal.aborted) close(); }
    };
    input.addEventListener('input', () => { if (silent) return; clearTimeout(timer); if (input.value.trim().length < 2) return close(); timer = setTimeout(run, 120); });
    input.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); mark((at + 1) % items.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark((at <= 0 ? items.length : at) - 1); }
      else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); choose(at); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', close);
    addEventListener('resize', () => list.hidden || place());
    return { reload: run };
  }
  const lang = () => ((script?.dataset.lang || document.documentElement.lang) === 'sk' ? 'sk' : 'cs');
  const code = (v) => {
    const s = String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
    return ['CZ', 'CZE', 'CESKO', 'CESKA REPUBLIKA'].includes(s) ? 'CZ' : ['SK', 'SVK', 'SLOVENSKO', 'SLOVENSKA REPUBLIKA'].includes(s) ? 'SK' : '';
  };
  // Bez pole země rozhoduje volba defaultCountry, jinak jazyk stránky.
  const land = (field, o) => (field ? code(field.value) : o.defaultCountry ?? (lang() === 'sk' ? 'SK' : 'CZ'));
  const TEXT = { cs: {
    corrected: 'Neměli jste na mysli tuto adresu?', ambiguous: 'Takových adres je víc. Která je vaše?',
    unknown_number: 'Toto číslo domu jsme v registru nenašli. Zkontrolujte ho prosím.',
    missing_number: 'Chybí číslo domu.', not_found: 'Adresu jsme v registru nenašli. Zkontrolujte ji prosím.',
  }, sk: {
    corrected: 'Nemali ste na mysli túto adresu?', ambiguous: 'Takýchto adries je viac. Ktorá je vaša?',
    unknown_number: 'Toto číslo domu sme v registri nenašli. Skontrolujte ho, prosím.',
    missing_number: 'Chýba číslo domu.', not_found: 'Adresu sme v registri nenašli. Skontrolujte ju, prosím.',
  } };
  const addCss = () => {
    if (document.getElementById('adr-css')) return;
    const s = document.createElement('style'); s.id = 'adr-css'; s.textContent = css; document.head.append(s);
  };
  const newMsg = (input, target) => {
    const m = document.createElement('div'); m.className = 'adr-msg'; m.setAttribute('role', 'status');
    target ? target.append(m) : input.insertAdjacentElement('afterend', m);
    return m;
  };
  const CONTACT = { cs: {
    '/email': { suggestion: 'Neměli jste na mysli tento e-mail?', invalid: 'E-mail nevypadá správně. Zkontrolujte ho prosím.', domain_not_found: 'Na tuto e-mailovou doménu nejspíš nejde doručit pošta. Zkontrolujte prosím část za zavináčem.' },
    '/phone': { suggestion: 'Neměli jste na mysli toto číslo?', invalid: 'Telefon nevypadá správně. Zkontrolujte ho prosím.' },
  }, sk: {
    '/email': { suggestion: 'Nemali ste na mysli tento e-mail?', invalid: 'E-mail nevyzerá správne. Skontrolujte ho, prosím.', domain_not_found: 'Na túto e-mailovú doménu sa pošta zrejme nedá doručiť. Skontrolujte, prosím, časť za zavináčom.' },
    '/phone': { suggestion: 'Nemali ste na mysli toto číslo?', invalid: 'Telefónne číslo nevyzerá správne. Skontrolujte ho, prosím.' },
  } };
  function contact(path, field, selector, o = {}) {
    const input = el(selector), country = el(o.country);
    if (!input) return console.warn('Adresy: pole formuláře nenalezeno', selector);
    if (input.dataset.adr) return; input.dataset.adr = '1';
    addCss();
    const msg = newMsg(input, el(o.message));
    let done = '';
    const key = () => `${input.value}|${country?.value ?? ''}`;
    const accept = () => { done = ''; msg.replaceChildren(); check(); };
    async function check() {
      const k = key();
      if (!input.value.trim() || k === done) return;
      try {
        const r = await api(path, { [field]: input.value, country: country ? country.value : land(null, o) });
        if (k !== key()) return;
        done = k; msg.replaceChildren();
        if (r.status !== 'valid') msg.append(CONTACT[lang()][path][r.status]);
        if (r.suggestion) {
          const b = document.createElement('button'); b.type = 'button'; b.textContent = r.suggestion;
          b.addEventListener('click', () => { set(input, r.suggestion); accept(); }); msg.append(b);
        }
        o.onResult?.(r);
      } catch { o.onResult?.({ status: 'unavailable' }); }
    }
    input.addEventListener('blur', check);
    input.addEventListener('input', () => { if (key() !== done) msg.replaceChildren(); });
    country?.addEventListener('change', check);
    return { check };
  }
  function attach(o) {
    const street = el(o.street), city = el(o.city), zip = el(o.zip), country = el(o.country);
    if (!street || !city || !zip) return console.warn('Adresy: pole formuláře nenalezena', o);
    if (street.dataset.adr) return; street.dataset.adr = '1';
    addCss();
    const msg = newMsg(zip, el(o.message));
    const active = () => land(country, o);
    let seq = 0, done = '';
    const key = () => [street.value, city.value, zip.value, active()].join('|');
    const report = (r) => o.onResult?.(r);
    const fill = (x) => {
      seq++; set(street, x.street); set(city, x.city); if (x.zip) set(zip, x.zip);
      done = key(); msg.replaceChildren();
      report({ status: 'valid', address: x, changes: [], suggestions: [] });
    };
    const box = combo(street,
      async (q, signal) => (active() ? (await api('/suggest', { q, city: city.value, zip: zip.value, country: active() }, signal)).items : []),
      (x) => {
        if (x.type === 'address') return fill(x);
        set(street, `${x.street} `); if (x.zip) { set(city, x.city); set(zip, x.zip); }
        street.focus(); box.reload(); // pokračuje se číslem domu
      });
    const pickCity = (x) => { set(city, x.city); if (x.zip) set(zip, x.zip); };
    const cities = async (q, signal) => (active() ? (await api('/city', { q, country: active() }, signal)).items : []);
    combo(city, cities, pickCity); combo(zip, cities, pickCity);
    async function check() {
      if (!active() || !street.value.trim() || !city.value.trim() || !zip.value.trim()) return;
      const k = key(); if (k === done) return;
      const mine = ++seq;
      try {
        const r = await api('/validate', { street: street.value, city: city.value, zip: zip.value, country: active() });
        if (mine !== seq || k !== key()) return;
        done = k; msg.replaceChildren();
        if (r.status !== 'valid') {
          msg.append(TEXT[lang()][r.status] ?? '');
          for (const a of [r.address, ...r.suggestions].filter((x) => x?.type === 'address').slice(0, 5)) {
            const b = document.createElement('button'); b.type = 'button'; b.textContent = a.label;
            b.addEventListener('click', () => fill(a)); msg.append(b);
          }
        }
        report(r);
      } catch { report({ status: 'unavailable', address: null, changes: [], suggestions: [] }); }
    }
    for (const f of [street, city, zip]) {
      f.addEventListener('blur', () => setTimeout(() => { if (![street, city, zip].includes(document.activeElement)) check(); }, 50));
      f.addEventListener('input', () => { if (key() !== done) msg.replaceChildren(); });
    }
    country?.addEventListener('change', () => { msg.replaceChildren(); check(); });
    return { check };
  }
  window.Adresy = {
    attach,
    headers: (h) => { headers = h; },
    email: (s, o) => contact('/email', 'email', s, o),
    phone: (s, o) => contact('/phone', 'phone', s, o),
  };
})();
