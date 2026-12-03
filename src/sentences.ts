// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Podział tekstu na zdania jak JLanguageTool#sentenceTokenize dla pl-PL w LanguageToolu 6.8: reguły SRX
 * z segment.srx (skompilowane do JSON-a przez tools/compile-srx.ts) i algorytm biblioteki segment 2.0.3.
 * Bez API Node — do użycia także w workerze przeglądarki.
 *
 * Pochodzenie (port, nie kopia 1:1):
 *  - org.languagetool.tokenizers.SRXSentenceTokenizer i SrxTools (LanguageTool 6.8):
 *      Copyright (C) 2009 Daniel Naber (http://www.danielnaber.de) — SRXSentenceTokenizer, autorzy Marcin Miłkowski, Jarek Lipski
 *      Copyright (C) 2014 Daniel Naber (http://www.danielnaber.de) — SrxTools
 *      Licencja: GNU Lesser General Public License, wersja 2.1 lub (do wyboru) dowolna późniejsza.
 *  - net.loomchild.segment.srx.SrxTextIterator, RuleMatcher, RuleManager, SrxDocument (segment 2.0.3,
 *    https://github.com/loomchild/segment, tag 2.0.3). Licencja z pliku LICENSE.txt repozytorium:
 *
 *      The MIT License (MIT)
 *
 *      Copyright (c) 2006-2015 Jarek Lipski
 *
 *      Permission is hereby granted, free of charge, to any person obtaining a copy
 *      of this software and associated documentation files (the "Software"), to deal
 *      in the Software without restriction, including without limitation the rights
 *      to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *      copies of the Software, and to permit persons to whom the Software is
 *      furnished to do so, subject to the following conditions:
 *
 *      The above copyright notice and this permission notice shall be included in
 *      all copies or substantial portions of the Software.
 *
 *      THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 *      IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 *      FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 *      AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 *      LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 *      OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 *      THE SOFTWARE.
 *
 *  - Dane (build/segment-pl.json) pochodzą z org/languagetool/resource/segment.srx z languagetool-core 6.8 (LGPL 2.1+).
 * Translated to TypeScript and modified, 2026-12-02.
 *
 * Algorytm (SrxTextIterator.next): każda reguła podziału ma własny „matcher” szukający kolejnych miejsc, gdzie
 * wzorzec „przed” kończy się, a wzorzec „po” zaczyna. Wybieramy najbliższe takie miejsce (przy remisie — regułę
 * wcześniejszą w pliku); jeśli w tym miejscu pasuje któraś z reguł wyjątków (break="no") stojących w pliku przed tą
 * regułą podziału, miejsca nie ma. Zdania to kolejne kawałki tekstu, więc ich złączenie daje zawsze tekst wejściowy
 * (odstępy po kropce zostają przy zdaniu poprzednim, a pusty tekst daje pustą listę).
 *
 * Szczegóły java.util.regex, które tu odtwarzamy:
 *  - wzorzec „przed” szuka się Matcher.find() — kolejne wyszukiwanie zaczyna się w końcu poprzedniego dopasowania
 *    (po pustym dopasowaniu o jeden znak dalej); po podziale matcher dostaje region [koniec, długość) z granicami
 *    nieprzezroczystymi: ^ pasuje na początku regionu, a \b i lookbehind nie widzą tekstu przed nim (tu: wycinek tekstu,
 *    tylko dla wzorców, które w ogóle patrzą wstecz — flagi lb/la w JSON-ie);
 *  - wzorzec „po” to lookingAt() na regionie [koniec „przed”, długość), także z granicami nieprzezroczystymi;
 *  - wzorzec wyjątków to lookingAt() z granicami przezroczystymi (lookbehind widzi cały tekst, ^ w lookbehind = początek tekstu);
 *  - lookbehind w JDK 17 (Pattern.Behind) próbuje początków dopasowania od i-rmin do i-rmax w jednostkach UTF-16,
 *    a rmax liczy znak spoza BMP jako 1 — dopasowanie z takim znakiem (np. „𝐀. ”) może się więc nie zmieścić i Java
 *    go nie znajdzie. Odtwarzamy to dla reguł oznaczonych w JSON-ie polem s = [rmin, rmax], tylko gdy w zasięgu
 *    lookbehindu jest znak spoza BMP (poza tym lookbehind JS daje ten sam wynik).
 *
 * Wersje: LT 6.8 (segment 2.0.3) kompiluje wzorce SRX bez flag, LT 6.9-SNAPSHOT (segment 2.0.4, który dodał tylko
 * parametr defaultPatternFlags — algorytm podziału jest ten sam) z Pattern.UNICODE_CHARACTER_CLASS. Różnica jest
 * wyłącznie w znaczeniu wyrażeń, więc uwzględnia ją kompilator (tools/compile-srx.ts --unicode-classes, pole
 * defaultPatternFlags w JSON-ie); tutaj dochodzą tylko inne znaczniki granic słowa (\y \Y \i).
 */

interface BreakRuleJson { b: string; a: string; lb?: 1; la?: 1; l?: number }
interface ExceptionRuleJson { x: string; s?: [number, number]; xb?: string; xa?: string; l?: number }
type RuleJson = BreakRuleJson | ExceptionRuleJson;
interface CompiledSrx {
  format: string;
  defaultCode: string;
  codes: Record<string, string[]>;
  languageRules: Record<string, RuleJson[]>;
}

// \b Javy (JDK 17, Pattern.Bound): znak słowa to litera lub cyfra dziesiętna Unicode (Character.isLetterOrDigit)
// albo „_”; znak łączący Mn liczy się jako znak słowa, jeśli przed nim (po ciągu znaków Mn) stoi litera lub cyfra.
// W JSON-ie granice są zapisane znacznikami, które w JS z flagą u byłyby błędem składni: \j = \b, \J = \B,
// \l = \b przed znakiem, który na pewno jest znakiem słowa (wystarczy sprawdzić, że przed nim nie ma znaku słowa).
// Rozwijamy je w jednej z dwóch wersji — prostej dla tekstów bez znaków Mn (wtedy obie wersje są równoważne)
// i pełnej dla pozostałych (budowanej dopiero, gdy potrzebna).
// Wzorce skompilowane z UNICODE_CHARACTER_CLASS (LT 6.9) mają znaczniki \y = \b, \Y = \B, \i = „\l”: tam znak słowa
// to CharPredicates.WORD (Alphabetic, znaki łączące Mn/Mc/Me, cyfry Nd, łączniki Pc, U+200C, U+200D) — bez osobnego
// traktowania znaków łączących, więc obie wersje rozwinięcia są jednakowe.
const W = '[\\p{L}\\p{Nd}_]';
const BOUNDARY_PLAIN: Record<string, string> = {
  j: `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`,
  J: `(?:(?<=${W})(?=${W})|(?<!${W})(?!${W}))`,
  l: `(?<!${W})`,
};
const WU = '[\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\u{200C}\\u{200D}]';
const BOUNDARY_UNICODE = {
  y: `(?:(?<=${WU})(?!${WU})|(?<!${WU})(?=${WU}))`,
  Y: `(?:(?<=${WU})(?=${WU})|(?<!${WU})(?!${WU}))`,
  i: `(?<!${WU})`,
};
BOUNDARY_PLAIN.y = BOUNDARY_UNICODE.y;
BOUNDARY_PLAIN.Y = BOUNDARY_UNICODE.Y;
BOUNDARY_PLAIN.i = BOUNDARY_UNICODE.i;
const LW = `${W}|[\\p{L}\\p{Nd}]\\p{Mn}+`; // znak słowa tuż przed pozycją (lookbehind)
const RW = `${W}|\\p{Mn}(?<=[\\p{L}\\p{Nd}]\\p{Mn}+)`; // znak słowa tuż za pozycją (lookahead)
const BOUNDARY_MARKS: Record<string, string> = {
  j: `(?:(?<=${LW})(?!${RW})|(?<!${LW})(?=${RW}))`,
  J: `(?:(?<=${LW})(?=${RW})|(?<!${LW})(?!${RW}))`,
  l: `(?<!${LW})`,
  ...BOUNDARY_UNICODE,
};
/** Czy wyrażenie zawiera znaczniki \j, \J, \l (granice zależne od znaków łączących). */
function hasMarkSensitiveBoundary(src: string): boolean {
  for (let i = 0; i < src.length; i++) if (src[i] === '\\' && 'jJl'.includes(src[++i])) return true;
  return false;
}
const HAS_MARK = /\p{Mn}/u;
const HAS_SURROGATE = /[\uD800-\uDFFF]/;

/** Zamienia znaczniki \j, \J, \l, \y, \Y, \i (poza parami „\\”) na wyrażenia granicy słowa Javy. */
function expandBoundaries(src: string, marks: boolean): string {
  const rep = marks ? BOUNDARY_MARKS : BOUNDARY_PLAIN;
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c !== '\\') { out += c; continue; }
    const n = src[++i];
    out += rep[n] ?? c + n;
  }
  return out;
}

/** Reguła wyjątku (break="no"); wyrażenia pojedynczej reguły kompilujemy dopiero, gdy są potrzebne. */
interface ExceptionRule {
  /** (?:(?<=przed)(?=po)) — tak, jak RuleManager wstawia regułę do sumy wyjątków; raw — ze znacznikami granic */
  raw: string;
  x: string;
  /** rmin/rmax lookbehindu (tylko reguły, których „przed” może objąć znak spoza BMP) i ich części osobno */
  s?: [number, number];
  xb?: string;
  xa?: string;
  re?: RegExp;
  reBefore?: RegExp;
  reAfter?: RegExp | null;
}
/** Odcinek sumy wyjątków: reguły wyjątków między dwiema kolejnymi regułami podziału. */
interface ExceptionSegment {
  /** suma reguł odcinka z flagą y (lookingAt w miejscu podziału) */
  re: RegExp;
  /** reguły z polem s (lookbehind wrażliwy na znaki spoza BMP) — sprawdzane osobno, gdy tekst ma takie znaki */
  sensitive: ExceptionRule[];
  /** suma pozostałych reguł odcinka (źródło; RegExp budowany przy pierwszej potrzebie, null — brak takich reguł) */
  restSrc: string;
  rest?: RegExp | null;
}

/** Reguła podziału gotowa do użycia. */
interface BreakRule {
  /** wzorzec „przed” z flagą g (Matcher.find); null — pusty wzorzec (pasuje w każdym miejscu) */
  before: RegExp | null;
  /** wzorzec „po” z flagą y (Matcher.lookingAt); null — pusty */
  after: RegExp | null;
  /** dla pustego „przed”: wzorzec „po” z flagą g — najbliższe miejsce, w którym „po” pasuje */
  afterSearch: RegExp | null;
  /** „przed” / „po” zależą od tekstu przed początkiem regionu (^, \b, lookbehind) */
  beforeLeft: boolean;
  afterLeft: boolean;
  /**
   * Reguły wyjątków stojące w pliku przed tą regułą (RuleManager.getExceptionPattern), jako kolejne odcinki
   * (sumy reguł między dwiema regułami podziału), każdy z flagą y; wyjątek zachodzi, gdy pasuje którykolwiek.
   * Odcinki są wspólne dla wszystkich reguł podziału — w Javie każda reguła ma własną, coraz dłuższą sumę.
   */
  exceptions: ExceptionSegment[];
}

/** Odpowiednik net.loomchild.segment.srx.RuleMatcher razem ze stanem java.util.regex.Matcher wzorca „przed”. */
class RuleMatcher {
  readonly rule: BreakRule;
  readonly text: string;
  /** początek regionu wzorca „przed” (Matcher.region) */
  private from = 0;
  /** tekst przeszukiwany wzorcem „przed” i jego przesunięcie względem całego tekstu */
  private view: string;
  private off = 0;
  /** Matcher.first / Matcher.last — początek i koniec ostatniego dopasowania „przed” (-1 = brak) */
  start = -1;
  private last = 0;
  /** miejsce podziału = koniec dopasowania „przed” = początek dopasowania „po” */
  brk = -1;
  found = false;

  constructor(rule: BreakRule, text: string) {
    this.rule = rule;
    this.text = text;
    this.view = text;
  }

  /** RuleMatcher.find(): kolejne „przed”, aż za nim pasuje „po”. */
  find(): boolean {
    this.found = false;
    while (!this.found && this.findBefore()) this.found = this.afterMatches(this.last);
    if (this.found) this.brk = this.last;
    return this.found;
  }

  /** RuleMatcher.find(int): region [start, długość) i szukanie od jego początku. */
  findFrom(start: number): boolean {
    this.from = start;
    this.start = -1;
    this.last = 0;
    if (this.rule.beforeLeft && start > 0) {
      this.view = this.text.slice(start);
      this.off = start;
    } else {
      this.view = this.text;
      this.off = 0;
    }
    return this.find();
  }

  /** Matcher.find() wzorca „przed”. */
  private findBefore(): boolean {
    const len = this.text.length;
    let next = this.last;
    if (next === this.start) next++; // po pustym dopasowaniu o jeden znak dalej
    if (next < this.from) next = this.from;
    if (next > len) return false;
    const r = this.rule;
    if (r.before === null) {
      // pusty wzorzec pasuje w każdym miejscu; zamiast próbować „po” znak po znaku, szukamy go od razu
      if (r.afterSearch !== null) {
        r.afterSearch.lastIndex = next;
        const m = r.afterSearch.exec(this.text);
        if (m === null) return false;
        next = m.index;
      }
      this.start = this.last = next;
      return true;
    }
    const re = r.before;
    re.lastIndex = next - this.off;
    let m = re.exec(this.view);
    // RegExp z flagą u nie zaczyna w środku pary zastępczej (cofa się do jej początku); Java zacząłaby od drugiej połówki.
    // Bez tej osłony puste dopasowanie mogłoby się powtarzać w nieskończoność.
    while (m !== null && m.index + this.off < next) {
      re.lastIndex = next - this.off + 1;
      m = re.exec(this.view);
    }
    if (m === null) {
      this.start = -1;
      return false;
    }
    this.start = m.index + this.off;
    this.last = this.start + m[0].length;
    return true;
  }

  /** afterMatcher.region(p, długość).lookingAt() */
  private afterMatches(p: number): boolean {
    const a = this.rule.after;
    if (a === null) return true;
    if (this.rule.afterLeft) {
      a.lastIndex = 0;
      return a.test(this.text.slice(p));
    }
    a.lastIndex = p;
    return a.test(this.text);
  }
}

export interface SentenceSplitterOptions {
  /** true — pojedynczy znak nowego wiersza kończy akapit (SentenceTokenizer.setSingleLineBreaksMarksParagraph); domyślnie false, jak w LT */
  singleLineBreaksMarksParagraph?: boolean;
  /** kod reguł SRX wprost (np. "pl_two"); ma pierwszeństwo przed singleLineBreaksMarksParagraph */
  code?: string;
  /** do testów: zawsze pełna wersja \b (ze znakami łączącymi), także dla tekstów bez nich */
  alwaysMarkAware?: boolean;
}

/** Dzielnik zdań: SRXSentenceTokenizer + SrxTextIterator. Jedna instancja może dzielić dowolnie wiele tekstów (nie współbieżnie). */
export class SentenceSplitter {
  /** reguły wybranego kodu w kolejności z pliku (po kaskadzie zestawów) */
  private readonly ruleList: RuleJson[] = [];
  private plain: BreakRule[] | null = null;
  private marks: BreakRule[] | null = null;
  private readonly alwaysMarkAware: boolean;
  private readonly markSensitive: boolean;
  readonly code: string;

  constructor(compiledSrx: unknown, options: SentenceSplitterOptions = {}) {
    const srx = compiledSrx as CompiledSrx;
    if (srx === null || typeof srx !== 'object' || srx.format !== 'splot-srx/1') throw new Error('SentenceSplitter: nieznany format reguł (oczekiwano splot-srx/1 z tools/compile-srx.ts)');
    const lang = srx.defaultCode.replace(/_(one|two)$/, '');
    this.code = options.code ?? `${lang}_${options.singleLineBreaksMarksParagraph ? 'one' : 'two'}`;
    this.alwaysMarkAware = options.alwaysMarkAware === true;
    const names = srx.codes[this.code];
    if (!names) throw new Error(`SentenceSplitter: brak reguł dla kodu ${this.code}`);
    for (const name of names) this.ruleList.push(...srx.languageRules[name]);
    // wersja ze znakami łączącymi ma sens tylko dla znaczników \j \J \l (wzorce bez UNICODE_CHARACTER_CLASS)
    this.markSensitive = this.ruleList.some((r) => ('x' in r ? hasMarkSensitiveBoundary(r.x) : hasMarkSensitiveBoundary(r.b) || hasMarkSensitiveBoundary(r.a)));
    this.plain = this.build(false);
  }

  /** RuleManager: reguły podziału, każda z wyjątkami stojącymi przed nią. */
  private build(marks: boolean): BreakRule[] {
    const rules: BreakRule[] = [];
    const segments: ExceptionSegment[] = [];
    let pending: ExceptionRule[] = [];
    for (const r of this.ruleList) {
      if ('x' in r) {
        const e: ExceptionRule = { raw: r.x, x: expandBoundaries(r.x, marks) };
        if (r.s) {
          e.s = r.s;
          e.xb = expandBoundaries(r.xb!, marks);
          e.xa = expandBoundaries(r.xa!, marks);
        }
        pending.push(e);
        continue;
      }
      if (pending.length) {
        const src = expandBoundaries(mergeAbbreviations(pending.map((e) => e.raw)), marks);
        const plain = pending.filter((e) => !e.s).map((e) => e.raw);
        segments.push({
          re: new RegExp(src, 'yu'),
          sensitive: pending.filter((e) => e.s),
          restSrc: plain.length ? expandBoundaries(mergeAbbreviations(plain), marks) : '',
        });
        pending = [];
      }
      const b = expandBoundaries(r.b, marks);
      const a = expandBoundaries(r.a, marks);
      rules.push({
        before: b ? new RegExp(b, 'gu') : null,
        after: a ? new RegExp(a, 'yu') : null,
        afterSearch: b || r.la ? null : new RegExp(a || '(?:)', 'gu'),
        beforeLeft: r.lb === 1,
        afterLeft: r.la === 1,
        exceptions: segments.slice(),
      });
    }
    return rules;
  }

  /** Dzieli tekst na zdania; złączenie wyniku jest zawsze równe tekstowi (pusty tekst → pusta lista). */
  split(text: string): string[] {
    const out: string[] = [];
    const len = text.length;
    const rules = this.alwaysMarkAware || (this.markSensitive && HAS_MARK.test(text)) ? (this.marks ??= this.build(true)) : this.plain!;
    const astral = HAS_SURROGATE.test(text);
    let list: RuleMatcher[] = [];
    for (const rule of rules) {
      const m = new RuleMatcher(rule, text);
      if (m.find()) list.push(m);
    }
    let start = 0;
    let end = 0;
    while (start < len) {
      let found = false;
      while (!found) {
        let min: RuleMatcher | null = null;
        for (const m of list) if (min === null || m.brk < min.brk) min = m;
        if (min === null) {
          found = true;
          end = len;
        } else {
          end = min.brk;
          if (end > start) {
            // SrxTextIterator.isException (zwraca true, gdy wolno dzielić): lookingAt z przezroczystymi granicami
            found = !isException(min.rule.exceptions, text, end, astral);
            if (found) {
              // cutMatchers: matchery, których „przed” zaczęło się przed końcem zdania, szukają od nowa od tego miejsca
              const e = end;
              list = list.filter((m) => !(m.start < e) || m.findFrom(e));
            }
          }
        }
        // moveMatchers: matchery z miejscem podziału nie dalej niż koniec przesuwamy dalej
        const e = end;
        list = list.filter((m) => {
          while (m.brk <= e) if (!m.find()) return false;
          return true;
        });
      }
      out.push(text.slice(start, end));
      start = end;
    }
    return out;
  }
}

// Reguły skrótów „\bskr\.\s” (ok. 200 z 257) mają ten sam kształt: (?:(?<=\lSKRÓT\.[odstępy])PO) — przy
// UNICODE_CHARACTER_CLASS ze znacznikiem \i i inną klasą odstępów. Suma takich lookbehindów to jeden lookbehind
// z alternatywą skrótów (dla tego samego znacznika, klasy na końcu i części „po”) — ten sam wynik, a V8 kompiluje
// go wielokrotnie szybciej.
const ABBREVIATION = /^\(\?:\(\?<=\\([li])(.+?)(\\\.\[[^\[\]\\]*(?:\\.[^\[\]\\]*)*\])\)((?:\(\?=.*\))?)\)$/s;
/** Czy fragment jest samodzielnym ciągiem: nawiasy zrównoważone, klasy zamknięte, bez „|” na najwyższym poziomie. */
function selfContained(src: string): boolean {
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      if (++i >= src.length) return false;
      continue;
    }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
    else if (c === '|' && depth === 0) return false;
  }
  return depth === 0 && !inClass;
}
function mergeAbbreviations(fragments: string[]): string {
  const groups = new Map<string, string[]>(); // znacznik + klasa na końcu + część „po” → skróty
  const rest: string[] = [];
  for (const f of fragments) {
    const m = ABBREVIATION.exec(f);
    if (m === null || !selfContained(m[2])) { rest.push(f); continue; }
    const key = `${m[1]}\u0000${m[3]}\u0000${m[4]}`;
    const g = groups.get(key);
    if (g) g.push(m[2]);
    else groups.set(key, [m[2]]);
  }
  const merged = [...groups].map(([key, abbrs]) => {
    const [tok, suffix, after] = key.split('\u0000');
    return `(?:(?<=\\${tok}(?:${abbrs.join('|')})${suffix})${after})`;
  });
  return [...merged, ...rest].join('|');
}

