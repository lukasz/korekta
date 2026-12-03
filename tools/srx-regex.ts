// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Wyrażenia regularne Javy (java.util.regex z JDK 17, czyli tego, na którym działają LanguageTool 6.8 i 6.9-SNAPSHOT w kontenerach)
 * → RegExp JS z flagą `u`, z zachowaniem semantyki potrzebnej regułom SRX. Używane tylko przy budowaniu
 * (`tools/compile-srx.ts`); przeglądarka dostaje gotowe źródła wyrażeń.
 *
 * Moduł jest osobny od `src/regex.ts` (tamten tłumaczy wzorce reguł gramatycznych w przybliżeniu), bo podział
 * na zdania zależy od szczegółów, które tam nie mają znaczenia:
 *  - `\s` w Javie to tylko [ \t\n\x0B\f\r] (w JS także twarda spacja i inne odstępy Unicode),
 *  - `.` w Javie nie pasuje do \n \r \u0085 \u2028 \u2029,
 *  - `\b` w JDK 17 uznaje za znak słowa literę lub cyfrę dziesiętną Unicode albo „_”, a znak łączący (Mn)
 *    za literą — tak jak literę (od JDK 19 jest inaczej),
 *  - (?i) bez (?u) rozróżnia tylko wielkość liter ASCII, a (?iu) porównuje toLowerCase(toUpperCase(c)) —
 *    tu rozpisane na jawne klasy znaków, bo JS z flagą i używa innego składania wielkości liter
 *    (np. „İ” i „ı” pasują w Javie do „i”, w JS nie) i nie każda przeglądarka zna modyfikatory (?i:…),
 *  - `-` w klasie po \d, \s, \p{…} jest w Javie zwykłym znakiem (w JS z flagą u — błąd składni),
 *  - przecięcia klas [a&&[^b]],
 *  - \h, (?m) (^ i $ przy MULTILINE) — używa ich segment.srx z LT 6.9,
 *  - UNICODE_CHARACTER_CLASS (opcja unicodeCharacterClass i flaga (?U)): LT 6.9 przekazuje ją przez segment 2.0.4
 *    jako domyślną flagę wszystkich wzorców; zmienia \s \S \d \D \w \W \b \B i klasy POSIX \p{Alpha} …
 *    (CharPredicates z JDK 17) i włącza UNICODE_CASE. Sprawdzone z JDK 17.0.21 na wszystkich znakach kodowych.
 * Czego tłumacz nie umie, odrzuca z błędem (nie zgaduje): odwołania wsteczne, grupy atomowe i nazwane,
 * kwantyfikatory zaborcze, flagi s/x/d/c, \G, \R, \X, \v, bloki \p{InX}.
 *
 * Do tego wierne przeniesienie Util.finitize i Util.removeBlockQuotes z biblioteki segment 2.0.3 (w 2.0.4 bez zmian)
 * (net.loomchild.segment.util.Util, licencja MIT, Copyright (c) 2006-2015 Jarek Lipski).
 * Translated to TypeScript and modified, 2026-12-02.
 */

// ---------------------------------------------------------------- finitize (segment 2.0.3, Util.java)

/** Util.removeBlockQuotes: „\Qabc\E” → „\a\b\c” (sic: litery dostają ukośnik, co zmienia ich znaczenie — jak w Javie). */
export function removeBlockQuotes(pattern: string): string {
  let out = '';
  let quote = false;
  let previous = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (quote) {
      if (previous === '\\' && c === 'E') {
        quote = false;
        out = out.slice(0, -2); // usuń „\\” dopisane w poprzednim kroku
      } else {
        out += '\\' + c;
      }
    } else if (previous === '\\' && c === 'Q') {
      quote = true;
      out = out.slice(0, -1);
    } else {
      out += c;
    }
    previous = c;
  }
  return out;
}

// Te same wyrażenia co STAR_PATTERN, PLUS_PATTERN i RANGE_PATTERN w Util.java (\s Javy rozpisane jako ASCII).
const STAR = /(?<=(?<!\\)(?:\\\\){0,100})\*/g;
const PLUS = /(?<=(?<!\\)(?:\\\\){0,100})(?<![?*+]|\{[0-9],?[0-9]?\}?\})\+/g;
const RANGE = /(?<=(?<!\\)(?:\\\\){0,100})\{[ \t\n\x0B\f\r]*([0-9]+)[ \t\n\x0B\f\r]*,[ \t\n\x0B\f\r]*\}/g;

/** Util.finitize: „*” → {0,n}, „+” → {1,n}, {m,} → {m,n} (wzorzec „przed” idzie do lookbehind, który w Javie musi być skończony). */
export function finitize(pattern: string, infinity: number): string {
  let p = removeBlockQuotes(pattern);
  p = p.replace(STAR, `{0,${infinity}}`);
  p = p.replace(PLUS, `{1,${infinity}}`);
  p = p.replace(RANGE, `{$1,${infinity}}`);
  return p;
}

// ---------------------------------------------------------------- wielkość liter jak w java.lang.Character

