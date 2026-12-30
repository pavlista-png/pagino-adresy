# Adresy: kontrola adres, e-mailů a telefonů

Vlastní náhrada Foxentry pro pagino.cz. Našeptává adresy v košíku, ověřuje je proti státnímu registru RÚIAN a nabízí opravu překlepů. Kontroluje také e-mail a telefon. Adresy umí jen české, telefony i zahraniční.

## 1. Stav

| Část | Stav |
|---|---|
| Vyhledávání a ověřování adres | hotové, ověřené na skutečných datech (3 024 881 adres k 30. 11. 2026) |
| Kontrola e-mailu a telefonu | hotová, automaticky otestovaná; dotaz do DNS zatím jen s náhradními odpověďmi |
| Skript do formuláře | hotový, otestovaný v Chromiu na zkušební stránce |
| Import dat z ČÚZK | ověřený na skutečném souboru; automatické stažení **zatím nevyzkoušené** |
| Nasazení a měsíční obnova (`deploy.sh`) | napsané a projeté nanečisto, **v Google Cloudu zatím nespuštěné** |
| Skutečný košík na pagino.cz | **zatím nevyzkoušený** |
| Slovenské adresy | nejsou |

### Přesnost na skutečných datech

Zkouška na 1 292 náhodných adresách, u nichž se vstup záměrně pokazil. „Nalezeno“ znamená, že služba správnou adresu potvrdila, opravila na ni, nebo ji nabídla.

| Úprava vstupu | Nalezeno |
|---|---|
| bez diakritiky | 100 % |
| jen orientační nebo jen popisné číslo | 100 % |
| město s částí obce (`Ostrava - Poruba`) | 100 % |
| PSČ vedle o jedničku | 99,8 % |
| prohozená dvě písmena v ulici | 97,8 % |

Mezera uprostřed slova a překlep ve třípísmenném slově (`nmá.`) se nenajdou. U vesnic, kde je stejné číslo ve více částech, nejde bez názvu části určit, která je správná.

## 2. Jak to funguje

```
Košík (prohlížeč) ──POST /suggest, /validate, /email…──► Služba adres ◄── měsíčně CSV z ČÚZK
      │ objednávka                                          ▲
      ▼                                                     │ POST /validate (volitelné)
    Golem ──────────────────────────────────────────────────┘
```

- **Služba** je program v Node.js 22 s jedinou knihovnou (`libphonenumber-js` pro telefony). Do databáze Golemu nesahá.
- **Databáze** je jeden soubor SQLite, který vzniká při sestavení a za provozu se nemění.
- **Ulice a obce** drží služba v paměti, čísla domů čte ze souboru.
- **Výpadek** nesmí zastavit objednávku. Skript čeká na odpověď nejvýš 3 sekundy a formulář pak funguje jako obyčejný.

### Vyhledávání

1. Dotaz se převede na malá písmena bez diakritiky a rozepíšou se zkratky (`nám.` → `namesti`).
2. Oddělí se PSČ, pražský obvod, číslo domu a slova. Číslo v názvu ulice (28. října) se nebere jako číslo domu.
3. Hledají se místa, která obsahují všechna slova, stačí i začátek slova.
4. Když se nic nenajde, zkusí se překlepy: 1 chyba u slov se 4–7 písmeny, 2 chyby u delších.
5. Výsledky se řadí podle přesnosti a velikosti ulice a obce.

## 3. Sandbox

### Na počítači

Potřebujete Node.js 22.13 nebo novější.

```bash
npm install
npm run sandbox
```

Otevřete http://localhost:8080/demo. Sandbox běží na 19 zkušebních adresách, například:

| Zadání | Co se má stát |
|---|---|
| `slezska 13` do ulice | nabídne Jeseník i Prahu |
| `thamova`, pak `137` | po výběru ulice pokračuje číslem |
| `Slezksá 1304/1a`, `Jeseník`, `79002` | nabídne opravu ulice i PSČ |
| `Slezská 999`, `Jeseník`, `79001` | upozorní na neznámé číslo |
| země Slovensko | adresy nenašeptává |
| e-mail `jan@gmial.com` | nabídne `jan@gmail.com` |
| telefon `0905 123 456` | nabídne slovenské číslo +421 |

Kódy a většina čísel ve vzorku jsou smyšlené.

### S plnými daty

```bash
npm run import                 # stáhne poslední export z ČÚZK
npm run check                  # ověří 1 000 náhodných adres
SANDBOX=1 npm start            # http://localhost:8080/demo
```

