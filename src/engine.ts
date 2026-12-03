// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Silnik dopasowania reguł — wierny port algorytmu LanguageToola 6.8:
 *   PatternToken.isMatched, AbstractPatternRulePerformer (doMatch/matchFrom/testAllReadings),
 *   Unifier, PatternRuleMatcher.createRuleMatch, RuleWithMaxFilter i antywzorce.
 * Algorytm LT jest zachłanny (bez nawrotów) i ma kilka osobliwości; przenoszę je 1:1,
 * bo celem jest zgodność z oryginałem, a nie „ładniejszy” matcher.
 *
 * Zmiana 2026-12-02: matchOnce/matchRule przyjmują opcjonalny `create` (odpowiednik createRuleMatch z komunikatem
 * i podpowiedziami, src/messages.ts), wywoływany dla każdego surowego trafienia przed RuleWithMaxFilter; bez niego
 * działanie bez zmian. GrammarRule ma pole `src` (dane komunikatu z grammar.json).
 */
import { javaRegex, javaReplaceAll } from './regex.ts';

// ───────────────────────── model zdania ─────────────────────────

export interface SReading {
  lemma: string | null;
  pos: string | null;
  /** Tekst tokenu dla tego odczytania (zwykle = tekst tokenu; akcja add może podać inny). */
  token: string;
}

export interface SToken {
  text: string;
  start: number;
  /** Czy przed tokenem był biały znak. */
  ws: boolean;
  readings: SReading[];
  immunized: boolean;
  ignoredBySpeller?: boolean;
  // pochodne (jak w AnalyzedTokenReadings)
  noTag: boolean;
  sameLemmas: boolean;
  sentStart: boolean;
}

export const SENT_START = 'SENT_START';
export const SENT_END = 'SENT_END';
export const PARA_END = 'PARA_END';

export function finishToken(t: Omit<SToken, 'noTag' | 'sameLemmas' | 'sentStart'> & Partial<SToken>): SToken {
  let noTag = true;
  for (const r of t.readings) {
    if (r.pos === PARA_END || r.pos === SENT_END) continue;
    if (r.pos !== null) {
      noTag = false;
      break;
    }
  }
  const first = t.readings.length ? t.readings[0].lemma : null;
  let same = true;
  for (const r of t.readings) if (r.lemma !== first) same = false;
  const tok = t as SToken;
  tok.noTag = noTag;
  tok.sameLemmas = same;
  tok.sentStart = t.readings.some((r) => r.pos === SENT_START);
  return tok;
}

// ───────────────────────── skompilowany token wzorca ─────────────────────────

export interface TokSpec {
  text: string;
  regexp?: boolean;
  inflected?: boolean;
  negate?: boolean;
  cs?: boolean;
  pos?: string;
  posRegexp?: boolean;
  posNegate?: boolean;
  skip?: number;
  min?: number;
  max?: number;
  spaceBefore?: boolean;
  chunk?: boolean;
  ref?: Record<string, string>;
  exceptions?: (TokSpec & { scope: 'current' | 'next' | 'previous' })[];
  and?: TokSpec[];
  or?: TokSpec[];
  marker?: boolean;
  unify?: Record<string, string[]>;
  uniNeutral?: boolean;
  uniLast?: boolean;
  uniNegated?: boolean;
}

export interface CTok {
  testString: boolean;
  textRe: RegExp | null;
  textLit: string;
  textLitLower: string;
  cs: boolean;
  inflected: boolean;
  negate: boolean;
  hasPos: boolean;
  posTag: string | null;
  posRe: RegExp | null;
  posNegate: boolean;
  posUnknown: boolean;
  testWs: boolean;
  wsBefore: boolean;
  scopeNext: boolean;
  excCN: CTok[];
  excPrev: CTok[];
  and: CTok[];
  skip: number;
  minOcc: number;
  maxOcc: number;
  insideMarker: boolean;
  unify: Record<string, string[]> | null;
  uniNeutral: boolean;
  uniLast: boolean;
  uniNegated: boolean;
  chunk: boolean;
  sentStart: boolean;
  /** Token-odwołanie (<match no="N"/> w tokenie): tekst wzorca powstaje z dopasowanego już tokenu. */
  ref: { no: number; regexMatch: string | null; regexReplace: string | null } | null;
  spec: TokSpec | null;
  /** Dla tokenu rozwiązanego z odwołania: token bazowy (klucz w mapach unifikacji). */
  base: CTok | null;
}

export class UnsupportedRule extends Error {}

