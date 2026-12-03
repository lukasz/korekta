// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-03; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Wykrywanie błędów pisowni (bez podpowiedzi — te są w osobnym module).
 *
 * Tłumaczenie na TypeScript, ze zmianami, 2026-12-02, następujących klas:
 *  - LanguageTool 6.8 (LGPL 2.1 lub nowsza; Copyright (C) Daniel Naber, Marcin Miłkowski):
 *    org.languagetool.rules.pl.MorfologikPolishSpellerRule (getRuleMatches, isNotCompound),
 *    org.languagetool.rules.spelling.morfologik.MorfologikSpellerRule (match, canBeIgnored, isMisspelled),
 *    org.languagetool.rules.spelling.morfologik.{MorfologikSpeller,MorfologikMultiSpeller} (isMisspelled),
 *    org.languagetool.rules.spelling.SpellingCheckRule (ignoreWord, listy słów, wpisy wielowyrazowe),
 *    org.languagetool.tools.StringTools (isMixedCase, isCapitalizedWord, isEmoji).
 *  - Morfologik 2.1.9 (BSD, Copyright (c) 2006 Dawid Weiss, 2007–2015 Dawid Weiss, Marcin Miłkowski):
 *    morfologik.speller.Speller (isMisspelled, isInDictionary), morfologik.fsa.FSATraversal (match).
 *    Tłumaczone z gałęzi master; obie funkcje porównane z wersją 2.1.9 (tą, której używa LT 6.8) — logika ta sama.
 *
 * Dodatek własny (poza LanguageToolem): nakładka `accept` — słownik projektu/konta może uznać słowo za poprawne.
 * Bez nakładki moduł ma dawać te same trafienia co reguła MORFOLOGIK_RULE_PL_PL.
 */
import type { SToken } from './engine.ts';
import { CFSA2 } from './fsa.ts';
import { isEMail, isUrl, javaTrim } from './tokenize.ts';

export interface SpellData {
  /** hunspell/pl_PL.dict (automat CFSA2 z częstościami) */
  dict: Uint8Array;
  /** hunspell/pl_PL.info */
  info: string;
  /** hunspell/spelling.txt — słowa dodatkowe */
  spelling: string;
  /** hunspell/ignore.txt — słowa pomijane */
  ignore: string;
  /** hunspell/prohibit.txt — słowa zawsze zgłaszane */
  prohibit: string;
  /** Dodatkowe listy słów w formacie spelling.txt (w LT: pl/hunspell/spelling_custom.txt, spelling_global.txt). */
  extraSpelling?: string[];
}

/** To, czego reguła potrzebuje od tagera (PolishTagger.tag na liście tokenów). */
export interface SpellTagger {
  tag(tokens: string[]): Array<{ readings: Array<{ pos: string | null }> }>;
}

export interface SpellHit {
  from: number;
  to: number;
  word: string;
  /**
   * Podpowiedzi tego trafienia LT pisze wielką literą (MorfologikSpellerRule.match: pierwsze trafienie w zdaniu,
   * powstałe przed pierwszym słowem niebędącym znakiem przestankowym, i nie z ostatniego tokenu).
   * Przekazać do `suggestSpelling(word, sentenceStart)`.
   */
  sentenceStart?: boolean;
}