Automatické stažení potřebuje program `unzip`. Ručně stažený soubor se načte takto: `npm run import -- cesta/k/souboru.zip`.

Ve Windows použijte WSL nebo Google Cloud Shell. Sandbox na vzorku jde v PowerShellu spustit i bez nich:

```powershell
npm install
npm run sample
$env:SANDBOX="1"; npm start
```

## 4. Nasazení na Cloud Run

V Google Cloud Shell, ve složce projektu:

```bash
export PROJECT=id-vaseho-projektu
./deploy.sh sandbox     # služba adresy-sandbox, stránka /demo
./deploy.sh prod        # služba adresy, bez /demo
```

Projekt musí mít zapnutou fakturaci. Doporučujeme samostatný projekt, například `pagino-adresy`. Skript všechno potřebné založí sám a lze ho spouštět opakovaně:

1. zapne služby Google Cloud a založí úložiště a dva účty: `adresy-obnova` smí jen sestavovat a nasazovat, `adresy-web` nemá žádná oprávnění,
2. nahraje kód do soukromého úložiště,
3. stáhne data z ČÚZK, zkontroluje je a sestaví službu,
4. nasadí ji,
5. nastaví měsíční obnovu.

Služba je veřejně dostupná, protože ji volá prohlížeč zákazníka.

**Pojistky:** sestavení skončí chybou a dál běží předchozí verze, když je v datech méně než 2,5 milionu adres, nebo se při kontrole nenajde víc než 5 % náhodných adres.

**Paměť:** nastaven je 1 GB, se skutečnými daty služba v testu zabrala nejvýš 380 MB.

**Studený start:** po delší nečinnosti trvá první dotaz několik sekund a našeptání se nemusí stihnout. Pro ostrý provoz lze držet jednu instanci stále zapnutou: `MIN=1 ./deploy.sh prod`. To už se ale průběžně platí.

**Vlastní adresa:** `adresy.pagino.cz` se přiřazuje v nastavení Cloud Run nebo přes load balancer a záznamem v DNS.

### Nastavení

| Proměnná | Výchozí | Význam |
|---|---|---|
| `PORT` | 8080 | port |
| `DB` | `data/adresy.db` | soubor s databází |
| `ALLOWED_ORIGINS` | pagino.cz s www i bez | weby, které smí službu volat z prohlížeče; `*` = všechny |
| `RATE_LIMIT` | 300 | dotazů za minutu z jedné IP na jednu instanci |
| `SANDBOX` | vypnuto | `1` zapne stránku `/demo` |

`ALLOWED_ORIGINS` omezuje jen prohlížeče. Volání ze serveru nezastaví, tomu brání pouze limit dotazů.

## 5. Vložení do košíku

Skript vložte přímo do šablony, ne přes Google Tag Manager. Tam by se bez souhlasu s cookies nemusel spustit.

```html
<script src="https://ADRESA-SLUZBY/adresy.js"></script>
<script>
  Adresy.attach({
    street: '#ulice', city: '#mesto', zip: '#psc', country: '#zeme',
    onResult: (r) => {
      document.querySelector('#ruian').value = r.address?.ruian ?? '';
      document.querySelector('#adresa_stav').value = r.status;
    },
  });
</script>
```

Selektory jsou příklady, je potřeba dosadit skutečné. Skrytá pole `#ruian` a `#adresa_stav` jsou nepovinná.

| Volba | Povinná | Význam |
|---|---|---|
| `street`, `city`, `zip` | ano | pole formuláře (selektor nebo prvek) |
| `country` | ne | pole země; mimo Česko se skript vypne. Rozumí hodnotám `CZ`, `CZE`, `Česko`, `Česká republika` |
| `message` | ne | prvek, do kterého se vypíše upozornění; jinak je pod PSČ |
| `onResult` | ne | funkce, která dostane výsledek kontroly |

- **Více adres:** pro fakturační a doručovací adresu zavolejte `attach` dvakrát.
- **Dynamický košík:** `attach` volejte, až když jsou pole na stránce. Opakované volání nevadí.
- **Vzhled:** upravuje se v CSS přes třídy `.adr-list` a `.adr-msg`.
- **Blokování:** podle `status` nikdy nezakazujte odeslání objednávky. Novostavba v registru ještě být nemusí.

### E-mail a telefon

```html
<script>
  Adresy.email('#email');
  Adresy.phone('#telefon', { country: '#zeme', onResult: (r) => {
    document.querySelector('#telefon_e164').value = r.phone ?? '';
  } });
</script>
```