/** Character.toUpperCase(int) — odwzorowanie proste (jednoznakowe). */
function javaUpper(cp: number): number {
  const s = String.fromCodePoint(cp).toUpperCase();
  const c = s.codePointAt(0)!;
  return s.length === String.fromCodePoint(c).length ? c : cp;
}
/** Character.toLowerCase(int) — odwzorowanie proste; „İ” ma w JS tylko odwzorowanie dwuznakowe, w Javie → „i”. */
function javaLower(cp: number): number {
  if (cp === 0x130) return 0x69;
  const s = String.fromCodePoint(cp).toLowerCase();
  const c = s.codePointAt(0)!;
  return s.length === String.fromCodePoint(c).length ? c : cp;
}
const isAsciiAlpha = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const asciiLower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
const asciiUpper = (c: number) => (c >= 0x61 && c <= 0x7a ? c - 0x20 : c);

const ciCache = new Map<string, number[]>();
/** Znaki, do których pasuje literał `cp` przy fladze (?i) (unicode=false) albo (?iu) (unicode=true). */
function caseSet(cp: number, unicode: boolean): number[] {
  const key = (unicode ? 'u' : 'a') + cp;
  const hit = ciCache.get(key);
  if (hit) return hit;
  let out: number[];
  if (!unicode) {
    out = isAsciiAlpha(cp) ? [asciiLower(cp), asciiUpper(cp)] : [cp];
  } else {
    // Pattern.single/SliceU: znak x pasuje, gdy x == c albo toLowerCase(toUpperCase(x)) == toLowerCase(toUpperCase(c))
    const low = javaLower(javaUpper(cp));
    out = [cp];
    for (let x = 0; x < 0x10000; x++) {
      if (x >= 0xd800 && x <= 0xdfff) continue;
      if (x !== cp && javaLower(javaUpper(x)) === low) out.push(x);
    }
  }
  ciCache.set(key, out);
  return out;
}
/** Znaki BMP z zakresu [a-b] przy (?i)/(?iu) — Pattern.CIRange / CIRangeU. */
function caseRange(a: number, b: number, unicode: boolean): number[] {
  const out: number[] = [];
  const inR = (c: number) => c >= a && c <= b;
  for (let x = 0; x < 0x10000; x++) {
    if (x >= 0xd800 && x <= 0xdfff) continue;
    let ok = inR(x);
    if (!ok && !unicode) ok = x < 0x80 && (inR(asciiUpper(x)) || inR(asciiLower(x)));
    if (!ok && unicode) {
      const up = javaUpper(x);
      ok = inR(up) || inR(javaLower(up));
    }
    if (ok) out.push(x);
  }
  if (b > 0xffff) out.push(...Array.from({ length: b - Math.max(a, 0x10000) + 1 }, (_, i) => Math.max(a, 0x10000) + i));
  return out;
}

// ---------------------------------------------------------------- zapis znaków w JS

const SYNTAX_OUT = new Set('^$\\.*+?()[]{}|/'.split('').map((c) => c.codePointAt(0)!));
const SYNTAX_IN = new Set('\\]^-['.split('').map((c) => c.codePointAt(0)!));
/** Znaki niewidoczne lub sterujące zapisujemy jako \u{…}, żeby plik JSON był czytelny. */
function invisible(cp: number): boolean {
  return cp < 0x20 || (cp >= 0x7f && cp <= 0xa0) || cp === 0xad || (cp >= 0x2000 && cp <= 0x200f) || (cp >= 0x2028 && cp <= 0x202f) ||
    (cp >= 0x205f && cp <= 0x206f) || cp === 0x1680 || cp === 0x180e || cp === 0x3000 || cp === 0xfeff ||
    (cp >= 0x300 && cp <= 0x36f) || (cp >= 0xd800 && cp <= 0xdfff);
}
const hex = (cp: number) => `\\u{${cp.toString(16).toUpperCase()}}`;
function litOut(cp: number): string {
  if (SYNTAX_OUT.has(cp)) return '\\' + String.fromCodePoint(cp);
  return invisible(cp) ? hex(cp) : String.fromCodePoint(cp);
}
function litIn(cp: number): string {
  if (SYNTAX_IN.has(cp)) return '\\' + String.fromCodePoint(cp);
  return invisible(cp) ? hex(cp) : String.fromCodePoint(cp);
}

// ---------------------------------------------------------------- klasy predefiniowane Javy

const JAVA_SPACE_BODY = '\\t\\n\\x0B\\f\\r ';
/** \\h Javy: odstępy poziome (dodane 2026-12-02 — używa ich segment.srx z LT 6.9). */
const JAVA_HSPACE_BODY = ' \\t\\u{A0}\\u{1680}\\u{180E}\\u{2000}-\\u{200A}\\u{202F}\\u{205F}\\u{3000}';
/** \S Javy w środku klasy JS: wszystko poza odstępami ASCII = \S z JS plus odstępy, które JS uważa za \s. */
const JAVA_NONSPACE_BODY = '\\S\\u{A0}\\u{1680}\\u{2000}-\\u{200A}\\u{2028}\\u{2029}\\u{202F}\\u{205F}\\u{3000}\\u{FEFF}';
const DOT = '[^\\n\\r\\u{85}\\u{2028}\\u{2029}]';

