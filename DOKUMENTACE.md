# Adresy: kontrola adres, e-mailů a telefonů

Vlastní náhrada Foxentry pro pagino.cz. Našeptává adresy v košíku, ověřuje je proti státním registrům (RÚIAN v Česku, Register adries na Slovensku) a nabízí opravu překlepů. Kontroluje také e-mail a telefon. Adresy umí české a slovenské, telefony i z jiných zemí.

## 1. Stav

| Část | Stav |
|---|---|
| Vyhledávání a ověřování adres | hotové, ověřené na skutečných datech (3 024 881 adres k 30. 11. 2026) |
| Kontrola e-mailu a telefonu | hotová, ověřená v sandboxu včetně dotazů do DNS |
| Skript do formuláře | hotový, otestovaný v Chromiu na zkušební stránce, česky i slovensky |
| Slovenské adresy | hotové, 1 745 963 adres (srpen 2026); vynecháno 449 adres bez PSČ |
| Sandbox na Cloud Run | běží od 30. 12. 2026, projekt `pagino-adresy`, odpověď kolem 0,06–0,1 s |
| Stahování dat a měsíční obnova | nastavené a ručně vyzkoušené 30. 12. 2026 |
| Upozornění na útratu | 100 Kč měsíčně, e-mail při 50 % a 100 %; službu nevypíná |
| Ostrá služba `adresy` | **zatím nenasazená** |
| Prostředník a košík na pagino.cz | **zatím nenasazené**, prostředník ověřený na zkušebním serveru |

### Přesnost na skutečných datech

Zkouška na 1 292 náhodných českých adresách, u nichž se vstup záměrně pokazil. „Nalezeno“ znamená, že služba správnou adresu potvrdila, opravila na ni, nebo ji nabídla.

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
Košík (prohlížeč) ──► pagino.cz/adresy/… (proxy.php, přidá klíč) ──► Služba adres ◄── ČÚZK, data.slovensko.sk
      │ objednávka                                                       ▲
      ▼                                                                  │ POST /validate s klíčem (volitelné)
    Golem ───────────────────────────────────────────────────────────────┘
```

- **Služba je zamčená.** Bez klíče v hlavičce `X-Api-Key` nic nevrátí. Klíč zná jen server pagino.cz, v prohlížeči zákazníka se neobjeví.
- **Skript do košíku** leží přímo na pagino.cz, ze služby se do stránky žádný kód nenačítá.
- **Služba** je program v Node.js 22 s jedinou knihovnou (`libphonenumber-js` pro telefony). Do databáze Golemu nesahá.
- **Databáze** jsou dva soubory SQLite (`cz.db`, `sk.db`), které vznikají při sestavení a za provozu se nemění.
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
| země Slovensko, `banska 2` | nabídne Banská 150/2, Badín |
| e-mail `jan@gmial.com` | nabídne `jan@gmail.com` |
| telefon `0905 123 456` | nabídne slovenské číslo +421 |

Kódy a většina čísel ve vzorku jsou smyšlené.

### S plnými daty

```bash
node src/import.js cz          # stáhne poslední export z ČÚZK
node src/import.js sk          # stáhne poslední Register adries
npm run check                  # ověří 1 000 náhodných adres z každé země
SANDBOX=1 npm start            # http://localhost:8080/demo
```

Automatické stažení potřebuje program `unzip`. Ručně stažený soubor se načte takto: `node src/import.js cz cesta/k/souboru.zip`.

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
3. vytvoří náhodný klíč v Secret Manageru, stáhne česká a slovenská data, zkontroluje je a sestaví službu,
4. nasadí ji,
5. nastaví měsíční obnovu.

Adresa služby je na internetu dosažitelná, ale bez klíče vrací chybu `401`. Sandbox a ostrá služba mají každý svůj klíč: `adresy-sandbox-klic` a `adresy-klic`.

Odkaz do sandboxu obsahuje klíč za znakem `#`. Neposílejte ho veřejně.

**Výměna klíče:** přidat novou verzi v Secret Manageru, znovu spustit `./deploy.sh` a změnit ho na serveru pagino.cz.

**Pojistky:** sestavení skončí chybou a dál běží předchozí verze, když je v datech méně než 2,5 milionu českých nebo 1,4 milionu slovenských adres, nebo se při kontrole nenajde víc než 5 % náhodných adres.

**Paměť:** nastaven je 1 GB, se skutečnými daty služba v testu zabrala nejvýš 380 MB.

**Studený start:** po delší nečinnosti trvá první dotaz několik sekund a našeptání se nemusí stihnout.