Kontrola proběhne po opuštění pole. Pod polem se ukáže upozornění a případně návrh, který zákazník přijme kliknutím. Nic se nemění bez něj. Volby `message` a `onResult` fungují stejně jako u adresy.

## 6. API

Všechny dotazy jsou `POST` s tělem JSON. Adresy záměrně nejdou v URL, aby se nezapsaly do protokolu hostingu.

### `POST /suggest`: našeptání adresy

```json
{ "q": "slezska 13", "city": "Jeseník", "zip": "", "limit": 8 }
```

```json
{ "items": [ {
  "type": "address", "label": "Slezská 160/13, 790 01 Jeseník",
  "street": "Slezská 160/13", "streetName": "Slezská", "number": "160/13",
  "evidence": false, "part": "Jeseník", "city": "Jeseník", "zip": "790 01", "ruian": 9000002
} ] }
```

Povinné je jen `q`. Bez čísla domu se vrací položky `"type": "street"`, které mají jen `label`, `street`, `city` a `zip`. PSČ je u nich `null`, když jich ulice má víc.

### `POST /city`: našeptání města nebo PSČ

```json
{ "q": "790" }
```

Vrací `{ "items": [ { "city": "Jeseník", "zip": "790 01" } ] }`. PSČ je `null`, když jich obec má víc.

### `POST /validate`: ověření adresy

```json
{ "street": "Slezksá 1304/1a", "city": "Jeseník", "zip": "79002" }
```

Vrací `status`, `address`, `changes` a `suggestions`.

| `status` | Význam | Doporučení |
|---|---|---|
| `valid` | adresa existuje | použít `address` |
| `corrected` | nalezena po opravě; `changes` říká, co se liší (`street`, `city`, `zip`) | nechat potvrdit zákazníka |
| `ambiguous` | odpovídá víc adres | nechat vybrat ze `suggestions` |
| `unknown_number` | ulice existuje, číslo ne | upozornit |
| `missing_number` | chybí číslo domu | upozornit |
| `not_found` | nenalezeno | upozornit, neblokovat |

Rozdíl jen v diakritice, velikosti písmen nebo doplnění čísla (`13` → `160/13`) se nepočítá jako oprava. Skript ve formuláři navíc hlásí stav `unavailable`, když služba neodpoví.

### `POST /email`

```json
{ "email": "jan@gmial.com" }
```

```json
{ "status": "suggestion", "email": "jan@gmial.com", "suggestion": "jan@gmail.com", "domainChecked": false, "reason": "domain_typo" }
```

| `status` | Význam |
|---|---|
| `valid` | zápis je v pořádku a doména přijímá poštu; při `domainChecked: false` se doména neověřovala v DNS (velké známé služby, nebo DNS neodpovědělo) |
| `suggestion` | nejspíš překlep, návrh je v `suggestion` |
| `domain_not_found` | doména neexistuje nebo nepřijímá poštu |
| `invalid` | špatný zápis |

**Co kontrola nepozná:** jestli existuje konkrétní schránka. Ptát se cizího poštovního serveru je nespolehlivé, Cloud Run odchozí poštovní spojení na portu 25 blokuje a hromadné dotazy kazí pověst odesílatele. Jistotu dá jen doručený e-mail, takže se vyplatí sledovat nedoručená potvrzení objednávek.

Seznam známých domén a častých překlepů je v `src/contact.js` (`KNOWN`, `REAL`, `WRONG`).

### `POST /phone`

```json
{ "phone": "777 123 456", "country": "CZ" }
```

```json
{ "status": "valid", "phone": "+420777123456", "formatted": "+420 777 123 456", "country": "CZ", "mobile": true, "suggestion": null, "reason": null }
```

- `status` je `valid`, `suggestion` nebo `invalid`. `reason` upřesní důvod: `too_short`, `too_long`, `not_assigned`, `format`, `prefix`, `country`.
- `phone` je jednotný tvar vhodný pro dopravce a SMS.
- `mobile: false` znamená pevnou linku, na kterou nemusí jít poslat SMS o doručení.
- Bez `country` se počítá s Českem. Placené linky (900, 906, 909) se odmítnou.

**Co kontrola nepozná:** jestli je číslo opravdu zapojené a čí je. Na to jsou jen placené služby operátorů.

### `GET /health`

Vrací počet adres (`rows`), datum exportu (`data`), jeho stáří ve dnech (`ageDays`) a čas sestavení (`created`). `stale: true` znamená data starší než 70 dní, tedy že automatická obnova nejspíš neběží.

