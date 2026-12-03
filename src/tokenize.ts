// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Podział zdania na tokeny — port org.languagetool.tokenizers.pl.PolishWordTokenizer (LanguageTool 6.8)
 * razem z tym, co dziedziczy z WordTokenizer i co jest osiągalne dla polskiego: zestaw znaków dzielących
 * oraz sklejanie adresów e-mail i URL-i. Białe znaki są zwracane jako osobne tokeny.
 *
 * Dzielenie złożeń z dywizem („polsko-niemiecki”, „kobieta-wojownik”) wymaga tagera — tak jak w Javie
 * (PolishWordTokenizer.setTagger). Bez tagera token z dywizem w środku zostaje w całości.
 */
import type { Token } from './types.ts';

/** Minimalny interfejs tagera potrzebny tokenizatorowi (spełnia go klasa Tagger). */
export interface TokenizerTagger {
  tag(tokens: string[]): Token[];
}

/**
 * WordTokenizer.TOKENIZING_CHARACTERS — wygenerowane skryptem ze źródła Javy (148 znaków, wszystkie z BMP).
 * Zawiera m.in. apostrofy ' i ’, ukośnik wsteczny i cudzysłów; NIE zawiera dywizu '-', podkreślnika,
 * miękkiego dywizu U+00AD ani '@'.
 */
const TOKENIZING_CHARACTERS =
  '\u0020\u00A0\u115F\u1160\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006' +
  '\u2007\u2008\u2009\u200A\u200B\u200C\u200D\u200E\u200F\u2028\u2029\u202A' +
  '\u202B\u202C\u202D\u202E\u202F\u205F\u2060\u2061\u2062\u2063\u206A\u206B' +
  '\u206C\u206D\u206E\u206F\u3000\u3164\uFEFF\uFFA0\uFFF9\uFFFA\uFFFB\u00A6' +
  '\u2016\u2223\u007C\u002C\u002E\u003B\u0028\u0029\u005B\u005D\u007B\u007D' +
  '\u003D\u002A\u0023\u2217\u002B\u00D7\u00B7\u00F7\u003C\u003E\u0021\u003F' +
  '\u003A\u007E\u002F\u005C\u0022\u0027\u00AB\u00BB\u201E\u201D\u201C\u2018' +
  '\u2019\u0060\u00B4\u201B\u2032\u203A\u2039\u2026\u00BF\u00A1\u203C\u2047' +
  '\u2048\u2049\u2122\u00AE\u203D\u00B6\uFFEB\u2E2E\u2012\u2013\u2014\u2015' +
  '\u2500\u3161\u2713\u25CF\u25CB\u25C6\u27A2\u25A0\u25A1\u2605\u274F\u2794' +
  '\u21B5\u2756\u25AA\u2751\u2022\u2B9A\u2265\u2192\u21FE\u21C9\u21D2\u21E8' +
  '\u21DB\u00B9\u00B2\u00B3\u2070\u2071\u2074\u2075\u2076\u2077\u2078\u2079' +
  '\u0009\u000A\u000D\u000B';

/** PolishWordTokenizer: znaki bazowe + półpauza U+2013 (już jest w bazowych) + dolny cudzysłów pojedynczy U+201A. */
const PL_TOKENIZING = TOKENIZING_CHARACTERS + '\u2013\u201A';

const IS_DELIMITER = new Uint8Array(0x10000);
for (let i = 0; i < PL_TOKENIZING.length; i++) IS_DELIMITER[PL_TOKENIZING.charCodeAt(i)] = 1;

/** Przedrostki, po których dywizu nigdy się nie dzieli. */
const PREFIXES = new Set([
  'arcy', 'neo', 'pre', 'anty', 'eks', 'bez', 'beze', 'ekstra', 'hiper', 'infra', 'kontr', 'maksi', 'midi',
  'między', 'mini', 'nad', 'nade', 'około', 'ponad', 'post', 'pro', 'przeciw', 'pseudo', 'super', 'śród',
  'ultra', 'wice', 'wokół', 'wokoło',
]);