export function compileTok(s: TokSpec, resolvedText?: string): CTok {
  let ref: CTok['ref'] = null;
  if (s.ref && resolvedText === undefined) {
    const r = s.ref;
    if (r.setpos || r.postag || r.postag_replace || r.case_conversion || r.include_skipped || r.text) {
      throw new UnsupportedRule('token-odwołanie z setpos/postag');
    }
    ref = { no: Number(r.no), regexMatch: r.regexp_match ?? null, regexReplace: r.regexp_replace ?? null };
  }
  // token z odwołaniem kompilujemy „na sucho” z pustym tekstem; właściwy tekst powstaje przy dopasowaniu
  const text = resolvedText !== undefined ? resolvedText : ref ? '' : (s.text ?? '');
  const cs = !!s.cs;
  const hasPos = s.pos !== undefined && s.pos !== null;
  const posRe = hasPos && s.posRegexp ? javaRegex(s.pos!, false, false) : null;
  const ct: CTok = {
    testString: text !== '',
    textRe: s.regexp && text !== '' ? javaRegex(text, !cs, true) : null,
    textLit: text,
    textLitLower: text.toLowerCase(),
    cs,
    inflected: !!s.inflected,
    negate: !!s.negate,
    hasPos,
    posTag: hasPos ? s.pos! : null,
    posRe,
    posNegate: hasPos && !!s.posNegate,
    posUnknown: hasPos ? (posRe ? posRe.test('UNKNOWN') : s.pos === 'UNKNOWN') : false,
    testWs: s.spaceBefore !== undefined,
    wsBefore: !!s.spaceBefore,
    scopeNext: false,
    excCN: [],
    excPrev: [],
    and: (s.and ?? []).map((x) => compileTok(x)),
    skip: s.skip ?? 0,
    minOcc: s.min === 0 ? 0 : 1,
    maxOcc: s.max ?? 1,
    insideMarker: !!s.marker,
    unify: s.unify ?? null,
    uniNeutral: !!s.uniNeutral,
    uniLast: !!s.uniLast,
    uniNegated: !!s.uniNegated,
    chunk: !!s.chunk,
    sentStart: hasPos && s.pos === SENT_START && !s.posNegate,
    ref,
    spec: ref ? s : null,
    base: null,
  };
  for (const e of s.exceptions ?? []) {
    const ce = compileTok(e);
    ce.scopeNext = e.scope === 'next';
    if (e.scope === 'previous') ct.excPrev.push(ce);
    else ct.excCN.push(ce);
  }
  return ct;
}

/** Rozwija listę tokenów XML do listy pozycji wzorca (min > 1 powiela ten sam token, jak w LT). */
export function compilePattern(specs: TokSpec[]): CTok[] {
  const out: CTok[] = [];
  for (const s of specs) {
    const ct = compileTok(s);
    const copies = Math.max(1, s.min ?? 1);
    for (let i = 0; i < copies; i++) out.push(ct);
  }
  return out;
}

// Klucz: skompilowany token (nie TokSpec) — `base` musi wskazywać token tego samego wzorca, także gdy dwa wczytania
// reguł korzystają z jednego obiektu grammar.json (inaczej unifikacja szuka danych pod cudzym kluczem). Poprawka 2026-12-02.
const refCache = new WeakMap<CTok, Map<string, CTok>>();
/** PatternTokenMatcher.resolveReference(): podstawia tekst tokenu, na który wskazuje odwołanie. */
export function resolveRef(ct: CTok, firstMatchToken: number, tokens: SToken[]): CTok {
  if (!ct.ref || !ct.spec) return ct;
  const refPos = firstMatchToken + ct.ref.no;
  if (refPos < 0 || refPos >= tokens.length) return ct;
  let val = tokens[refPos].text;
  if (ct.ref.regexMatch !== null && ct.ref.regexReplace !== null) val = javaReplaceAll(val, ct.ref.regexMatch, ct.ref.regexReplace);
  const text = (ct.spec.text ?? '').replace('\\' + ct.ref.no, val);
  let byText = refCache.get(ct);
  if (!byText) refCache.set(ct, (byText = new Map()));
  let out = byText.get(text);
  if (!out) {
    try {
      out = compileTok(ct.spec, text);
    } catch {
      return ct; // podstawiony tekst nie jest poprawnym wyrażeniem — jak brak dopasowania
    }
    out.base = ct;
    byText.set(text, out);
  }
  return out;
}

// ───────────────────────── dopasowanie pojedynczego odczytania ─────────────────────────

function textMatches(ct: CTok, s: string): boolean {
  if (ct.textRe) return ct.textRe.test(s);
  return ct.cs ? s === ct.textLit : s.toLowerCase() === ct.textLitLower;
}

function posMatched(ct: CTok, tok: SToken, r: SReading): boolean {
  if (!ct.hasPos || (ct.posUnknown && tok.noTag)) return true;
  if (r.pos === null) return false;
  return ct.posRe ? ct.posRe.test(r.pos) : ct.posTag === r.pos;
}

