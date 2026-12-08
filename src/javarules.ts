// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu i dostosowane, 2026-12-03; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Reguły LanguageToola napisane w Javie (poza pisownią), które polski LT włącza domyślnie — wierny port, łącznie
 * z osobliwościami oryginału (testy porównują trafienia z LT: test/standalone-check.ts, wzorce oracle/run.sh java).
 *
 * Tłumaczenie na TypeScript, 2026-12-03 — LanguageTool 6.9-SNAPSHOT, commit ab09e13 (LGPL 2.1 lub nowsza;
 * Copyright (C) Daniel Naber i autorzy LanguageToola):
 *   org.languagetool.rules.CommaWhitespaceRule (COMMA_PARENTHESIS_WHITESPACE),
 *   org.languagetool.rules.UppercaseSentenceStartRule (UPPERCASE_SENTENCE_START),
 *   org.languagetool.rules.WordRepeatRule (WORD_REPEAT_RULE),
 *   org.languagetool.rules.MultipleWhitespaceRule (WHITESPACE_RULE),
 *   org.languagetool.rules.SentenceWhitespaceRule (SENTENCE_WHITESPACE),
 *   org.languagetool.rules.GenericUnpairedBracketsRule + org.languagetool.rules.pl.PolishUnpairedBracketsRule
 *     (PL_UNPAIRED_BRACKETS),
 *   pomocniczo org.languagetool.tools.StringTools (isCamelCase, isNonBreakingWhitespace) i Apache Commons
 *   StringUtils (isNumeric, isNumericSpace).
 * Zmiany: bez gałęzi dla innych języków (holenderski, portugalski); reguły „tekstu” (TextLevelRule) widzą jeden akapit;
 * opcja `extraQuotePairs` (domyślnie wyłączona, poza LT) dodaje do reguły nawiasów pary cudzysłowów “…” i „…" (prosty zamykający).
 * Komunikaty: MessagesBundle_pl.properties z LanguageToola (build/java-messages.json, tools/compile-messages.ts).
 */
import { hasPosTag, SENT_END, SENT_START } from './engine.ts';
import type { SToken } from './engine.ts';
import { isEmoji } from './spell.ts';
import { uppercaseFirstChar } from './tagger.ts';
import { isEMail, isUrl } from './tokenize.ts';

/** Token zdania razem z białymi znakami (AnalyzedSentence.getTokens()); `isWs` = AnalyzedTokenReadings.isWhitespace(). */
export type FullToken = SToken & { isWs: boolean };

/** Zdanie po analizie: tekst, wszystkie tokeny (getTokens) i tokeny bez białych znaków (getTokensWithoutWhitespace). */
export interface JavaSentence {
  text: string;
  full: FullToken[];
  tokens: SToken[];
}

export interface JavaHit {
  id: string;
  from: number;
  to: number;
  message: string;
  shortMessage: string;
  suggestions: string[];
  category: string;
  /** Reguła tekstu (TextLevelRule): LT zbiera jej trafienia przed trafieniami zdań. */
  textLevel: boolean;
  /** Numer zdania (reguły zdaniowe) — do kolejności, w jakiej LT zbiera trafienia. */
  sentence: number;
}

export interface JavaRuleOptions {
  /**
   * Poza LT: “…” i „…" (prosty znak zamykający, jak na zwykłej klawiaturze) jako pary w regule nawiasów. LT zna tylko
   * „…”, »…« i "…", więc w takim tekście zgłasza oba znaki każdego cudzysłowu.
   */
  extraQuotePairs?: boolean;
}