// \b i \B Javy zostają w wyniku jako znaczniki, które w JS z flagą u są błędem składni (więc nie zderzą się z niczym
// innym, a nierozwinięte nie przejdą po cichu): \j = \b, \J = \B, \l = \b, za którym na pewno stoi znak słowa
// (wtedy wystarczy sprawdzić, że przed pozycją nie ma znaku słowa — dużo tańsze wyrażenie). Przy UNICODE_CHARACTER_CLASS
// znak słowa jest inny (Pattern.Bound z useUWORD), więc granice mają osobne znaczniki: \y = \b, \Y = \B, \i = „\l”.
// Rozwija je src/sentences.ts (expandBoundaries), \j \J \l w wersji z obsługą znaków łączących Mn tylko dla tekstów,
// które je zawierają (przy UNICODE_CHARACTER_CLASS znaki łączące są zwykłymi znakami słowa).
/** Zastępuje znaczniki granic pustą grupą (tylko do sprawdzenia składni); pary „\\” przechodzą bez zmian. */
function withoutBoundaryTokens(src: string): string {
  return src.replace(/\\(.)/gsu, (m, c: string) => ('jJlyYi'.includes(c) ? '(?:)' : m));
}
const JAVA_WORD_BOUNDARY = '\\j';
const JAVA_NOT_WORD_BOUNDARY = '\\J';
const JAVA_WORD_START = '\\l';
const UCC_WORD_BOUNDARY = '\\y';
const UCC_NOT_WORD_BOUNDARY = '\\Y';
const UCC_WORD_START = '\\i';

// UNICODE_CHARACTER_CLASS (Pattern.UNICODE_CHARACTER_CLASS, (?U); LT 6.9 z segment 2.0.4 kompiluje tak wszystkie wzorce SRX),
// JDK 17, java.util.regex.CharPredicates:
//   \s = WHITE_SPACE (kategorie Zs, Zl, Zp oraz U+0009–U+000D, U+0085), \d = DIGIT (Nd),
//   \w = WORD (Alphabetic, Mn, Me, Mc, Nd, Pc, U+200C, U+200D), \b — granica według tego samego \w,
//   klasy POSIX \p{Alpha} … według getPosixPredicate; flaga implikuje UNICODE_CASE.
const UCC_SPACE_BODY = '\\t\\n\\x0B\\f\\r \\u{85}\\u{A0}\\u{1680}\\u{2000}-\\u{200A}\\u{2028}\\u{2029}\\u{202F}\\u{205F}\\u{3000}';
/** dopełnienie UCC_SPACE_BODY w środku klasy (ten sam zbiór co właściwość Unicode White_Space) */
const UCC_NONSPACE_BODY = '\\P{White_Space}';
const UCC_WORD_BODY = '\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\u{200C}\\u{200D}';
/** klasy POSIX przy UNICODE_CHARACTER_CLASS: [treść, zanegowana] (CharPredicates.getPosixPredicate) */
const POSIX_UCC: Record<string, [string, boolean]> = {
  Alpha: ['\\p{Alphabetic}', false], Lower: ['\\p{Lowercase}', false], Upper: ['\\p{Uppercase}', false],
  Space: [UCC_SPACE_BODY, false], Punct: ['\\p{P}', false], Alnum: ['\\p{Alphabetic}\\p{Nd}', false], Cntrl: ['\\p{Cc}', false],
  Digit: ['\\p{Nd}', false], Blank: ['\\p{Zs}\\t', false],
  XDigit: ['\\p{Nd}0-9A-Fa-f\\u{FF10}-\\u{FF19}\\u{FF21}-\\u{FF26}\\u{FF41}-\\u{FF46}', false],
  Graph: ['\\p{Zs}\\p{Zl}\\p{Zp}\\p{Cc}\\p{Cs}\\p{Cn}', true], Print: ['\\p{Zl}\\p{Zp}\\p{Cc}\\p{Cs}\\p{Cn}', true],
};
// $ bez MULTILINE: koniec tekstu albo tuż przed końcowym \n, \r\n, \r, \u0085, \u2028, \u2029 (ale nie między \r i \n)
const DOLLAR = '(?:$|(?=\\r\\n$)|(?=[\\r\\u{85}\\u{2028}\\u{2029}]$)|(?<!\\r)(?=\\n$))';

const POSIX: Record<string, string> = {
  Lower: 'a-z', Upper: 'A-Z', ASCII: '\\x00-\\x7F', Alpha: 'a-zA-Z', Digit: '0-9', Alnum: 'a-zA-Z0-9',
  Punct: '!-\\/:-@\\[-`{-~', Graph: '!-~', Print: ' -~', Blank: ' \\t', Cntrl: '\\x00-\\x1F\\x7F', XDigit: '0-9a-fA-F',
  Space: ' \\t\\n\\x0B\\f\\r',
};
const CATEGORIES = new Set('L Lu Ll Lt Lm Lo LC M Mn Mc Me N Nd Nl No P Pc Pd Ps Pe Pi Pf Po S Sm Sc Sk So Z Zs Zl Zp C Cc Cf Co Cs Cn'.split(' '));
const BINARY: Record<string, string> = {
  Alphabetic: 'Alphabetic', Letter: 'L', Punctuation: 'P', Digit: 'Nd', Uppercase: 'Uppercase', Lowercase: 'Lowercase',
  White_Space: 'White_Space', WhiteSpace: 'White_Space', Ideographic: 'Ideographic', Control: 'Cc',
};

// ---------------------------------------------------------------- parser