/** WordTokenizer.PROTOCOLS — w LT 6.8 trzy, w wersji rozwojowej (6.9) dłuższa lista; zmieniane przez setUrlProtocols. */
let PROTOCOLS = ['http', 'https', 'ftp'];
export const URL_PROTOCOLS_6_9 = ['http', 'https', 'ws', 'wss', 'ftp', 'ftps', 'sftp', 'file', 'mailto', 'tel', 'sms', 'git', 'ssh', 'data', 'magnet', 'smb', 'slack', 'spotify', 'magnet'];
export function setUrlProtocols(list: string[]): void {
  PROTOCOLS = list.slice();
}
/** Uwaga: `$-_` to zakres znaków od '$' do '_' — tak jest w oryginale. */
const URL_CHARS = /^[a-zA-Z\u00C4\u00D6\u00DC\u00E4\u00F6\u00FC0-9/%$-_.+!*'(),?#~]+$/;
const DOMAIN_CHARS = /^[a-zA-Z0-9][a-zA-Z0-9-]+$/;

/**
 * Granica słowa `\b` w rozumieniu java.util.regex z JDK 17 (bez UNICODE_CHARACTER_CLASS): znakiem „słownym”
 * jest '_' albo dowolna litera/cyfra Unicode (Character.isLetterOrDigit), a także znak Mn stojący (przez ciąg
 * innych Mn) za literą/cyfrą. `\b` w JS zna tylko ASCII, więc budujemy odpowiednik z asercji.
 * (Od JDK 19 `\b` w Javie jest domyślnie ASCII-owe — LanguageTool 6.8 w obrazie Dockera działa na JDK 17.)
 */
const J_WORD = '[\\p{L}\\p{Nd}_]';
// hasBaseCharacter w Javie cofa się po jednostkach UTF-16, więc baza i znaki Mn w łańcuchu muszą być z BMP.
const J_BMP = '(?![\\u{10000}-\\u{10FFFF}])';
const J_BASE = `${J_BMP}[\\p{L}\\p{Nd}]`;
const J_BMP_MN = `${J_BMP}\\p{Mn}`;
/** Treść asercji wstecznej: znak przed pozycją jest „słowny”. */
const J_LEFT = `(?:${J_WORD}|${J_BASE}(?:${J_BMP_MN})+)`;
/** Treść asercji w przód: znak za pozycją jest „słowny”. */
const J_RIGHT = `(?:${J_WORD}|(?<=${J_BASE}(?:${J_BMP_MN})*)\\p{Mn})`;
const J_BOUNDARY = `(?:(?<=${J_LEFT})(?!${J_RIGHT})|(?<!${J_LEFT})(?=${J_RIGHT}))`;

/** WordTokenizer.E_MAIL z `\b` zastąpionym odpowiednikiem z JDK 17. */
const E_MAIL = new RegExp(
  '(?<!:)@?' + J_BOUNDARY + "[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@" +
    '((\\[[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\])|(([a-zA-Z\\-0-9]+\\.)+[a-zA-Z]{2,}))' + J_BOUNDARY,
  'gu',
);

/** WordTokenizer.isEMail: cały token jest adresem e-mail (Matcher.matches()). */
const E_MAIL_FULL = new RegExp('^(?:' + E_MAIL.source + ')$', 'u');
export function isEMail(token: string): boolean {
  return E_MAIL_FULL.test(token);
}

const NO_PROTOCOL_URL = /^(?:([a-zA-Z0-9][a-zA-Z0-9-]+\.)?([a-zA-Z0-9][a-zA-Z0-9-]+)\.([a-zA-Z0-9][a-zA-Z0-9-]+)\/.*)$/;
/** WordTokenizer.isUrl: token zaczyna się od protokołu lub „www.”, albo wygląda jak domena ze ścieżką. */
export function isUrl(token: string): boolean {
  for (const protocol of PROTOCOLS) {
    if (token.startsWith(protocol + '://') || token.startsWith('www.')) return true;
  }
  return NO_PROTOCOL_URL.test(token);
}

const DECIMAL_DIGIT = /\p{Nd}/u;

/** String.trim() z Javy: obcina z obu stron tylko znaki o kodach <= U+0020. */
export function javaTrim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) <= 0x20) start++;
  while (end > start && s.charCodeAt(end - 1) <= 0x20) end--;
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

/** Character.isWhitespace(char) z Javy (spacje Unicode poza niełamliwymi U+00A0, U+2007, U+202F oraz znaki sterujące). */
function isJavaWhitespaceChar(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    (c >= 0x1c && c <= 0x20) ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x2006) ||
    (c >= 0x2008 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x205f ||
    c === 0x3000
  );
}

/**
 * Port StringTools.isWhitespace: czy token jest białym znakiem. Oprócz zwykłych białych znaków także
 * U+00A0, U+202F, U+200B i U+FEFF; NIE U+2007 ani pola U+0001/U+0002.
 */
export function isWhitespace(str: string): boolean {
  if (str === '\u0002' || str === '\u0001') return false;
  if (str === '\uFEFF') return true;
  const trimStr = javaTrim(str);
  if (trimStr.length === 0) return true;
  if (trimStr.length === 1) {
    if (str === '\u200B' || str === '\u00A0' || str === '\u202F') return true;
    return isJavaWhitespaceChar(trimStr.charCodeAt(0));
  }
  return false;
}