const PUNCTUATION_MARK = /^[\p{P}']$/u; // StringTools.isPunctuationMark

export const SPELL_RULE_ID = 'MORFOLOGIK_RULE_PL_PL';

const LETTER = /\p{L}/u;
const LOWER = /\p{Lowercase}/u;
const UPPER = /\p{Uppercase}/u;
const DIGIT = /\p{Nd}/u;
const ALPHABETIC = /[\p{L}\p{Nl}]/u;

// ── Character.* z Javy liczone na jednostkach UTF-16 (pojedynczy surogat nie jest literą) ──
function isAllUppercase(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (LETTER.test(c) && LOWER.test(c)) return false;
  }
  return true;
}
function isNotAllLowercase(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (LETTER.test(c) && !LOWER.test(c)) return true;
  }
  return false;
}
/** StringTools.isCapitalizedWord */
function isCapitalizedWord(str: string): boolean {
  if (str.length > 0 && UPPER.test(str[0])) {
    for (let i = 1; i < str.length; i++) {
      const c = str[i];
      if (LETTER.test(c) && !LOWER.test(c)) return false;
    }
    return true;
  }
  return false;
}
/** StringTools.isMixedCase */
function ltIsMixedCase(str: string): boolean {
  return !isAllUppercase(str) && !isCapitalizedWord(str) && isNotAllLowercase(str);
}
/** Speller.isNotCapitalizedWord — to nie jest negacja isCapitalizedWord dla pustego łańcucha. */
function isNotCapitalizedWord(str: string): boolean {
  if (str.length > 0 && UPPER.test(str[0])) {
    for (let i = 1; i < str.length; i++) {
      const c = str[i];
      if (LETTER.test(c) && !LOWER.test(c)) return true;
    }
    return false;
  }
  return true;
}
/** Speller.isMixedCase */
function mIsMixedCase(str: string): boolean {
  return !isAllUppercase(str) && isNotCapitalizedWord(str) && isNotAllLowercase(str);
}
function isCamelCase(str: string): boolean {
  return str.length > 0 && !isAllUppercase(str) && isNotCapitalizedWord(str) && UPPER.test(str[0]) &&
    (!(str.length > 1) || LOWER.test(str[1])) && isNotAllLowercase(str);
}
function containsNoDigit(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (DIGIT.test(s[i])) return false;
  return true;
}
function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (!(n >= 0xdc00 && n <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/**
 * Czy słownik `has` przyjmuje słowo według reguł wielkości liter Morfologika (Speller.isMisspelled z convertCase):
 * dokładnie; małymi literami, jeśli słowo nie ma mieszanej wielkości; z wielką pierwszą, jeśli całe jest wielkimi.
 * Zwraca formę, pod którą słowo znaleziono, albo null.
 */
export function findByCase(word: string, has: (w: string) => boolean): string | null {
  if (has(word)) return word;
  if (mIsMixedCase(word)) return null;
  const lower = word.toLowerCase();
  if (has(lower)) return lower;
  if (isAllUppercase(word)) {
    const iu = word.substring(0, 1) + word.substring(1).toLowerCase();
    if (has(iu)) return iu;
  }
  return null;
}

/** Indeksy tokenów objętych którąś z fraz (ciągi tekstów tokenów; klucz mapy = pierwszy token). */
export function matchPhrases(tokens: SToken[], phrases: Map<string, string[][]>, into: Set<number> | null = null): Set<number> | null {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].sentStart) continue;
    const list = phrases.get(tokens[i].text);
    if (!list) continue;
    for (const seq of list) {
      if (i + seq.length > tokens.length) continue;
      let ok = true;
      for (let k = 1; k < seq.length; k++) {
        if (tokens[i + k].text !== seq[k]) { ok = false; break; }
      }
      if (ok) {
        into ??= new Set();
        for (let k = 0; k < seq.length; k++) into.add(i + k);
      }
    }
  }
  return into;
}

interface SpellerFlags {
  ignorePunctuation: boolean;
  ignoreNumbers: boolean;
  ignoreCamelCase: boolean;
  ignoreAllUppercase: boolean;
  convertCase: boolean;
  separator: string;
}

function readFlags(info: string): SpellerFlags {
  const attrs = new Map<string, string>();
  for (const raw of info.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const m = /^([^=:\s]+)\s*[=:]?\s*(.*)$/.exec(line);
    if (m) attrs.set(m[1], m[2]);
  }
  // domyślne wartości z DictionaryMetadata.DEFAULT_ATTRIBUTES: wszystkie poniższe „true”
  const bool = (key: string): boolean => {
    const v = attrs.get(key);
    return v === undefined ? true : ['true', 'yes', 'on'].includes(v.toLowerCase());
  };
  return {
    ignorePunctuation: bool('fsa.dict.speller.ignore-punctuation'),
    ignoreNumbers: bool('fsa.dict.speller.ignore-numbers'),
    ignoreCamelCase: bool('fsa.dict.speller.ignore-camel-case'),
    ignoreAllUppercase: bool('fsa.dict.speller.ignore-all-uppercase'),
    convertCase: bool('fsa.dict.speller.convert-case'),
    separator: attrs.get('fsa.dict.separator') ?? '+',
  };
}