/** ci = CASE_INSENSITIVE, uc = UNICODE_CASE, ml = MULTILINE, ucc = UNICODE_CHARACTER_CLASS */
interface Flags { ci: boolean; uc: boolean; ml?: boolean; ucc?: boolean }
/** Klasa znaków: „płaska” (treść klasy JS, ewentualnie zanegowana) albo gotowe wyrażenie; astral — może pasować do znaku spoza BMP. */
type Cls = ({ flat: true; body: string; neg: boolean } | { flat: false; js: string }) & { astral: boolean };
/** Fragment wzorca: wyrażenie JS, długość dopasowania jak w Pattern.TreeInfo (min/max w znakach kodowych) i czy może objąć znak spoza BMP. */
interface Piece { js: string; zeroWidth: boolean; min: number; max: number; astral: boolean }

export interface JsRegex {
  /** źródło wyrażenia JS (do użycia z flagą u) */
  source: string;
  /** czy wynik dopasowania może zależeć od tekstu przed miejscem startu (^, \b, \B, lookbehind) */
  leftContext: boolean;
  caret: boolean;
  caretInLookaround: boolean;
  dollar: boolean;
  /** liczba grup przechwytujących we wzorcu Javy (w JS wszystkie są nieprzechwytujące) */
  groups: number;
  /** TreeInfo.minLength / maxLength (maxLength = Infinity, gdy nieograniczona) — to samo, co Java liczy dla lookbehind */
  minLength: number;
  maxLength: number;
  /** czy dopasowanie może objąć znak spoza BMP (wtedy w Javie zajmuje 2 jednostki, a TreeInfo liczy go jako 1) */
  astral: boolean;
  /** czy sam wzorzec zawiera znak spoza BMP (Java używa wtedy BehindS, które liczy znaki poprawnie) */
  supplementaryInPattern: boolean;
}

const zero = (js: string): Piece => ({ js, zeroWidth: true, min: 0, max: 0, astral: false });
const one = (js: string, astral: boolean): Piece => ({ js, zeroWidth: false, min: 1, max: 1, astral });

class Parser {
  private readonly cps: number[];
  private i = 0;
  private flags: Flags;
  private depthLook = 0;
  caret = false;
  caretInLookaround = false;
  dollar = false;
  leftContext = false;
  groups = 0;
  constructor(src: string, ucc: boolean) {
    // Pattern(p, f): UNICODE_CHARACTER_CLASS włącza też UNICODE_CASE
    this.flags = { ci: false, uc: ucc, ml: false, ucc };
    this.cps = Array.from(src, (c) => c.codePointAt(0)!);
  }
  private err(msg: string): never {
    throw new Error(`${msg} (pozycja ${this.i} we wzorcu ${String.fromCodePoint(...this.cps)})`);
  }
  private peek(n = 0): number {
    return this.cps[this.i + n] ?? -1;
  }
  private ch(n = 0): string {
    const c = this.peek(n);
    return c < 0 ? '' : String.fromCodePoint(c);
  }
  get supplementary(): boolean {
    return this.cps.some((c) => c > 0xffff);
  }

  run(): Piece {
    const out = this.expr();
    if (this.i < this.cps.length) this.err('niezamknięty nawias )');
    return out;
  }

  /** Alternatywa: TreeInfo bierze najmniejsze minimum i największe maksimum gałęzi. */
  private expr(): Piece {
    const alts = [this.seq()];
    while (this.ch() === '|') {
      this.i++;
      alts.push(this.seq());
    }
    return {
      js: alts.map((a) => a.js).join('|'),
      zeroWidth: alts.every((a) => a.zeroWidth),
      min: Math.min(...alts.map((a) => a.min)),
      max: Math.max(...alts.map((a) => a.max)),
      astral: alts.some((a) => a.astral),
    };
  }

  private seq(): Piece {
    const out: Piece = { js: '', zeroWidth: true, min: 0, max: 0, astral: false };
    while (this.i < this.cps.length && this.ch() !== '|' && this.ch() !== ')') {
      const start = this.i;
      const a = this.atom();
      if (a === null) continue; // samo (?flagi)
      const q = this.quantifier(a.zeroWidth, start);
      out.js += a.js + q.js;
      out.min += a.min * q.lo;
      out.max += a.max === 0 ? 0 : a.max * q.hi;
      out.zeroWidth &&= a.zeroWidth;
      out.astral ||= a.astral;
    }
    return out;
  }

