// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Tłumaczenie wyrażeń regularnych Javy (java.util.regex) na RegExp JS.
 *
 * Reguły LanguageToola używają konstrukcji, których JS nie ma lub rozumie inaczej:
 *  - klasy POSIX (\p{Punct}, \p{Alpha}…), przecięcia klas [a&&[^b]], zagnieżdżone klasy,
 *  - kwantyfikatory zaborcze (a++), flagi wbudowane (?i), cytowanie \Q…\E,
 *  - \b w Javie zna litery Unicode (w JS tylko ASCII), więc „\bże” trzeba rozpisać.
 * Dopasowanie w LT jest zawsze pełne (Matcher.matches()), stąd kotwice ^(?:…)$.
 */

const POSIX: Record<string, string> = {
  Punct: '!-\\/:-@\\[-`{-~',
  Alpha: 'a-zA-Z',
  Digit: '0-9',
  Alnum: 'a-zA-Z0-9',
  Upper: 'A-Z',
  Lower: 'a-z',
  Space: ' \\t\\n\\x0B\\f\\r',
  Blank: ' \\t',
  XDigit: '0-9a-fA-F',
  ASCII: '\\x00-\\x7F',
  Cntrl: '\\x00-\\x1F\\x7F',
  Graph: '!-~',
  Print: ' -~',
};
/** Nazwy \p{…} Javy, które w JS mają inną nazwę. */
const PROP_ALIASES: Record<string, string> = {
  IsAlphabetic: 'Alphabetic',
  IsLetter: 'L',
  IsUppercase: 'Uppercase',
  IsLowercase: 'Lowercase',
  IsPunctuation: 'P',
  IsDigit: 'Nd',
  javaLowerCase: 'Ll',
  javaUpperCase: 'Lu',
  IsLatin: 'Script=Latin',
  IsCyrillic: 'Script=Cyrillic',
};
const WORD = '[\\p{L}\\p{N}_]';
const WORD_BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;
const NOT_WORD_BOUNDARY = `(?:(?<=${WORD})(?=${WORD})|(?<!${WORD})(?!${WORD}))`;
const SYNTAX = new Set('^$\\.*+?()[]{}|/'.split(''));

class Translator {
  private i = 0;
  ci = false;
  private readonly src: string;
  private readonly unicodeBoundary: boolean;
  constructor(src: string, unicodeBoundary: boolean) {
    this.src = src;
    this.unicodeBoundary = unicodeBoundary;
  }

  private peek(n = 0): string {
    return this.src[this.i + n] ?? '';
  }

  run(): string {
    let out = '';
    // flagi na samym początku: (?i), (?iu), (?u), (?s)…
    const lead = /^\(\?([a-zA-Z]+)\)/.exec(this.src);
    if (lead) {
      if (lead[1].includes('i')) this.ci = true;
      this.i = lead[0].length;
    }
    while (this.i < this.src.length) out += this.atom();
    return out;
  }

  private atom(): string {
    const c = this.peek();
    if (c === '\\') return this.escape(false);
    if (c === '[') return this.charClass();
    if (c === '(' && this.peek(1) === '?') {
      // flagi w środku wzorca: (?i) → reszta bieżącej grupy bez rozróżniania wielkości liter
      const m = /^\(\?([a-zA-Z]*)(?:-([a-zA-Z]+))?\)/.exec(this.src.slice(this.i));
      if (m) {
        // (?i) włącza, (?-i) wyłącza ignorowanie wielkości liter do końca bieżącej grupy
        this.i += m[0].length;
        const rest = this.untilGroupEnd();
        if (m[1].includes('i')) return `(?i:${rest})`;
        if ((m[2] ?? '').includes('i')) return `(?-i:${rest})`;
        return rest;
      }
      // grupa atomowa (?>…) → zwykła grupa nieprzechwytująca
      if (this.peek(2) === '>') {
        this.i += 3;
        return '(?:';
      }
    }
    this.i++;
    if ((c === '+' || c === '*' || c === '?' || c === '}') && this.peek() === '+') {
      this.i++; // kwantyfikator zaborczy → zwykły
    }
    if ((c === '+' || c === '*') && this.peek() === '{') {
      // Java dopuszcza „\\d+{1,4}” = (\\d+){1,4}; przy dolnej granicy ≥ 1 to to samo co „\\d+”
      const end = this.src.indexOf('}', this.i);
      if (end !== -1) this.i = end + 1;
    }
    return c;
  }

