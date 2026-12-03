// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Komunikaty, krótkie komunikaty i podpowiedzi reguł XML — port z LanguageToola 6.8 tego, co dzieje się
 * z trafieniem reguły wzorcowej, zanim AbstractPatternRule.match(AnalyzedSentence) je zwróci:
 *   PatternRuleMatcher (createRuleMatch, formatMatches, concatMatches, formatMultipleSynthesis,
 *     concatWithoutExtraSpace, removeSuppressMisspelled, matchPreservesCase),
 *   Match i MatchState (createState/setToken, toFinalString, getTargetPosTag — odmiana, regexp_replace,
 *     case_conversion, include_skipped, suppress_misspelled),
 *   CaseConversionHelper.convertCase,
 *   RuleMatch (konstruktor: wyjęcie <suggestion> z komunikatu, wielkie litery, usuwanie powtórzeń),
 *   XMLRuleHandler.setMatchElement / addLegacyMatches i PatternRuleHandler (budowa napisu komunikatu z szablonu),
 *   StringTools (isAllUppercase, isMixedCase, startsWithUppercase, isPunctuationMark, isNotWordString).
 * Osobliwości Javy (np. dopisywanie do listy dopasowań reguły w formatMatches, pętla wyjmowania podpowiedzi po
 * <mistake/>) są przeniesione 1:1, bo celem jest wynik identyczny z LT, a nie „ładniejszy”.
 *
 * Bez API Node — nadaje się do Web Workera.
 *
 * Źródła Javy (LanguageTool, a natural language style checker), licencja GNU LGPL 2.1 lub nowsza:
 *   Copyright (C) 2012 Daniel Naber (http://www.danielnaber.de) — PatternRuleMatcher, PatternRuleHandler
 *   Copyright (C) 2005 Daniel Naber (http://www.danielnaber.de) — Match, RuleMatch, StringTools
 *   Copyright (C) 2005 Daniel Naber, Copyright (C) 2013 Stefan Lotties — MatchState
 *   Copyright (C) 2015 Daniel Naber (http://www.danielnaber.de) — CaseConversionHelper
 *   Copyright (C) 2006 Daniel Naber (http://www.danielnaber.de) — XMLRuleHandler
 * Translated to TypeScript and modified, 2026-12-02.
 */
import type { GrammarRule, RawMatch, SReading, SToken } from './engine.ts';
import { SENT_END, SENT_START, PARA_END } from './engine.ts';
import { javaRegex, javaReplaceAll } from './regex.ts';
import type { PolishSynthesizer } from './synth.ts';
import { uppercaseFirstChar } from './tagger.ts';

const SUGGESTION_START_TAG = '<suggestion>';
const SUGGESTION_END_TAG = '</suggestion>';
const PLEASE_SPELL_ME = '<pleasespellme/>';
const MISTAKE = '<mistake/>';

type CaseConversion = 'NONE' | 'STARTLOWER' | 'STARTUPPER' | 'ALLLOWER' | 'ALLUPPER' | 'PRESERVE' | 'FIRSTUPPER' | 'NOTASHKEEL';
type IncludeRange = 'NONE' | 'FOLLOWING' | 'ALL';

/** Odpowiednik org.languagetool.rules.patterns.Match (element <match/> w komunikacie lub sugestii). */
export interface MatchCfg {
  posTag: string | null;
  posTagReplace: string | null;
  postagRegexp: boolean;
  regexMatch: string | null;
  regexReplace: string | null;
  caseConversion: CaseConversion;
  setPos: boolean;
  suppressMisspelled: boolean;
  includeSkipped: IncludeRange;
  /** Lemat podany w treści <match>…</match> (staticLemma). */
  lemma: string | null;
  staticLemma: boolean;
  inMessageOnly: boolean;
}

/** Dane komunikatu jednej reguły (jednego wariantu po rozwinięciu <or>) — jak pola AbstractPatternRule. */
export interface RuleMessages {
  /** getMessage(): napis z \N, <suggestion>…</suggestion> i ewentualnie <pleasespellme/>. */
  message: string;
  shortMessage: string;
  suggestionsOut: string;
  /** getSuggestionMatches() — lista zmienna: formatMatches potrafi do niej dopisywać (FIXME w LT). */
  matches: MatchCfg[];
  outMatches: MatchCfg[];
  /** startPositionCorrection (początek <marker> liczony w tokenach wzorca). */
  startCorr: number;
}

/** Szablon z build/grammar.json (tools/compile.py: template()). */
type Part = string | { m: Record<string, string> } | { s: Part[]; sm?: boolean };

/** Pola RuleJson potrzebne do komunikatów (load.ts przekazuje je w GrammarRule.src). */
export interface MessageSource {
  message?: Part[];
  suggestionsOut?: Part[][];
  suggestionsOutSm?: boolean[];
  short?: string;
  messageSuppress?: boolean;
  markerStart?: number;
}

// ───────────────────────── budowa napisów komunikatu (PatternRuleHandler / XMLRuleHandler) ─────────────────────────

function matchCfg(m: Record<string, string>, inMessageOnly: boolean, suppress: boolean): MatchCfg {
  const cfg: MatchCfg = {
    posTag: m.postag ?? null,
    posTagReplace: m.postag_replace ?? null,
    postagRegexp: m.postag_regexp === 'yes',
    regexMatch: m.regexp_match ?? null,
    regexReplace: m.regexp_replace ?? null,
    caseConversion: (m.case_conversion ? m.case_conversion.toUpperCase() : 'NONE') as CaseConversion,
    setPos: m.setpos === 'yes',
    suppressMisspelled: suppress,
    includeSkipped: (m.include_skipped ? m.include_skipped.toUpperCase() : 'NONE') as IncludeRange,
    lemma: null,
    staticLemma: false,
    inMessageOnly,
  };
  // Match.setLemmaString: niepusty tekst w <match> — lemat stały i tag zawsze jako wyrażenie regularne
  if (m.text !== undefined && m.text !== '') {
    cfg.lemma = m.text;
    cfg.staticLemma = true;
    cfg.postagRegexp = true;
  }
  return cfg;
}

function defaultMatch(): MatchCfg {
  return {
    posTag: null, posTagReplace: null, postagRegexp: false, regexMatch: null, regexReplace: null,
    caseConversion: 'NONE', setPos: false, suppressMisspelled: false, includeSkipped: 'NONE',
    lemma: null, staticLemma: false, inMessageOnly: true,
  };
}

/**
 * Składa napis jak PatternRuleHandler podczas parsowania: <match no="N"/> → "\u0001\N" (+ Match na listę),
 * <suggestion> → "<suggestion>" (+ <pleasespellme/> przy suppress_misspelled).
 */
function buildString(parts: Part[], out: { s: string; matches: MatchCfg[] }, inSugg: boolean, suggSm: boolean): void {
  for (const p of parts) {
    if (typeof p === 'string') out.s += p;
    else if ('m' in p) {
      out.matches.push(matchCfg(p.m, !inSugg, inSugg && suggSm));
      out.s += '\u0001\\' + p.m.no;
    } else {
      out.s += SUGGESTION_START_TAG + (p.sm ? PLEASE_SPELL_ME : '');
      buildString(p.s, out, true, !!p.sm);
      out.s += SUGGESTION_END_TAG;
    }
  }
}

/**
 * XMLRuleHandler.addLegacyMatches: każde \N w napisie dostaje Match — z <match> (znacznik \u0001, który tu znika)
 * albo domyślny (zwykłe „\1” w tekście, inMessageOnly).
 */
function addLegacyMatches(existing: MatchCfg[], str: string): { s: string; matches: MatchCfg[] } {
  const sug: MatchCfg[] = [];
  let s = str;
  let pos = 0;
  let ind = 0;
  let matchCounter = 0;
  while (pos !== -1) {
    pos = str.indexOf('\\', ind);
    if (pos !== -1 && str.length > pos + 1 && isJavaDigit(str[pos + 1])) {
      if (pos === 0 || str[pos - 1] !== '\u0001') {
        sug.push(defaultMatch());
      } else {
        sug.push(existing[matchCounter]);
        const del = pos - 1 - matchCounter;
        s = s.substring(0, del) + s.substring(del + 1);
        matchCounter++;
      }
    }
    ind = pos + 1;
  }
  return { s, matches: sug.length === 0 ? existing : sug };
}

export function compileMessages(src: MessageSource): RuleMessages {
  const msg = { s: src.messageSuppress ? PLEASE_SPELL_ME : '', matches: [] as MatchCfg[] };
  buildString(src.message ?? [], msg, false, false);
  const m = addLegacyMatches(msg.matches, msg.s);
  const out = { s: '', matches: [] as MatchCfg[] };
  (src.suggestionsOut ?? []).forEach((parts, i) => {
    const sm = !!src.suggestionsOutSm?.[i];
    out.s += SUGGESTION_START_TAG + (sm ? PLEASE_SPELL_ME : '');
    buildString(parts, out, true, sm);
    out.s += SUGGESTION_END_TAG;
  });
  const o = addLegacyMatches(out.matches, out.s);
  return {
    message: m.s,
    shortMessage: src.short ?? '',
    suggestionsOut: o.s,
    matches: m.matches,
    outMatches: o.matches,
    startCorr: src.markerStart ?? 0,
  };
}

// ───────────────────────── StringTools / Character ─────────────────────────

const C_LETTER = /^\p{L}$/u;
const C_LOWER = /^\p{Lowercase}$/u;
const C_UPPER = /^\p{Uppercase}$/u;
const PUNCTUATION = /^[\p{P}']$/u;
const NOT_WORD_STR = /^[^\p{L}]+$/u;

/** Character.isDigit (dla cyfr ASCII; inne cyfry w komunikatach nie występują). */
function isJavaDigit(c: string | undefined): boolean {
  return c !== undefined && c >= '0' && c <= '9';
}
function isPositiveNumber(c: string | undefined): boolean {
  return c !== undefined && c >= '1' && c <= '9';
}
/** StringTools.isAllUppercase(String): żadna litera nie jest mała (po jednostkach UTF-16, jak charAt). */
function isAllUppercase(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (C_LETTER.test(c) && C_LOWER.test(c)) return false;
  }
  return true;
}
/** StringTools.isAllUppercase(List): wszystkie wielkimi i nie same znaki nieliterowe/interpunkcja. */
function isAllUppercaseList(list: string[]): boolean {
  let allUpper = true;
  let allNotLetters = true;
  for (const s of list) {
    allUpper = allUpper && isAllUppercase(s);
    allNotLetters = allNotLetters && (NOT_WORD_STR.test(s) || PUNCTUATION.test(s));
  }
  return allUpper && !allNotLetters;
}
function isNotAllLowercase(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (C_LETTER.test(c) && !C_LOWER.test(c)) return true;
  }
  return false;
}
function isCapitalizedWord(s: string): boolean {
  if (s.length > 0 && C_UPPER.test(s[0])) {
    for (let i = 1; i < s.length; i++) {
      const c = s[i];
      if (C_LETTER.test(c) && !C_LOWER.test(c)) return false;
    }
    return true;
  }
  return false;
}
function isMixedCase(s: string): boolean {
  return !isAllUppercase(s) && !isCapitalizedWord(s) && isNotAllLowercase(s);
}
function startsWithUppercase(s: string): boolean {
  return s.length > 0 && C_UPPER.test(s[0]);
}
/** CaseConversionHelper.convertCase */
function convertCase(conv: CaseConversion, s: string, sample: string): string {
  if (s.length === 0) return s;
  switch (conv) {
    case 'PRESERVE':
      if (startsWithUppercase(sample)) return isAllUppercase(sample) ? s.toUpperCase() : uppercaseFirstChar(s);
      return s;
    case 'STARTLOWER':
      return s.substring(0, 1).toLowerCase() + s.substring(1);
    case 'STARTUPPER':
      return uppercaseFirstChar(s);
    case 'ALLUPPER':
      return s.toUpperCase();
    case 'FIRSTUPPER':
      return uppercaseFirstChar(s.toLowerCase());
    case 'ALLLOWER':
      return s.toLowerCase();
    default:
      return s; // NONE; NOTASHKEEL dotyczy tylko arabskiego
  }
}

// ───────────────────────── MatchState ─────────────────────────

/** Token (AnalyzedTokenReadings) widziany przez MatchState: tekst i odczytania. */
interface FToken {
  text: string;
  readings: SReading[];
}

/** Interfejs tagera dla suppress_misspelled (MatchState: lang.getTagger().tag(formy)). */
export interface FormTagger {
  tag(words: string[]): { readings: { lemma: string | null; pos: string | null }[] }[];
}

/** Pełne dopasowanie wyrażenia Javy (Pattern.matcher(s).matches()). */
function fullMatch(src: string, s: string): boolean {
  return javaRegex(src, false, false).test(s);
}

class MatchStateImpl {
  private readonly match: MatchCfg;
  private readonly r: MessageRenderer;
  private formattedToken: FToken | null = null;
  private matchedToken: FToken | null = null;
  private skippedTokens = '';

  constructor(match: MatchCfg, r: MessageRenderer) {
    this.match = match;
    this.r = r;
    if (match.lemma !== null && match.lemma !== '') {
      const pos = match.posTag === null ? null : javaTrimTag(match.posTag);
      this.formattedToken = { text: match.lemma, readings: [{ token: match.lemma, pos, lemma: match.lemma }] };
    }
  }

  private setSingle(token: FToken): void {
    if (this.match.staticLemma) this.matchedToken = token;
    else this.formattedToken = token;
  }

  /** MatchState.setToken(tokens, index, next) — z dołączaniem tokenów pominiętych (include_skipped). */
  setToken(tokens: SToken[], index: number, next: number): void {
    const idx = index >= tokens.length ? tokens.length - 1 : index;
    this.setSingle(tokens[idx]);
    const inc = this.match.includeSkipped;
    if (inc === 'FOLLOWING') this.formattedToken = null;
    if (next > 1 && inc !== 'NONE') {
      let sb = '';
      for (let k = index + 1; k < index + next && k < tokens.length; k++) {
        if (tokens[k].ws && !(k === index + 1 && inc === 'FOLLOWING')) sb += ' ';
        sb += tokens[k].text;
      }
      this.skippedTokens = sb;
    } else {
      this.skippedTokens = '';
    }
  }

  /** MatchState.getTargetPosTag */
  private getTargetPosTag(): string | null {
    const m = this.match;
    const synth = this.r.synth!;
    let target = m.posTag;
    const posTags: string[] = [];
    const posRe = m.posTag; // pPosRegexMatch (w tej gałęzi zawsze ustawione)
    if (m.staticLemma) {
      for (const at of this.matchedToken!.readings) {
        if (at.pos !== null && posRe !== null && fullMatch(posRe, at.pos)) posTags.push(at.pos);
      }
      target = synth.getTargetPosTag(posTags, target);
      if (posRe !== null && m.posTagReplace !== null && posTags.length > 0) target = javaReplaceAll(target!, posRe, m.posTagReplace);
    } else {
      for (const at of this.formattedToken!.readings) {
        if (at.pos !== null && posRe !== null && fullMatch(posRe, at.pos)) posTags.push(at.pos);
      }
      target = synth.getTargetPosTag(posTags, target);
      if (posRe !== null && m.posTagReplace !== null) {
        if (posTags.length === 0) posTags.push(target!);
        const parts: string[] = [];
        for (let t of posTags) {
          t = javaReplaceAll(t, posRe, m.posTagReplace);
          if (m.setPos) t = synth.getPosTagCorrection(t);
          parts.push(t);
        }
        target = parts.join('|');
      }
    }
    return target;
  }

  /** MatchState.toFinalString(lang) */
  toFinalString(): string[] {
    const m = this.match;
    const synth = this.r.synth;
    let forms: (string | null)[] = [null];
    const ft = this.formattedToken;
    if (ft !== null) {
      forms[0] = ft.text;
      if (m.regexMatch !== null) forms[0] = javaReplaceAll(forms[0]!, m.regexMatch, m.regexReplace ?? '');
      if (m.posTag !== null) {
        if (synth === null) {
          forms[0] = ft.text;
        } else if (m.postagRegexp) {
          const wordForms = new Set<string>();
          let oneForm = false;
          for (const at of ft.readings) {
            if (at.lemma === null) {
              const posUnique = at.pos;
              if (posUnique === null) {
                wordForms.add(ft.text);
                oneForm = true;
              } else if (posUnique === SENT_START || posUnique === SENT_END || posUnique === PARA_END) {
                if (!oneForm) wordForms.add(ft.text);
                oneForm = true;
              } else {
                oneForm = false;
              }
            }
          }
          const targetPosTag = this.getTargetPosTag();
          if (!oneForm) {
            for (const at of ft.readings) {
              const pf = synth.synthesizeRegexp(at, targetPosTag, true);
              if (pf !== null) for (const f of pf) wordForms.add(f);
            }
          }
          if (wordForms.size === 0) forms[0] = '(' + ft.text + ')';
          else forms = [...wordForms].sort(); // TreeSet<String>: porządek jednostek UTF-16
        } else {
          const wordForms = new Set<string>();
          for (const at of ft.readings) {
            const pf = synth.synthesize(at, m.posTag);
            if (pf !== null) for (const f of pf) wordForms.add(f);
          }
          forms = [...wordForms].sort();
        }
      }
    }
    let original: string;
    if (m.staticLemma) original = this.matchedToken !== null ? this.matchedToken.text : '';
    else original = ft !== null ? ft.text : '';
    let out = forms.map((f) => convertCase(m.caseConversion, f ?? '', original));
    if (m.includeSkipped !== 'NONE' && this.skippedTokens !== '') out = out.map((f) => f + this.skippedTokens);
    if (m.suppressMisspelled && this.r.tagger !== null) {
      // „tagger-based speller”: forma nieznana tagerowi (pierwsze odczytanie bez lematu i bez tagu) → <mistake/>
      const analyzed = this.r.tagger.tag(out);
      for (let i = 0; i < out.length; i++) {
        const at = analyzed[i].readings[0];
        if (at.lemma === null && (at.pos === null || at.pos === SENT_END || at.pos === PARA_END)) out[i] = MISTAKE;
      }
    }
    return out;
  }
}

/** AnalyzedToken przycina tag (posTag.trim()). */
function javaTrimTag(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s.charCodeAt(a) <= 0x20) a++;
  while (b > a && s.charCodeAt(b - 1) <= 0x20) b--;
  return s.substring(a, b);
}

// ───────────────────────── PatternRuleMatcher ─────────────────────────

/** "[\\s,:;.!?].*" z matches(): \s Javy to tylko białe znaki ASCII, a „.” nie przechodzi przez końce wiersza. */
const WHITESPACE_OR_PUNCT = /^[ \t\n\x0B\f\r,:;.!?][^\n\r\u0085\u2028\u2029]*$/;
const SUGGESTION_PATTERN_SUPPRESS = /<suggestion><pleasespellme\/>[^<>()]*?(\([^<>()]*?\)|<mistake\/>)[^<>()]*?<\/suggestion>/g;

function concatWithoutExtraSpace(left: string, right: string): string {
  if ((left.endsWith(' ') && right.startsWith(SUGGESTION_END_TAG)) || (left.endsWith(' ') && WHITESPACE_OR_PUNCT.test(right))) {
    return left.substring(0, left.length - 1) + right;
  }
  if (left.endsWith('suggestion>') && right.startsWith(' ')) return left + right.substring(1);
  return left + right;
}

function removeSuppressMisspelled(s: string): string {
  return s.replace(SUGGESTION_PATTERN_SUPPRESS, '').replaceAll(SUGGESTION_START_TAG + PLEASE_SPELL_ME, SUGGESTION_START_TAG);
}

/** PatternRuleMatcher.formatMultipleSynthesis */
export function formatMultipleSynthesis(matches: string[], leftSide: string, rightSide: string): string {
  let errorMessage: string;
  let suggestionLeft = '';
  let suggestionRight = '';
  let rightSideNew = rightSide;
  const sPos = leftSide.lastIndexOf(SUGGESTION_START_TAG);
  if (sPos >= 0) suggestionLeft = leftSide.substring(sPos + SUGGESTION_START_TAG.length);
  if (suggestionLeft === '') errorMessage = leftSide;
  else errorMessage = leftSide.substring(0, leftSide.lastIndexOf(SUGGESTION_START_TAG)) + SUGGESTION_START_TAG;
  const rPos = rightSide.indexOf(SUGGESTION_END_TAG);
  if (rPos >= 0) suggestionRight = rightSide.substring(0, rPos);
  if (suggestionRight !== '') rightSideNew = rightSide.substring(rightSide.indexOf(SUGGESTION_END_TAG));
  const lastLeftSugEnd = leftSide.indexOf(SUGGESTION_END_TAG);
  const lastLeftSugStart = leftSide.lastIndexOf(SUGGESTION_START_TAG);
  let sb = errorMessage;
  for (let z = 0; z < matches.length; z++) {
    sb += suggestionLeft + matches[z] + suggestionRight;
    if (z < matches.length - 1 && lastLeftSugEnd < lastLeftSugStart) sb += SUGGESTION_END_TAG + ', ' + SUGGESTION_START_TAG;
  }
  return sb + rightSideNew;
}

/** Wynik createRuleMatch: pozycje (w zdaniu) i to, co zwracają getMessage/getShortMessage/getSuggestedReplacements. */
export interface RenderedMatch {
  from: number;
  to: number;
  message: string;
  shortMessage: string;
  suggestions: string[];
}

export class MessageRenderer {
  readonly synth: PolishSynthesizer | null;
  readonly tagger: FormTagger | null;
  /** Dane komunikatów per wariant reguły; stan zmienny (FIXME w formatMatches) — reset() go odtwarza. */
  private cache = new WeakMap<GrammarRule, RuleMessages>();
  readonly timing = { ms: 0, hits: 0 };
  /** Liczniki rzadkich ścieżek (do testów): wiele form z odmiany, dopisanie do listy dopasowań (FIXME LT), \N bez <match>. */
  readonly stats = { multiSynthesis: 0, listGrowth: 0, legacyRef: 0, suppressed: 0 };

  /**
   * @param synth  syntezator odmiany (bez niego <match postag=…> daje sam tekst tokenu, jak LT bez syntezatora)
   * @param tagger tager do suppress_misspelled (bez niego podpowiedzi nie są sprawdzane)
   */
  constructor(opts: { synth: PolishSynthesizer | null; tagger: FormTagger | null }) {
    this.synth = opts.synth;
    this.tagger = opts.tagger;
  }

  /** Przywraca listy dopasowań reguł do stanu po wczytaniu (LT: świeży proces). */
  reset(): void {
    this.cache = new WeakMap();
  }

  messagesFor(rule: GrammarRule): RuleMessages {
    let rm = this.cache.get(rule);
    if (rm === undefined) {
      rm = compileMessages((rule.src ?? {}) as MessageSource);
      this.cache.set(rule, rm);
    }
    return rm;
  }

  /** PatternRuleMatcher.concatMatches (bez fraz: phraseLen = 1). */
  private concatMatches(start: number, tokenIndex: number, tokens: SToken[], nextTokenPos: number, matches: MatchCfg[]): string[] {
    const skipped = nextTokenPos - tokenIndex;
    const st = new MatchStateImpl(matches[start], this);
    st.setToken(tokens, tokenIndex - 1, skipped);
    return st.toFinalString();
  }

  /** PatternRuleMatcher.formatMatches: podstawia \N (odmiana, zamiany, wielkość liter) i usuwa sugestie <pleasespellme/>. */
  formatMatches(tokens: SToken[], positions: number[], firstMatchTok: number, errorMsg: string, matches: MatchCfg[]): string {
    let msg = errorMsg;
    let matchCounter = 0;
    const numbersToMatches: number[] = [];
    let newWay = false;
    let processed = 0;
    let errMarker = msg.indexOf('\\', processed);
    let numberFollows = errMarker >= 0 && errMarker < msg.length - 1 && isPositiveNumber(msg[errMarker + 1]);
    while (errMarker >= 0 && numberFollows) {
      const backslashPos = msg.indexOf('\\', processed);
      if (backslashPos >= 0 && isPositiveNumber(msg[backslashPos + 1])) {
        let numLen = 1;
        while (backslashPos + numLen < msg.length && isJavaDigit(msg[backslashPos + numLen])) numLen++;
        const j = parseInt(msg.substring(backslashPos + 1, backslashPos + numLen), 10) - 1;
        let repTokenPos = 0;
        let nextTokenPos = 0;
        for (let l = 0; l <= Math.min(j, positions.length - 1); l++) repTokenPos += positions[l];
        if (j + 1 < positions.length) nextTokenPos = firstMatchTok + repTokenPos + positions[j + 1];
        if (matches.length > 0) {
          if (matchCounter < matches.length) {
            numbersToMatches[j] = matchCounter;
            let ms: string[];
            if (j >= positions.length || positions[j] !== 0) {
              ms = this.concatMatches(matchCounter, firstMatchTok + repTokenPos, tokens, nextTokenPos, matches);
            } else {
              ms = [''];
            }
            const left = msg.substring(0, backslashPos);
            const right = msg.substring(backslashPos + numLen);
            if (ms.length === 1) {
              if (ms[0] === '') {
                msg = concatWithoutExtraSpace(left, right);
                processed = left.length;
              } else {
                msg = left + ms[0] + right;
                processed = left.length + ms[0].length;
              }
            } else {
              msg = formatMultipleSynthesis(ms, left, right); // processed bez zmian (jak w LT)
              this.stats.multiSynthesis++;
            }
            matchCounter++;
            newWay = true;
          } else {
            // LT: „FIXME: is this correct? this is how we deal with multiple matches” — dopisuje do listy reguły
            matches.push(matches[numbersToMatches[j] ?? 0]);
            this.stats.listGrowth++;
          }
        }
        if (!newWay) {
          // \N bez elementów <match> (tylko gdy lista jest pusta)
          this.stats.legacyRef++;
          const tok = tokens[firstMatchTok + repTokenPos - 1]?.text ?? '';
          const ref = '\\' + (j + 1);
          const newProcessed = msg.lastIndexOf(ref) + tok.length;
          msg = msg.substring(0, processed) + msg.substring(processed).replaceAll(ref, tok);
          processed = newProcessed;
        }
      }
      errMarker = msg.indexOf('\\', processed);
      numberFollows = errMarker >= 0 && errMarker < msg.length - 1 && isPositiveNumber(msg[errMarker + 1]);
    }
    return removeSuppressMisspelled(msg);
  }

  /**
   * PatternRuleMatcher.createRuleMatch + konstruktor RuleMatch. Zwraca null, gdy LT nie tworzy trafienia
   * (pusty zakres albo suppress_misspelled bez żadnej podpowiedzi).
   * @param text tekst zdania (do porównania podpowiedzi pisanych wielkimi literami z tekstem trafienia);
   *             bez niego tekst odtwarzany z tokenów (odstępy jako spacje)
   */
  create(rule: GrammarRule, raw: RawMatch, tokens: SToken[], text: string | null): RenderedMatch | null {
    const t0 = performance.now();
    const res = this.createInner(rule, raw, tokens, text);
    this.timing.ms += performance.now() - t0;
    this.timing.hits++;
    return res;
  }

  private createInner(rule: GrammarRule, raw: RawMatch, tokens: SToken[], text: string | null): RenderedMatch | null {
    const rm = this.messagesFor(rule);
    const tp = raw.tokenPositions;
    const first = raw.first;
    const last = raw.last;
    const errMessage = this.formatMatches(tokens, tp, first, rm.message, rm.matches);
    const shortErr = this.formatMatches(tokens, tp, first, rm.shortMessage, rm.matches);
    const outMsg = this.formatMatches(tokens, tp, first, rm.suggestionsOut, rm.outMatches);
    let correctedStPos = 0;
    if (rm.startCorr > 0) {
      for (let l = 0; l <= Math.min(rm.startCorr, tp.length - 1); l++) correctedStPos += tp[l];
      correctedStPos--;
    }
    let idx = first + correctedStPos;
    if (idx >= tokens.length) idx = tokens.length - 1;
    let firstObj = tokens[idx];
    const inputTokens: string[] = [];
    for (let i = idx; i <= last; i++) inputTokens.push(tokens[i].text);
    const preserves = matchPreservesCase(rm.matches, rm.message) && matchPreservesCase(rm.outMatches, rm.suggestionsOut);
    const isAllUpper = isAllUppercaseList(inputTokens) &&
      (firstObj.text.replaceAll("'", '').length > 1 || last > idx) && preserves;
    let startsUpper = startsWithUppercase(firstObj.text) && preserves;
    if (firstObj.sentStart && tokens.length > first + correctedStPos + 1) {
      firstObj = tokens[first + correctedStPos + 1];
      startsUpper = startsWithUppercase(firstObj.text);
    }
    const firstMarker = raw.firstMarker === -1 ? first : raw.firstMarker;
    let fromPos = tokens[firstMarker].start;
    if (firstMarker >= 1 && (errMessage.includes(SUGGESTION_START_TAG + ',') || outMsg.includes(SUGGESTION_START_TAG + ','))) {
      const p = tokens[firstMarker - 1];
      fromPos = p.start + p.text.length;
    }
    const lastMarker = raw.lastMarker === -1 ? last : raw.lastMarker;
    const lt = tokens[Math.min(lastMarker, tokens.length - 1)];
    const toPos = lt.start + lt.text.length;
    if (!(fromPos < toPos)) return null;
    if (errMessage.includes(PLEASE_SPELL_ME) && !errMessage.includes(SUGGESTION_START_TAG) && !outMsg.includes(SUGGESTION_START_TAG)) {
      this.stats.suppressed++;
      return null;
    }
    const clearMsg = errMessage.replaceAll(PLEASE_SPELL_ME, '').replaceAll(MISTAKE, '');
    const original = originalErrorStr(text, tokens, fromPos, toPos);
    return {
      from: fromPos,
      to: toPos,
      message: clearMsg,
      shortMessage: shortErr,
      suggestions: extractSuggestions(clearMsg + outMsg, isAllUpper, startsUpper, original),
    };
  }
}

/** PatternRuleMatcher.matchPreservesCase: czy pierwsza sugestia zaczyna się od \N z case_conversion. */
function matchPreservesCase(matches: MatchCfg[], msg: string): boolean {
  if (matches.length > 0) {
    let sugStart = msg.indexOf(SUGGESTION_START_TAG) + SUGGESTION_START_TAG.length;
    if (msg.includes(PLEASE_SPELL_ME)) sugStart += PLEASE_SPELL_ME.length;
    for (const m of matches) {
      if (!m.inMessageOnly && m.caseConversion !== 'NONE' && msg[sugStart] === '\\') return false;
    }
  }
  return true;
}

/** RuleMatch.setOriginalErrorStr(): tekst zdania w zakresie trafienia. */
function originalErrorStr(text: string | null, tokens: SToken[], from: number, to: number): string {
  let s = text;
  if (s === null) {
    s = '';
    for (const t of tokens) {
      while (s.length < t.start) s += ' ';
      if (s.length === t.start) s += t.text;
    }
  }
  if (to <= s.length && from < to) return s.substring(from, to);
  return '';
}

/** Konstruktor RuleMatch: <suggestion>…</suggestion> z komunikatu i sugestii zewnętrznych → lista (bez powtórzeń). */
function extractSuggestions(suggestion: string, isAllUppercase: boolean, startWithUppercase: boolean, original: string): string[] {
  const out = new Set<string>();
  let pos = suggestion.indexOf(SUGGESTION_START_TAG);
  while (pos !== -1) {
    const end = suggestion.indexOf(SUGGESTION_END_TAG, pos);
    if (end === -1) break;
    const b = pos + SUGGESTION_START_TAG.length;
    if (b > end) break; // Java: StringIndexOutOfBoundsException
    let replacement = suggestion.substring(b, end);
    pos = end + SUGGESTION_END_TAG.length;
    if (replacement.includes(MISTAKE)) continue; // jak w LT: bez szukania następnego <suggestion>
    if (isAllUppercase && !(isMixedCase(replacement) && !replacement.includes(' '))) {
      if (original !== replacement.toUpperCase()) replacement = replacement.toUpperCase();
    } else if (startWithUppercase) {
      replacement = uppercaseFirstChar(replacement);
    }
    out.add(replacement);
    pos = suggestion.indexOf(SUGGESTION_START_TAG, pos);
  }
  return [...out];
}