/** Jeden słownik w rozumieniu Morfologika: przynależność słowa + reguły wielkości liter z Speller.isMisspelled. */
abstract class MSpeller {
  protected readonly flags: SpellerFlags;
  constructor(flags: SpellerFlags) {
    this.flags = flags;
  }
  abstract isInDictionary(word: string): boolean;

  /** MorfologikSpeller.isMisspelled + Speller.isMisspelled */
  isMisspelled(word: string): boolean {
    if (word.length === 0 || word === 'LanguageTool' || word === 'LanguageTooler') return false;
    const f = this.flags;
    const isAlphabetic = word.length !== 1 || ALPHABETIC.test(word[0]);
    return (
      (!f.ignorePunctuation || isAlphabetic) &&
      (!f.ignoreNumbers || containsNoDigit(word)) &&
      !(f.ignoreCamelCase && isCamelCase(word)) &&
      !(f.ignoreAllUppercase && isAlphabetic && isAllUppercase(word)) &&
      !this.isInDictionary(word) &&
      (!f.convertCase ||
        !(
          !mIsMixedCase(word) &&
          (this.isInDictionary(word.toLowerCase()) ||
            (isAllUppercase(word) && this.isInDictionary(word.substring(0, 1) + word.substring(1).toLowerCase())))
        ))
    );
  }
}

/** Słownik binarny (CFSA2). Wpisy mają postać „słowo+X”, gdzie X koduje częstość. */
class BinarySpeller extends MSpeller {
  private readonly fsa: CFSA2;
  private readonly root: number;
  private readonly sepByte: number;
  private readonly sepChar: string;
  private readonly encoder = new TextEncoder();
  /** Pole Speller.containsSeparators — stan przeniesiony dosłownie (zmienia się tylko dla wpisu bez częstości). */
  private containsSeparators = true;

  constructor(dict: Uint8Array, flags: SpellerFlags) {
    super(flags);
    this.fsa = new CFSA2(dict);
    this.root = this.fsa.getRootNode();
    this.sepChar = flags.separator;
    this.sepByte = flags.separator.charCodeAt(0);
  }

  isInDictionary(word: string): boolean {
    if (hasLoneSurrogate(word)) return false; // UnmappableInputException
    const bytes = this.encoder.encode(word);
    const fsa = this.fsa;
    // FSATraversal.match
    let node = this.root;
    let exact = false;
    let prefix = false;
    if (node !== 0) {
      prefix = true;
      for (let i = 0; i < bytes.length; i++) {
        const arc = fsa.getArc(node, bytes[i]);
        if (arc === 0) { prefix = false; break; } // NO_MATCH / AUTOMATON_HAS_PREFIX
        if (i + 1 === bytes.length && fsa.isArcFinal(arc)) { prefix = false; exact = true; break; } // EXACT_MATCH
        if (fsa.isArcTerminal(arc)) { prefix = false; break; } // AUTOMATON_HAS_PREFIX
        node = fsa.getEndNode(arc);
      }
    }
    if (this.containsSeparators && exact) {
      this.containsSeparators = word.includes(this.sepChar);
    }
    if (exact && !this.containsSeparators) return true;
    return this.containsSeparators && prefix && bytes.length > 0 && fsa.getArc(node, this.sepByte) !== 0;
  }
}

/**
 * Słownik z listy słów (spelling.txt). LT buduje z niej automat bez częstości i czyta go z tymi samymi
 * metadanymi — przynależność sprowadza się wtedy do „wiersz jest na liście” (żaden wpis nie zawiera separatora).
 */
class PlainSpeller extends MSpeller {
  private readonly words: Set<string>;
  constructor(words: Iterable<string>, flags: SpellerFlags) {
    super(flags);
    this.words = new Set(words);
  }
  isInDictionary(word: string): boolean {
    return this.words.has(word);
  }
}

/** CachingWordListLoader.loadWords */
function loadWords(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0 || line.startsWith('#')) continue;
    const t = javaTrim(line);
    const i = t.indexOf('#');
    out.push(javaTrim(i === -1 ? t : t.substring(0, i)));
  }
  return out;
}