export function isMatched(ct: CTok, tok: SToken, r: SReading): boolean {
  if (ct.testWs && ct.wsBefore !== tok.ws) return false;
  const posOk = posMatched(ct, tok, r) !== ct.posNegate;
  if (ct.testString) {
    const test = ct.inflected ? (r.lemma ?? r.token) : r.token;
    return textMatches(ct, test) !== ct.negate && posOk;
  }
  return !ct.negate && posOk;
}

function exceptionMatched(ct: CTok, tok: SToken, r: SReading): boolean {
  for (const e of ct.excCN) if (!e.scopeNext && isMatched(e, tok, r)) return true;
  return false;
}
function exceptionMatchedCompletely(ct: CTok, tok: SToken, r: SReading): boolean {
  if (exceptionMatched(ct, tok, r)) return true;
  for (const a of ct.and) if (exceptionMatched(a, tok, r)) return true;
  return false;
}
function matchedByScopeNextException(ct: CTok, tok: SToken, r: SReading): boolean {
  for (const e of ct.excCN) if (e.scopeNext && isMatched(e, tok, r)) return true;
  return false;
}
function matchedByPreviousException(ct: CTok, prev: SToken): boolean {
  for (const r of prev.readings) for (const e of ct.excPrev) if (!e.scopeNext && isMatched(e, prev, r)) return true;
  return false;
}

// ───────────────────────── unifikator (port Unifier.java) ─────────────────────────

const UNIFY_IGNORE = 'unify-ignore';
type Feats = Record<string, string[]>;
type Equiv = Map<string, Set<string>>;

export interface UnifierConfig {
  /** cecha → lista typów w kolejności definicji */
  features: Map<string, string[]>;
  /** "cecha\0typ" → token równoważności */
  types: Map<string, CTok>;
}

const DUMMY: SToken = finishToken({ text: '', start: 0, ws: false, readings: [], immunized: false });

export class Unifier {
  private equivalencesMatched: Equiv[] = [];
  private tokSequence: SReading[][] = [];
  private tokSequenceEquivalences: Equiv[][] = [];
  private allFeatsIn = false;
  private tokCnt = 0;
  private readingsCounter = 1;
  private featuresFound: boolean[] = [];
  private tmpFeaturesFound: boolean[] = [];
  private equivalencesToBeKept: Equiv = new Map();
  private unificationFeats: Feats | null = null;
  private inUnification = false;
  private uniMatched = false;
  private uniAllMatched = false;
  private readonly cfg: UnifierConfig;

  constructor(cfg: UnifierConfig) {
    this.cfg = cfg;
  }

  private typesOf(feat: string, types: string[] | undefined): string[] {
    return !types || types.length === 0 ? (this.cfg.features.get(feat) ?? []) : types;
  }

  private test(feat: string, type: string, a: SReading): boolean | null {
    const el = this.cfg.types.get(feat + '\0' + type);
    if (!el) return null;
    return isMatched(el, DUMMY, a);
  }

  private isSatisfied(a: SReading, uFeatures: Feats): boolean {
    if (this.allFeatsIn && this.equivalencesMatched.length === 0) return false;
    this.unificationFeats = uFeatures;
    let unified = true;
    if (this.allFeatsIn) {
      unified = this.checkNext(a, uFeatures);
    } else {
      while (this.equivalencesMatched.length <= this.tokCnt) this.equivalencesMatched.push(new Map());
      for (const feat of Object.keys(uFeatures)) {
        for (const typeName of this.typesOf(feat, uFeatures[feat])) {
          const m = this.test(feat, typeName, a);
          if (m === null) return false;
          if (m) {
            const eq = this.equivalencesMatched[this.tokCnt];
            if (!eq.has(feat)) eq.set(feat, new Set());
            eq.get(feat)!.add(typeName);
          }
        }
        unified = this.equivalencesMatched[this.tokCnt].has(feat);
        if (!unified) {
          this.equivalencesMatched.splice(this.tokCnt, 1);
          break;
        }
      }
      if (unified) {
        if (this.tokCnt === 0 || this.tokSequence.length === 0) {
          this.tokSequence.push([a]);
          this.tokSequenceEquivalences.push([this.equivalencesMatched[this.tokCnt]]);
        } else {
          this.tokSequence[0].push(a);
          this.tokSequenceEquivalences[0].push(this.equivalencesMatched[this.tokCnt]);
        }
        this.tokCnt++;
      }
    }
    return unified;
  }