  private quantifier(zeroWidth: boolean, start: number): { js: string; lo: number; hi: number } {
    const c = this.ch();
    let q: { js: string; lo: number; hi: number };
    if (c === '?') { this.i++; q = { js: c, lo: 0, hi: 1 }; }
    else if (c === '*') { this.i++; q = { js: c, lo: 0, hi: Infinity }; }
    else if (c === '+') { this.i++; q = { js: c, lo: 1, hi: Infinity }; }
    else if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(String.fromCodePoint(...this.cps.slice(this.i, this.i + 40)));
      if (!m) this.err('niepoprawny kwantyfikator {');
      this.i += m[0].length;
      const lo = Number(m[1]);
      q = { js: m[0], lo, hi: m[2] === undefined ? lo : m[3] === '' ? Infinity : Number(m[3]) };
    } else {
      return { js: '', lo: 1, hi: 1 };
    }
    if (zeroWidth) this.err(`kwantyfikator po wyrażeniu zerowej szerokości (od ${start})`);
    if (this.ch() === '?') {
      this.i++;
      q.js += '?';
    } else if (this.ch() === '+') {
      this.err('kwantyfikator zaborczy');
    }
    return q;
  }

  private atom(): Piece | null {
    const c = this.ch();
    switch (c) {
      case '(':
        return this.group();
      case '[': {
        this.i++;
        const cl = this.cls();
        return one(clsAtom(cl), cl.astral);
      }
      case '\\':
        return this.escapeOut();
      case '.':
        this.i++;
        return one(DOT, true);
      case '^':
        this.i++;
        this.caret = true;
        this.leftContext = true;
        if (this.depthLook > 0) this.caretInLookaround = true;
        // MULTILINE: także po zakończeniu wiersza (\n, \r bez \n, U+0085, U+2028, U+2029), ale nie na samym końcu tekstu
        // (Pattern.Caret: na końcu obszaru nigdy, także gdy to zarazem jego początek)
        if (this.flags.ml) return zero('(?:^|(?<=[\\n\\u{85}\\u{2028}\\u{2029}]|\\r(?!\\n)))(?=[\\s\\S])');
        return zero('^');
      case '$':
        this.i++;
        this.dollar = true;
        // MULTILINE (Pattern.Dollar(true)): przed każdym zakończeniem wiersza (ale nie między \r i \n) i na końcu
        if (this.flags.ml) return zero('(?:$|(?=[\\r\\u{85}\\u{2028}\\u{2029}])|(?<!\\r)(?=\\n))');
        return zero(DOLLAR);
      case '?':
      case '*':
      case '+':
      case '{':
        this.err(`znak ${c} bez wyrażenia przed nim`);
    }
    const cp = this.peek();
    this.i++;
    return one(this.literal(cp), cp > 0xffff);
  }

  private literal(cp: number): string {
    if (!this.flags.ci) return litOut(cp);
    const set = caseSet(cp, this.flags.uc);
    if (set.length === 1) return litOut(set[0]);
    return '[' + set.map(litIn).join('') + ']';
  }

  private group(): Piece | null {
    this.i++; // (
    const saved = { ...this.flags };
    let open: string;
    let look = false;
    if (this.ch() === '?') {
      const c1 = this.ch(1);
      const c2 = this.ch(2);
      if (c1 === ':') { open = '(?:'; this.i += 2; }
      else if (c1 === '=' || c1 === '!') { open = '(?' + c1; this.i += 2; look = true; }
      else if (c1 === '<' && (c2 === '=' || c2 === '!')) {
        open = '(?<' + c2; this.i += 3; look = true; this.leftContext = true;
      } else if (c1 === '<') this.err('grupa nazwana');
      else if (c1 === '>') this.err('grupa atomowa');
      else {
        // flagi: (?iu) albo (?iu-x:…)
        this.i++;
        let on = true;
        const f = { ...this.flags };
        while (/[a-zA-Z-]/.test(this.ch())) {
          const fc = this.ch();
          this.i++;
          if (fc === '-') { on = false; continue; }
          if (fc === 'i') f.ci = on;
          else if (fc === 'u') f.uc = on;
          else if (fc === 'm') f.ml = on; // MULTILINE (segment.srx z LT 6.9)
          else if (fc === 'U') { f.ucc = on; f.uc = on; } // Pattern.addFlag/subFlag: (?U) i (?-U) zmieniają też UNICODE_CASE
          else this.err(`nieobsługiwana flaga ${fc}`);
        }
        if (this.ch() === ')') {
          // Pattern.group0: flagi zostają do końca grupy otaczającej
          this.i++;
          this.flags = f;
          return null;
        }
        if (this.ch() !== ':') this.err('nieznany modyfikator');
        this.i++;
        this.flags = f;
        open = '(?:';
      }
    } else {
      open = '(?:'; // grupy przechwytujące są bez znaczenia (nie ma odwołań wstecznych)
      this.groups++;
    }
    if (look) this.depthLook++;
    const body = this.expr();
    if (look) this.depthLook--;
    if (this.ch() !== ')') this.err('niezamknięta grupa');
    this.i++;
    this.flags = saved; // Pattern.group0: flags0 = save
    // lookaround nie zajmuje znaków (TreeInfo go pomija)
    if (look) return zero(open + body.js + ')');
    return { ...body, js: open + body.js + ')' };
  }

  /** Ucieczka poza klasą znaków. */
  private escapeOut(): Piece {
    this.i++; // \
    const c = this.ch();
    if (c === '') this.err('ukośnik na końcu wzorca');
    switch (c) {
      case 'b':
        this.i++;
        this.leftContext = true;
        if (this.flags.ucc) return zero(this.wordAtomFollows() ? UCC_WORD_START : UCC_WORD_BOUNDARY);
        return zero(this.wordAtomFollows() ? JAVA_WORD_START : JAVA_WORD_BOUNDARY);
      case 'B': this.i++; this.leftContext = true; return zero(this.flags.ucc ? UCC_NOT_WORD_BOUNDARY : JAVA_NOT_WORD_BOUNDARY);
      case 'A':
        this.i++; this.caret = true; this.leftContext = true;
        if (this.depthLook > 0) this.caretInLookaround = true;
        return zero('^');
      case 'z': this.i++; return zero('$');
      case 'Z': this.i++; this.dollar = true; return zero(DOLLAR);
      case 's': this.i++; return one(`[${this.flags.ucc ? UCC_SPACE_BODY : JAVA_SPACE_BODY}]`, false);
      case 'S': this.i++; return one(`[^${this.flags.ucc ? UCC_SPACE_BODY : JAVA_SPACE_BODY}]`, true);
      case 'h': this.i++; return one(`[${JAVA_HSPACE_BODY}]`, false);
      case 'H': this.i++; return one(`[^${JAVA_HSPACE_BODY}]`, true);
      case 'd': this.i++; return this.flags.ucc ? one('\\p{Nd}', true) : one('\\d', false);
      case 'D': this.i++; return one(this.flags.ucc ? '\\P{Nd}' : '\\D', true);
      case 'w': this.i++; return this.flags.ucc ? one(`[${UCC_WORD_BODY}]`, true) : one('\\w', false);
      case 'W': this.i++; return one(this.flags.ucc ? `[^${UCC_WORD_BODY}]` : '\\W', true);
      case 'p': case 'P': {
        const cl = this.property();
        return one(clsAtom(cl), cl.astral);
      }
      case 'Q': {
        this.i++;
        const out: Piece = { js: '', zeroWidth: false, min: 0, max: 0, astral: false };
        while (this.i < this.cps.length && !(this.ch() === '\\' && this.ch(1) === 'E')) {
          const cp = this.cps[this.i++];
          out.js += this.literal(cp);
          out.min++;
          out.max++;
          out.astral ||= cp > 0xffff;
        }
        if (this.i < this.cps.length) this.i += 2;
        return out;
      }
    }
    const cp = this.charEscape();
    return one(this.literal(cp), cp > 0xffff);
  }

  /**
   * Czy następny element wzorca na pewno dopasuje znak słowa w rozumieniu \b Javy (litera, cyfra dziesiętna, „_”):
   * litera/cyfra wprost, \d, \p{L…}/\p{Nd} albo prosta klasa z samych liter i cyfr, bez kwantyfikatora dopuszczającego zero.
   * Wtedy \b oznacza tylko „przed pozycją nie ma znaku słowa”.
   */
  private wordAtomFollows(): boolean {
    const rest = String.fromCodePoint(...this.cps.slice(this.i, this.i + 40));
    const m = /^(?:\\d|\\p\{(?:L|Lu|Ll|Lt|Lm|Lo|Nd)\}|\[[\p{L}\p{Nd}_]+\]|[\p{L}\p{Nd}_])/u.exec(rest);
    if (!m) return false;
    const after = rest.slice(m[0].length);
    if (/^(?:[?*]|\{0)/.test(after)) return false;
    // litera wprost: sprawdź jak Java (Character.isLetterOrDigit — tu \p{L}/\p{Nd}, ten sam zbiór)
    return true;
  }

  /** Ucieczka oznaczająca jeden znak (wspólna dla klas i reszty wzorca); this.i wskazuje znak po ukośniku. */
  private charEscape(): number {
    const c = this.ch();
    this.i++;
    switch (c) {
      case 't': return 0x09;
      case 'n': return 0x0a;
      case 'r': return 0x0d;
      case 'f': return 0x0c;
      case 'a': return 0x07;
      case 'e': return 0x1b;
      case '0': {
        let v = 0, n = 0;
        while (n < 3 && /[0-7]/.test(this.ch()) && v * 8 + Number(this.ch()) <= 0o377) { v = v * 8 + Number(this.ch()); this.i++; n++; }
        if (n === 0) this.err('niepoprawna ucieczka ósemkowa');
        return v;
      }
      case 'x': {
        if (this.ch() === '{') {
          const end = this.cps.indexOf(0x7d, this.i);
          const v = parseInt(String.fromCodePoint(...this.cps.slice(this.i + 1, end)), 16);
          this.i = end + 1;
          return v;
        }
        const h = String.fromCodePoint(...this.cps.slice(this.i, this.i + 2));
        if (!/^[0-9a-fA-F]{2}$/.test(h)) this.err('niepoprawna ucieczka \\x');
        this.i += 2;
        return parseInt(h, 16);
      }
      case 'u': {
        const h = String.fromCodePoint(...this.cps.slice(this.i, this.i + 4));
        if (!/^[0-9a-fA-F]{4}$/.test(h)) this.err('niepoprawna ucieczka \\u');
        this.i += 4;
        let v = parseInt(h, 16);
        // para zastępcza zapisana dwiema ucieczkami \\u to w Javie jeden znak
        if (v >= 0xd800 && v <= 0xdbff && this.ch() === '\\' && this.ch(1) === 'u') {
          const h2 = String.fromCodePoint(...this.cps.slice(this.i + 2, this.i + 6));
          const v2 = parseInt(h2, 16);
          if (/^[0-9a-fA-F]{4}$/.test(h2) && v2 >= 0xdc00 && v2 <= 0xdfff) {
            this.i += 6;
            v = 0x10000 + ((v - 0xd800) << 10) + (v2 - 0xdc00);
          }
        }
        return v;
      }
      case 'c': {
        const v = this.peek() ^ 64;
        this.i++;
        return v;
      }
    }
    if (/[a-zA-Z]/.test(c)) this.err(`nieobsługiwana ucieczka \\${c}`);
    if (/[1-9]/.test(c)) this.err('odwołanie wsteczne');
    return c.codePointAt(0)!;
  }

  /** \p{…} / \P{…}; this.i wskazuje „p” albo „P”. */
  private property(): Cls {
    const neg = this.ch() === 'P';
    this.i++;
    let name: string;
    if (this.ch() === '{') {
      const end = this.cps.indexOf(0x7d, this.i);
      name = String.fromCodePoint(...this.cps.slice(this.i + 1, end));
      this.i = end + 1;
    } else {
      name = this.ch();
      this.i++;
    }
    if (this.flags.ucc && POSIX_UCC[name]) {
      // CharPredicates.forPOSIXName(name, caseIns): przy (?i) Lower i Upper = Lowercase ∪ Uppercase ∪ Lt
      if (this.flags.ci && (name === 'Lower' || name === 'Upper')) return { flat: true, body: '\\p{Lowercase}\\p{Uppercase}\\p{Lt}', neg, astral: true };
      const [body, inverted] = POSIX_UCC[name];
      return { flat: true, body, neg: neg !== inverted, astral: true };
    }
    if (POSIX[name]) {
      if (this.flags.ci && (name === 'Lower' || name === 'Upper')) this.err(`\\p{${name}} przy (?i)`);
      return { flat: true, body: POSIX[name], neg, astral: neg };
    }
    let js: string;
    const bare = name.startsWith('Is') ? name.slice(2) : name;
    if (CATEGORIES.has(bare)) {
      if (this.flags.ci && (bare === 'Lu' || bare === 'Ll' || bare === 'Lt')) {
        // CharPredicates.forProperty(name, caseIns): przy (?i) Lu, Ll i Lt pasują do wszystkich trzech kategorii
        return { flat: true, body: '\\p{Lu}\\p{Ll}\\p{Lt}', neg, astral: true };
      }
      js = bare;
    } else if (name.startsWith('Is') && BINARY[bare]) {
      if (this.flags.ci && (bare === 'Uppercase' || bare === 'Lowercase')) this.err(`\\p{${name}} przy (?i)`);
      js = BINARY[bare];
    } else if (name === 'javaLowerCase' || name === 'javaUpperCase') {
      if (this.flags.ci) this.err(`\\p{${name}} przy (?i)`);
      js = name === 'javaLowerCase' ? 'Lowercase' : 'Uppercase';
    } else if (name.startsWith('Is') && /^[A-Z][a-z]+(_[A-Z][a-z]+)*$/.test(bare)) {
      js = `Script=${bare}`;
    } else {
      this.err(`nieobsługiwana właściwość \\p{${name}}`);
    }
    return { flat: true, body: `\\p{${js}}`, neg, astral: true };
  }

  /** Klasa znaków (Pattern.clazz z JDK 9+); this.i wskazuje znak po „[”. */
  private cls(): Cls {
    let neg = false;
    if (this.ch() === '^') { neg = true; this.i++; }
    let acc: Cls | null = null; // wynik dotychczasowych przecięć
    let union: Cls | null = null; // bieżąca suma
    let any = false;
    const addU = (c: Cls) => { union = union === null ? c : clsUnion(union, c); any = true; };
    for (;;) {
      if (this.i >= this.cps.length) this.err('niezamknięta klasa');
      const c = this.ch();
      if (c === ']' && any) { this.i++; break; }
      if (c === '[') { this.i++; addU(this.cls()); continue; }
      if (c === '&' && this.ch(1) === '&') {
        this.i += 2;
        // prawa strona: zagnieżdżone klasy albo ciąg do „]” lub „&&”
        let right: Cls | null = null;
        while (this.ch() !== ']' && !(this.ch() === '&' && this.ch(1) === '&')) {
          if (this.ch() === '[') { this.i++; const n = this.cls(); right = right === null ? n : clsUnion(right, n); }
          else { const n = this.clsRun(); right = right === null ? n : clsUnion(right, n); }
        }
        const left = union === null ? acc : acc === null ? union : clsIntersect(acc, union);
        if (left === null && right === null) this.err('zła składnia klasy');
        acc = left === null ? right : right === null ? left : clsIntersect(left, right);
        union = null;
        any = true;
        continue;
      }
      addU(this.clsItem());
    }
    let res: Cls = acc === null ? union! : union === null ? acc : clsIntersect(acc, union);
    if (neg) res = clsNegate(res);
    return res;
  }

  /** Ciąg elementów klasy do „]”, „[” albo „&&” (prawa strona przecięcia bez nawiasów). */
  private clsRun(): Cls {
    let u: Cls | null = null;
    while (this.ch() !== ']' && this.ch() !== '[' && !(this.ch() === '&' && this.ch(1) === '&')) {
      if (this.i >= this.cps.length) this.err('niezamknięta klasa');
      const n = this.clsItem();
      u = u === null ? n : clsUnion(u, n);
    }
    return u ?? { flat: true, body: '', neg: false, astral: false };
  }

  /** Pojedynczy element klasy: znak, zakres albo klasa predefiniowana. */
  private clsItem(): Cls {
    let cp: number;
    if (this.ch() === '\\') {
      this.i++;
      const e = this.ch();
      switch (e) {
        case 's': this.i++; return { flat: true, body: this.flags.ucc ? UCC_SPACE_BODY : JAVA_SPACE_BODY, neg: false, astral: false };
        case 'S': this.i++; return { flat: true, body: this.flags.ucc ? UCC_NONSPACE_BODY : JAVA_NONSPACE_BODY, neg: false, astral: true };
        case 'h': this.i++; return { flat: true, body: JAVA_HSPACE_BODY, neg: false, astral: false };
        case 'H': this.i++; return { flat: false, js: `[^${JAVA_HSPACE_BODY}]`, astral: true };
        case 'd': this.i++; return this.flags.ucc ? { flat: true, body: '\\p{Nd}', neg: false, astral: true } : { flat: true, body: '\\d', neg: false, astral: false };
        case 'D': this.i++; return { flat: true, body: this.flags.ucc ? '\\P{Nd}' : '\\D', neg: false, astral: true };
        case 'w': this.i++; return this.flags.ucc ? { flat: true, body: UCC_WORD_BODY, neg: false, astral: true } : { flat: true, body: '\\w', neg: false, astral: false };
        case 'W': this.i++; return this.flags.ucc ? { flat: false, js: `[^${UCC_WORD_BODY}]`, astral: true } : { flat: true, body: '\\W', neg: false, astral: true };
        case 'p': case 'P': {
          const p = this.property();
          if (p.flat && p.neg) {
            if (p.body.startsWith('\\p{')) return { flat: true, body: '\\P' + p.body.slice(2), neg: false, astral: true };
            return { flat: false, js: `[^${p.body}]`, astral: true };
          }
          return p;
        }
        case 'Q': {
          this.i++;
          let body = '';
          let astral = false;
          while (this.i < this.cps.length && !(this.ch() === '\\' && this.ch(1) === 'E')) {
            const q = this.cps[this.i++];
            body += this.clsChars([q]);
            astral ||= q > 0xffff;
          }
          if (this.i < this.cps.length) this.i += 2;
          return { flat: true, body, neg: false, astral };
        }
        case 'b': case 'B': case 'A': case 'z': case 'Z': this.err(`\\${e} w klasie`);
      }
      cp = this.charEscape();
    } else {
      cp = this.peek();
      this.i++;
    }
    // zakres a-b (o ile po „-” nie stoi „]” ani „[”)
    if (this.ch() === '-' && this.ch(1) !== ']' && this.ch(1) !== '[' && this.ch(1) !== '') {
      this.i++;
      let hi: number;
      if (this.ch() === '\\') { this.i++; hi = this.charEscape(); } else { hi = this.peek(); this.i++; }
      if (hi < cp) this.err('zły zakres w klasie');
      if (this.flags.ci) return { flat: true, body: caseRange(cp, hi, this.flags.uc).map(litIn).join(''), neg: false, astral: hi > 0xffff };
      return { flat: true, body: `${litIn(cp)}-${litIn(hi)}`, neg: false, astral: hi > 0xffff };
    }
    return { flat: true, body: this.clsChars([cp]), neg: false, astral: cp > 0xffff };
  }

  private clsChars(cps: number[]): string {
    let out = '';
    for (const cp of cps) {
      if (!this.flags.ci) out += litIn(cp);
      else out += caseSet(cp, this.flags.uc).map(litIn).join('');
    }
    return out;
  }
}