/** Reguły w kolejności z Polish.getRelevantRules (ta kolejność decyduje o kolejności trafień). */
export const JAVA_RULES = [
  { id: 'COMMA_PARENTHESIS_WHITESPACE', category: 'TYPOGRAPHY', textLevel: false },
  { id: 'UPPERCASE_SENTENCE_START', category: 'CASING', textLevel: true },
  { id: 'WORD_REPEAT_RULE', category: 'MISC', textLevel: false },
  { id: 'WHITESPACE_RULE', category: 'TYPOGRAPHY', textLevel: true },
  { id: 'SENTENCE_WHITESPACE', category: 'TYPOGRAPHY', textLevel: true },
  { id: 'PL_UNPAIRED_BRACKETS', category: 'PUNCTUATION', textLevel: true },
] as const;
export const JAVA_RULE_IDS: readonly string[] = JAVA_RULES.map((r) => r.id);

/** Klucze MessagesBundle_pl.properties używane przez te reguły (tools/compile-messages.ts wybiera tylko je). */
export const JAVA_MESSAGE_KEYS = [
  'whitespace_repetition', 'addSpaceBetweenSentences', 'no_space_after', 'no_space_around_quotes',
  'missing_space_after_comma', 'no_space_before', 'space_after_comma', 'no_space_before_dot',
  'incorrect_case', 'category_case', 'repetition', 'desc_repetition_short', 'unpaired_brackets',
] as const;
export type JavaMessages = Record<(typeof JAVA_MESSAGE_KEYS)[number], string>;

const CATEGORY = Object.fromEntries(JAVA_RULES.map((r) => [r.id, r.category])) as Record<string, string>;
const endPos = (t: SToken) => t.start + t.text.length;
const isLinebreak = (t: SToken) => t.text === '\n' || t.text === '\r\n' || t.text === '\r' || t.text === '\n\r';
const isFieldCode = (t: SToken) => t.text === '\u0001' || t.text === '\u0002';
/** StringTools.isNonBreakingWhitespace */
const isNbsp = (s: string) => s === '\u00A0';
/** String.trim() z Javy: znaki <= U+0020 */
const javaTrim = (s: string) => s.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
/** Character.isDigit / isLetter / isLowerCase dla pojedynczego znaku UTF-16 */
const isDigitChar = (c: string) => /^\p{Nd}$/u.test(c);
const isLetterChar = (c: string) => /^\p{L}$/u.test(c);
const isLowerCaseChar = (c: string) => /^\p{Ll}$/u.test(c);
/** StringUtils.isNumeric: niepusty, same cyfry (Unicode) */
const isNumeric = (s: string) => s.length > 0 && [...s].every(isDigitChar);
/** StringUtils.isNumericSpace: same cyfry i spacje (pusty też) */
const isNumericSpace = (s: string) => [...s].every((c) => c === ' ' || isDigitChar(c));
/** StringTools.isCamelCase */
const isCamelCase = (s: string) => /^[a-z]+[A-Z][A-Za-z]+$/.test(s);

function hit(id: string, from: number, to: number, message: string, suggestions: string[], sentence: number, shortMessage = ''): JavaHit {
  const textLevel = JAVA_RULES.find((r) => r.id === id)!.textLevel;
  return { id, from, to, message, shortMessage, suggestions, category: CATEGORY[id], textLevel, sentence };
}

// ───────────────────────── COMMA_PARENTHESIS_WHITESPACE (zdaniowa) ─────────────────────────

const FILE_EXTENSION = /^(?:([a-z]{3,4}|[A-Z]{3,4}|ai|mp[34]|MP[34])(-.+)?)$/;
const DOMAIN = /^(?:com|org|net|int|edu|gov|mil|[a-z]{2})$/i;

function commaIsWhitespace(t: FullToken): boolean {
  return (t.isWs || isNbsp(t.text) || isFieldCode(t)) && t.text !== '\u200B';
}
function isQuote(s: string): boolean {
  return s.length === 1 && `'"’”“«»`.includes(s);
}
function isHyphenOrComma(s: string): boolean {
  return s === '-' || s === ',';
}
function isDigitOrDot(s: string): boolean {
  return s.length > 0 && (s[0] === '.' || isDigitChar(s[0]));
}
const isLeftBracket = (s: string) => s.length > 0 && s[0] === '(';
const isRightBracket = (s: string) => s.length > 0 && s[0] === ')';
const containsDigit = (s: string) => [...s].some(isDigitChar);
/** isProperNoun: tagi NNP/NNPS/NP* (tagset angielski) — polskie tagi ich nie mają, ale port zostaje wierny. */
const isProperNoun = (t: SToken) => t.readings.some((r) => r.pos === 'NNP' || r.pos === 'NNPS' || (r.pos ?? '').startsWith('NP'));