  private checkNext(a: SReading, uFeatures: Feats): boolean {
    let anyFeatUnified = false;
    const tokenFeaturesFound = [...this.tmpFeaturesFound];
    const matchedHere: Equiv = new Map();
    if (this.allFeatsIn) {
      for (let i = 0; i < this.tokCnt; i++) {
        let allFeatsUnified = true;
        for (const feat of Object.keys(uFeatures)) {
          let featUnified = false;
          for (const typeName of this.typesOf(feat, uFeatures[feat])) {
            const set = this.equivalencesMatched[i].get(feat);
            if (set && set.has(typeName)) {
              const matched = this.test(feat, typeName, a) === true;
              featUnified = featUnified || matched;
              if (matched) {
                if (!this.equivalencesToBeKept.has(feat)) this.equivalencesToBeKept.set(feat, new Set());
                this.equivalencesToBeKept.get(feat)!.add(typeName);
                if (!matchedHere.has(feat)) matchedHere.set(feat, new Set());
                matchedHere.get(feat)!.add(typeName);
              }
            }
          }
          allFeatsUnified = allFeatsUnified && featUnified;
        }
        tokenFeaturesFound[i] = tokenFeaturesFound[i] || allFeatsUnified;
        anyFeatUnified = anyFeatUnified || allFeatsUnified;
      }
      if (anyFeatUnified) {
        if (this.tokSequence.length === this.readingsCounter) {
          this.tokSequence.push([a]);
          this.tokSequenceEquivalences.push([matchedHere]);
        } else if (this.readingsCounter < this.tokSequence.length) {
          this.tokSequence[this.readingsCounter].push(a);
          this.tokSequenceEquivalences[this.readingsCounter].push(matchedHere);
        } else {
          anyFeatUnified = false;
        }
        this.tmpFeaturesFound = tokenFeaturesFound;
      }
    }
    return anyFeatUnified;
  }

  private startNextToken(): void {
    this.featuresFound = [...this.tmpFeaturesFound];
    this.readingsCounter++;
    for (let j = 0; j < this.tokSequence.length; j++) {
      for (let i = 0; i < this.tokSequenceEquivalences[j].length; i++) {
        const eq = this.tokSequenceEquivalences[j][i];
        for (const feat of this.cfg.features.keys()) {
          if (feat === UNIFY_IGNORE) continue;
          if (eq.has(feat)) {
            const keep = this.equivalencesToBeKept.get(feat);
            if (keep) {
              const cur = eq.get(feat)!;
              for (const v of [...cur]) if (!keep.has(v)) cur.delete(v);
            } else {
              eq.delete(feat);
            }
          } else {
            eq.delete(feat);
          }
        }
      }
    }
    this.equivalencesToBeKept.clear();
  }

  private startUnify(): void {
    this.allFeatsIn = true;
    for (let i = 0; i < this.tokCnt; i++) this.featuresFound.push(false);
    this.tmpFeaturesFound = [...this.featuresFound];
  }

  private getFinalUnificationValue(uFeatures: Feats): boolean {
    let tokUnified = 0;
    const size = Object.keys(this.unificationFeats ?? {}).length;
    for (let j = 0; j < this.tokSequence.length; j++) {
      let found = false;
      for (let i = 0; i < this.tokSequenceEquivalences[j].length; i++) {
        let featUnified = 0;
        const eq = this.tokSequenceEquivalences[j][i];
        if (eq.has(UNIFY_IGNORE)) {
          if (i === 0) tokUnified++;
          found = true;
          continue;
        }
        for (const feat of Object.keys(uFeatures)) {
          const set = eq.get(feat);
          if (set && set.size === 0) featUnified = 0;
          else featUnified++;
          if (featUnified === size && tokUnified <= j) {
            tokUnified++;
            found = true;
            break;
          }
        }
      }
      if (!found) return false;
    }
    return tokUnified === this.tokSequence.length;
  }

  reset(): void {
    this.equivalencesMatched = [];
    this.allFeatsIn = false;
    this.tokCnt = 0;
    this.featuresFound = [];
    this.tmpFeaturesFound = [];
    this.tokSequence = [];
    this.tokSequenceEquivalences = [];
    this.readingsCounter = 1;
    this.uniMatched = false;
    this.uniAllMatched = false;
    this.inUnification = false;
  }

  /** Odczytania, które przeszły unifikację — po jednym zbiorze na token (dla akcji unify). */
  getFinalUnified(): SReading[][] | null {
    if (!this.inUnification || this.tokSequence.length === 0) return null;
    const out: SReading[][] = [];
    const feats = Object.keys(this.unificationFeats ?? {});
    for (let j = 0; j < this.tokSequence.length; j++) {
      let found = false;
      for (let i = 0; i < this.tokSequenceEquivalences[j].length; i++) {
        let featUnified = 0;
        const eq = this.tokSequenceEquivalences[j][i];
        const add = () => {
          if (out.length <= j) out.push([this.tokSequence[j][i]]);
          else out[j].push(this.tokSequence[j][i]);
          found = true;
        };
        if (eq.has(UNIFY_IGNORE)) {
          add();
        } else {
          for (const feat of feats) {
            const set = eq.get(feat);
            if (set && set.size === 0) featUnified = 0;
            else featUnified++;
            if (featUnified === feats.length) add();
          }
        }
      }
      if (!found) return null;
    }
    return out;
  }

