// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Podpowiedzi pisowni (zamienniki dla błędnie napisanego słowa) — port z Javy.
 *
 * POCHODZENIE I LICENCJE
 *
 * 1. Morfologik 2.1.9 (https://github.com/morfologik/morfologik-stemming), licencja BSD (3 klauzule):
 *      morfologik.speller.Speller, morfologik.speller.HMatrix,
 *      morfologik.fsa.FSATraversal (match), morfologik.fsa.ByteSequenceIterator (pierwsza sekwencja),
 *      morfologik.stemming.DictionaryMetadata, DictionaryAttribute, DictionaryMetadataBuilder (atrybuty korektora),
 *      morfologik.stemming.DictionaryLookup (applyReplacements).
 *
 *    Copyright (c) 2006 Dawid Weiss
 *    Copyright (c) 2007-2015 Dawid Weiss, Marcin Miłkowski
 *    All rights reserved.
 *
 *    Redistribution and use in source and binary forms, with or without modification,
 *    are permitted provided that the following conditions are met:
 *
 *        * Redistributions of source code must retain the above copyright notice,
 *        this list of conditions and the following disclaimer.
 *
 *        * Redistributions in binary form must reproduce the above copyright notice,
 *        this list of conditions and the following disclaimer in the documentation
 *        and/or other materials provided with the distribution.
 *
 *        * Neither the name of Morfologik nor the names of its contributors
 *        may be used to endorse or promote products derived from this software
 *        without specific prior written permission.
 *
 *    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 *    ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 *    WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 *    DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
 *    ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 *    (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 *    LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
 *    ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 *    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 *    SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *
 * 2. LanguageTool 6.8 (https://languagetool.org), licencja GNU LGPL 2.1 lub nowsza:
 *      org.languagetool.rules.spelling.morfologik.MorfologikSpeller (getSuggestions, isMisspelled)
 *        — Copyright (C) 2012 Marcin Miłkowski (http://www.languagetool.org)
 *      org.languagetool.rules.spelling.morfologik.WeightedSuggestion
 *        — Copyright (C) 2019 Daniel Naber (http://www.danielnaber.de)
 *      org.languagetool.tools.StringTools (isAllUppercase, isMixedCase, isCapitalizedWord, isNotAllLowercase,
 *        startsWithUppercase, uppercaseFirstChar) — Copyright (C) 2005 Daniel Naber (http://www.danielnaber.de)
 *
 *    This library is free software; you can redistribute it and/or modify it under the terms of the
 *    GNU Lesser General Public License as published by the Free Software Foundation; either version 2.1
 *    of the License, or (at your option) any later version. This library is distributed in the hope that
 *    it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
 *    FITNESS FOR A PARTICULAR PURPOSE. See the GNU Lesser General Public License for more details.
 *
 * Translated to TypeScript and modified, 2026-12-02
 *
 * ZAKRES
 *
 * `Suggester.suggest(word)` zwraca tę samą listę w tej samej kolejności co
 * `new MorfologikSpeller("/pl/hunspell/pl_PL.dict", 1).getSuggestions(word)` w LanguageToolu 6.8.
 * Nie ma tu wykrywania błędów w tekście, list ignorowanych słów, klasy reguły ani dodatków reguły
 * (`MorfologikSpellerRule`, `MorfologikMultiSpeller`, `spelling.txt`).
 *
 * Bez API Node'a i bez zależności poza `./fsa.ts` (czytnik automatu CFSA2); bajty słownika i tekst `.info`
 * przychodzą jako argumenty. Obsługiwane kodowanie słownika: tylko UTF-8.
 *
 * SZEW: GENEROWANIE KANDYDATÓW / RANKING
 *
 *   generateCandidates(word)  — skąd biorą się kandydaci (pary zamian + przeszukiwanie automatu z odległością edycyjną),
 *                               zwraca surową listę { word, distance } w kolejności znalezienia, z powtórzeniami;
 *   rankCandidates(word, raw) — waga = distance * 26 + 25 - częstość, stabilne sortowanie, usunięcie powtórzeń;
 *   runOnCandidates(word)     — rozbicie zrostu na dwa słowa (doklejane na końcu, nie sortowane);
 *   applyCase(word, list)     — dopasowanie wielkości liter podpowiedzi do słowa (część LanguageToola).
 *
 * `suggestWeighted` składa te cztery kroki. Słowa ze słownika użytkownika należy dołożyć do listy zwróconej przez
 * `generateCandidates` (przed `rankCandidates`) — patrz komentarz „SZEW” w `suggestWeighted`.
 */

import { CFSA2 } from './fsa.ts';

/** Surowy kandydat: słowo ze słownika i jego odległość edycyjna od słowa błędnego (0 = dokładna para zamian). */
export interface Candidate {
  word: string;
  distance: number;
}

/** Podpowiedź z wagą (mniejsza waga = wyżej). Odpowiednik WeightedSuggestion / CandidateData.getDistance(). */
export interface WeightedSuggestion {
  word: string;
  weight: number;
}

/** Atrybuty korektora z pliku .info (po uwzględnieniu wartości domyślnych Morfologika). */
export interface SpellerMetadata {
  separator: string;
  frequencyIncluded: boolean;
  ignorePunctuation: boolean;
  ignoreNumbers: boolean;
  ignoreCamelCase: boolean;
  ignoreAllUppercase: boolean;
  ignoreDiacritics: boolean;
  convertCase: boolean;
  runOnWords: boolean;
  /** fsa.dict.speller.replacement-pairs: „błędny zapis” -> lista poprawnych zapisów (kolejność z pliku). */
  replacementPairs: Map<string, string[]>;
  /** fsa.dict.speller.equivalent-chars: znak w słowie -> znaki kandydata uznawane za równe (kierunkowo). */
  equivalentChars: Map<string, string[]>;
  inputConversion: Map<string, string>;
  outputConversion: Map<string, string>;
}

/** Speller.MAX_WORD_LENGTH */
const MAX_WORD_LENGTH = 120;
/** Speller.FREQ_RANGES = 'Z' - 'A' + 1 */
const FREQ_RANGES = 26;
/** Speller.FIRST_RANGE_CODE = 'A' */
const FIRST_RANGE_CODE = 0x41;
/** Speller.UPPER_SEARCH_LIMIT */
const UPPER_SEARCH_LIMIT = 15;
/** Speller.MIN_WORD_LENGTH */
const MIN_WORD_LENGTH = 4;
/** Speller.MAX_RECURSION_LEVEL */
const MAX_RECURSION_LEVEL = 6;
/** StringMatcher.MAX_MATCH_LENGTH (LanguageTool): dłuższe słowa nie dostają żadnych podpowiedzi. */
const MAX_MATCH_LENGTH = 250;
/** MorfologikSpeller.getSuggestions: od tej długości pomijane jest szukanie zamienników (zostaje samo rozbicie zrostu). */
const MAX_LENGTH_FOR_REPLACEMENTS = 50;

// ---------------------------------------------------------------------------------------------------------------------
// Odpowiedniki java.lang.Character dla pojedynczej jednostki UTF-16 (kod 0..0xFFFF), z pamięcią podręczną.
// ---------------------------------------------------------------------------------------------------------------------

const RE_LETTER = /^\p{L}$/u;
const RE_LOWER = /^\p{Lowercase}$/u;
const RE_UPPER = /^\p{Uppercase}$/u;
const RE_DIGIT = /^\p{Nd}$/u;
const RE_ALPHABETIC = /^[\p{L}\p{Nl}]$/u;

const IS_LETTER = 1;
const IS_LOWER = 2;
const IS_UPPER = 4;
const IS_DIGIT = 8;
const IS_ALPHA = 16;
const KNOWN = 128;
const charClass = new Uint8Array(0x10000);

function classOf(c: number): number {
  let k = charClass[c];
  if (k === 0) {
    k = KNOWN;
    // Połówka surogatu nie jest literą ani cyfrą (Character.isLetter(char) patrzy na jedną jednostkę).
    if (c < 0xd800 || c > 0xdfff) {
      const s = String.fromCharCode(c);
      if (RE_LETTER.test(s)) k |= IS_LETTER;
      if (RE_LOWER.test(s)) k |= IS_LOWER;
      if (RE_UPPER.test(s)) k |= IS_UPPER;
      if (RE_DIGIT.test(s)) k |= IS_DIGIT;
      if (RE_ALPHABETIC.test(s)) k |= IS_ALPHA;
    }
    charClass[c] = k;
  }
  return k;
}
/** Character.isLetter(char) */
const isLetter = (c: number): boolean => (classOf(c) & IS_LETTER) !== 0;
/** Character.isLowerCase(char): kategoria Ll albo własność Other_Lowercase. */
const isLowerCase = (c: number): boolean => (classOf(c) & IS_LOWER) !== 0;
/** Character.isUpperCase(char): kategoria Lu albo własność Other_Uppercase. */
const isUpperCase = (c: number): boolean => (classOf(c) & IS_UPPER) !== 0;
/** Character.isDigit(char) */
const isDigit = (c: number): boolean => (classOf(c) & IS_DIGIT) !== 0;
/** Character.isLetterOrDigit(char) */
const isLetterOrDigit = (c: number): boolean => (classOf(c) & (IS_LETTER | IS_DIGIT)) !== 0;
/** Speller.isAlphabetic(int): Lu, Ll, Lt, Lm, Lo, Nl. */
const isAlphabetic = (c: number): boolean => (classOf(c) & IS_ALPHA) !== 0;

/**
 * Character.toUpperCase(char): proste odwzorowanie jednej jednostki UTF-16. JavaScript zna tylko odwzorowanie pełne
 * (np. „ß” -> „SS”); gdy wynik nie jest jednym znakiem, Java zostawia znak bez zmian.
 */
function charToUpperCase(c: number): number {
  const u = String.fromCharCode(c).toUpperCase();
  return u.length === 1 ? u.charCodeAt(0) : c;
}
/** Character.toLowerCase(char): jak wyżej; jedyny znak BMP o dłuższym pełnym odwzorowaniu to „İ” (U+0130 -> „i”). */
function charToLowerCase(c: number): number {
  if (c === 0x130) return 0x69;
  const l = String.fromCharCode(c).toLowerCase();
  return l.length === 1 ? l.charCodeAt(0) : c;
}

/** String.trim() Javy: obcina znaki o kodzie <= U+0020 (nie całą białą przestrzeń Unicode). */
function javaTrim(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s.charCodeAt(a) <= 0x20) a++;
  while (b > a && s.charCodeAt(b - 1) <= 0x20) b--;
  return s.slice(a, b);
}

// ---------------------------------------------------------------------------------------------------------------------
// StringTools (LanguageTool)
// ---------------------------------------------------------------------------------------------------------------------

/** StringTools.isAllUppercase / Speller.isAllUppercase: brak małych liter (znaki bez wielkości są pomijane). */
function isAllUppercase(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (isLetter(c) && isLowerCase(c)) return false;
  }
  return true;
}
/** StringTools.isNotAllLowercase / Speller.isNotAllLowercase */
function isNotAllLowercase(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (isLetter(c) && !isLowerCase(c)) return true;
  }
  return false;
}
/** StringTools.isCapitalizedWord: pierwsza litera wielka, reszta liter małe. */
function isCapitalizedWord(str: string): boolean {
  if (str.length > 0 && isUpperCase(str.charCodeAt(0))) {
    for (let i = 1; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (isLetter(c) && !isLowerCase(c)) return false;
    }
    return true;
  }
  return false;
}
/** StringTools.isMixedCase i Speller.isMixedCase (Speller.isNotCapitalizedWord to zaprzeczenie isCapitalizedWord). */
function isMixedCase(str: string): boolean {
  return !isAllUppercase(str) && !isCapitalizedWord(str) && isNotAllLowercase(str);
}
/** StringTools.startsWithUppercase */
function startsWithUppercase(str: string): boolean {
  return str.length > 0 && isUpperCase(str.charCodeAt(0));
}
/** StringTools.uppercaseFirstChar: pierwsza litera lub cyfra (po ewentualnych znakach nieliterowych) staje się wielka. */
function uppercaseFirstChar(str: string): string {
  if (str.length === 0) return str;
  if (str.length === 1) return str.toUpperCase(); // String.toUpperCase(Locale.ENGLISH): odwzorowanie pełne
  let pos = 0;
  const len = str.length - 1;
  while (!isLetterOrDigit(str.charCodeAt(pos)) && len > pos) pos++;
  return str.substring(0, pos) + String.fromCharCode(charToUpperCase(str.charCodeAt(pos))) + str.substring(pos + 1);
}
/** Speller.isCamelCase */
function isCamelCase(str: string): boolean {
  return (
    str.length > 0 &&
    !isAllUppercase(str) &&
    !isCapitalizedWord(str) &&
    isUpperCase(str.charCodeAt(0)) &&
    (!(str.length > 1) || isLowerCase(str.charCodeAt(1))) &&
    isNotAllLowercase(str)
  );
}
/** Speller.containsNoDigit */
function containsNoDigit(s: string): boolean {
  for (let k = 0; k < s.length; k++) if (isDigit(s.charCodeAt(k))) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Metadane (.info)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Minimalny odpowiednik java.util.Properties.load (komentarze #/!, separatory = : spacja, kontynuacje, \uXXXX).
 * Powtórzony za `fsa.ts`, bo tamten nie jest eksportowany, a `Dictionary.load` odrzuca słownik pisowni (koder „none”).
 */
function parseProperties(text: string): Map<string, string> {
  const props = new Map<string, string>();
  const natural = text.split(/\r\n|\r|\n/);
  const isWs = (c: string) => c === ' ' || c === '\t' || c === '\f';
  const unescape = (s: string): string => {
    if (!s.includes('\\')) return s;
    let o = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c !== '\\' || i + 1 >= s.length) {
        o += c;
        continue;
      }
      const n = s[++i];
      if (n === 'u') {
        const hex = s.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('Malformed \\uxxxx encoding.');
        o += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else if (n === 't') o += '\t';
      else if (n === 'r') o += '\r';
      else if (n === 'n') o += '\n';
      else if (n === 'f') o += '\f';
      else o += n;
    }
    return o;
  };
  for (let i = 0; i < natural.length; i++) {
    let line = natural[i].replace(/^[ \t\f]+/, '');
    if (line === '' || line[0] === '#' || line[0] === '!') continue;
    for (;;) {
      let bs = 0;
      while (bs < line.length && line[line.length - 1 - bs] === '\\') bs++;
      if (bs % 2 === 0 || i + 1 >= natural.length) {
        if (bs % 2 === 1) line = line.slice(0, -1);
        break;
      }
      line = line.slice(0, -1) + natural[++i].replace(/^[ \t\f]+/, '');
    }
    let k = 0;
    while (k < line.length) {
      const c = line[k];
      if (c === '\\') {
        k += 2;
        continue;
      }
      if (c === '=' || c === ':' || isWs(c)) break;
      k++;
    }
    let v = k;
    while (v < line.length && isWs(line[v])) v++;
    if (v < line.length && (line[v] === '=' || line[v] === ':')) {
      v++;
      while (v < line.length && isWs(line[v])) v++;
    }
    props.set(unescape(line.slice(0, k)), unescape(line.slice(v)));
  }
  return props;
}

/** DictionaryAttribute.booleanValue */
function booleanValue(value: string): boolean {
  const v = value.toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === 'false' || v === 'no' || v === 'off') return false;
  throw new Error('Not a boolean value: ' + value);
}

/** `value.split(",\\s*")` + `pair.trim().split(" ")` z DictionaryAttribute; każda para musi mieć dokładnie dwa człony. */
function parsePairs(name: string, value: string): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  for (const raw of value.split(/,[ \t\n\x0B\f\r]*/)) {
    const two = javaTrim(raw).split(' ');
    while (two.length > 0 && two[two.length - 1] === '') two.pop(); // String.split Javy odrzuca końcowe puste człony
    if (two.length !== 2) throw new Error('Attribute ' + name + ' is not in the proper format: ' + value);
    result.push([two[0], two[1]]);
  }
  return result;
}

/** Port DictionaryMetadata.read + konstruktora, w zakresie potrzebnym korektorowi pisowni. */
export function readSpellerMetadata(info: string): SpellerMetadata {
  const props = parseProperties(info);
  const need = (key: string): string => {
    const v = props.get(key);
    if (v === undefined) throw new Error('At least one the required attributes was not provided: ' + key);
    return v;
  };
  need('fsa.dict.encoder'); // wymagany przez Morfologika; korektor go nie używa (słownik pisowni ma „none”)
  const separator = need('fsa.dict.separator');
  if (separator.length !== 1) throw new Error('Attribute fsa.dict.separator must be a single character.');
  const sep = separator.charCodeAt(0);
  if (sep >= 0xd800 && sep <= 0xdfff) throw new Error('Field separator character cannot be part of a surrogate pair: ' + separator);
  const encoding = need('fsa.dict.encoding');
  if (!/^utf-?8$/i.test(javaTrim(encoding))) throw new Error('Encoding not supported by this port (only UTF-8): ' + encoding);
  if (sep > 0x7f) throw new Error('Separator character is not a single byte in encoding ' + encoding + ': ' + separator);

  // Wartości domyślne z DictionaryMetadataBuilder (DEFAULT_ATTRIBUTES): wszystko włączone poza częstością.
  const bool = (key: string, dflt: boolean): boolean => {
    const v = props.get(key);
    return v === undefined ? dflt : booleanValue(v);
  };
  const replacementPairs = new Map<string, string[]>();
  const rp = props.get('fsa.dict.speller.replacement-pairs');
  if (rp !== undefined) {
    for (const [from, to] of parsePairs('fsa.dict.speller.replacement-pairs', rp)) {
      const list = replacementPairs.get(from);
      if (list) list.push(to);
      else replacementPairs.set(from, [to]);
    }
  }
  const equivalentChars = new Map<string, string[]>();
  const ec = props.get('fsa.dict.speller.equivalent-chars');
  if (ec !== undefined) {
    for (const [from, to] of parsePairs('fsa.dict.speller.equivalent-chars', ec)) {
      if (from.length !== 1 || to.length !== 1) {
        throw new Error('Attribute fsa.dict.speller.equivalent-chars is not in the proper format: ' + ec);
      }
      const list = equivalentChars.get(from);
      if (list) list.push(to);
      else equivalentChars.set(from, [to]);
    }
  }
  const conversion = (key: string): Map<string, string> => {
    const m = new Map<string, string>();
    const v = props.get(key);
    if (v !== undefined) {
      for (const [from, to] of parsePairs(key, v)) {
        if (m.has(from)) throw new Error('Input conversion cannot specify different values for the same input string: ' + from);
        m.set(from, to);
      }
    }
    return m;
  };
  return {
    separator,
    frequencyIncluded: bool('fsa.dict.frequency-included', false),
    ignorePunctuation: bool('fsa.dict.speller.ignore-punctuation', true),
    ignoreNumbers: bool('fsa.dict.speller.ignore-numbers', true),
    ignoreCamelCase: bool('fsa.dict.speller.ignore-camel-case', true),
    ignoreAllUppercase: bool('fsa.dict.speller.ignore-all-uppercase', true),
    ignoreDiacritics: bool('fsa.dict.speller.ignore-diacritics', true),
    convertCase: bool('fsa.dict.speller.convert-case', true),
    runOnWords: bool('fsa.dict.speller.runon-words', true),
    replacementPairs,
    equivalentChars,
    inputConversion: conversion('fsa.dict.input-conversion'),
    outputConversion: conversion('fsa.dict.output-conversion'),
  };
}

/** DictionaryLookup.applyReplacements (nieużywane przez pl_PL.info: brak par konwersji — ścieżka niesprawdzona wzorcem). */
function applyReplacements(word: string, replacements: Map<string, string>): string {
  let s = word;
  for (const [key, value] of replacements) {
    let index = s.indexOf(key);
    while (index !== -1) {
      s = s.slice(0, index) + value + s.slice(index + key.length);
      index = s.indexOf(key, index + key.length);
    }
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dane wspólne dla wszystkich wywołań (odpowiednik Dictionary + tablic zamian budowanych w konstruktorze Spellera)
// ---------------------------------------------------------------------------------------------------------------------

/** FSATraversal: rodzaje wyniku dopasowania. */
const EXACT_MATCH = 0;
const SEQUENCE_IS_A_PREFIX = 1;
const NOT_FOUND = 2; // NO_MATCH albo AUTOMATON_HAS_PREFIX — korektor ich nie rozróżnia

class SpellerData {
  readonly fsa: CFSA2;
  readonly meta: SpellerMetadata;
  readonly rootNode: number;
  /** Separator jako bajt (i zarazem kod znaku — zawsze ASCII). */
  readonly separator: number;
  /** replacementsAnyToOne: znak kandydata -> wzorce w słowie błędnym (kolejność z pliku .info). */
  readonly anyToOne = new Map<number, string[]>();
  /** replacementsAnyToTwo: dwa znaki kandydata (c1 * 65536 + c2) -> wzorce w słowie błędnym. */
  readonly anyToTwo = new Map<number, string[]>();
  /** replacementsTheRest: wzorzec w słowie błędnym -> zamienniki o długości 0 lub >= 3. */
  readonly theRest = new Map<string, string[]>();
  /** equivalent-chars: kod znaku słowa -> kody znaków kandydata. */
  readonly equivalent = new Map<number, number[]>();
  /** Pamięć podręczna areEqual(x, y); klucz x * 65536 + y. */
  private readonly equalCache = new Map<number, boolean>();
  /** Pamięć podręczna pierwszego znaku postaci NFD. */
  private readonly nfdCache = new Map<number, number>();

  /** Wynik ostatniego match(): rodzaj i węzeł. */
  matchNode = 0;
  /** Bufor na słowo w UTF-8. */
  private bytes = new Uint8Array(512);

  constructor(dict: Uint8Array, info: string) {
    this.fsa = new CFSA2(dict);
    this.meta = readSpellerMetadata(info);
    this.rootNode = this.fsa.getRootNode();
    if (this.rootNode === 0) throw new Error('Dictionary must have at least the root node.');
    this.separator = this.meta.separator.charCodeAt(0);

    // Speller.createReplacementsMaps: podział par według długości zamiennika.
    for (const [key, values] of this.meta.replacementPairs) {
      for (const s of values) {
        if (s.length === 1) {
          const k = s.charCodeAt(0);
          const list = this.anyToOne.get(k);
          if (list) list.push(key);
          else this.anyToOne.set(k, [key]);
        } else if (s.length === 2) {
          const k = s.charCodeAt(0) * 65536 + s.charCodeAt(1);
          const list = this.anyToTwo.get(k);
          if (list) list.push(key);
          else this.anyToTwo.set(k, [key]);
        } else {
          const list = this.theRest.get(key);
          if (list) list.push(s);
          else this.theRest.set(key, [s]);
        }
      }
    }
    for (const [from, to] of this.meta.equivalentChars) {
      this.equivalent.set(from.charCodeAt(0), to.map((c) => c.charCodeAt(0)));
    }
  }

  /** Koduje słowo w UTF-8 do `this.bytes`; zwraca długość albo -1 dla niesparowanego surogatu (UnmappableInputException). */
  private encode(word: string): number {
    const n = word.length;
    if (this.bytes.length < n * 3) this.bytes = new Uint8Array(n * 3 + 64);
    const out = this.bytes;
    let p = 0;
    for (let i = 0; i < n; i++) {
      let c = word.charCodeAt(i);
      if (c < 0x80) {
        out[p++] = c;
      } else if (c < 0x800) {
        out[p++] = 0xc0 | (c >> 6);
        out[p++] = 0x80 | (c & 0x3f);
      } else if (c >= 0xd800 && c <= 0xdfff) {
        if (c >= 0xdc00 || i + 1 >= n) return -1;
        const d = word.charCodeAt(i + 1);
        if (d < 0xdc00 || d > 0xdfff) return -1;
        i++;
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        out[p++] = 0xf0 | (c >> 18);
        out[p++] = 0x80 | ((c >> 12) & 0x3f);
        out[p++] = 0x80 | ((c >> 6) & 0x3f);
        out[p++] = 0x80 | (c & 0x3f);
      } else {
        out[p++] = 0xe0 | (c >> 12);
        out[p++] = 0x80 | ((c >> 6) & 0x3f);
        out[p++] = 0x80 | (c & 0x3f);
      }
    }
    return p;
  }

  /**
   * charSequenceToBytes + FSATraversal.match od korzenia. Zwraca rodzaj dopasowania, a węzeł zostawia w `matchNode`.
   * `-1` oznacza słowo niekodowalne (niesparowany surogat); liczba zakodowanych bajtów trafia do `matchLength`.
   */
  matchLength = 0;
  match(word: string): number {
    const len = this.encode(word);
    this.matchLength = len;
    if (len < 0) return -1;
    const fsa = this.fsa;
    const bytes = this.bytes;
    let node = this.rootNode;
    for (let i = 0; i < len; i++) {
      const arc = fsa.getArc(node, bytes[i]);
      if (arc === 0) return NOT_FOUND;
      if (i + 1 === len && fsa.isArcFinal(arc)) {
        this.matchNode = node;
        return EXACT_MATCH;
      }
      if (fsa.isArcTerminal(arc)) return NOT_FOUND;
      node = fsa.getEndNode(arc);
    }
    this.matchNode = node;
    return SEQUENCE_IS_A_PREFIX;
  }

  /**
   * Speller.getFrequency: częstość 0..25 (0 = rzadkie) z pierwszego wpisu „słowo{separator}{litera}”.
   * Ostatni bajt pierwszej sekwencji końcowej za separatorem (ByteSequenceIterator: zawsze pierwszy łuk, aż do końcowego).
   */
  getFrequency(word: string): number {
    if (!this.meta.frequencyIncluded) return 0;
    if (this.match(word) !== SEQUENCE_IS_A_PREFIX) return 0;
    const fsa = this.fsa;
    let arc = fsa.getArc(this.matchNode, this.separator);
    if (arc === 0 || fsa.isArcFinal(arc)) return 0;
    let node = fsa.getEndNode(arc);
    for (;;) {
      arc = fsa.getFirstArc(node);
      if (arc === 0) return 0;
      if (fsa.isArcFinal(arc)) {
        const label = fsa.getArcLabel(arc);
        return (label > 127 ? label - 256 : label) - FIRST_RANGE_CODE; // bajt Javy jest ze znakiem
      }
      if (fsa.isArcTerminal(arc)) return 0;
      node = fsa.getEndNode(arc);
    }
  }

  /** Pierwszy znak postaci NFD (Normalizer.normalize(Character.toString(c), Form.NFD).charAt(0)). */
  private nfdFirst(c: number): number {
    let r = this.nfdCache.get(c);
    if (r === undefined) {
      r = String.fromCharCode(c).normalize('NFD').charCodeAt(0);
      this.nfdCache.set(c, r);
    }
    return r;
  }

  /**
   * Speller.areEqual(x, y): x — znak słowa błędnego, y — znak kandydata. Kolejno: identyczne, znaki równoważne
   * (kierunkowo: x -> y), te same po zdjęciu znaków diakrytycznych, te same po zdjęciu diakrytyków bez względu na wielkość.
   */
  areEqual(x: number, y: number): boolean {
    if (x === y) return true;
    const key = x * 65536 + y;
    let r = this.equalCache.get(key);
    if (r === undefined) {
      r = this.areEqualUncached(x, y);
      this.equalCache.set(key, r);
    }
    return r;
  }

  private areEqualUncached(x: number, y: number): boolean {
    const eq = this.equivalent.get(x);
    if (eq !== undefined && eq.includes(y)) return true;
    if (this.meta.ignoreDiacritics) {
      const xn = this.nfdFirst(x);
      const yn = this.nfdFirst(y);
      if (xn === yn) return true;
      if (this.meta.convertCase) {
        if (isLetter(xn)) {
          const testNeeded = isLowerCase(xn) !== isLowerCase(yn);
          if (testNeeded) return charToLowerCase(xn) === charToLowerCase(yn);
        }
      }
      return xn === yn;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// HMatrix
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Port morfologik.speller.HMatrix w wersji 2.1.9: pas macierzy odległości edycyjnej wokół przekątnej, trzymany
 * w wektorze. Układ komórek musi być identyczny z Javą, bo Speller czyta też komórki spoza „właściwego” pasa
 * (np. H(-1,-1)).
 *
 * Uwaga: inicjalizacja jest tą z 2.1.9 (pętla do 2 * distance + 1 z przycięciem indeksu), a nie z gałęzi master.
 * Dla odległości 1 obie dają to samo; dla odległości 2 wersja 2.1.9 wpisuje -1 do H(4,0) i przycina ostatni indeks
 * (znany błąd opisany w źródle Javy) — wyniki LanguageToola 6.8 dla odległości 2 zależą od tego błędu.
 */
class HMatrix {
  private readonly p: Int32Array;
  private readonly rowLength: number;
  private readonly editDistance: number;

  constructor(distance: number, maxLength: number) {
    this.rowLength = maxLength + 2;
    this.editDistance = distance;
    const columnHeight = 2 * distance + 3;
    const size = this.rowLength * columnHeight;
    const p = (this.p = new Int32Array(size));
    // Brzegi pasa: odległość + 1 („za daleko”).
    for (let i = 0; i < this.rowLength - distance - 1; i++) {
      p[i] = distance + 1;
      p[size - i - 1] = distance + 1;
    }
    // H(i,0) = i oraz H(0,j) = j.
    for (let j = 0; j < 2 * distance + 1; j++) {
      p[j * this.rowLength] = distance + 1 - j;
      p[Math.min(size - 1, (j + distance + 1) * this.rowLength + j)] = j;
    }
  }

  get(i: number, j: number): number {
    return this.p[(j - i + this.editDistance + 1) * this.rowLength + j];
  }

  set(i: number, j: number, val: number): void {
    this.p[(j - i + this.editDistance + 1) * this.rowLength + j] = val;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Speller (stan jednego egzemplarza)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Port morfologik.speller.Speller 2.1.9. LanguageTool tworzy nowy egzemplarz dla każdego wywołania getSuggestions,
 * bo macierz odległości nie jest zerowana między wywołaniami — tu jest tak samo (`Suggester.suggestWeighted`).
 * W obrębie jednego egzemplarza macierz NIE jest zerowana między kolejnymi wariantami słowa (wordsToCheck).
 */
class Speller {
  private readonly d: SpellerData;
  private readonly fsa: CFSA2;
  private readonly editDistance: number;
  private effectEditDistance = 0;
  private readonly hMatrix: HMatrix;
  /** Bieżący kandydat (kody UTF-16). */
  private readonly candidate = new Uint16Array(MAX_WORD_LENGTH);
  /** Bieżące słowo błędne (kody UTF-16). */
  private wordProcessed: Uint16Array = new Uint16Array(0);
  private wordLen = 0;
  /**
   * Speller.containsSeparators: prawda, dopóki isInDictionary nie trafi na dokładny wpis bez separatora.
   * W słowniku z częstościami każdy wpis ma postać „słowo+X”, więc flaga zostaje prawdziwa.
   */
  private containsSeparators = true;

  constructor(data: SpellerData, editDistance: number) {
    this.d = data;
    this.fsa = data.fsa;
    this.editDistance = editDistance;
    this.hMatrix = new HMatrix(editDistance, MAX_WORD_LENGTH);
  }

  /** Speller.isInDictionary */
  isInDictionary(word: string): boolean {
    const d = this.d;
    const kind = d.match(word);
    if (kind < 0) return false; // UnmappableInputException
    if (this.containsSeparators && kind === EXACT_MATCH) {
      this.containsSeparators = false;
      for (let i = 0; i < word.length; i++) {
        if (word.charCodeAt(i) === d.separator) {
          this.containsSeparators = true;
          break;
        }
      }
    }
    if (kind === EXACT_MATCH && !this.containsSeparators) return true;
    return this.containsSeparators && kind === SEQUENCE_IS_A_PREFIX && d.matchLength > 0 && this.fsa.getArc(d.matchNode, d.separator) !== 0;
  }

  /** Speller.isMisspelled */
  isMisspelled(word: string): boolean {
    const meta = this.d.meta;
    let wordToCheck = word;
    if (meta.inputConversion.size > 0) wordToCheck = applyReplacements(word, meta.inputConversion);
    const alphabetic = wordToCheck.length !== 1 || isAlphabetic(wordToCheck.charCodeAt(0));
    return (
      wordToCheck.length > 0 &&
      (!meta.ignorePunctuation || alphabetic) &&
      (!meta.ignoreNumbers || containsNoDigit(wordToCheck)) &&
      !(meta.ignoreCamelCase && isCamelCase(wordToCheck)) &&
      !(meta.ignoreAllUppercase && alphabetic && isAllUppercase(wordToCheck)) &&
      !this.isInDictionary(wordToCheck) &&
      (!meta.convertCase ||
        !(
          !isMixedCase(wordToCheck) &&
          (this.isInDictionary(wordToCheck.toLowerCase()) ||
            (isAllUppercase(wordToCheck) && this.isInDictionary(wordToCheck.substring(0, 1) + wordToCheck.substring(1).toLowerCase())))
        ))
    );
  }

  /** Speller.replaceRunOnWordCandidates: podział zrostu na dwa słowa ze słownika (w kolejności miejsca podziału). */
  replaceRunOnWords(original: string): string[] {
    const meta = this.d.meta;
    const candidates: string[] = [];
    let wordToCheck = original;
    if (meta.inputConversion.size > 0) wordToCheck = applyReplacements(original, meta.inputConversion);
    if (!this.isInDictionary(wordToCheck) && meta.runOnWords) {
      for (let i = 1; i < wordToCheck.length; i++) {
        const prefix = wordToCheck.substring(0, i);
        const suffix = wordToCheck.substring(i);
        if (this.isInDictionary(suffix) || (isCapitalizedWord(suffix) && this.isInDictionary(suffix.toLowerCase()))) {
          if (this.isInDictionary(prefix)) {
            candidates.push(prefix + ' ' + suffix);
          } else if (isUpperCase(prefix.charCodeAt(0)) && this.isInDictionary(prefix.toLowerCase())) {
            // słowo pisane wielką literą tylko dlatego, że zaczyna zdanie
            candidates.push(prefix + ' ' + suffix);
          }
        }
      }
    }
    return meta.outputConversion.size === 0 ? candidates : candidates.map((c) => applyReplacements(c, meta.outputConversion));
  }

  /**
   * Część Speller.findReplacementCandidates przed sortowaniem: surowi kandydaci w kolejności znalezienia.
   * Najpierw trafienia dokładne po zastosowaniu długich par zamian (odległość 0), potem przeszukanie automatu
   * (algorytm Oflazera) dla słowa i jego wariantów. `word` jest już po konwersji wejściowej.
   */
  collectCandidates(word: string): Candidate[] {
    const candidates: Candidate[] = [];
    if (word.length > 0 && word.length < MAX_WORD_LENGTH && !this.isInDictionary(word)) {
      const wordsToCheck: string[] = [];
      if (word.length > 1) {
        for (const wordChecked of this.getAllReplacements(word, 0, 0)) {
          if (this.isInDictionary(wordChecked)) {
            candidates.push({ word: wordChecked, distance: 0 });
          } else {
            const lowerWord = wordChecked.toLowerCase();
            const upperWord = wordChecked.toUpperCase();
            if (this.isInDictionary(lowerWord)) candidates.push({ word: lowerWord, distance: 0 });
            if (this.isInDictionary(upperWord)) candidates.push({ word: upperWord, distance: 0 });
            if (lowerWord.length > 1) {
              const firstUpperWord = String.fromCharCode(charToUpperCase(lowerWord.charCodeAt(0))) + lowerWord.substring(1);
              if (this.isInDictionary(firstUpperWord)) candidates.push({ word: firstUpperWord, distance: 0 });
            }
          }
          wordsToCheck.push(wordChecked);
        }
      } else {
        wordsToCheck.push(word);
      }

      let i = 1;
      for (const wordChecked of wordsToCheck) {
        i++;
        if (i > UPPER_SEARCH_LIMIT) break; // ze względu na wydajność nie więcej niż 14 wariantów
        const n = wordChecked.length;
        const wp = new Uint16Array(n);
        for (let k = 0; k < n; k++) wp[k] = wordChecked.charCodeAt(k);
        this.wordProcessed = wp;
        this.wordLen = n;
        if (n < MIN_WORD_LENGTH && i > 2) break; // dla słów krótszych niż 4 znaki tylko pierwszy wariant
        this.effectEditDistance = n <= this.editDistance ? n - 1 : this.editDistance;
        this.findRepl(candidates, 0, this.d.rootNode, 0, 0, 0, 0, 0);
      }
    }
    return candidates;
  }

  /**
   * Speller.findRepl. Zamiast doklejać bajty do tablicy `prevBytes` i dekodować ją od nowa, niesie stan dekodera UTF-8:
   * `need` — ile bajtów kontynuacji brakuje, `cp` — zebrane bity, `min` — najmniejsza poprawna wartość dla tej długości.
   * Niepoprawna sekwencja (w Javie: wynik „malformed” bez końca, czyli jałowe przejście całego poddrzewa) jest tu pomijana.
   */
  private findRepl(candidates: Candidate[], depth: number, node: number, need: number, cp: number, min: number, wordIndex: number, candIndex: number): void {
    // Odstępstwo od Javy: tam kandydat dłuższy niż 120 znaków kończy się wyjątkiem ArrayIndexOutOfBounds;
    // tu gałąź jest porzucana. Nieosiągalne dla pl_PL.dict (najdłuższe słowo ma 39 znaków).
    if (candIndex >= MAX_WORD_LENGTH) return;
    const fsa = this.fsa;
    const h = this.hMatrix;
    const candidate = this.candidate;
    const wordLen = this.wordLen;
    let dist = 0;
    for (let arc = fsa.getFirstArc(node); arc !== 0; arc = fsa.getNextArc(arc)) {
      const b = fsa.getArcLabel(arc);
      let ch: number;
      if (need === 0) {
        if (b < 0x80) {
          ch = b;
        } else {
          // Bajt wiodący znaku wielobajtowego: schodzimy dalej bez zwiększania głębokości.
          let n = 0;
          let c = 0;
          let m = 0;
          if (b >= 0xc2 && b <= 0xdf) {
            n = 1;
            c = b & 0x1f;
            m = 0x80;
          } else if (b >= 0xe0 && b <= 0xef) {
            n = 2;
            c = b & 0x0f;
            m = 0x800;
          } else if (b >= 0xf0 && b <= 0xf7) {
            n = 3;
            c = b & 0x07;
            m = 0x10000;
          } else {
            continue; // 0x80..0xC1, 0xF8..0xFF: nigdy nie da znaku
          }
          if (!fsa.isArcTerminal(arc)) this.findRepl(candidates, depth, fsa.getEndNode(arc), n, c, m, wordIndex, candIndex);
          continue;
        }
      } else {
        if ((b & 0xc0) !== 0x80) continue; // niepoprawna kontynuacja
        const c = (cp << 6) | (b & 0x3f);
        if (need > 1) {
          if (!fsa.isArcTerminal(arc)) this.findRepl(candidates, depth, fsa.getEndNode(arc), need - 1, c, min, wordIndex, candIndex);
          continue;
        }
        if (c < min || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) continue; // zapis nadmiarowy / surogat / poza zakresem
        // Znak spoza BMP: Java bierze z bufora tylko pierwszą jednostkę (górny surogat). Ścieżka niesprawdzona wzorcem
        // — w pl_PL.dict nie ma etykiet 0xF0..0xF7.
        ch = c < 0x10000 ? c : 0xd800 + ((c - 0x10000) >> 10);
      }

      candidate[candIndex] = ch;
      const eed = this.effectEditDistance;
      let lengthReplacement: number;

      // zamiana „cokolwiek -> dwa znaki”
      if ((lengthReplacement = this.matchAnyToTwo(wordIndex, candIndex)) > 0) {
        // zamiana wypada na końcu kandydata
        if (this.isEndOfCandidate(arc, wordIndex) && (dist = h.get(depth - 1, depth - 1)) <= eed) {
          const extra = Math.abs(wordLen - 1 - (wordIndex + lengthReplacement - 2));
          if (extra > 0) dist = dist + extra; // w słowie zostały litery za zamianą
          if (dist <= eed) candidates.push({ word: this.candidateString(candIndex + 1), distance: dist });
        }
        if (this.isArcNotTerminal(arc, candIndex)) {
          const x = h.get(depth, depth);
          h.set(depth, depth, h.get(depth - 1, depth - 1));
          this.findRepl(candidates, Math.max(0, depth), fsa.getEndNode(arc), 0, 0, 0, wordIndex + lengthReplacement - 1, candIndex + 1);
          h.set(depth, depth, x);
        }
      }
      // zamiana „cokolwiek -> jeden znak”
      if ((lengthReplacement = this.matchAnyToOne(wordIndex, candIndex)) > 0) {
        if (this.isEndOfCandidate(arc, wordIndex) && (dist = h.get(depth, depth)) <= eed) {
          const extra = Math.abs(wordLen - 1 - (wordIndex + lengthReplacement - 1));
          if (extra > 0) dist = dist + extra;
          if (dist <= eed) candidates.push({ word: this.candidateString(candIndex + 1), distance: dist });
        }
        if (this.isArcNotTerminal(arc, candIndex)) {
          this.findRepl(candidates, depth, fsa.getEndNode(arc), 0, 0, 0, wordIndex + lengthReplacement, candIndex + 1);
        }
      }
      // przypadek ogólny (odległość edycyjna z odcięciem)
      if (this.cuted(depth, wordIndex, candIndex) <= eed) {
        if (this.isEndOfCandidate(arc, wordIndex) && (dist = this.ed(wordLen - 1 - (wordIndex - depth), depth, wordLen - 1, candIndex)) <= eed) {
          candidates.push({ word: this.candidateString(candIndex + 1), distance: dist });
        }
        if (this.isArcNotTerminal(arc, candIndex)) {
          this.findRepl(candidates, depth + 1, fsa.getEndNode(arc), 0, 0, 0, wordIndex + 1, candIndex + 1);
        }
      }
    }
  }

  private candidateString(length: number): string {
    let s = '';
    const candidate = this.candidate;
    for (let i = 0; i < length; i++) s += String.fromCharCode(candidate[i]);
    return s;
  }

  /** Speller.isArcNotTerminal */
  private isArcNotTerminal(arc: number, candIndex: number): boolean {
    return !this.fsa.isArcTerminal(arc) && !(this.containsSeparators && this.candidate[candIndex] === this.d.separator);
  }

  /** Speller.isEndOfCandidate (warunek długości sprawdzany pierwszy — oba człony są bez skutków ubocznych). */
  private isEndOfCandidate(arc: number, wordIndex: number): boolean {
    return Math.abs(this.wordLen - 1 - wordIndex) <= this.effectEditDistance && (this.fsa.isArcFinal(arc) || this.isBeforeSeparator(arc));
  }

  /** Speller.isBeforeSeparator */
  private isBeforeSeparator(arc: number): boolean {
    if (this.containsSeparators) {
      const fsa = this.fsa;
      const arc1 = fsa.getArc(fsa.getEndNode(arc), this.d.separator);
      return arc1 !== 0 && !fsa.isArcTerminal(arc1);
    }
    return false;
  }

  /** Speller.ed: odległość edycyjna z transpozycją; ZAPISUJE wynik do macierzy (H(i+1, j+1)). */
  private ed(i: number, j: number, wordIndex: number, candIndex: number): number {
    const h = this.hMatrix;
    const wp = this.wordProcessed;
    const candidate = this.candidate;
    let result: number;
    if (this.d.areEqual(wp[wordIndex], candidate[candIndex])) {
      result = h.get(i, j); // ostatnie znaki takie same
    } else if (wordIndex > 0 && candIndex > 0 && wp[wordIndex] === candidate[candIndex - 1] && wp[wordIndex - 1] === candidate[candIndex]) {
      // dwa ostatnie znaki przestawione
      result = 1 + Math.min(h.get(i - 1, j - 1), h.get(i + 1, j), h.get(i, j + 1));
    } else {
      result = 1 + Math.min(h.get(i, j), h.get(i + 1, j), h.get(i, j + 1));
    }
    h.set(i + 1, j + 1, result);
    return result;
  }

  /** Speller.cuted: odległość odcięcia (najmniejsza w pasie wokół przekątnej). */
  private cuted(depth: number, wordIndex: number, candIndex: number): number {
    const eed = this.effectEditDistance;
    const l = Math.max(0, depth - eed);
    const u = Math.min(this.wordLen - 1 - (wordIndex - depth), depth + eed);
    let minEd = eed + 1;
    let wi = wordIndex + l - depth;
    for (let i = l; i <= u; i++, wi++) {
      const d = this.ed(i, depth, wi, candIndex);
      if (d < minEd) minEd = d;
    }
    return minEd;
  }

  /** Speller.matchAnyToOne: ostatni znak kandydata odpowiada dwóm lub więcej znakom słowa. */
  private matchAnyToOne(wordIndex: number, candIndex: number): number {
    const list = this.d.anyToOne.get(this.candidate[candIndex]);
    if (list !== undefined) {
      const wp = this.wordProcessed;
      const wordLen = this.wordLen;
      for (const rep of list) {
        let i = 0;
        while (i < rep.length && wordIndex + i < wordLen && rep.charCodeAt(i) === wp[wordIndex + i]) i++;
        if (i === rep.length) return i;
      }
    }
    return 0;
  }

  /** Speller.matchAnyToTwo: dwa ostatnie znaki kandydata odpowiadają wzorcowi w słowie. */
  private matchAnyToTwo(wordIndex: number, candIndex: number): number {
    const candidate = this.candidate;
    if (candIndex > 0 && candIndex < candidate.length && wordIndex > 0) {
      const list = this.d.anyToTwo.get(candidate[candIndex - 1] * 65536 + candidate[candIndex]);
      if (list !== undefined) {
        const wp = this.wordProcessed;
        const wordLen = this.wordLen;
        for (const rep of list) {
          if (rep.length === 2 && wordIndex < wordLen && candidate[candIndex - 1] === wp[wordIndex - 1] && candidate[candIndex] === wp[wordIndex]) {
            return 0; // zbędna zamiana
          }
          let i = 0;
          while (i < rep.length && wordIndex - 1 + i < wordLen && rep.charCodeAt(i) === wp[wordIndex - 1 + i]) i++;
          if (i === rep.length) return i;
        }
      }
    }
    return 0;
  }

  /**
   * Speller.getAllReplacements: wszystkie warianty słowa po zastosowaniu „długich” par zamian (replacementsTheRest),
   * pierwszy element to słowo bez zmian. Kolejność przeglądania kluczy nie wpływa na wynik (wygrywa najwcześniejsze
   * wystąpienie, przy remisie najdłuższy klucz), więc nie zależy od porządku HashMap Javy.
   */
  private getAllReplacements(str: string, fromIndex: number, level: number): string[] {
    const replaced: string[] = [];
    if (level > MAX_RECURSION_LEVEL) {
      replaced.push(str);
      return replaced;
    }
    let index = MAX_WORD_LENGTH;
    let key = '';
    let keyLength = 0;
    let found = false;
    const from = Math.max(0, fromIndex);
    for (const auxKey of this.d.theRest.keys()) {
      const auxIndex = from > str.length ? -1 : str.indexOf(auxKey, from);
      if (auxIndex > -1 && (auxIndex < index || (auxIndex === index && !(auxKey.length < keyLength)))) {
        index = auxIndex;
        key = auxKey;
        keyLength = auxKey.length;
      }
    }
    if (index < MAX_WORD_LENGTH) {
      for (const rep of this.d.theRest.get(key)!) {
        // gałąź bez zamiany (raz na klucz)
        if (!found) {
          for (const r of this.getAllReplacements(str, index + key.length, level + 1)) replaced.push(r);
          found = true;
        }
        // bez zbędnych zamian (np. nie zamieniać L na L·L, gdy L·L już jest)
        const ind = str.indexOf(rep, Math.max(0, fromIndex - rep.length + 1));
        if (rep.length > key.length && ind > -1 && (ind === index || ind === index - rep.length + 1)) continue;
        // gałąź z zamianą
        const changed = str.slice(0, index) + rep + str.slice(index + key.length);
        for (const r of this.getAllReplacements(changed, index + rep.length, level + 1)) replaced.push(r);
      }
    }
    if (!found) replaced.push(str);
    return replaced;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------------------------------

export class Suggester {
  private readonly data: SpellerData;
  private readonly maxEditDistance: number;
  /** Egzemplarz trwały — jak `MorfologikSpeller.speller`, używany przez isMisspelled. */
  private readonly checker: Speller;

  /**
   * @param dict zawartość pliku .dict (automat CFSA2 z nagłówkiem `\fsa`); tablica nie jest kopiowana
   * @param info zawartość pliku .info (tekst)
   * @param maxEditDistance największa odległość edycyjna kandydata (reguła polska używa 1 dla `speller1`)
   */
  constructor(dict: Uint8Array, info: string, maxEditDistance = 1) {
    if (!(maxEditDistance > 0)) throw new Error('maxEditDistance must be > 0: ' + maxEditDistance);
    this.data = new SpellerData(dict, info);
    this.maxEditDistance = maxEditDistance;
    this.checker = new Speller(this.data, maxEditDistance);
  }

  get metadata(): SpellerMetadata {
    return this.data.meta;
  }

  /**
   * Czy dokładnie taki zapis (bez zmiany wielkości liter) jest wpisem słownika. Odpowiednik Speller.isInDictionary
   * na świeżym egzemplarzu Spellera (flaga containsSeparators = true), bez tworzenia tego egzemplarza.
   */
  isInDictionary(word: string): boolean {
    const d = this.data;
    const kind = d.match(word);
    if (kind === EXACT_MATCH) return !word.includes(d.meta.separator);
    return kind === SEQUENCE_IS_A_PREFIX && d.matchLength > 0 && d.fsa.getArc(d.matchNode, d.separator) !== 0;
  }

  /**
   * Odpowiednik MorfologikSpeller.isMisspelled: słowo uchodzi za poprawne także wtedy, gdy w słowniku jest jego zapis
   * małymi literami (albo — dla wersalików — z wielką pierwszą literą) oraz gdy jest pojedynczym znakiem niebędącym literą.
   */
  isMisspelled(word: string): boolean {
    if (word.length === 0 || word === 'LanguageTool' || word === 'LanguageTooler') return false;
    return this.checker.isMisspelled(word);
  }

  /** Częstość słowa zapisana w słowniku: 0 (rzadkie lub nieznane) .. 25 (najczęstsze). Odpowiednik Speller.getFrequency. */
  frequency(word: string): number {
    return this.data.getFrequency(word);
  }

  /** Podpowiedzi w kolejności LanguageToola (MorfologikSpeller.getSuggestions, same słowa). */
  suggest(word: string): string[] {
    return this.suggestWeighted(word).map((s) => s.word);
  }

  /** Podpowiedzi z wagami. Odpowiednik MorfologikSpeller.getSuggestions. */
  suggestWeighted(word: string): WeightedSuggestion[] {
    if (word.length > MAX_MATCH_LENGTH) return [];
    // Jeden egzemplarz Spellera na wywołanie (świeża macierz i flaga separatora), wspólny dla obu kroków — jak w LT.
    const speller = new Speller(this.data, this.maxEditDistance);
    let suggestions: WeightedSuggestion[] = [];
    if (word.length < MAX_LENGTH_FOR_REPLACEMENTS) {
      // ---- SZEW ------------------------------------------------------------------------------------------------
      // `raw` to wszyscy kandydaci ze słownika. Tu można dołożyć kandydatów z innego źródła (słownik użytkownika:
      // { word, distance }) albo zastąpić `rankCandidates` innym rankingiem; reszta potoku nie zależy od tego,
      // skąd kandydat pochodzi.
      const raw = this.generateWith(speller, word);
      suggestions = this.rankCandidates(word, raw);
      // ----------------------------------------------------------------------------------------------------------
    }
    for (const s of this.runOnWith(speller, word)) suggestions.push(s);
    return this.applyCase(word, suggestions);
  }

  /**
   * GENEROWANIE: surowi kandydaci w kolejności znalezienia, z powtórzeniami (to samo słowo może być znalezione kilkoma
   * drogami, z różną odległością). Kolejność ma znaczenie: przy równej wadze ranking zachowuje ją.
   */
  generateCandidates(word: string): Candidate[] {
    return this.generateWith(new Speller(this.data, this.maxEditDistance), word);
  }

  /**
   * RANKING (druga połowa Speller.findReplacementCandidates): waga = distance * 26 + 25 - częstość, sortowanie stabilne
   * rosnąco, pierwsze wystąpienie każdego słowa, bez słowa identycznego z wejściem.
   */
  rankCandidates(word: string, raw: readonly Candidate[]): WeightedSuggestion[] {
    const meta = this.data.meta;
    if (meta.inputConversion.size > 0) word = applyReplacements(word, meta.inputConversion);
    const weighted = raw.map((c) => ({ word: c.word, weight: this.weight(c.word, c.distance), distance: c.distance }));
    weighted.sort((a, b) => a.weight - b.weight); // Array.prototype.sort jest stabilne, jak Collections.sort
    const words = new Set<string>();
    const result: WeightedSuggestion[] = [];
    for (const c of weighted) {
      const replaced = meta.outputConversion.size > 0 ? applyReplacements(c.word, meta.outputConversion) : c.word;
      if (!words.has(replaced)) {
        words.add(replaced);
        if (replaced !== word) result.push({ word: replaced, weight: replaced === c.word ? c.weight : this.weight(replaced, c.distance) });
      }
    }
    return result;
  }

  /** Rozbicie zrostu na dwa słowa; waga jak dla kandydata o odległości 1. Odpowiednik Speller.replaceRunOnWordCandidates. */
  runOnCandidates(word: string): WeightedSuggestion[] {
    return this.runOnWith(new Speller(this.data, this.maxEditDistance), word);
  }

  /**
   * Dopasowanie wielkości liter (końcówka MorfologikSpeller.getSuggestions): dla słowa pisanego wersalikami podpowiedzi
   * wersalikami, dla słowa z wielkiej litery — z wielkiej litery; powstałe duplikaty są usuwane. Zwraca nową listę.
   */
  applyCase(word: string, list: readonly WeightedSuggestion[]): WeightedSuggestion[] {
    const suggestions = list.slice();
    if (!this.data.meta.convertCase) return suggestions;
    let convert: (s: string) => string;
    if (isAllUppercase(word)) convert = (s) => s.toUpperCase();
    else if (startsWithUppercase(word)) convert = uppercaseFirstChar;
    else return suggestions;
    for (let i = 0; i < suggestions.length; i++) {
      const sugg = suggestions[i];
      let changed = convert(sugg.word);
      // bez zmiany, gdy wynik pokrywa się ze słowem wejściowym albo podpowiedź ma mieszaną wielkość liter
      if (changed === word || isMixedCase(sugg.word)) changed = sugg.word;
      let auxIndex = -1;
      for (let k = 0; k < suggestions.length; k++) {
        if (suggestions[k].word === changed) {
          auxIndex = k;
          break;
        }
      }
      if (auxIndex > i) suggestions.splice(auxIndex, 1);
      if (auxIndex > -1 && auxIndex < i) {
        suggestions.splice(i, 1);
        i--;
      } else {
        suggestions[i] = { word: changed, weight: sugg.weight };
      }
    }
    return suggestions;
  }

  /** CandidateData: distance * FREQ_RANGES + FREQ_RANGES - getFrequency(word) - 1 */
  private weight(word: string, distance: number): number {
    return distance * FREQ_RANGES + FREQ_RANGES - this.data.getFrequency(word) - 1;
  }

  private generateWith(speller: Speller, word: string): Candidate[] {
    const meta = this.data.meta;
    if (meta.inputConversion.size > 0) word = applyReplacements(word, meta.inputConversion);
    return speller.collectCandidates(word);
  }

  private runOnWith(speller: Speller, word: string): WeightedSuggestion[] {
    return speller.replaceRunOnWords(word).map((w) => ({ word: w, weight: this.weight(w, 1) }));
  }
}