let defaultTagger: TokenizerTagger | null = null;

/**
 * Odpowiednik PolishWordTokenizer.setTagger: tager używany do rozpoznawania złożeń z dywizem.
 * LanguageTool (Polish.createDefaultWordTokenizer) zawsze go ustawia, więc żeby dostać ten sam podział,
 * trzeba to wywołać raz po utworzeniu tagera. Bez tagera (null) token z dywizem w środku zostaje w całości.
 */
export function setTagger(tagger: TokenizerTagger | null): void {
  defaultTagger = tagger;
}

/**
 * Port PolishWordTokenizer.tokenize. Zwraca wszystkie tokeny razem z białymi znakami; sklejone tokeny
 * dają tekst wejściowy, z wyjątkiem (odziedziczonych po LanguageToolu) przypadków, gdy dopasowanie adresu
 * e-mail zaczyna się w środku tokenu — wtedy część tekstu przepada tak samo jak w Javie.
 * Funkcja ma celowo jeden parametr (da się ją podać wprost do `map`); tager pochodzi z `setTagger`.
 */
export function tokenize(text: string): string[] {
  return tokenizeWith(text, defaultTagger);
}

function tokenizeWith(text: string, tagger: TokenizerTagger | null): string[] {
  const l: string[] = [];
  const n = text.length;
  let start = 0;
  // java.util.StringTokenizer(text, plTokenizing, returnDelims = true)
  for (let i = 0; i <= n; i++) {
    const atEnd = i === n;
    if (!atEnd && IS_DELIMITER[text.charCodeAt(i)] === 0) continue;
    if (i > start) addWordToken(text.slice(start, i), l, tagger);
    if (!atEnd) l.push(text[i]);
    start = i + 1;
  }
  return joinEMailsAndUrls(l);
}

/** Obsługa jednego tokenu niebędącego znakiem dzielącym (dywiz na końcu, na początku, w środku). */
function addWordToken(token: string, l: string[], tagger: TokenizerTagger | null): void {
  if (token.length <= 1) {
    l.push(token);
    return;
  }
  if (token.endsWith('-')) {
    l.push(token.substring(0, token.length - 1));
    l.push('-');
  } else if (token.charCodeAt(0) === 0x2d) {
    l.push('-');
    const rest = tokenizeWith(token.substring(1), tagger);
    for (let i = 0; i < rest.length; i++) l.push(rest[i]);
  } else if (token.includes('-')) {
    // Token nie zaczyna się ani nie kończy dywizem, więc split z JS daje to samo co String.split z Javy.
    const tokenParts = token.split('-');
    if (PREFIXES.has(tokenParts[0]) || tagger === null) {
      l.push(token);
    } else if (isDigit(tokenParts[tokenParts.length - 1].charCodeAt(0))) {
      // liczby dzielone na dywizie / minusie, np. 1-10
      pushParts(tokenParts, l);
    } else {
      const testedTokens = tokenParts.slice();
      testedTokens.push(token);
      const taggedToks = tagger.tag(testedTokens);
      if (taggedToks.length === tokenParts.length + 1 && !isTagged(taggedToks[tokenParts.length])) {
        let isCompound = false;
        if (tokenParts.length === 2) {
          if (
            (hasPosTag(taggedToks[0], 'adja') && hasPartialPosTag(taggedToks[1], 'adj:')) || // „niemiecko-indonezyjski”
            (hasPartialPosTag(taggedToks[0], 'subst:') && hasPartialPosTag(taggedToks[1], 'subst:')) || // „kobieta-wojownik”
            (hasPartialPosTag(taggedToks[0], 'num:') && hasPartialPosTag(taggedToks[1], 'num:')) // „osiemnaście-dwadzieścia”
          ) {
            isCompound = true;
          }
        } else if (tokenParts.length === 3) {
          if (
            hasPosTag(taggedToks[0], 'adja') &&
            hasPosTag(taggedToks[1], 'adja') &&
            hasPartialPosTag(taggedToks[2], 'adj:')
          ) {
            isCompound = true;
          }
        }
        if (isCompound) pushParts(tokenParts, l);
        else l.push(token);
      } else {
        l.push(token);
      }
    }
  } else {
    l.push(token);
  }
}

function pushParts(tokenParts: string[], l: string[]): void {
  for (let i = 0; i < tokenParts.length; i++) {
    l.push(tokenParts[i]);
    if (i !== tokenParts.length - 1) l.push('-');
  }
}

/** Character.isDigit(char): kategoria Nd; jednostka UTF-16 będąca surogatem nie jest cyfrą. */
function isDigit(charCode: number): boolean {
  return DECIMAL_DIGIT.test(String.fromCharCode(charCode));
}