  isUnified(a: SReading, uFeatures: Feats, lastReading: boolean): boolean {
    if (this.inUnification) {
      this.uniMatched = this.isSatisfied(a, uFeatures) || this.uniMatched;
      this.uniAllMatched = this.uniMatched;
      if (lastReading) {
        this.startNextToken();
        this.uniMatched = false;
      }
      return this.uniAllMatched && this.getFinalUnificationValue(uFeatures);
    }
    this.isSatisfied(a, uFeatures);
    if (lastReading) {
      this.inUnification = true;
      this.uniMatched = false;
      this.startUnify();
    }
    return true;
  }

  addNeutralElement(tok: SToken): void {
    this.tokSequence.push(tok.readings);
    const map: Equiv = new Map([[UNIFY_IGNORE, new Set<string>()]]);
    this.tokSequenceEquivalences.push(tok.readings.map(() => map));
    this.readingsCounter++;
  }
}

// ───────────────────────── wzorzec i dopasowanie (port matchFrom) ─────────────────────────

export interface CPattern {
  tokens: CTok[];
  sentStart: boolean;
  testUnification: boolean;
  groupsOrUnification: boolean;
  minOccurCorrection: number;
  /** Czy zbierać zunifikowane tokeny (akcja unify w ujednoznacznianiu). */
  getUnified: boolean;
}

export function makePattern(tokens: CTok[], getUnified = false): CPattern {
  const testUnification = tokens.some((t) => t.unify !== null);
  return {
    tokens,
    sentStart: tokens.length > 0 && tokens[0].sentStart,
    testUnification,
    groupsOrUnification: testUnification || tokens.some((t) => t.and.length > 0),
    minOccurCorrection: tokens.filter((t) => t.minOcc === 0).length,
    getUnified,
  };
}

export interface RawMatch {
  tokenPositions: number[];
  first: number;
  last: number;
  firstMarker: number;
  lastMarker: number;
  unified: SReading[][] | null;
}