/** Czy w miejscu i pasuje któraś reguła wyjątku (suma RuleManager.getExceptionPattern, lookingAt). */
function isException(segments: ExceptionSegment[], text: string, i: number, astral: boolean): boolean {
  for (const seg of segments) {
    seg.re.lastIndex = i;
    if (!seg.re.test(text)) continue;
    // lookbehind JS przyjmuje wszystko, co Java, i ewentualnie więcej — rozbieramy sumę tylko przy znakach spoza BMP
    if (!astral || seg.sensitive.length === 0) return true;
    if (seg.rest === undefined) seg.rest = seg.restSrc ? new RegExp(seg.restSrc, 'yu') : null;
    if (seg.rest !== null) {
      seg.rest.lastIndex = i;
      if (seg.rest.test(text)) return true;
    }
    for (const r of seg.sensitive) if (exceptionRuleMatches(r, text, i)) return true;
  }
  return false;
}

function exceptionRuleMatches(r: ExceptionRule, text: string, i: number): boolean {
  if (r.s !== undefined && surrogateIn(text, i - r.s[1], i)) return javaBehindMatches(r, text, i);
  r.re ??= new RegExp(r.x, 'yu');
  r.re.lastIndex = i;
  return r.re.test(text);
}

function surrogateIn(text: string, from: number, to: number): boolean {
  for (let k = Math.max(0, from); k < to; k++) {
    const c = text.charCodeAt(k);
    if (c >= 0xd800 && c <= 0xdfff) return true;
  }
  return false;
}