/** AnalyzedTokenReadings.isTagged dla tokenu bez białych znaków: jest choć jedno odczytanie z tagiem. */
function isTagged(token: Token): boolean {
  for (const r of token.readings) if (r.pos !== null) return true;
  return false;
}

/** AnalyzedTokenReadings.hasPosTag: tag dokładnie równy. */
function hasPosTag(token: Token, posTag: string): boolean {
  for (const r of token.readings) if (r.pos === posTag) return true;
  return false;
}

/** AnalyzedTokenReadings.hasPartialPosTag: tag zawiera podany fragment. */
function hasPartialPosTag(token: Token, posTag: string): boolean {
  for (const r of token.readings) if (r.pos !== null && r.pos.includes(posTag)) return true;
  return false;
}

function joinEMailsAndUrls(list: string[]): string[] {
  return joinUrls(joinEMails(list));
}

/**
 * Port WordTokenizer.joinEMails — pętla indeksowa przepisana instrukcja po instrukcji: gdy dopasowanie
 * zaczyna się w środku tokenu, tokeny nachodzące na dopasowanie nie trafiają do wyniku (tak działa oryginał).
 */
function joinEMails(list: string[]): string[] {
  const text = list.join('');
  if (!text.includes('@')) return list;
  E_MAIL.lastIndex = 0;
  let m = E_MAIL.exec(text);
  if (m === null) return list;
  const l: string[] = [];
  let currentPosition = 0;
  let idx = 0;
  while (m !== null) {
    const start = m.index;
    const end = start + m[0].length;
    while (currentPosition < end) {
      if (currentPosition < start) {
        l.push(list[idx]);
      } else if (currentPosition === start) {
        l.push(m[0]);
      }
      currentPosition += list[idx].length;
      idx++;
    }
    m = E_MAIL.exec(text);
  }
  if (currentPosition < text.length) {
    for (; idx < list.length; idx++) l.push(list[idx]);
  }
  return l;
}

/** Port WordTokenizer.joinUrls (rfc1738). */
function joinUrls(l: string[]): string[] {
  const newList: string[] = [];
  let inUrl = false;
  let url = '';
  let urlQuote: string | null = null;
  for (let i = 0; i < l.length; i++) {
    if (urlStartsAt(i, l) && !inUrl) {
      inUrl = true;
      if (i - 1 >= 0) urlQuote = l[i - 1];
      url += l[i];
    } else if (inUrl && urlEndsAt(i, l, urlQuote)) {
      inUrl = false;
      urlQuote = null;
      newList.push(url);
      url = '';
      newList.push(l[i]);
    } else if (inUrl) {
      url += l[i];
    } else {
      newList.push(l[i]);
    }
  }
  if (url.length > 0) newList.push(url);
  return newList;
}

function urlStartsAt(i: number, l: string[]): boolean {
  const token = l[i];
  if (PROTOCOLS.includes(token) && l.length > i + 3) {
    if (l[i + 1] === ':' && l[i + 2] === '/' && l[i + 3] === '/') return true;
  }
  if (l.length > i + 1) {
    // np. www.mydomain.org
    if (l[i] === 'www' && l[i + 1] === '.') return true;
  }
  if (
    l.length > i + 3 && // np. mydomain.org/ (ukośnik wymagany)
    l[i + 1] === '.' &&
    l[i + 3] === '/' &&
    DOMAIN_CHARS.test(token) &&
    DOMAIN_CHARS.test(l[i + 2])
  ) {
    return true;
  }
  return (
    l.length > i + 5 && // np. sub.mydomain.org/ (ukośnik wymagany)
    l[i + 1] === '.' &&
    l[i + 3] === '.' &&
    l[i + 5] === '/' &&
    DOMAIN_CHARS.test(token) &&
    DOMAIN_CHARS.test(l[i + 2]) &&
    DOMAIN_CHARS.test(l[i + 4])
  );
}

const URL_END_NEXT = new Set(['"', '»', '«', '‘', '’', '“', '”', "'", '.']);
const URL_END_PUNCT = new Set(['.', ',', ';', ':', '!', '?']);

function urlEndsAt(i: number, l: string[], urlQuote: string | null): boolean {
  const token = l[i];
  if (isWhitespace(token) || token === ')' || token === ']') {
    return true; // zgadywanie — jak w oryginale
  } else if (l.length > i + 1) {
    const nextToken = l[i + 1];
    if (
      ((isWhitespace(nextToken) || URL_END_NEXT.has(nextToken)) &&
        (URL_END_PUNCT.has(token) || token === urlQuote)) ||
      !URL_CHARS.test(token)
    ) {
      return true;
    }
  } else {
    if (!URL_CHARS.test(token) || token === '.' || token === urlQuote) return true;
  }
  return false;
}