**Listopad a prosinec:** ostrá služba je v těchto měsících stále zapnutá, takže první dotaz nečeká. Zapne ji 1. listopadu a vypne 1. ledna stejná automatika, která stahuje adresy. Nic se nenastavuje ručně.

### Nastavení

| Proměnná | Výchozí | Význam |
|---|---|---|
| `PORT` | 8080 | port |
| `DATA` | `data` | složka s databázemi `cz.db` a `sk.db` |
| `API_KEY` | prázdný | klíč; na Cloud Run se bez něj služba nespustí |
| `RATE_LIMIT` | 300 | dotazů za minutu na jednoho zákazníka a instanci |
| `SANDBOX` | vypnuto | `1` zapne stránku `/demo` |

## 5. Vložení do košíku

**1. Prostředník na serveru.** Soubor `integrace/proxy.php` nasaďte tak, aby obsluhoval `POST /adresy/suggest`, `/adresy/city`, `/adresy/validate`, `/adresy/email` a `/adresy/phone`. Nastavte mu proměnné prostředí `ADRESY_URL` (adresa služby) a `ADRESY_KLIC` (klíč). Klíč nepatří do Gitu ani do šablony. Pokud je před webem CDN, je nutné v souboru dosadit skutečnou IP zákazníka, jinak budou mít všichni společný limit.

Když web neběží na PHP, stačí stejné chování přepsat: povolit jen těchto pět cest, omezit tělo na 4 000 znaků, přidat `X-Api-Key` a `X-Client-IP`, čekat nejvýš 3 sekundy.

**2. Skript.** Soubor `public/adresy.js` zkopírujte na pagino.cz a vložte ho přímo do šablony, ne přes Google Tag Manager. Tam by se bez souhlasu s cookies nemusel spustit.

```html
<script src="/js/adresy.js" data-api="/adresy"></script>
<script>
  Adresy.attach({
    street: '#ulice', city: '#mesto', zip: '#psc', country: '#zeme',
    onResult: (r) => {
      document.querySelector('#adresa_kod').value = r.address?.code ?? '';
      document.querySelector('#adresa_stav').value = r.status;
    },
  });
</script>
```

Selektory jsou příklady, je potřeba dosadit skutečné. Skrytá pole `#adresa_kod` a `#adresa_stav` jsou nepovinná.

| Volba | Povinná | Význam |
|---|---|---|
| `street`, `city`, `zip` | ano | pole formuláře (selektor nebo prvek) |
| `country` | ne | pole země; rozumí `CZ`, `CZE`, `Česko`, `Česká republika`, `SK`, `SVK`, `Slovensko`, `Slovenská republika`; u jiných zemí se adresy nekontrolují |
| `defaultCountry` | ne | `CZ` nebo `SK`, když formulář pole země nemá |
| `message` | ne | prvek, do kterého se vypíše upozornění; jinak je pod PSČ |
| `onResult` | ne | funkce, která dostane výsledek kontroly |

- **pagino.sk:** když má stránka `<html lang="sk">`, jsou texty slovensky a bez pole země se hledá na Slovensku. Jazyk jde vynutit přes `data-lang="sk"` u skriptu.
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

Všechny dotazy jsou `POST` s tělem JSON a hlavičkou `X-Api-Key`. U adres se posílá `country` (`CZ` nebo `SK`), bez něj se počítá s Českem. Adresy záměrně nejdou v URL, aby se nezapsaly do protokolu hostingu.

### `POST /suggest`: našeptání adresy

```json
{ "q": "slezska 13", "city": "Jeseník", "zip": "", "country": "CZ", "limit": 8 }
```

```json
{ "items": [ {
  "type": "address", "label": "Slezská 160/13, 790 01 Jeseník",
  "street": "Slezská 160/13", "streetName": "Slezská", "number": "160/13",
  "evidence": false, "part": "Jeseník", "city": "Jeseník", "zip": "790 01", "country": "CZ", "code": 9000002
} ] }
```

`code` je kód adresního místa RÚIAN, na Slovensku identifikátor adresy. Povinné je jen `q`. Bez čísla domu se vrací položky `"type": "street"`, které mají jen `label`, `street`, `city` a `zip`. PSČ je u nich `null`, když jich ulice má víc.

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
| `unsupported_country` | jiná země než Česko a Slovensko | nic neukazovat |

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

Funguje bez klíče. Pro `CZ` i `SK` vrací počet adres (`rows`), datum dat (`data`), jejich stáří ve dnech (`ageDays`) a čas sestavení (`created`). `stale: true` znamená podezřele stará data: přes 70 dní u Česka, přes 300 u Slovenska.

### Chyby