function commaWhitespace(s: JavaSentence, idx: number, off: number, msgs: JavaMessages, out: JavaHit[]): void {
  const tokens = s.full;
  let prevToken = '';
  let prevPrevToken = '';
  let prevWhite = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].text;
    const isWhitespace = commaIsWhitespace(tokens[i]);
    let twoSuggestions = false;
    let msg: string | null = null;
    let suggestionText: string | null = null;
    if (isWhitespace && isLeftBracket(prevToken)) {
      const isException = i + 1 < tokens.length && prevToken === '[' && token === ' ' && tokens[i + 1].text === ']';
      if (!isException) {
        msg = msgs.no_space_after;
        suggestionText = prevToken;
      }
    } else if (isWhitespace && isQuote(prevToken) && prevPrevToken === ' ') {
      msg = msgs.no_space_around_quotes;
      suggestionText = prevToken;
      twoSuggestions = true;
    } else if (!isWhitespace && prevToken === ',' && !isQuote(token) && !isHyphenOrComma(token) &&
      !containsDigit(prevPrevToken) && !containsDigit(token) && prevPrevToken !== ',') {
      msg = msgs.missing_space_after_comma;
      suggestionText = ', ' + tokens[i].text;
    } else if (prevWhite) {
      if (isRightBracket(token)) {
        const isException = token === ']' && prevToken === ' ' && prevPrevToken === '[';
        if (!isException) {
          msg = msgs.no_space_before;
          suggestionText = token;
        }
      } else if (token === ',') {
        msg = msgs.space_after_comma;
        suggestionText = ',';
        if (i + 1 < tokens.length && tokens[i + 1].text === ',') msg = null;
        if (i + 1 < tokens.length && !tokens[i + 1].isWs) suggestionText = ', ';
      } else if (token === '.' && !(i + 1 < tokens.length && DOMAIN.test(tokens[i + 1].text)) &&
        !(i + 1 < tokens.length && FILE_EXTENSION.test(tokens[i + 1].text)) && !isProperNoun(tokens[i])) {
        msg = msgs.no_space_before_dot;
        suggestionText = '.';
        if (i + 1 < tokens.length && isDigitOrDot(tokens[i + 1].text)) {
          msg = null;
        } else if (i + 2 < tokens.length && tokens[i + 1].text === '/' && /^[a-zA-Z]+$/.test(tokens[i + 2].text)) {
          msg = null;
        }
      }
    }
    if (msg !== null && !tokens[i].immunized) {
      const fromPos = twoSuggestions ? tokens[i - 2].start : tokens[i - 1].start;
      const toPos = endPos(tokens[i]);
      let skip = false;
      if (toPos < s.text.length) {
        const marked = s.text.substring(fromPos, toPos);
        if (marked === suggestionText && !twoSuggestions) skip = true;
      }
      if (!skip) {
        const sugg = twoSuggestions ? [suggestionText + ' ', ' ' + suggestionText] : [suggestionText!];
        out.push(hit('COMMA_PARENTHESIS_WHITESPACE', off + fromPos, off + toPos, msg, sugg, idx));
      }
    }
    prevPrevToken = prevToken;
    prevToken = token;
    prevWhite = isWhitespace && !isFieldCode(tokens[i]);
  }
}

// ───────────────────────── WORD_REPEAT_RULE (zdaniowa) ─────────────────────────

const REPEAT_IGNORED = ['Phi', 'Li', 'Xiao', 'Duran', 'Wagga', 'Abdullah', 'Nwe', 'Pago', 'Cao'];