  /** Tłumaczy resztę wzorca do końca bieżącej grupy (bez konsumowania zamykającego nawiasu). */
  private untilGroupEnd(): string {
    let out = '';
    let depth = 0;
    while (this.i < this.src.length) {
      const c = this.peek();
      if (c === '(') depth++;
      if (c === ')') {
        if (depth === 0) break;
        depth--;
      }
      out += this.atom();
    }
    return out;
  }

  private propName(): string {
    // po \p lub \P: {Nazwa} albo pojedyncza litera
    if (this.peek() === '{') {
      const end = this.src.indexOf('}', this.i);
      const name = this.src.slice(this.i + 1, end);
      this.i = end + 1;
      return name;
    }
    const name = this.peek();
    this.i++;
    return name;
  }

  private escape(inClass: boolean): string {
    this.i++; // backslash
    const c = this.peek();
    this.i++;
    if (c === 'p' || c === 'P') {
      const name = this.propName();
      const neg = c === 'P';
      if (POSIX[name]) {
        if (inClass) {
          if (neg) throw new Error(`\\P{${name}} w klasie`);
          return POSIX[name];
        }
        return `[${neg ? '^' : ''}${POSIX[name]}]`;
      }
      return `\\${c}{${PROP_ALIASES[name] ?? name}}`;
    }
    if (c === 'Q') {
      const end = this.src.indexOf('\\E', this.i);
      const lit = end === -1 ? this.src.slice(this.i) : this.src.slice(this.i, end);
      this.i = end === -1 ? this.src.length : end + 2;
      return lit.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
    }
    if (c === 'h') return inClass ? ' \\t\\xA0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000' : '[ \\t\\xA0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000]';
    if (!inClass) {
      if (c === 'b') return this.unicodeBoundary ? WORD_BOUNDARY : '\\b';
      if (c === 'B') return this.unicodeBoundary ? NOT_WORD_BOUNDARY : '\\B';
      if (c === 'A') return '^';
      if (c === 'Z' || c === 'z') return '$';
    }
    if (c === 'x' && this.peek() === '{') {
      const end = this.src.indexOf('}', this.i);
      const hex = this.src.slice(this.i + 1, end);
      this.i = end + 1;
      return `\\u{${hex}}`;
    }
    if (/[a-zA-Z0-9]/.test(c)) return '\\' + c;
    if (SYNTAX.has(c)) return '\\' + c;
    if (c === '-') return inClass ? '\\-' : '-';
    return c; // zbędne cytowanie (np. \" \, \: \ ) — w trybie Unicode JS byłoby błędem składni
  }

