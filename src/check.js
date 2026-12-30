// Kontrola databáze před nasazením: náhodné adresy se musí samy najít.
import { Engine } from './engine.js';
const e = new Engine(process.argv[2] ?? 'data/adresy.db');
const N = 1000;
const count = {};
let slow = 0;
for (let i = 0; i < N; i++) {
  const p = e.places[1 + Math.floor(Math.random() * (e.places.length - 1))];
  const all = e.byPlace.all(p.id);
  const a = e.address(p, all[Math.floor(Math.random() * all.length)]);
  const t = performance.now();
  const r = e.validate({ street: a.street, city: a.city, zip: a.zip });
  slow = Math.max(slow, performance.now() - t);
  const ok = r.address?.label === a.label || r.suggestions.some((x) => x.label === a.label);
  const k = ok ? r.status : `CHYBA (${r.status})`;
  count[k] = (count[k] ?? 0) + 1;
  if (!ok && (count.shown = (count.shown ?? 0) + 1) <= 10) console.log('nenalezeno:', a.label, '→', r.status, r.address?.label ?? '');
}
const { shown = 0, ...stats } = count;
console.log(stats, `nejpomalejší ${slow.toFixed(0)} ms, paměť ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
if (shown > N * 0.05) { console.error(`Selhalo ${shown} z ${N}, nenasazuji.`); process.exit(1); }