function isWord(token: string): boolean {
  if (isEmoji(token)) return false;
  if (isNumericSpace(token)) return false;
  if (token.length === 1 && !isLetterChar(token)) return false;
  return true;
}

function wordRepeat(s: JavaSentence, idx: number, off: number, msgs: JavaMessages, out: JavaHit[]): void {
  const tokens = s.tokens;
  let prevToken = '';
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i].text;
    if (tokens[i].immunized) {
      prevToken = '';
      continue;
    }
    const ignore = REPEAT_IGNORED.some((w) => tokens[i - 1].text === w && token === w);
    if (isWord(token) && javaEqualsIgnoreCase(prevToken, token) && !ignore) {
      const prevPos = tokens[i - 1].start;
      const pos = tokens[i].start;
      // createRuleMatch: koniec = początek drugiego słowa + długość PIERWSZEGO (tak w LT)
      out.push(hit('WORD_REPEAT_RULE', off + prevPos, off + pos + prevToken.length, msgs.repetition, [prevToken], idx,
        msgs.desc_repetition_short));
    }
    prevToken = token;
  }
}

/** String.equalsIgnoreCase: ta sama długość i znaki równe po toUpperCase albo toLowerCase (znak po znaku). */
function javaEqualsIgnoreCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x === y) continue;
    const ux = x.toUpperCase(), uy = y.toUpperCase();
    if (ux.length === 1 && uy.length === 1 && ux === uy) continue;
    if (ux.length === 1 && uy.length === 1 && ux.toLowerCase() === uy.toLowerCase()) continue;
    return false;
  }
  return true;
}

// ───────────────────────── UPPERCASE_SENTENCE_START (tekstu) ─────────────────────────

