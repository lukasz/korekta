# Korekta

Korekta polskiego tekstu w przeglądarce: pisownia, gramatyka i interpunkcja według reguł i słowników LanguageToola,
wykonywane w Web Workerze, bez serwera i bez wysyłania tekstu. Wynik dla tych samych reguł jest identyczny z LanguageToolem
(testy niżej). Korekta powstała dla aplikacji [Splot](https://splot.ink), która używa jej jako osobnego modułu.

Licencja: **LGPL 2.1 lub nowsza** (`LICENSE`); pochodzenie kodu i danych, autorzy i ich licencje: `NOTICE.md`.

## Co jest w środku

- `src/` — silnik (TypeScript bez zależności; w przeglądarce działa po samym usunięciu typów):
  podział na zdania (`sentences.ts`), tokenizer, tager i słownik (`tokenize.ts`, `tagger.ts`, `fsa.ts`),
  ujednoznacznianie (`disambig.ts`), reguły XML (`engine.ts`, `checker.ts`, `load.ts`, `regex.ts`), reguły napisane
  w LanguageToolu w Javie (`javarules.ts`: spacje, przecinki i nawiasy, wielka litera na początku zdania, powtórzone
  słowa, niesparowane nawiasy i cudzysłowy), komunikaty i synteza form (`messages.ts`, `synth.ts`), pisownia i podpowiedzi (`spell.ts`, `suggest.ts`,
  `spellsuggest.ts`), słownik projektu (`userdict.ts`), odsiew nakładających się podkreśleń (`overlap.ts`),
  całość (`pipeline.ts`: `Engine.checkParagraphShown(akapit)`), punkt rozszerzeń dla własnych reguł i podpowiedzi
  spoza LanguageToola (`extension.ts`) i wątek z protokołem dla edytora (`worker.ts`).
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
adresem z wersją, np. `/korekta/0.2.0/`. Kod silnika w wydaniu nie jest minifikowany ani zaciemniany.

```bash
npm test
```

- `test/standalone-check.ts` — surowe trafienia reguł XML (z regułami „picky”) i reguł Javy, komunikaty, podpowiedzi
  i pisownia wobec LanguageToola, akapit po akapicie (wzorce `test/data/oracle-{match,msg,spell,java}-*.jsonl`).
- `test/shown-check.ts` — to, co widzi użytkownik: podkreślenia po odsiewie nakładania i pierwsza podpowiedź każdego
  wobec `lt.check` ograniczonego do reguł obsługiwanych przez silnik (`oracle/shown.sh`).
- `test/odstepstwa-check.ts` — celowe odstępstwo od LanguageToola (opcja silnika, w testach zgodności wyłączona):
  “…” i „…" (prosty znak zamykający) jako pary cudzysłowów (`extraQuotePairs`).
- `test/extension-check.ts` — punkt rozszerzeń (`src/extension.ts`): każde wpięcie na rozszerzeniu testowym,
  kontekst sprawdzenia w `ParagraphView.context` i klucz pamięci wyników wątku.
- `test/userdict-check.ts` — słownik projektu: formy, które wnosi wpis (nazwa równa rzeczownikowi, nazwa
  w dopełniaczu liczby mnogiej, rodzaj nazwy), i ich skutek w sprawdzaniu akapitu.
- `test/dist-check.ts` — zbudowane wydanie przez protokół wątku: wczytanie z manifestu, sprawdzenie, podpowiedzi,
  słownik projektu (także słowa znane słownikowi w innym znaczeniu i rodzaj nazwy), odmiana wpisu (`inflect`), rozszerzenia z `init`
  (pliki testowe `test/rozszerzenia/`; nieudane są pomijane), kontekst sprawdzenia w rozszerzeniu i w pamięci wyników
  wątku, licencje w wydaniu.

Teksty testowe: 61 zdań testowych, proza napisana do testów, tekst wywołujący reguły Javy (`java.txt`: przypadki
graniczne, nakładania z pisownią i regułami XML, twarde spacje) i przykłady z reguł LanguageToola. Testy biorą też
teksty, które leżą tylko lokalnie i nie są publikowane (`.gitignore`).

Wzorce powstają w kontenerze z LanguageToolem (`oracle/run.sh` — także `java` i `javarules`, `oracle/msg.sh`,
`oracle/spell.sh`, `oracle/shown.sh`; nazwa kontenera w zmiennej `LT_CONTAINER`).

## Użycie w przeglądarce

```js
const base = new URL('/korekta/0.2.0/', location.origin).href;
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

- Czterech reguł LanguageToola napisanych w Javie: złożenia (`PL_COMPOUNDS`), proste zamiany (`PL_SIMPLE_REPLACE`),
  spójność zapisu (`PL_WORD_COHERENCY`), myślniki (`DASH_RULE`).
- 13 reguł XML: 2 reguły `<regexp>`, 10 z filtrami w Javie (daty, dekady) i `OPATRZYC_W` (odwołanie do tokenu
  z `setpos` we frazie). Frazy (`<phrases>`, `<phraseref>`) są obsługiwane od wersji 0.2.0.

## Zmiany

- **0.6.2** — odsiew po odsiewie nakładania (`keepShown`), bez zmiany wyników bez niego. Trafienie, które rozszerzenie
  w nim zdejmie, dalej zasłania to, co zasłaniało; zdjęte wcześniej (`keepGrammar`, `keepJava`) odsłania trafienie
  pod sobą. `ExtensionHost.keepsShown` mówi rozszerzeniu, że silnik ten hak woła.
- **0.6.1** — dwa wpięcia dla rozszerzeń, bez zmiany wyników bez nich. Odsiew trafień reguł Javy (`keepJava`: nawiasy
  i cudzysłowy bez pary, wielka litera na początku zdania i inne poza pisownią) — dotąd omijały odsiew rozszerzeń.
  Tryb rygorystyczny w kontekście sprawdzenia (`ParagraphContext.rigorous`, w wątku `check` z `context.rigorous: true`):
  silnik go nie interpretuje, rozszerzenie może wtedy pokazać uwagi, które zwykle ukrywa; pamięć wyników go rozróżnia.
- **0.6.0** — zapis tekstu w kontekście sprawdzenia (`ParagraphContext.notation`, w wątku `check` z
  `context.notation`): płaska mapa tekst → tekst, którą aplikacja opisuje wybrany zapis, np. `{ dash: '–' }` — rodzaj
  myślnika. Silnik jej nie interpretuje; czytają ją rozszerzenia (`ParagraphView.context.notation`). Wątek bierze
  z pola tylko pary z wartością tekstową; pamięć wyników rozróżnia każdą parę. Bez pola albo bez takich par wynik
  i pamięć jak w 0.5.0.
- **0.5.0** — słownik projektu, rodzaj nazwy. Wpis słownika w wątku (`userWords`, `tryWord`, `inflect`) może podać,
  czego nazwą jest słowo: `entity: 'person' | 'group' | 'thing' | 'place' | 'other'` (osoba, grupa ludzi, rzecz
  odmieniana jak imię, miejsce, inne). Formy osobowe z 0.4.1 dostają tylko osoby i grupy: nazwa miejsca albo rzeczy
  równa rzeczownikowi odmienia się jak słowo pospolite („Stare Miasto” — bez „Miastowie”, „Miastów”; „Kwarcyt” jako
  skała — bez „Kwarcyta”), a słowo na -ów w nazwie miejsca odmienia się tylko jak nazwa miejscowa („Tarnobrzowa”, bez
  „Tarnobrzom”). Rzecz, która nosi imię i odmienia się jak ono (statek, pojazd, maszyna, broń), dostaje z form
  osobowych sam dopełniacz i biernik na -a (`thing`: „Huragan” — „Huragana”, bez „Huraganowie”). Brak pola albo
  nieznana wartość — jak w 0.4.1. Decyzja dalej w jednym miejscu (`UserDictionary.addEntry`).
- **0.4.1** — słownik projektu, nazwy. Słowo, które pisownia zna jako rzeczownik pospolity („Kamień” — nazwisko),
  odmienia się na własnym temacie z końcówkami nazwy osoby („Kamieniowie”, „Kamieniów”; „Kwarcyta”, „Sitkę” jak
  dotąd), a nie przez analogię do nazw o tej samej końcówce — po dodaniu nazwy „Głębia” pisownia nie przyjmuje już
  „Głębii”. Nazwa podana w dopełniaczu liczby mnogiej („Lud Miralitów”, „Ród Wilkomirskich”) wnosi także formy
  swojej podstawy („Miralitom”, „Miralitami”, „Wilkomirscy”). Decyzja w jednym miejscu
  (`UserDictionary.addEntry`); protokół wątku bez zmian.
- **0.4.0** — ustawienia jednego sprawdzenia (`ParagraphContext`, w wątku `check` z `context`): `picky` — reguły
  „picky” w tym sprawdzeniu, `categories` — tylko trafienia wybranych kategorii (także reguły Javy, pisownia
  i trafienia rozszerzeń; odsiew przed nakładaniem), `kind` — rodzaj tekstu dla rozszerzeń. Bez tych pól wynik jak
  w 0.3.0. Pamięć wyników wątku rozróżnia każde pole kontekstu.
- **0.2.0** — frazy w regułach XML (20 reguł przecinkowych więcej, m.in. „poza tym”, przecinek przed „a”, „zamiast”);
  sześć reguł napisanych w Javie (spacje, przecinki i nawiasy, wielka litera na początku zdania, powtórzone słowa,
  niesparowane nawiasy i cudzysłowy) z opcją `extraQuotePairs` (“…” i „…" jako pary); słowo dodane do słownika projektu, które słownik zna
  w innym znaczeniu („Kwarcyt” przy skale „kwarcyt”), dostaje odmianę — do słownika trafiają tylko formy nieznane.
- **0.1.0** — pierwsze wydanie.
