// SPDX-License-Identifier: LGPL-2.1-or-later
// Punkt rozszerzeń silnika: własne reguły i podpowiedzi spoza LanguageToola, podawane z zewnątrz
// (`EngineData.extensions`). Bez rozszerzeń silnik zachowuje się jak LT — to sprawdzają testy zgodności.
// Rozszerzenie dostaje od silnika tager, pisownię i syntezę (`ExtensionHost`) i wpina się w kilku miejscach
// sprawdzania akapitu; przykład każdego wpięcia: test/extension-check.ts.

import type { DetailedHit, Hit } from './checker.ts';
import type { SToken } from './engine.ts';
import type { ParagraphContext, ShownHit, SpellingHit } from './pipeline.ts';
import type { SpellChecker } from './spell.ts';
import type { Tagger } from './tagger.ts';

/** To, co silnik udostępnia rozszerzeniu. */
export interface ExtensionHost {
  /** Tager silnika (ze słownikiem projektu, jeśli podpięty). */
  readonly tagger: Tagger;
  /** Pisownia (null, gdy silnik jej nie ma). */
  readonly speller: SpellChecker | null;
  /** Synteza form: wszystkie formy lematu o tagu pasującym do wyrażenia; null, gdy silnik nie ma danych syntezy. */
  readonly synthesize: ((lemma: string, pos: string, tagRegex: string) => string[]) | null;
  /** Czy “…” i „…" są parami cudzysłowów (`EngineData.extraQuotePairs`). */
  readonly extraQuotePairs: boolean;
  /** Silnik woła `keepShown` rozszerzeń (od 0.6.2); w starszym silniku pola nie ma. */
  readonly keepsShown?: true;
}

/** Akapit w trakcie `checkParagraphShown`; pozycje liczone od początku akapitu. */
export interface ParagraphView {
  readonly text: string;
  /** Zdania według podziału silnika (złączone dają akapit) i ich początki. */
  readonly sentences: readonly string[];
  readonly starts: readonly number[];
  /** Tokeny zdań po ujednoznacznieniu (pozycje tokenów względem początku zdania). */
  readonly tokens: readonly SToken[][];
  /** Kontekst z reszty dokumentu, jak podany do `checkParagraphShown`. */
  readonly context: ParagraphContext;
  /** Tekst zdania od jego początku do pozycji. */
  sentenceBefore(pos: number): string;
}

/** Trafienie reguły (LT) z podpowiedziami do zmiany. */
export interface RuleHitView {
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

/** Trafienie reguły Javy (od 0.6.1): nawiasy i cudzysłowy bez pary, wielka litera na początku zdania i inne poza pisownią. */
export interface JavaHitView {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly suggestions: readonly string[];
  /** Reguła tekstu (np. PL_UNPAIRED_BRACKETS): pozycje dalej liczone od początku akapitu. */
  readonly textLevel: boolean;
}

/**
 * Rozszerzenie silnika. Każde pole jest opcjonalne; przy kilku rozszerzeniach silnik woła je w kolejności
 * `EngineData.extensions` (odsiew: trafienie zostaje, gdy zostawiają je wszystkie; podpowiedzi: wynik jednego
 * jest wejściem następnego).
 */
export interface EngineExtension {
  /** Odsiew trafienia pisowni przed odsiewem nakładania: false — bez podkreślenia. */
  keepSpelling?(hit: SpellingHit, p: ParagraphView): boolean;
  /** Odsiew trafienia reguły (LT) przed odsiewem nakładania: false — bez podkreślenia. */
  keepGrammar?(hit: Hit | DetailedHit, p: ParagraphView): boolean;
  /**
   * Odsiew trafienia reguły Javy (od 0.6.1) przed odsiewem nakładania: false — bez podkreślenia. Reguły Javy nie
   * przechodzą przez `keepGrammar` (tak było do 0.6.0 i tak zostaje, żeby starsze rozszerzenia działały jak dotąd).
   */
  keepJava?(hit: JavaHitView, p: ParagraphView): boolean;
  /** Podpowiedzi trafienia reguły (`sugg`: od reguły albo od poprzedniego rozszerzenia). */
  grammarSuggestions?(hit: RuleHitView, sugg: string[], p: ParagraphView): string[];
  /**
   * Podpowiedzi pisowni bez kontekstu (`Engine.suggestSpelling`, także pierwsza podpowiedź w odsiewie nakładania).
   * `base()` liczy podpowiedzi silnika (albo poprzedniego rozszerzenia) dopiero na żądanie.
   */
  spellingSuggestions?(word: string, sentenceStart: boolean, base: () => string[]): string[];
  /** Podpowiedzi pisowni w akapicie (`Engine.suggestSpellingAt`); `sugg` — wynik `suggestSpelling`. */
  spellingSuggestionsAt?(paragraph: string, from: number, word: string, sentenceStart: boolean, sugg: string[]): string[];
  /** Własne trafienia, które biorą udział w odsiewie nakładania (w zdaniu stają po trafieniach reguł). */
  hitsBeforeOverlap?(p: ParagraphView): ShownHit[];
  /** Własne trafienia po odsiewie nakładania: silnik zostawia tylko te w miejscach bez innego podkreślenia. */
  hitsInFreeSlots?(p: ParagraphView): ShownHit[];
  /**
   * Odsiew po odsiewie nakładania (od 0.6.2): false — bez podkreślenia. W odsiewie nakładania trafienie brało udział,
   * więc to, co zasłoniło, zostaje zasłonięte (`keepGrammar` i `keepJava` zdejmują trafienie przed nim, a wtedy
   * wychodzi to, co zasłaniało). Jego miejsce jest wolne dla `hitsInFreeSlots`. Woła się je dla wszystkich trafień
   * akapitu, także rozszerzeń z `hitsBeforeOverlap`; nie dla trafień z `hitsInFreeSlots`.
   */
  keepShown?(hit: ShownHit, p: ParagraphView): boolean;
}

/** Rozszerzenie tworzone przy budowie silnika (`EngineData.extensions`). */
export type ExtensionFactory = (host: ExtensionHost) => EngineExtension;

/**
 * Plik rozszerzenia wczytywany przez wątek (`worker.ts`, `init` z `extensions: [{ url, options }]`): moduł ES, którego
 * domyślny eksport z opcji robi fabrykę. Wątek ładuje go przez `import(url)`, więc w przeglądarce adres podlega CSP
 * aplikacji (`script-src`). Opcjonalne `name` i `version` wracają w odpowiedzi `ready`.
 */
export interface ExtensionModule {
  default: (options?: unknown) => ExtensionFactory;
  name?: string;
  version?: string;
}