  /** Klasa znaków z obsługą zagnieżdżeń i przecięć (&&). Zwraca fragment wzorca JS. */
  private charClass(): string {
    this.i++; // [
    let neg = false;
    if (this.peek() === '^') {
      neg = true;
      this.i++;
    }
    let items = '';
    const unions: string[] = []; // zagnieżdżone klasy zanegowane lub złożone — dołączane alternatywą
    const intersections: string[] = [];
    let first = true;
    while (this.i < this.src.length) {
      const c = this.peek();
      if (c === ']' && !first) break;
      first = false;
      if (c === '&' && this.peek(1) === '&') {
        this.i += 2;
        // prawa strona przecięcia: reszta klasy (zwykle [^…] albo […])
        const right = this.peek() === '[' ? this.charClass() : `[${this.restOfClass()}]`;
        intersections.push(right);
        continue;
      }
      if (c === '[') {
        const nested = this.charClass();
        const simple = /^\[(?!\^)((?:\\.|[^\]\\])*)\]$/.exec(nested);
        if (simple) items += simple[1];
        else unions.push(nested);
        continue;
      }
      if (c === '\\') {
        items += this.escape(true);
        continue;
      }
      this.i++;
      // w trybie Unicode JS te znaki w klasie trzeba cytować tylko wyjątkowo; '[' i '/' dla pewności
      items += c === '[' || c === '/' ? '\\' + c : c;
    }
    this.i++; // ]
    let base: string;
    if (unions.length === 0) base = `[${items}]`;
    else base = `(?:${[items ? `[${items}]` : '', ...unions].filter(Boolean).join('|')})`;
    for (const r of intersections) base = `(?:(?=${r})${base})`;
    if (!neg) return base;
    if (unions.length === 0 && intersections.length === 0) return `[^${items}]`;
    return `(?:(?!${base})[\\s\\S])`;
  }

  private restOfClass(): string {
    let items = '';
    while (this.i < this.src.length && this.peek() !== ']') {
      if (this.peek() === '\\') items += this.escape(true);
      else {
        items += this.peek();
        this.i++;
      }
    }
    return items;
  }
}

const cache = new Map<string, RegExp>();
export const regexStats = { compiled: 0, fallbackNoUnicode: 0, failed: [] as { src: string; err: string }[] };

/**
 * Kompiluje wyrażenie Javy do RegExp o semantyce pełnego dopasowania.
 * @param ci dopasowanie bez rozróżniania wielkości liter (CASE_INSENSITIVE | UNICODE_CASE)
 * @param text true dla wzorców nad tekstem/lematem (wtedy \b rozumie polskie litery); false dla tagów (ASCII)
 */
export function javaRegex(src: string, ci: boolean, text = true): RegExp {
  const key = (ci ? 'i' : 'c') + (text ? 't' : 'p') + src;
  const hit = cache.get(key);
  if (hit) return hit;
  let re: RegExp;
  try {
    const t = new Translator(src, text);
    const body = t.run();
    re = new RegExp(`^(?:${body})$`, 'u' + (ci || t.ci ? 'i' : ''));
    regexStats.compiled++;
  } catch (e1) {
    try {
      // drugi rzut: bez trybu Unicode (łagodniejsza składnia), bez rozpisanego \b
      const t = new Translator(src, false);
      const body = t.run();
      re = new RegExp(`^(?:${body})$`, ci || t.ci ? 'i' : '');
      regexStats.fallbackNoUnicode++;
    } catch (e2) {
      regexStats.failed.push({ src, err: String((e1 as Error).message) });
      throw new Error(`regex: ${src} → ${(e1 as Error).message}`);
    }
  }
  cache.set(key, re);
  return re;
}

const findCache = new Map<string, RegExp>();
/** Wyrażenie do wyszukiwania/zamiany (Matcher.replaceAll) — bez kotwic, z flagą g. */
export function javaRegexFind(src: string): RegExp {
  let re = findCache.get(src);
  if (!re) {
    const t = new Translator(src, true);
    const body = t.run();
    re = new RegExp(body, 'gu' + (t.ci ? 'i' : ''));
    findCache.set(src, re);
  }
  re.lastIndex = 0;
  return re;
}

/** String.replaceAll Javy: w zamienniku $1 to grupa, a \\x to znak dosłowny. */
export function javaReplaceAll(input: string, src: string, replacement: string): string {
  const re = javaRegexFind(src);
  return input.replace(re, (...args) => {
    const groups = args.slice(1, -2) as (string | undefined)[];
    let out = '';
    for (let i = 0; i < replacement.length; i++) {
      const c = replacement[i];
      if (c === '\\' && i + 1 < replacement.length) out += replacement[++i];
      else if (c === '$' && /[0-9]/.test(replacement[i + 1] ?? '')) out += groups[Number(replacement[++i]) - 1] ?? (replacement[i] === '0' ? args[0] : '');
      else out += c;
    }
    return out;
  });
}