export function doMatch(
  p: CPattern,
  tokens: SToken[],
  uni: UnifierConfig | null,
  respectImmunity: boolean,
  consume?: (m: RawMatch) => void,
): RawMatch[] {
  const out: RawMatch[] = [];
  const pts = p.tokens;
  const patternSize = pts.length;
  const limit = p.sentStart ? 1 : Math.max(0, tokens.length - patternSize + 1) + p.minOccurCorrection;
  const useUnify = p.testUnification && uni !== null;
  const unifier = useUnify ? new Unifier(uni!) : null;
  let toUnify: Map<CTok, SReading[][]> | null = useUnify ? new Map() : null;
  let neutral: Map<CTok, SToken[]> | null = useUnify ? new Map() : null;
  let prevMatched = false;
  let unifiedTokens: SReading[][] | null = null;

  const testAllReadings = (ct: CTok, prev: CTok | null, tokenNo: number, prevSkipNext: number): boolean => {
    const tok = tokens[tokenNo];
    if (respectImmunity && tok.immunized) return false;
    let anyMatched = false;
    const n = tok.readings.length;
    const andCheck: boolean[] | null = ct.and.length ? new Array(ct.and.length + 1).fill(false) : null;
    const matchM = (r: SReading): boolean => {
      const m = isMatched(ct, tok, r);
      if (andCheck) andCheck[0] = andCheck[0] || m;
      return m;
    };
    const readingsToUnify: SReading[] | null = toUnify ? [] : null;
    for (let i = 0; i < n; i++) {
      const r = tok.readings[i];
      prevMatched = prevMatched || (prevSkipNext > 0 && prev !== null && matchedByScopeNextException(prev, tok, r));
      prevMatched =
        prevMatched ||
        (prevSkipNext === 0 && tokenNo <= tokens.length - 2 && tokens[tokenNo + 1].readings.length > 0 &&
          matchedByScopeNextException(ct, tokens[tokenNo + 1], tokens[tokenNo + 1].readings[0]));
      if (prevMatched) return false;
      let readingTested = false;
      let readingMatches = false;
      if (!anyMatched) {
        anyMatched = readingMatches = matchM(r);
        readingTested = true;
      }
      if (!anyMatched && (prev === null || prev.excCN.length === 0)) {
        if (!ct.hasPos) {
          if (ct.inflected) {
            if (tok.sameLemmas) return false;
          } else {
            return false;
          }
        } else if (!ct.posNegate && tok.noTag) {
          return false;
        }
      }
      if (p.groupsOrUnification) {
        if (!readingTested) readingMatches = matchM(r);
        const isLast = i + 1 === n;
        if (readingMatches && readingsToUnify && ct.unify !== null && !ct.uniNeutral) readingsToUnify.push(r);
        if (andCheck) {
          for (let j = 0; j < ct.and.length; j++) {
            if (!andCheck[j + 1] && isMatched(ct.and[j], tok, r)) andCheck[j + 1] = true;
          }
        }
        if (isLast && andCheck) anyMatched = anyMatched && andCheck.every(Boolean);
      }
    }
    if (anyMatched) {
      for (const r of tok.readings) if (exceptionMatchedCompletely(ct, tok, r)) return false;
      if (tokenNo > 0 && ct.excPrev.length > 0 && matchedByPreviousException(ct, tokens[tokenNo - 1])) return false;
      if (ct.uniNeutral && neutral) {
        const key = ct.base ?? ct;
        if (!neutral.has(key)) neutral.set(key, []);
        neutral.get(key)!.push(tok);
      }
    }
    if (ct.chunk) anyMatched = anyMatched && ct.negate; // brak chunkera dla polskiego
    if (anyMatched && readingsToUnify && readingsToUnify.length > 0) {
      const key = ct.base ?? ct;
      if (!toUnify!.has(key)) toUnify!.set(key, []);
      toUnify!.get(key)!.push(readingsToUnify);
    }
    return anyMatched;
  };

  const skipMaxTokens = (ct: CTok, prevSkipNext: number, prev: CTok | null, m: number, remaining: number): number => {
    let maxSkip = 0;
    const maxOcc = ct.maxOcc === -1 ? Number.MAX_SAFE_INTEGER : ct.maxOcc;
    for (let j = 1; j < maxOcc && m + j < tokens.length - remaining; j++) {
      if (testAllReadings(ct, prev, m + j, prevSkipNext)) maxSkip++;
      else break;
    }
    return maxSkip;
  };

  const testUnification = (): boolean => {
    if (!toUnify || !neutral || !unifier) return true;
    unifier.reset();
    for (const ct of pts) {
      const neu = neutral.get(ct);
      if (neu) {
        for (const t of neu) unifier.addNeutralElement(t);
        continue;
      }
      const sets = toUnify.get(ct);
      if (!sets) continue;
      for (const readings of sets) {
        let any = false;
        for (let i = 0; i < readings.length; i++) {
          any = unifier.isUnified(readings[i], ct.unify!, i === readings.length - 1) || any;
        }
        if (ct.uniNegated && any) return false;
        if (ct.uniLast && readings === sets[sets.length - 1]) {
          if (!any && !ct.uniNegated) return false;
          if (p.getUnified) unifiedTokens = unifier.getFinalUnified();
          unifier.reset();
        }
      }
    }
    return true;
  };

  const matchFrom = (startIndex: number): void => {
    let ct: CTok | null = null;
    let skipShiftTotal = 0;
    let allElementsMatch = false;
    unifiedTokens = null;
    let matchingTokens = 0;
    let firstMatchToken = -1;
    let lastMatchToken = -1;
    let firstMarker = -1;
    let lastMarker = -1;
    let prevSkipNext = 0;
    const tokenPositions: number[] = new Array(patternSize).fill(0);
    if (toUnify) {
      toUnify.clear();
      neutral!.clear();
    }
    let minOccurSkip = 0;
    for (let k = 0; k < patternSize; k++) {
      const prev: CTok | null = ct;
      ct = resolveRef(pts[k], firstMatchToken, tokens);
      const nextPos = startIndex + k + skipShiftTotal - minOccurSkip;
      prevMatched = false;
      if (prevSkipNext + nextPos >= tokens.length || prevSkipNext < 0) prevSkipNext = tokens.length - (nextPos + 1);
      const maxTok = Math.min(nextPos + prevSkipNext, tokens.length - (patternSize - k) + p.minOccurCorrection);
      for (let m = nextPos; m <= maxTok; m++) {
        if (m < 0 || m >= tokens.length) {
          allElementsMatch = false;
          break;
        }
        allElementsMatch = testAllReadings(ct, prev, m, prevSkipNext);
        if (ct.minOcc === 0) {
          let foundNext = false;
          for (let k2 = k + 1; k2 < patternSize; k2++) {
            const nextEl = pts[k2];
            const nextMatch = testAllReadings(nextEl, ct, m, prevSkipNext);
            if (nextMatch) {
              allElementsMatch = true;
              minOccurSkip++;
              tokenPositions[matchingTokens++] = 0;
              foundNext = true;
              break;
            } else if (nextEl.minOcc > 0) {
              break;
            }
          }
          if (foundNext) break;
        }
        if (allElementsMatch) {
          const skipForMax = skipMaxTokens(ct, prevSkipNext, prev, m, patternSize - k - 1);
          lastMatchToken = m + skipForMax;
          const skipShift = lastMatchToken - nextPos;
          tokenPositions[matchingTokens++] = skipShift + 1;
          prevSkipNext = ct.skip;
          skipShiftTotal += skipShift;
          if (firstMatchToken === -1) firstMatchToken = lastMatchToken - skipForMax;
          if (firstMarker === -1 && ct.insideMarker) firstMarker = lastMatchToken - skipForMax;
          if (ct.insideMarker) lastMarker = lastMatchToken;
          break;
        }
      }
      if (!allElementsMatch) break;
    }
    if (allElementsMatch && matchingTokens === patternSize && testUnification()) {
      const m: RawMatch = { tokenPositions, first: firstMatchToken, last: lastMatchToken, firstMarker, lastMarker, unified: unifiedTokens };
      if (consume) consume(m);
      else out.push(m);
    }
  };

  for (let i = 0; i < limit; i++) matchFrom(i);
  return out;
}