/**
 * Pattern.Behind z JDK 17: początki j od i-rmin w dół do max(0, i-rmax) (jednostki UTF-16), wzorzec „przed” musi
 * skończyć się dokładnie w i (tu: dopasowanie zakotwiczone na końcu tekstu uciętego w i — tools/compile-srx.ts
 * sprawdza, że te wzorce nie zaglądają za swój koniec). Początku w środku pary zastępczej JS nie wyrazi; dla reguł
 * pl to bez znaczenia: każdy z tych wzorców zaczyna się od \b, odstępu, nawiasu, znaku interpunkcyjnego albo litery,
 * a żadne z nich nie pasuje w Javie do samotnej drugiej połówki pary.
 */
function javaBehindMatches(r: ExceptionRule, text: string, i: number): boolean {
  const [rmin, rmax] = r.s!;
  if (r.reAfter === undefined) r.reAfter = r.xa ? new RegExp(r.xa, 'yu') : null;
  if (r.reAfter !== null) {
    r.reAfter.lastIndex = i;
    if (!r.reAfter.test(text)) return false;
  }
  r.reBefore ??= new RegExp(`(?:${r.xb})$`, 'yu');
  const head = text.slice(0, i);
  for (let j = i - rmin; j >= Math.max(0, i - rmax); j--) {
    const c = text.charCodeAt(j);
    if (j > 0 && c >= 0xdc00 && c <= 0xdfff && (text.charCodeAt(j - 1) & 0xfc00) === 0xd800) continue;
    r.reBefore.lastIndex = j;
    if (r.reBefore.test(head)) return true;
  }
  return false;
}

const cache = new WeakMap<object, SentenceSplitter>();
/** Wygoda: dzieli tekst regułami domyślnymi (pl_two), z dzielnikiem zapamiętanym dla danego obiektu reguł. */
export function splitSentences(text: string, compiledSrx: unknown): string[] {
  let s = cache.get(compiledSrx as object);
  if (!s) {
    s = new SentenceSplitter(compiledSrx);
    cache.set(compiledSrx as object, s);
  }
  return s.split(text);
}
