// Vytvoří zkušební CSV ve formátu ČÚZK. Kódy a většina čísel jsou smyšlené, jen pro testy.
import { writeFileSync } from 'node:fs';
const H = 'Kód ADM;Kód obce;Název obce;Kód MOMC;Název MOMC;Kód obvodu Prahy;Název obvodu Prahy;Kód části obce;Název části obce;Kód ulice;Název ulice;Typ SO;Číslo domovní;Číslo orientační;Znak čísla orientačního;PSČ;Souřadnice Y;Souřadnice X;Platí Od';
const rows = [
  // obec, mop, část, ulice, typ, cd, co, zn, psč
  ['Jeseník', '', 'Jeseník', 'Slezská', '', 1304, 1, 'a', 79001], ['Jeseník', '', 'Jeseník', 'Slezská', '', 160, 13, '', 79001],
  ['Jeseník', '', 'Jeseník', 'Slezská', '', 161, 15, '', 79001], ['Jeseník', '', 'Jeseník', 'Masarykovo nám.', '', 167, 1, '', 79001],
  ['Jeseník', '', 'Bukovice', 'Rudná', '', 50, '', '', 79001],
  ['Praha', 'Praha 3', 'Žižkov', 'Olšanská', '', 2898, 4, 'd', 13000], ['Praha', 'Praha 3', 'Žižkov', 'Olšanská', '', 2898, 4, 'f', 13000],
  ['Praha', 'Praha 2', 'Vinohrady', 'Slezská', '', 100, 7, '', 12000], ['Praha', 'Praha 3', 'Vinohrady', 'Slezská', '', 2000, 13, '', 13000],
  ['Praha', 'Praha 2', 'Vinohrady', 'náměstí Míru', '', 600, 20, '', 12000], ['Praha', 'Praha 8', 'Karlín', 'Thámova', '', 137, 16, '', 18600],
  ['Ostrava', '', 'Moravská Ostrava', '28. října', '', 117, 15, '', 70200], ['Ostrava', '', 'Mariánské Hory', '28. října', '', 900, 215, '', 70900],
  ['Ostrava', '', 'Poruba', 'Hlavní třída', '', 583, 105, '', 70800],
  ['Lipová-lázně', '', 'Lipová-lázně', '', '', 12, '', '', 79061], ['Lipová-lázně', '', 'Horní Lipová', '', '', 12, '', '', 79063],
  ['Lipová-lázně', '', 'Lipová-lázně', '', 'e', 12, '', '', 79061],
  ['Brno', '', 'Brno-město', 'náměstí Svobody', '', 72, 4, '', 60200], ['Brno', '', 'Staré Brno', 'Nové sady', '', 583, 18, '', 60200],
];
const codes = new Map();
const code = (s) => { if (!codes.has(s)) codes.set(s, 1000 + codes.size); return codes.get(s); };
// Windows-1250 kodér z dekodéru
const enc = new Map(); const dec = new TextDecoder('windows-1250');
for (let i = 0; i < 256; i++) enc.set(dec.decode(Uint8Array.of(i)), i);
const lines = rows.map(([o, m, c, u, t, cd, co, zn, z], i) => [9000001 + i, code('o' + o), o, '', '', m && code(m), m,
  code(o + c), c, u && code(o + u), u, t ? 'č.ev.' : 'č.p.', cd, co, zn, z, '', '', '2011-07-01T00:00:00'].join(';'));
writeFileSync(new URL('./data/cz/vzorek.csv', import.meta.url), Buffer.from([...[H, ...lines, ''].join('\r\n')].map((ch) => enc.get(ch))));

// Slovensko: UTF-8, tvar souboru z data.slovensko.sk
const SK = [
  ['Banská Bystrica', 'Badín', '', 'Banská', 150, '2', '97632'], ['Banská Bystrica', 'Badín', '', 'Banská', 151, '4', '97632'],
  ['Michalovce', 'Jovsa', '', '', 160, '', '07232'], ['Michalovce', 'Jovsa', '', '', 161, '', '07232'],
  ['Bratislava I', 'Bratislava-Staré Mesto', '', 'Hlavné námestie', 1, '1', '81101'], ['Bratislava I', 'Bratislava-Staré Mesto', '', 'Obchodná ulica', 500, '36A', '81106'],
  ['Bratislava II', 'Bratislava-Ružinov', '', 'Hlavná', 77, '5', '82105'], ['Košice I', 'Košice-Staré Mesto', '', 'Hlavná', 12, '5', '04001'],
  ['Prešov', 'Prešov', 'Solivar', 'Ul. Kpt. Nálepku', 90, '7', '08005'], ['Prešov', 'Prešov', 'Prešov', 'Nám. SNP', 91, '3', '08001'],
  ['Bratislava III', 'Bratislava-Nové Mesto', '', '', 10620, '', '83104'], ['Michalovce', 'Jovsa', '', '', 97632, '', '07232'], ['Lučenec', 'Praha', '', '', 4, '', '98511'],
];
writeFileSync(new URL('./data/sk/vzorek.csv', import.meta.url), '\ufeffIDENTIFIKATOR;KRAJ;OKRES;OBEC;CAST_OBCE;ULICA;SUPISNE_CISLO;ORIENTACNE_CISLO_CELE;PSC;ADRBOD_X;ADRBOD_Y\r\n'
  + SK.map(([o, m, c, u, s, n, z], i) => [i === 1 ? '432057A' : 6808021924 + i, 'Kraj', o, m, c, u, s, n, z, '', ''].join(';')).join('\r\n'));
