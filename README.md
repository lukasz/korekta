# Lingwista

Korekta polskiego tekstu w przeglądarce: pisownia, gramatyka i interpunkcja według reguł i słowników LanguageToola,
wykonywane w Web Workerze, bez serwera i bez wysyłania tekstu. Wynik dla tych samych reguł jest identyczny z LanguageToolem
(testy niżej). Lingwista powstał dla aplikacji [Splot](https://splot.ink), która używa go jako osobnego modułu.

Licencja: **LGPL 2.1 lub nowsza** (`LICENSE`); pochodzenie kodu i danych, autorzy i ich licencje: `NOTICE.md`.

## Co jest w środku

- `src/` — silnik (TypeScript bez zależności; w przeglądarce działa po samym usunięciu typów):
  podział na zdania (`sentences.ts`), tokenizer, tager i słownik (`tokenize.ts`, `tagger.ts`, `fsa.ts`),
  ujednoznacznianie (`disambig.ts`), reguły XML (`engine.ts`, `checker.ts`, `load.ts`, `regex.ts`),
  komunikaty i synteza form (`messages.ts`, `synth.ts`), pisownia i podpowiedzi (`spell.ts`, `suggest.ts`,
  `spellsuggest.ts`), słownik projektu (`userdict.ts`), odsiew nakładających się podkreśleń (`overlap.ts`),
  całość (`pipeline.ts`: `Engine.checkParagraphShown(akapit)`) i wątek z protokołem dla edytora (`worker.ts`).
- `data/lt/` — reguły i słowniki LanguageToola 6.9-SNAPSHOT (po reformie pisowni 2026), bez zmian.
- `tools/` — kompilator reguł XML → JSON (`compile.py`), reguł podziału na zdania (`compile-srx.ts`), wzorce odmiany
  wymyślonych słów według końcówki, wyuczone ze słownika (`build-name-models.ts` → `build/name-models.json`: nazwy własne
  oraz rzeczowniki i przymiotniki; słownik projektu odmienia dzięki nim „Borowit” jak „Miłowit”, „Ksylański” jak
  „Feński”, „osnownik” jak „cewnik”), wydanie (`build-dist.ts`).
- `test/` — porównanie z LanguageToolem na tekstach testowych; `oracle/` — programy, które wzorce z LanguageToola tworzą.

## Budowanie i testy

Wymaga Node 23.6+ i Pythona 3.

```bash
npm run build
```

Tworzy `dist/korekta/<wersja>/`: `engine/*.js`, `data/*.gz`, `manifest.json` (rozmiar i SHA-256 każdego pliku po
rozpakowaniu, licencja, adres źródeł), `LICENSE.txt`, `NOTICE.md` i `licenses/`. Ten katalog aplikacja serwuje pod stałym
adresem z wersją, np. `/korekta/0.1.0/`. Kod silnika w wydaniu nie jest minifikowany ani zaciemniany.

```bash
npm test
```

- `test/standalone-check.ts` — surowe trafienia reguł (z regułami „picky”), komunikaty, podpowiedzi i pisownia
  wobec LanguageToola, akapit po akapicie (wzorce `test/data/oracle-{match,msg,spell}-*.jsonl`).
- `test/shown-check.ts` — to, co widzi użytkownik: podkreślenia po odsiewie nakładania i pierwsza podpowiedź każdego
  wobec `lt.check` ograniczonego do reguł obsługiwanych przez silnik (`oracle/shown.sh`).
- `test/dist-check.ts` — zbudowane wydanie przez protokół wątku: wczytanie z manifestu, sprawdzenie, podpowiedzi,
  słownik projektu, licencje w wydaniu.

Teksty testowe: 61 zdań testowych, proza napisana do testów i przykłady z reguł LanguageToola. Testy biorą też
teksty, które leżą tylko lokalnie i nie są publikowane (`.gitignore`).

Wzorce powstają w kontenerze z LanguageToolem (`oracle/run.sh`, `oracle/msg.sh`, `oracle/spell.sh`, `oracle/shown.sh`;
nazwa kontenera w zmiennej `LT_CONTAINER`).

## Użycie w przeglądarce

```js
const base = new URL('/korekta/0.1.0/', location.origin).href;
const w = new Worker(base + 'engine/worker.js', { type: 'module' });
w.postMessage({ type: 'init', base });
// ← { type: 'ready', version, ms }
w.postMessage({ type: 'check', id: 1, paragraphs: ['Wogóle nie wiem.'] });
// ← { type: 'checked', id: 1, results: [[{ kind: 'spelling', from: 0, to: 6, word: 'Wogóle', … }]] }
```

Pełny protokół (podpowiedzi pisowni, słownik projektu) jest opisany na początku `src/worker.ts`. Aplikacja rozmawia
z modułem wyłącznie przez ten protokół, więc zbudowane z tych źródeł wydanie — także zmienione — można podstawić
w miejsce dostarczonego.

## Czego jeszcze nie ma

- Reguł LanguageToola napisanych w Javie poza pisownią (np. niesparowane nawiasy, powtórzone słowa, spacje, myślniki)
  oraz 13 reguł XML: 2 reguły `<regexp>`, 10 z filtrami w Javie (daty, dekady) i `OPATRZYC_W` (odwołanie do tokenu
  z `setpos` we frazie). Frazy (`<phrases>`, `<phraseref>`) są obsługiwane od 2026-12-03.
- Odmiany słów dodanych do słownika projektu, które słownik już zna w innym znaczeniu (np. nazwa „Kwarcyt” przy
  skale „kwarcyt”): takie wpisy są dziś pomijane.