function clsAtom(c: Cls): string {
  if (!c.flat) return c.js;
  const prop = /^\\([pP])(\{[^}]+\})$/.exec(c.body);
  if (prop) return '\\' + (c.neg === (prop[1] === 'p') ? 'P' : 'p') + prop[2]; // [\p{L}] → \p{L}, [^\p{L}] → \P{L}
  return c.neg ? `[^${c.body}]` : `[${c.body}]`;
}
function clsUnion(a: Cls, b: Cls): Cls {
  const astral = a.astral || b.astral;
  if (a.flat && b.flat && !a.neg && !b.neg) return { flat: true, body: a.body + b.body, neg: false, astral };
  return { flat: false, js: `(?:${clsAtom(a)}|${clsAtom(b)})`, astral };
}
function clsIntersect(a: Cls, b: Cls): Cls {
  const astral = a.astral && b.astral;
  // [\p{X}&&[^abc]] → [^\P{X}abc]
  const single = /^\\([pP])\{[^}]+\}$/;
  if (a.flat && b.flat && !a.neg && b.neg && single.test(a.body)) {
    const flip = a.body[1] === 'p' ? '\\P' + a.body.slice(2) : '\\p' + a.body.slice(2);
    return { flat: true, body: flip + b.body, neg: true, astral };
  }
  if (a.flat && b.flat && a.neg && !b.neg && single.test(b.body)) return clsIntersect(b, a);
  return { flat: false, js: `(?:(?=${clsAtom(a)})${clsAtom(b)})`, astral };
}
function clsNegate(c: Cls): Cls {
  if (c.flat) return { flat: true, body: c.body, neg: !c.neg, astral: true };
  return { flat: false, js: `(?:(?!${c.js})[\\s\\S])`, astral: true };
}

export interface JavaRegexOptions {
  /** wzorzec kompilowany z Pattern.UNICODE_CHARACTER_CLASS (LT 6.9: SrxTools → segment 2.0.4 defaultPatternFlags) */
  unicodeCharacterClass?: boolean;
}

/** Tłumaczy wzorzec Javy (Pattern.compile bez flag albo z UNICODE_CHARACTER_CLASS) na źródło RegExp JS z flagą u. */
export function javaToJs(src: string, options: JavaRegexOptions = {}): JsRegex {
  const p = new Parser(src, options.unicodeCharacterClass === true);
  const r = p.run();
  new RegExp(withoutBoundaryTokens(r.js), 'u'); // błąd składni wyjdzie tu, przy budowaniu
  return {
    source: r.js, leftContext: p.leftContext, caret: p.caret, caretInLookaround: p.caretInLookaround, dollar: p.dollar, groups: p.groups,
    minLength: r.min, maxLength: r.max, astral: r.astral, supplementaryInPattern: p.supplementary,
  };
}
