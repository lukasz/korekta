# Pochodzenie i licencje

Korekta jest udostępniana na licencji **GNU LGPL 2.1 lub nowszej** (plik `LICENSE`, w wydaniu `LICENSE.txt`).
Źródła: https://github.com/lukasz/korekta

To dzieło pochodne LanguageToola: część kodu to przeniesione do TypeScriptu klasy LanguageToola i Morfologika,
a dane (reguły, słowniki) pochodzą z LanguageToola. Każdy plik z kodem przeniesionym z innego projektu mówi
w nagłówku, z jakich klas pochodzi, na jakiej licencji i kiedy go zmieniono.

Korekta powstała dla aplikacji Splot (https://splot.ink), która ładuje ją jako osobny moduł (Web Worker z danymi).

Wydanie dla przeglądarki (`dist/korekta/<wersja>/`, `npm run build`) zawiera ten plik, tekst licencji i noty autorów:

| W repozytorium | W wydaniu |
| --- | --- |
| `LICENSE` | `LICENSE.txt` |
| `NOTICE.md` | `NOTICE.md` |
| `licenses/Morfologik-BSD.txt`, `licenses/segment-MIT.txt` | to samo |
| `data/lt/resource/README.txt` | `licenses/PoliMorf-README.txt` |
| `data/lt/resource/hunspell/README_en.txt` | `licenses/sjp-hunspell-README.txt` |

## LanguageTool

- Źródło: https://languagetool.org, https://github.com/languagetool-org/languagetool
- Licencja: GNU LGPL 2.1 lub nowsza. Copyright (C) Daniel Naber, Marcin Miłkowski i autorzy LanguageToola.
- Wersja: nocna kompilacja LanguageTool 6.9-SNAPSHOT z 2026-12-01 (`LanguageTool-20261201-snapshot.zip`,
  SHA-256 `1e0f302f133ba2ba6f05de3dba57add9b9250c4280e4f9903e5a7c5b9334d98a`), reguły po reformie pisowni 2026.
- Dane w `data/lt/` są **bez zmian**: wszystkie 23 pliki są identyczne bajt w bajt z tą kompilacją (20 z katalogu
  języka polskiego, `segment.srx` i `spelling_global.txt` z `languagetool-core`, `MessagesBundle_pl.properties`
  z katalogu `org/languagetool` kompilacji; sprawdzone 2026-12-03). Są to: `rules/grammar.xml`,
  `resource/disambiguation.xml`, `segment.srx`, listy słów (`added*.txt`, `removed*.txt`, `multiwords.txt`,
  `nie_compar_exceptions.txt`, `spelling_global.txt`, `hunspell/{spelling,ignore,prohibit}.txt`), `polish_tags.txt`,
  komunikaty reguł napisanych w Javie (`MessagesBundle_pl.properties`, z którego budowanie wybiera potrzebne klucze)
  i słowniki (niżej).
- Kod przeniesiony z LanguageToola, ze zmianami opisanymi w nagłówkach plików: `src/` (tokenizer, tager,
  ujednoznacznianie, dopasowanie reguł, komunikaty, synteza, pisownia i podpowiedzi, odsiew nakładania, reguły
  napisane w Javie w `src/javarules.ts`: spacje, przecinki i nawiasy, wielka litera na początku zdania, powtórzenia,
  niesparowane nawiasy i cudzysłowy) i `tools/compile.py` (kompilator reguł XML).
- Celowe odstępstwo od LanguageToola: opcja `extraQuotePairs` (w aplikacji włączona, w testach zgodności wyłączona)
  uznaje “…” i „…" (prosty znak zamykający) za pary cudzysłowów w regule niesparowanych nawiasów; test
  `test/odstepstwa-check.ts`.
- Punkt rozszerzeń (`src/extension.ts`, `EngineData.extensions`): własne reguły i podpowiedzi spoza LanguageToola
  podawane z zewnątrz; bez rozszerzeń silnik zachowuje się jak LanguageTool. Test `test/extension-check.ts`.

## Morfologik (biblioteka)

- Źródło: https://github.com/morfologik/morfologik-stemming
- Licencja: BSD (`licenses/Morfologik-BSD.txt`). Copyright (c) 2006 Dawid Weiss, 2007–2015 Dawid Weiss, Marcin Miłkowski.
- Z niej pochodzi kod czytnika słowników i podpowiedzi pisowni: `src/fsa.ts`, `src/suggest.ts` (część).

## Słowniki

- `polish.dict`, `polish_synth.dict` (Morfologik 2.0 PoliMorf): licencja BSD, Copyright (c) 2013 Marcin Miłkowski
  (nota w `data/lt/resource/README.txt`, w wydaniu `licenses/PoliMorf-README.txt`).
- `hunspell/pl_PL.dict` (słownik pisowni sjp.pl w wersji LanguageToola): do wyboru GPL, LGPL, MPL lub Creative Commons
  ShareAlike (nota w `data/lt/resource/hunspell/README_en.txt`, w wydaniu `licenses/sjp-hunspell-README.txt`);
  w tym module rozpowszechniany na LGPL.

## segment (podział na zdania)

- Źródło: https://github.com/loomchild/segment — licencja MIT (`licenses/segment-MIT.txt`), Copyright (c) 2009 Jarek Lipski.
- Z niej pochodzi algorytm w `src/sentences.ts` i `tools/compile-srx.ts`.

## Teksty testowe (`test/data/`)

- `examples.txt` — przykłady z reguł LanguageToola (LGPL, jak reguły).
- `zdania61.txt`, `proza.txt` — zdania i proza napisane na potrzeby testów tego modułu.
- `oracle-*.jsonl` — wyniki LanguageToola dla tych tekstów (wzorce do testów).
- Testy biorą też teksty spoza repozytorium, jeśli leżą lokalnie (np. podręcznik Splota, `.gitignore`); nie są one
  częścią modułu.

## Kod własny

Kod napisany od zera na potrzeby tego modułu (np. `src/userdict.ts`, `src/worker.ts`, `src/regex.ts`,
`tools/build-dist.ts`, `tools/build-name-models.ts`, `tools/srx-regex.ts`, `test/`, `oracle/`) również jest objęty LGPL 2.1 lub nowszą.