`400` neplatný JSON, `401` chybí klíč, `405` jiná metoda než POST, `413` moc dat, `429` překročený limit, `500` chyba služby.

## 7. Volání z Golemu (volitelné)

Hodí se pro ručně zadané objednávky a jako druhá kontrola před předáním dopravci. Příklad v PHP:

```php
function overAdresu(string $ulice, string $mesto, string $psc, string $zeme = 'CZ'): ?array {
    $ch = curl_init('https://ADRESA-SLUZBY/validate');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode(['street' => $ulice, 'city' => $mesto, 'zip' => $psc, 'country' => $zeme]),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'X-Api-Key: ' . getenv('ADRESY_KLIC')],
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

Obnova je automatická. Cloud Scheduler 1., 3. a 10. den v měsíci ve 3:17 spustí sestavení, které:

1. nastaví sezónní provoz (listopad a prosinec stále zapnuto),
2. stáhne nejnovější česká data z ČÚZK; když ještě nejsou venku, vezme předchozí,
3. v katalogu data.slovensko.sk najde aktuální slovenský soubor a stáhne ho,
4. obě sady zkontroluje a vymění verzi sandboxu i ostré služby, pokud jsou nasazené.

ČÚZK vydává data měsíčně, Slovensko zhruba po čtvrtletích.

Víc termínů je záloha pro případ, že data vyjdou později nebo stahování selže. Když selže kterákoli země, zůstane běžet předchozí verze celá. Běží to celé v Google Cloudu, nic se nestahuje ručně.

- **Spustit hned:** `gcloud scheduler jobs run adresy-obnova --location=europe-west1`
- **Zkontrolovat:** `/health`, položky `data` a `stale`
- **Obnova používá kód z posledního `./deploy.sh`.** Změna v Gitu se sama nenasadí.

## 9. Osobní údaje a licence

- Služba zadané adresy, e-maily ani telefony neukládá a nezapisuje. Hosting si ale ve svém protokolu vede IP adresy a časy dotazů.
- U e-mailu se do DNS posílá jen doména za zavináčem.
- Zpracování na Google Cloud uveďte v zásadách ochrany osobních údajů.
- Data jsou pod licencí CC BY 4.0. Na web, třeba do obchodních podmínek, patří uvedení zdroje: „Adresy: ČÚZK, RÚIAN“. Slovenský Register adries je pod licencí CC0, zdroj uvádět nemusíte.

## 10. Testy a řešení potíží

`npm test` spustí všechny testy. Po každé změně v `src/` je pusťte znovu.

| Potíž | Příčina a řešení |
|---|---|
| Nic se nenašeptává, dotazy vrací 503 | služba neběží, nebo prostředník nemá správný `ADRESY_URL` či `ADRESY_KLIC` |
| „pole formuláře nenalezena“ v konzoli | špatný selektor, nebo se `attach` zavolal dřív, než se pole načetla |
| Našeptání chodí jen občas | studený start, mimo sezónu je to v pořádku, v listopadu a prosinci zkontrolovat `/health` a Cloud Scheduler |
| Import hlásí „chybí sloupec“ | změnil se formát dat, upravit `COLS` v `src/import.js` |
| Import hlásí málo adres | neúplné stažení, spustit znovu |
| Existující adresa se nenajde | ověřit ji na vdp.cuzk.gov.cz; když tam je, doplnit ji jako test |

## 11. Soubory

| Soubor | Účel |
|---|---|
| `src/import.js` | stažení a převod českých a slovenských dat |
| `src/text.js` | úprava textu, zkratky, překlepy |
| `src/engine.js` | vyhledávání a ověřování adres |
| `src/contact.js` | kontrola e-mailu a telefonu |
| `src/server.js` | HTTP rozhraní |
| `src/check.js` | kontrola databáze před nasazením |
| `public/adresy.js` | skript do košíku |
| `integrace/proxy.php` | prostředník na serveru pagino.cz |
| `cloudbuild.json` | postup sestavení a měsíční obnovy |
| `public/demo.html`, `demo.js` | zkušební stránka |
| `deploy.sh`, `Dockerfile` | nasazení a měsíční obnova |
| `test/` | testy a zkušební data |

## 12. Než to půjde do ostrého provozu

1. Vyzkoušet aspoň 50 skutečných adres z objednávek, včetně vesnic bez ulic, a několik firemních e-mailů.
2. Nasadit ostrou službu (`./deploy.sh prod`), prostředníka a jeho klíč.
3. Vložit skript do testovací verze košíku a projít objednávku na počítači i mobilu. Doplnit zdroj dat a zásady ochrany osobních údajů.
4. Pustit ho naostro a první týden sledovat podíl stavů `not_found` a `unknown_number`.