/** Wiersze słownika tekstowego w MorfologikMultiSpeller.getLines */
function plainDictLines(text: string): string[] {
  const out: string[] = [];
  for (let line of text.split(/\r?\n/)) {
    if (line.startsWith('#') || line.length === 0) continue;
    line = javaTrim(line.split('#')[0] ?? '');
    if (line.length > 0) out.push(line);
  }
  out.push('LanguageTool');
  return out;
}

const PREFIXES = new Set([
  'arcy', 'neo', 'pre', 'anty', 'eks', 'bez', 'beze', 'ekstra', 'hiper', 'infra', 'kontr', 'maksi', 'midi', 'między',
  'mini', 'nad', 'nade', 'około', 'ponad', 'post', 'pro', 'przeciw', 'pseudo', 'super', 'śród', 'ultra', 'wice',
  'wokół', 'wokoło',
]);
const NO_LATIN_LETTER = /^[^\p{Script=Latin}]+$/u;
const WORD_FOR_SPELLER = /^[\p{L}\d\p{P}\p{Zs}]+$/u;
const MAX_TOKEN_LENGTH = 200;

/** StringTools.isEmoji: słowo z parą zastępczą (np. 😂), które nie jest zwykłym słowem. Używa też src/javarules.ts. */
export function isEmoji(word: string): boolean {
  if (word.length > 1 && [...word].length !== word.length) return !WORD_FOR_SPELLER.test(word);
  return false;
}

export class SpellChecker {
  private readonly spellers: MSpeller[];
  private readonly ignored = new Set<string>();
  private readonly prohibited = new Set<string>();
  /** Wpisy wielotokenowe z list słów (np. „App Store”): ciągi tokenów pomijane razem; klucz = pierwszy token. */
  private readonly phrases = new Map<string, string[][]>();
  private readonly convertsCase: boolean;
  private readonly tagger: SpellTagger;
  /**
   * Nakładka (słownik projektu/konta): słowo uznane tu za poprawne nie jest zgłaszane.
   * Domyślnie pusta — wtedy wynik jest taki jak w LanguageToolu.
   */
  accept: ((word: string) => boolean) | null = null;
  /** Nakładka: frazy (np. cytat obcojęzyczny), których tokeny nie są sprawdzane. */
  userPhrases: Map<string, string[][]> | null = null;

  /** `tokenize` — tokenizer słów (jak dla zdań); potrzebny do rozpoznania wpisów wielotokenowych na listach. */
  constructor(d: SpellData, tagger: SpellTagger, tokenize: (text: string) => string[]) {
    const flags = readFlags(d.info);
    const extra = d.extraSpelling ?? [];
    this.spellers = [new BinarySpeller(d.dict, flags), new PlainSpeller(plainDictLines([d.spelling, ...extra].join('\n')), flags)];
    this.convertsCase = flags.convertCase;
    this.tagger = tagger;
    for (const line of [...loadWords(d.ignore), ...loadWords(d.spelling), ...extra.flatMap(loadWords)]) {
      const tokens = tokenize(line);
      if (tokens.length > 1) {
        const seq = tokens.filter((t) => javaTrim(t).length > 0);
        if (seq.length === 0) continue;
        const list = this.phrases.get(seq[0]);
        if (list) list.push(seq);
        else this.phrases.set(seq[0], [seq]);
      } else {
        this.ignored.add(line);
      }
    }
    for (const w of loadWords(d.prohibit)) this.prohibited.add(w);
  }

  /** MorfologikMultiSpeller.isMisspelled: słowo jest błędne, gdy żaden słownik go nie przyjmuje. */
  isMisspelled(word: string): boolean {
    for (const s of this.spellers) if (!s.isMisspelled(word)) return false;
    return true;
  }

  private isIgnoredNoCase(word: string): boolean {
    return this.ignored.has(word) || (!ltIsMixedCase(word) && this.convertsCase && this.ignored.has(word.toLowerCase()));
  }