const NUMERALS_EN_CASE = /^(?:[a-z]|(m{0,4}(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3}))$)$/;
const ONLY_LOWERCASE_START = /^[a-z][A-Z].*$/;
const WHITESPACE_OR_QUOTE = /^[ "'„«»‘’“”\n]$/;
const SENTENCE_END1 = /^(?:[.?!…]|)$/;
const UPPER_EXCEPTIONS = new Set(['n', 'w', 'x86', 'ⓒ', 'ø', 'cc', 'pH', 'heylogin']);
const DIGIT_DOT = /^\d+\. .*$/;
const LINEBREAK_DIGIT_DOT = /^.*\n\d+\. $/;
const QUOTE_START = new Set(['"', "'", '„', '»', '«', '“', '‘', '¡', '¿']);
const isSentenceEndWord = (w: string) => w === '.' || w === '?' || w === '!' || w === '…';

function uppercaseSentenceStart(sentences: JavaSentence[], msgs: JavaMessages, out: JavaHit[]): void {
  let lastParagraphString = '';
  if (sentences.length === 1 && sentences[0].full.length === 2) return;
  let pos = 0;
  let isPrevSentenceNumberedList = false;
  for (const sentence of sentences) {
    const tokens = sentence.tokens;
    if (tokens.length < 2) return;
    let matchTokenPos = 1;
    const firstTokenObj = tokens[matchTokenPos];
    const firstToken = firstTokenObj.text;
    let secondToken: string | null = null;
    if (tokens.length >= 3 && QUOTE_START.has(firstToken)) {
      matchTokenPos = 2;
      secondToken = tokens[matchTokenPos].text;
    }
    const checkToken = secondToken !== null ? secondToken : firstToken;
    let lastToken = tokens[tokens.length - 1].text;
    if (WHITESPACE_OR_QUOTE.test(lastToken)) lastToken = tokens[tokens.length - 2].text;
    let preventError = false;
    if (lastParagraphString === ',' || lastParagraphString === ';') preventError = true;
    if (/\d/.test(tokens[matchTokenPos].text)) preventError = true;
    if (!SENTENCE_END1.test(lastParagraphString) && !isSentenceEndWord(lastToken)) preventError = true;
    if (javaTrim(sentence.text.replace(/\u00A0/g, ' ')) !== '') lastParagraphString = lastToken;
    if (matchTokenPos + 1 < tokens.length && NUMERALS_EN_CASE.test(tokens[matchTokenPos].text) &&
      (tokens[matchTokenPos + 1].text === '.' || tokens[matchTokenPos + 1].text === ')')) {
      preventError = true;
    }
    if (isPrevSentenceNumberedList || isUrl(checkToken) || isEMail(checkToken) || firstTokenObj.immunized ||
      hasPosTag(tokens[matchTokenPos], '_IS_URL')) {
      preventError = true;
    }
    if (checkToken.length > 0) {
      const firstChar = checkToken[0];
      const capitalized = uppercaseFirstChar(checkToken);
      if (capitalized !== checkToken && !preventError && isLowerCaseChar(firstChar) && !ONLY_LOWERCASE_START.test(checkToken) &&
        !UPPER_EXCEPTIONS.has(checkToken) && !isCamelCase(checkToken)) {
        out.push(hit('UPPERCASE_SENTENCE_START', pos + tokens[matchTokenPos].start, pos + endPos(tokens[matchTokenPos]),
          msgs.incorrect_case, [capitalized], -1, msgs.category_case));
      }
    }
    pos += sentence.text.length;
    isPrevSentenceNumberedList = DIGIT_DOT.test(sentence.text) || LINEBREAK_DIGIT_DOT.test(sentence.text);
  }
}

// ───────────────────────── WHITESPACE_RULE (tekstu) ─────────────────────────

const INVISIBLE = ['\u200B', '\uFEFF', '\u2060'];
function isFirstWhite(t: FullToken): boolean {
  return (t.isWs || isNbsp(t.text)) && !isLinebreak(t) && !INVISIBLE.some((c) => t.text.includes(c));
}
function isRemovableWhite(t: FullToken): boolean {
  return (t.isWs || isNbsp(t.text)) && !isLinebreak(t) && t.text !== '\t' && !INVISIBLE.some((c) => t.text.includes(c));
}

function multipleWhitespace(sentences: JavaSentence[], msgs: JavaMessages, out: JavaHit[]): void {
  let pos = 0;
  for (const sentence of sentences) {
    const tokens = sentence.full;
    for (let i = 1; i < tokens.length; i++) {
      if (isFirstWhite(tokens[i])) {
        const nFirst = i;
        for (i++; i < tokens.length && isRemovableWhite(tokens[i]); i++);
        i--;
        if (i > nFirst) {
          out.push(hit('WHITESPACE_RULE', pos + tokens[nFirst].start, pos + endPos(tokens[i]), msgs.whitespace_repetition,
            [tokens[nFirst].text], -1));
        }
      } else if (isLinebreak(tokens[i])) {
        for (i++; i < tokens.length && isRemovableWhite(tokens[i]); i++);
      }
    }
    pos += sentence.text.length;
  }
}

// ───────────────────────── SENTENCE_WHITESPACE (tekstu) ─────────────────────────

const isOnlySpaces = (s: string) => [...s].every((c) => c === ' ');
const isSpaceToken = (t: SToken) => isOnlySpaces(t.text);
const containsLineBreak = (s: string) => s.includes('\n') || s.includes('\r');
const isLineBreakToken = (t: SToken) => isLinebreak(t) || containsLineBreak(t.text);

function sentenceWhitespace(sentences: JavaSentence[], msgs: JavaMessages, out: JavaHit[]): void {
  const max = 1;
  let isFirstSentence = true;
  let prevEndingWs = '';
  let prevEndsWithLineBreak = false;
  let pos = 0;
  for (const sentence of sentences) {
    const tokens = sentence.full;
    // addRepeatedWhitespaceMatches
    for (let i = 1; i < tokens.length; i++) {
      if (isSpaceToken(tokens[i]) && followsSentenceEnd(tokens, i)) {
        const first = i;
        let last = i;
        for (i++; i < tokens.length && isSpaceToken(tokens[i]); i++) last = i;
        i--;
        let len = 0;
        for (let k = first; k <= last; k++) len += tokens[k].text.length;
        if (len > max && last + 1 < tokens.length && !tokens[last + 1].isWs && !isLineBreakToken(tokens[last + 1])) {
          out.push(hit('SENTENCE_WHITESPACE', pos + tokens[first].start, pos + endPos(tokens[last]), msgs.whitespace_repetition, [' '], -1));
        }
      }
    }
    if (isFirstSentence) {
      isFirstSentence = false;
    } else if (!prevEndsWithLineBreak && !(tokens.length > 1 && isLineBreakToken(tokens[1]))) {
      let leading = 0;
      for (let i = 1; i < tokens.length && isSpaceToken(tokens[i]); i++) leading += tokens[i].text.length;
      let p = 1;
      let spaces = 0;
      while (p < tokens.length && spaces < leading) spaces += tokens[p++].text.length;
      const hasTextAfter = p < tokens.length && !tokens[p].isWs && !isLineBreakToken(tokens[p]);
      if (isOnlySpaces(prevEndingWs) && prevEndingWs.length + leading > max && (prevEndingWs.length > 0 || leading > 0) && hasTextAfter) {
        out.push(hit('SENTENCE_WHITESPACE', pos - prevEndingWs.length, pos + leading, msgs.whitespace_repetition, [' '], -1));
      } else if (prevEndingWs === '' && tokens.length > 1) {
        const firstToken = tokens[1].text;
        out.push(hit('SENTENCE_WHITESPACE', pos, pos + firstToken.length, msgs.addSpaceBetweenSentences, [' ' + firstToken], -1));
      }
    }
    if (tokens.length > 0) {
      const lastTok = tokens[tokens.length - 1];
      prevEndingWs = javaTrim(lastTok.text.replace(/\u00A0/g, ' ')) === '' ? lastTok.text : '';
      prevEndsWithLineBreak = isLineBreakToken(lastTok);
    }
    pos += sentence.text.length;
  }
}

function followsSentenceEnd(tokens: FullToken[], wsPos: number): boolean {
  for (let i = wsPos - 1; i > 0; i--) {
    if (!tokens[i].isWs) {
      const t = tokens[i].text;
      return t === '.' || t === '!' || t === '?';
    }
  }
  return false;
}

// ───────────────────────── PL_UNPAIRED_BRACKETS (tekstu) ─────────────────────────

const PL_START = ['[', '(', '{', '„', '»', '"'];
const PL_END = [']', ')', '}', '”', '«', '"'];
const BR_NUMERALS = /^(?:\d{1,2}?[a-z']*|M*(D?C{0,3}|C[DM])(L?X{0,3}|X[LC])(V?I{0,3}|I[VX])$)$/i;
/** \p{Punct} z Javy: znaki interpunkcyjne ASCII */
const ASCII_PUNCT = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
/** "[\\p{Punct}…–—]" (pełne dopasowanie: jeden znak) */
const PUNCTUATION = { test: (s: string) => s.length === 1 && (ASCII_PUNCT.includes(s) || '…–—'.includes(s)) };
/** "[ldmnstLDMNST]'|[–—\\p{Punct}&&[^.]]" */
const PUNCTUATION_NO_DOT = {
  test: (s: string) => /^[ldmnstLDMNST]'$/.test(s) || (s.length === 1 && s !== '.' && (ASCII_PUNCT.includes(s) || '–—'.includes(s))),
};

interface SymbolLocator {
  symbol: string;
  closing: boolean;
  /** indeks tokenu (stos symboli) albo indeks trafienia (stos trafień) */
  index: number;
  startPos: number;
  sentence: number;
}

function unpairedBrackets(sentences: JavaSentence[], msgs: JavaMessages, out: JavaHit[], extra: boolean): void {
  // poza LT (opcja extraQuotePairs): “…” i „…" (prosty znak zamykający, jak na zwykłej klawiaturze) to też pary
  const start = extra ? [...PL_START, "“", "„"] : PL_START;
  const end = extra ? [...PL_END, "”", "\""] : PL_END;
  const unique = new Map(end.map((e) => [e, end.filter((x) => x === e).length === 1]));
  const stack: SymbolLocator[] = [];
  const peek = () => stack[stack.length - 1];

  const fill = (base: number, tokens: SToken[], i: number, j: number, si: number): boolean => {
    const token = tokens[i].text;
    const startPos = base + tokens[i].start;
    if (token !== start[j] && token !== end[j]) return false;
    const symmetric = start[j] === end[j];
    const preceded = !symmetric || tokens[i - 1].sentStart || tokens[i].ws || PUNCTUATION_NO_DOT.test(tokens[i - 1].text) ||
      start.includes(tokens[i - 1].text);
    let special = true;
    if (i < tokens.length - 1 && symmetric) {
      const nx = tokens[i + 1].text;
      special = tokens[i + 1].ws || PUNCTUATION.test(nx) || end.includes(nx) || (i >= 1 && tokens[i - 1].text.endsWith('-')) ||
        nx.startsWith('-') || nx === 's';
    }
    const noException = isNoException(tokens, i);
    if (noException && preceded && token === start[j]) {
      stack.push({ symbol: start[j], closing: false, index: i, startPos, sentence: si });
      return true;
    } else if (noException && (special || hasPosTag(tokens[i], SENT_END)) && token === end[j]) {
      const parenOnTop = stack.length > 0 && peek().symbol === '(';
      const numberedItem =
        (i > 2 && end[j] === ')' && (hasPosTag(tokens[i - 3], SENT_START) || tokens[i - 2].ws) && tokens[i - 1].text === '.' &&
          BR_NUMERALS.test(tokens[i - 2].text) && !parenOnTop) ||
        (i > 1 && end[j] === ')' && BR_NUMERALS.test(tokens[i - 1].text) && !parenOnTop);
      if (!numberedItem) {
        if (stack.length === 0) {
          stack.push({ symbol: end[j], closing: true, index: i, startPos, sentence: si });
          return true;
        } else if (peek().symbol === start[j]) {
          stack.pop();
          return true;
        } else if (unique.get(end[j])) {
          stack.push({ symbol: end[j], closing: true, index: i, startPos, sentence: si });
          return true;
        } else if (extra ? j === end.lastIndexOf(end[j]) : j === end.length - 1) {
          // LT: niesparowane zamknięcie trafia na stos przy OSTATNIEJ parze listy; z dodatkowymi parami dwa znaki
          // zamykające (” i ") występują dwa razy, więc każdy dostaje swoje ostatnie wystąpienie — inaczej jeden by zginął
          stack.push({ symbol: end[j], closing: true, index: i, startPos, sentence: si });
          return true;
        }
      }
    }
    return false;
  };

  let base = 0;
  sentences.forEach((s, si) => {
    const tokens = s.tokens;
    for (let i = 1; i < tokens.length; i++) {
      // poza LT (extraQuotePairs): prosty " w pozycji zamykającej zamyka otwarte „ także po nawiasie czy pytajniku
      // („(kopia)", „Co to znaczy?") — inaczej para "…" (sprawdzana wcześniej) uznałaby go za otwierający
      if (extra && tokens[i].text === '"' && stack.length > 0 && peek().symbol === '„' && !tokens[i].ws
        && (i === tokens.length - 1 || tokens[i + 1].ws || PUNCTUATION.test(tokens[i + 1].text))) {
        stack.pop();
        continue;
      }
      for (let j = 0; j < start.length; j++) if (fill(base, tokens, i, j, si)) break;
    }
    base += s.text.length;
  });

  // nieparzysty, symetryczny stos: tylko symbol w środku, np. ({"}) — porównanie zawsze z OSTATNIM elementem (tak w LT)
  const n = stack.length;
  let symmetric = false;
  if (n > 2 && n % 2 === 1) {
    symmetric = true;
    for (let i = 0; i < Math.floor(n / 2); i++) {
      if (start.indexOf(stack[i].symbol) !== end.indexOf(stack[n - 1].symbol)) {
        symmetric = false;
        break;
      }
    }
  }
  const fullText = sentences.map((s) => s.text).join('');
  const matches: JavaHit[] = [];
  const matchStack: SymbolLocator[] = [];
  const createMatch = (loc: SymbolLocator): JavaHit | null => {
    if (matchStack.length > 0) {
      const index = end.indexOf(loc.symbol);
      if (index >= 0) {
        const r = matchStack[matchStack.length - 1];
        if (r.symbol === start[index] && matches.length > r.index) {
          matches.splice(r.index, 1);
          matchStack.pop();
          return null;
        }
      }
    }
    matchStack.push({ ...loc, index: matches.length });
    const other = start.indexOf(loc.symbol) >= 0 ? end[start.indexOf(loc.symbol)] : start[end.indexOf(loc.symbol)];
    const message = msgs.unpaired_brackets.replace('{0}', other);
    const len = loc.symbol.length;
    if (loc.startPos + len < fullText.length) {
      if (loc.startPos >= 2) {
        if (/^\n[a-zA-Z]\)$/.test(fullText.substring(loc.startPos - 2, loc.startPos + len))) return null;
      } else if (loc.startPos >= 1) {
        if (/^[a-zA-Z]\)$/.test(fullText.substring(loc.startPos - 1, loc.startPos + len))) return null;
      }
    }
    return hit('PL_UNPAIRED_BRACKETS', loc.startPos, loc.startPos + len, message, [], -1);
  };
  if (symmetric) {
    const m = createMatch(stack[Math.floor(n / 2)]);
    if (m !== null) matches.push(m);
  } else {
    for (const loc of stack) {
      const m = createMatch(loc);
      if (m !== null && (loc.closing || endsLikeRealSentence(sentences[loc.sentence].text) || sentences.length - 1 > loc.sentence)) {
        matches.push(m);
      }
    }
  }
  out.push(...matches);
}

function isNoException(tokens: SToken[], i: number): boolean {
  const tokenStr = tokens[i].text;
  if (i > 0 && /^https?:\/\/.+$/s.test(tokens[i - 1].text) && tokens[i - 1].text.includes('(')) return false;
  const smile = tokenStr === ')' || tokenStr === '(';
  if (i >= 2) {
    const pp = tokens[i - 2].text;
    const p = tokens[i - 1].text;
    if ((pp === ':' || pp === ';') && p === '-' && smile) return false;
  }
  if (i >= 1) {
    const p = tokens[i - 1].text;
    if ((p === ':' || p === ';') && !tokens[i].ws && smile) return false;
  }
  return true;
}

function endsLikeRealSentence(r: string): boolean {
  const s = javaTrim(r);
  return s.endsWith('.') || s.endsWith('?') || s.endsWith('!');
}

// ───────────────────────── całość ─────────────────────────

/**
 * Trafienia reguł Javy dla akapitu (pozycje od początku akapitu), w kolejności, w jakiej zbiera je LT: najpierw reguły
 * tekstu (w kolejności reguł), potem reguły zdaniowe zdanie po zdaniu.
 */
export function checkJavaRules(sentences: JavaSentence[], msgs: JavaMessages, opts: JavaRuleOptions = {}): JavaHit[] {
  const out: JavaHit[] = [];
  uppercaseSentenceStart(sentences, msgs, out);
  multipleWhitespace(sentences, msgs, out);
  sentenceWhitespace(sentences, msgs, out);
  unpairedBrackets(sentences, msgs, out, !!opts.extraQuotePairs);
  let off = 0;
  sentences.forEach((s, i) => {
    commaWhitespace(s, i, off, msgs, out);
    wordRepeat(s, i, off, msgs, out);
    off += s.text.length;
  });
  return out;
}