// ───────────────────────── reguły gramatyczne ─────────────────────────

export interface AntiPattern {
  pattern: CPattern;
  startCorr: number;
  endCorr: number;
}

export interface GrammarRule {
  id: string;
  sub: string;
  off: boolean;
  pattern: CPattern;
  anti: AntiPattern[];
  /** Któraś sugestia zaczyna się od przecinka — LT przesuwa wtedy początek trafienia na koniec poprzedniego tokenu. */
  suggCommaStart: boolean;
  hasMax: boolean;
  /** Reguła „picky” — LT pokazuje ją tylko na podwyższonym poziomie sprawdzania. */
  picky?: boolean;
  /** Dane komunikatu i podpowiedzi z grammar.json (szablony, <short>, suppress_misspelled, markerStart). */
  src?: unknown;
}

export interface Match<T = unknown> {
  from: number;
  to: number;
  raw: RawMatch;
  /** Wynik `create` (gdy podany): pozycje i treść trafienia policzone jak w createRuleMatch. */
  detail?: T;
}

/**
 * Tworzenie trafienia z surowego dopasowania (PatternRuleMatcher.createRuleMatch): zwraca pozycje w zdaniu
 * i dowolne dane albo null, gdy LT trafienia nie tworzy.
 */
export type CreateMatch<T extends { from: number; to: number }> = (m: RawMatch, tokens: SToken[]) => T | null;

/** Zakres tokenów, na których działa akcja (port wyliczeń z executeAction). */
export function actionRange(startPositionCorrection: number, endPositionCorrection: number, m: RawMatch): { start: number; count: number } {
  const tp = m.tokenPositions;
  let correctedStPos = 0;
  let startCorr = startPositionCorrection;
  let endCorr = endPositionCorrection;
  const matchingTokens = tp.filter((x) => x !== 0).length;
  let withCorrection = matchingTokens;
  if (startCorr > 0) {
    correctedStPos--;
    for (let l = 0; l <= startCorr && l < tp.length; l++) correctedStPos += tp[l];
    const w = startCorr;
    for (let j = 0; j <= w; j++) if (j < tp.length && tp[j] === 0) startCorr--;
  }
  if (endCorr < 0) {
    for (let d = startCorr; d < tp.length; d++) if (tp[d] === 0) endCorr++;
  }
  if (m.lastMarker !== -1) {
    withCorrection += Math.max(m.lastMarker + 1 - (m.first + correctedStPos) - matchingTokens, 0);
  }
  return { start: m.first + correctedStPos, count: withCorrection - startCorr + endCorr };
}

export function matchOnce<T extends { from: number; to: number }>(
  rule: Pick<GrammarRule, 'pattern' | 'suggCommaStart'>,
  tokens: SToken[],
  uni: UnifierConfig | null,
  create?: CreateMatch<T>,
): Match<T>[] {
  const res: Match<T>[] = [];
  for (const m of doMatch(rule.pattern, tokens, uni, true)) {
    if (create) {
      const d = create(m, tokens);
      if (d !== null) res.push({ from: d.from, to: d.to, raw: m, detail: d });
      continue;
    }
    const firstMarker = m.firstMarker === -1 ? m.first : m.firstMarker;
    let from = tokens[firstMarker].start;
    if (firstMarker >= 1 && rule.suggCommaStart) from = tokens[firstMarker - 1].start + tokens[firstMarker - 1].text.length;
    const lastMarker = m.lastMarker === -1 ? m.last : m.lastMarker;
    const t = tokens[Math.min(lastMarker, tokens.length - 1)];
    const to = t.start + t.text.length;
    if (from < to) res.push({ from, to, raw: m });
  }
  // RuleWithMaxFilter: z trafień tej samej reguły zawartych jedno w drugim zostaje pierwsze (szersze)
  res.sort((a, b) => a.from - b.from); // RuleMatch.compareTo porównuje tylko początek; sortowanie stabilne
  const filtered: Match<T>[] = [];
  for (let i = 0; i < res.length; i++) {
    const match = res[i];
    if (i < res.length - 1) {
      let next = res[i + 1];
      while (match.from <= next.from && match.to >= next.to && i < res.length) {
        i++;
        if (i < res.length - 1) next = res[i + 1];
        else break;
      }
    }
    filtered.push(match);
  }
  return filtered;
}