  /** SpellingCheckRule.ignoreWord + MorfologikSpellerRule.ignoreWord (emoji) */
  private ignoreWord(word: string): boolean {
    if (word.length > MAX_TOKEN_LENGTH) return true;
    let base: boolean;
    if (NO_LATIN_LETTER.test(word)) base = true;
    else if (word.endsWith('.') && !this.ignored.has(word)) base = this.isIgnoredNoCase(word.substring(0, word.length - 1));
    else base = this.isIgnoredNoCase(word);
    if (base) return true;
    return isEmoji(word);
  }

  /** MorfologikPolishSpellerRule.isNotCompound: złożenia z przedrostkiem i przymiotniki złożone nie są błędem. */
  private isNotCompound(word: string): boolean {
    let probablyCorrect = false;
    for (let i = 2; i < word.length; i++) {
      const first = word.substring(0, i);
      const second = word.substring(i);
      if (PREFIXES.has(first.toLowerCase()) && !this.isMisspelled(second) && second.length > first.length) {
        probablyCorrect = true;
      } else {
        const tagged = this.tagger.tag([first, second]);
        if (tagged.length === 2) {
          const r0 = tagged[0].readings;
          const r1 = tagged[1].readings;
          const has = (rs: typeof r0, tag: string) => rs.some((r) => r.pos === tag);
          if ((has(r0, 'adja') || (has(r0, 'num:comp') && !has(r0, 'adv'))) && r1.some((r) => r.pos !== null && r.pos.includes('adj:'))) {
            probablyCorrect = true;
          }
        }
      }
    }
    if (probablyCorrect) {
      this.ignored.add(word); // addIgnoreTokens — reguła w LT zapamiętuje takie słowa
      return false;
    }
    return true;
  }

  private checkWord(word: string, start: number, out: SpellHit[]): void {
    if ((this.isMisspelled(word) && this.isNotCompound(word)) || this.prohibited.has(word)) {
      if (this.accept !== null && this.accept(word)) return;
      out.push({ from: start, to: start + word.length, word });
    }
  }

  /** Tokeny zdania (bez białych znaków, z tokenem początku zdania) → trafienia; pozycje liczone w zdaniu. */
  check(tokens: SToken[]): SpellHit[] {
    const out: SpellHit[] = [];
    // wpisy wielotokenowe → tokeny pomijane (odpowiednik antywzorców z akcją IGNORE_SPELLING)
    let skip = matchPhrases(tokens, this.phrases);
    if (this.userPhrases !== null) skip = matchPhrases(tokens, this.userPhrases, skip);
    let isFirstWord = true;
    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      const passFirstWord = () => { if (idx > 0 && isFirstWord && !PUNCTUATION_MARK.test(tok.text)) isFirstWord = false; };
      if (tok.sentStart || tok.immunized || tok.ignoredBySpeller || (skip !== null && skip.has(idx))
        || isUrl(tok.text) || isEMail(tok.text) || this.ignoreWord(tok.text)) {
        passFirstWord();
        continue;
      }
      const word = tok.readings[0]?.token ?? tok.text;
      // MorfologikPolishSpellerRule.tokenizingPattern: (?:[Qq]uasi|[Nn]iby)-
      const re = /(?:[Qq]uasi|[Nn]iby)-/g;
      let index = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(word)) !== null) {
        this.checkWord(word.substring(index, m.index), tok.start + index, out);
        index = m.index + m[0].length;
      }
      const before = out.length;
      if (index === 0) this.checkWord(word, tok.start, out);
      else this.checkWord(word.substring(index), tok.start + index, out);
      // znaki ukryte w tokenie (miękki dywiz): trafienie obejmuje cały oryginalny token
      const hidden = tok.text.length - word.length;
      if (hidden > 0) for (let i = before; i < out.length; i++) if (tok.start + tok.text.length >= out[i].to) out[i].to += hidden;
      // MorfologikSpellerRule.match: podpowiedzi PIERWSZEGO trafienia zdania wielką literą (tak jak w LT — zawsze
      // ruleMatches.get(0), także gdy to trafienie powstało z wcześniejszego tokenu)
      if (isFirstWord && out.length > 0 && idx < tokens.length - 1) out[0].sentenceStart = true;
      passFirstWord();
    }
    return out;
  }
}