### Chyby

`400` neplatný JSON, `405` jiná metoda než POST, `413` moc dat, `429` překročený limit, `500` chyba služby.

## 7. Volání z Golemu (volitelné)

Hodí se pro ručně zadané objednávky a jako druhá kontrola před předáním dopravci. Příklad v PHP:

```php
function overAdresu(string $ulice, string $mesto, string $psc): ?array {
    $ch = curl_init('https://ADRESA-SLUZBY/validate');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode(['street' => $ulice, 'city' => $mesto, 'zip' => $psc]),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 3,
    ]);
    $out = curl_exec($ch);
    $ok = curl_getinfo($ch, CURLINFO_RESPONSE_CODE) === 200;
    return $ok ? json_decode($out, true) : null; // null = služba neodpověděla, objednávku pustit dál
}
```

Adresu neopravujte bez potvrzení. Jiný stav než `valid` jen označte obsluze. Při hromadné kontrole starých objednávek počítejte s limitem 300 dotazů za minutu.

## 8. Aktualizace dat

Obnova je automatická. ČÚZK vydává export jednou měsíčně k poslednímu dni měsíce. Cloud Scheduler 3. a 10. den v měsíci ve 3:17 spustí sestavení, které:

1. stáhne nejnovější export přímo z ČÚZK; když ještě není venku, vezme předchozí,
2. data zkontroluje,
3. vymění verzi sandboxu i ostré služby, pokud jsou nasazené.

Druhý termín je záloha pro případ, že ČÚZK vydá data později nebo stahování selže. Běží to celé v Google Cloudu, nic se nestahuje ručně.

- **Spustit hned:** `gcloud scheduler jobs run adresy-obnova --location=europe-west1`
- **Zkontrolovat:** `/health`, položky `data` a `stale`
- **Obnova používá kód z posledního `./deploy.sh`.** Změna v Gitu se sama nenasadí.

## 9. Osobní údaje a licence

- Služba zadané adresy, e-maily ani telefony neukládá a nezapisuje. Hosting si ale ve svém protokolu vede IP adresy a časy dotazů.
- U e-mailu se do DNS posílá jen doména za zavináčem.
- Zpracování na Google Cloud uveďte v zásadách ochrany osobních údajů.
- Data jsou pod licencí CC BY 4.0. Na web, třeba do obchodních podmínek, patří uvedení zdroje: „Adresy: ČÚZK, RÚIAN“.

## 10. Testy a řešení potíží

`npm test` spustí všechny testy. Po každé změně v `src/` je pusťte znovu.

| Potíž | Příčina a řešení |
|---|---|
| Nic se nenašeptává, v konzoli je chyba CORS | web chybí v `ALLOWED_ORIGINS` |
| „pole formuláře nenalezena“ v konzoli | špatný selektor, nebo se `attach` zavolal dřív, než se pole načetla |
| Našeptání chodí jen občas | studený start, nasadit s `MIN=1` |
| Import hlásí „chybí sloupec“ | ČÚZK změnil formát, upravit `COLS` v `src/import.js` |
| Import hlásí málo adres | neúplné stažení, spustit znovu |
| Existující adresa se nenajde | ověřit ji na vdp.cuzk.gov.cz; když tam je, doplnit ji jako test |

## 11. Soubory

| Soubor | Účel |
|---|---|
| `src/import.js` | stažení a převod dat z ČÚZK |
| `src/text.js` | úprava textu, zkratky, překlepy |
| `src/engine.js` | vyhledávání a ověřování adres |
| `src/contact.js` | kontrola e-mailu a telefonu |
| `src/server.js` | HTTP rozhraní |
| `src/check.js` | kontrola databáze před nasazením |
| `public/adresy.js` | skript do košíku |
| `public/demo.html` | zkušební stránka |
| `deploy.sh`, `Dockerfile` | nasazení a měsíční obnova |
| `test/` | testy a zkušební data |

## 12. Než to půjde do ostrého provozu

1. Nasadit sandbox: `./deploy.sh sandbox`.
2. Jednou ručně spustit obnovu a ověřit v `/health`, že proběhla.
3. Vyzkoušet aspoň 50 skutečných adres z objednávek, včetně vesnic bez ulic, a několik firemních e-mailů.
4. Vložit skript do testovací verze košíku a projít objednávku na počítači i mobilu. Doplnit zdroj dat a zásady ochrany osobních údajů.
5. Nasadit ostrou verzi a první týden sledovat podíl stavů `not_found` a `unknown_number`.