export function matchRule<T extends { from: number; to: number }>(
  rule: GrammarRule,
  tokens: SToken[],
  uni: UnifierConfig | null,
  create?: CreateMatch<T>,
): Match<T>[] {
  let ms = matchOnce(rule, tokens, uni, create);
  if (ms.length > 0 && rule.anti.length > 0) {
    let copy: SToken[] | null = null;
    for (const a of rule.anti) {
      const src: SToken[] = copy ?? tokens;
      for (const m of doMatch(a.pattern, src, uni, false)) {
        const { start, count } = actionRange(a.startCorr, a.endCorr, m);
        for (let i = 0; i < count; i++) {
          const idx = start + i;
          if (idx < 0 || idx >= tokens.length) continue;
          if (!copy) copy = tokens.map((t) => ({ ...t }));
          copy[idx].immunized = true;
        }
      }
    }
    if (copy && copy.some((t) => t.immunized)) ms = matchOnce(rule, copy, uni, create);
  }
  return ms;
}

// ───────────────────────── operacje na odczytaniach (port AnalyzedTokenReadings) ─────────────────────────

export function recompute(t: SToken): void {
  finishToken(t);
}

export function hasPosTag(t: SToken, tag: string): boolean {
  return t.readings.some((r) => r.pos === tag);
}

/** addReading(): ostatnie odczytanie bez tagu jest wypierane przez nowe. */
export function addReading(t: SToken, r: SReading): void {
  const last = t.readings[t.readings.length - 1];
  const l = t.readings.slice(0, -1);
  if (last && last.pos !== null) l.push(last);
  l.push(r);
  t.readings = l;
  if (r.token.length > t.text.length) t.text = r.token;
  recompute(t);
}

export function setSentEnd(t: SToken): void {
  if (!hasPosTag(t, SENT_END)) addReading(t, { token: t.text, pos: SENT_END, lemma: t.readings[0].lemma });
}

export function setParaEnd(t: SToken): void {
  if (!hasPosTag(t, PARA_END)) addReading(t, { token: t.text, pos: PARA_END, lemma: t.readings[0].lemma });
}

/** AnalyzedToken.matches(): puste pola wzorca nie biorą udziału w porównaniu. */
export function readingMatches(self: SReading, an: { token: string; lemma: string | null; pos: string | null }): boolean {
  if (self.token === an.token && self.lemma === an.lemma && self.pos === an.pos) return true;
  if (an.token === '' && an.lemma === null && an.pos === null) return false;
  let found = true;
  if (an.token !== '') found = an.token === self.token;
  if (an.lemma !== null) found = found && an.lemma === self.lemma;
  if (an.pos !== null) found = found && an.pos === self.pos;
  return found;
}

export function removeReading(t: SToken, an: { token: string; lemma: string | null; pos: string | null }): void {
  const l: SReading[] = [];
  let removedSentEnd = false;
  let removedParaEnd = false;
  for (const r of t.readings) {
    if (!readingMatches(r, an)) l.push(r);
    else if (r.pos === SENT_END) removedSentEnd = true;
    else if (r.pos === PARA_END) removedParaEnd = true;
  }
  if (l.length === 0) l.push({ token: t.text, pos: null, lemma: null });
  t.readings = l;
  recompute(t);
  if (removedSentEnd) setSentEnd(t);
  if (removedParaEnd) setParaEnd(t);
}

/** new AnalyzedTokenReadings(old, newReadings): nowy token z zachowaniem końca zdania/akapitu i flag. */
export function replaceReadings(old: SToken, readings: SReading[]): SToken {
  const t = finishToken({
    text: readings[0].token,
    start: old.start,
    ws: old.ws,
    readings: readings.map((r) => ({ ...r })),
    immunized: old.immunized,
    ignoredBySpeller: old.ignoredBySpeller,
  });
  if (hasPosTag(old, SENT_END)) setSentEnd(t);
  if (hasPosTag(old, PARA_END)) setParaEnd(t);
  return t;
}
