// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-03; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Etap ujednoznaczniania — port z LanguageToola 6.8:
 *   JLanguageTool.getRawAnalyzedSentence (składanie zdania), XmlRuleDisambiguator +
 *   DisambiguationPatternRuleReplacer.executeAction (akcje reguł), MultiWordChunker (wyrażenia wielowyrazowe),
 *   MatchState.filterReadings (filtrowanie odczytań).
 * Kolejność dla polskiego (PolishHybridDisambiguator): najpierw reguły XML, potem wyrażenia wielowyrazowe.
 */
import {
  actionRange, addReading, compilePattern, doMatch, finishToken, hasPosTag, makePattern, matchOnce,
  PARA_END, readingMatches, removeReading, replaceReadings, SENT_END, SENT_START, setParaEnd, setSentEnd, UnsupportedRule,
} from './engine.ts';
import type { AntiPattern, CPattern, CTok, RawMatch, SReading, SToken, TokSpec, UnifierConfig } from './engine.ts';
import { compileAnti, unifierConfig } from './load.ts';
import { javaRegex, javaReplaceAll } from './regex.ts';

// ───────────────────────── składanie zdania ─────────────────────────

/** Token prosto z taggera (z białymi znakami). */
export interface RawToken {
  text: string;
  readings: { lemma: string | null; pos: string | null }[];
  /**
   * Tekst bez znaków ignorowanych (miękki dywiz U+00AD), jeśli różni się od `text`. Tager dostał wtedy tę wersję,
   * a `text` jest oryginałem z tekstu (JLanguageTool.getRawAnalyzedSentence + replaceSoftHyphens).
   */
  clean?: string;
}

/** StringTools.isWhitespace z LT. */
export function isWhitespaceToken(str: string): boolean {
  if (str === '\u0002' || str === '\u0001') return false;
  if (str === '﻿') return true;
  const trimmed = str.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
  if (trimmed === '') return true;
  if (trimmed.length === 1) {
    if (str === '​' || str === ' ' || str === ' ') return true;
    // Character.isWhitespace: separatory Unicode poza spacjami nierozdzielającymi
    return /^[\p{Zs}\p{Zl}\p{Zp}]$/u.test(trimmed) && trimmed !== ' ' && trimmed !== ' ' && trimmed !== ' ';
  }
  return false;
}

export interface Sentence {
  /** Wszystkie tokeny razem z białymi znakami; indeks 0 to znacznik początku zdania. */
  full: (SToken & { isWs: boolean })[];
}

/**
 * Odczytania tokenu z miękkim dywizem jak po AnalyzedTokenReadings.addReading(createToken(oryginał, null)):
 * odczytania wersji oczyszczonej (bez ostatniego, jeśli nie ma tagu) + odczytanie bez tagu z oryginalnym tekstem.
 */
function softHyphenReadings(r: RawToken): SReading[] {
  const rs: SReading[] = r.readings.map((x) => ({ lemma: x.lemma, pos: x.pos, token: r.clean! }));
  if (rs.length > 0 && rs[rs.length - 1].pos === null) rs.pop();
  rs.push({ lemma: null, pos: null, token: r.text });
  return rs;
}

export function assemble(raw: RawToken[]): Sentence {
  const full: (SToken & { isWs: boolean })[] = [];
  const start = finishToken({ text: '', start: 0, ws: false, immunized: false, readings: [{ lemma: null, pos: SENT_START, token: '' }] });
  full.push(Object.assign(start, { isWs: false }));
  let pos = 0;
  raw.forEach((r, i) => {
    const t = finishToken({
      text: r.text,
      start: pos,
      ws: i > 0 && r.text !== undefined && raw[i - 1].text !== '' && isWhitespaceToken(raw[i - 1].text),
      immunized: false,
      readings: r.clean === undefined ? r.readings.map((x) => ({ lemma: x.lemma, pos: x.pos, token: r.text })) : softHyphenReadings(r),
    });
    full.push(Object.assign(t, { isWs: isWhitespaceToken(r.text) }));
    pos += r.text.length;
  });
  let last = full.length - 1;
  for (let i = 0; i < full.length - 1; i++) {
    if (!full[full.length - 1 - i].isWs) {
      last = full.length - 1 - i;
      break;
    }
  }
  setSentEnd(full[last]);
  // getRawAnalyzedSentence: zdanie kończące się znakiem nowego wiersza to koniec akapitu
  const lt = full[last].text;
  if (last === full.length - 1 && (lt === '\n' || lt === '\r\n' || lt === '\r' || lt === '\n\r')) setParaEnd(full[last]);
  return { full };
}

/** AnalyzedSentence.getNonBlankReadings: białe znaki zostają, jeśli są początkiem/końcem zdania albo akapitu. */
function nonBlank(t: SToken & { isWs: boolean }): boolean {
  return !t.isWs || t.sentStart || hasPosTag(t, SENT_END) || hasPosTag(t, PARA_END);
}

// ───────────────────────── reguły ujednoznaczniania ─────────────────────────

interface MatchSpec {
  /** <match>lemat</match>: zostają tylko odczytania o tym lemacie. */
  staticLemma?: string | null;
  posTag: string | null;
  posRegexp: boolean;
  posTagReplace: string | null;
  regexMatch: string | null;
  regexReplace: string | null;
}

export interface DisRule {
  id: string;
  sub: string;
  pattern: CPattern;
  anti: AntiPattern[];
  startCorr: number;
  endCorr: number;
  action: string;
  postag: string | null;
  wd: { token: string; lemma: string | null; pos: string | null }[];
  match: MatchSpec | null;
  /** Słowo/lemat, bez którego reguła nie może trafić (odsiew). */
  required: string | null;
}

export interface DisRuleJson {
  id: string;
  sub: string;
  unsupported?: string;
  tokens?: TokSpec[];
  anti?: { tokens: TokSpec[]; markerStart?: number; markerEndCorr?: number }[];
  markerStart?: number;
  markerEndCorr?: number;
  action?: string;
  postag?: string;
  wd?: { token: string; lemma: string | null; pos: string | null }[];
  match?: Record<string, string>;
  filter?: unknown;
  examples: any[];
}

function requiredKey(tokens: CTok[]): string | null {
  for (const t of tokens) {
    if (t.minOcc === 0 || t.negate || !t.testString || t.textRe !== null) continue;
    return (t.inflected ? 'l:' : 't:') + t.textLitLower;
  }
  return null;
}

export function loadDisambiguation(d: { unification: any; rules: DisRuleJson[] }): { uni: UnifierConfig; rules: DisRule[]; unsupported: { id: string; reason: string }[] } {
  const uni = unifierConfig(d.unification);
  const rules: DisRule[] = [];
  const unsupported: { id: string; reason: string }[] = [];
  for (const r of d.rules) {
    try {
      if (r.unsupported) throw new UnsupportedRule(r.unsupported);
      if (r.filter) throw new UnsupportedRule('filtr w Javie');
      const action = r.action ?? 'replace';
      let match: MatchSpec | null = null;
      if (r.match) {
        const m = r.match;
        if (m.case_conversion || m.include_skipped || m.setpos) throw new UnsupportedRule('<match> ze zmianą wielkości liter/setpos');
        match = {
          staticLemma: m.text ?? null,
          posTag: m.postag ?? null,
          posRegexp: m.postag_regexp === 'yes',
          posTagReplace: m.postag_replace ?? null,
          regexMatch: m.regexp_match ?? null,
          regexReplace: m.regexp_replace ?? null,
        };
      }
      const tokens = compilePattern(r.tokens!);
      rules.push({
        id: r.id,
        sub: r.sub,
        pattern: makePattern(tokens, action === 'unify'),
        anti: (r.anti ?? []).map(compileAnti),
        startCorr: r.markerStart ?? 0,
        endCorr: r.markerStart !== undefined ? r.markerEndCorr! : 0,
        action,
        postag: r.postag ?? null,
        wd: r.wd ?? [],
        match,
        required: requiredKey(tokens),
      });
    } catch (e) {
      unsupported.push({ id: r.id + '#' + r.sub, reason: e instanceof UnsupportedRule ? e.message : 'błąd kompilacji: ' + String((e as Error).message).slice(0, 80) });
    }
  }
  return { uni, rules, unsupported };
}

/** MatchState.filterReadings(): zwraca nowe odczytania albo null, gdy token zostaje bez zmian. */
function filterReadings(tok: SToken, m: MatchSpec): SReading[] | null {
  if (m.staticLemma) {
    // leaveReading(): zostają odczytania zgodne z (tekst, tag ze wzorca, podany lemat)
    const want = { token: tok.readings[0].token, pos: m.posTag, lemma: m.staticLemma };
    const kept = tok.readings.filter((r) => readingMatches(r, want));
    return kept.length ? kept : [{ token: tok.text, pos: null, lemma: null }];
  }
  let token = tok.readings[0].token;
  if (m.regexMatch !== null && m.regexReplace !== null) token = javaReplaceAll(token, m.regexMatch, m.regexReplace);
  const l: SReading[] = [];
  const newToken = (): SReading[] => {
    const out: SReading[] = [];
    let lemma: string | null = '';
    for (const r of tok.readings) {
      if (r.pos !== null) {
        if (r.pos === m.posTag && r.lemma !== null) lemma = r.lemma;
        if (lemma === null || lemma === '') lemma = tok.readings[0].lemma;
        out.push({ token, pos: m.posTag, lemma });
      }
    }
    return out;
  };
  if (m.posTag !== null) {
    if (m.posRegexp) {
      const re = javaRegex(m.posTag, false, false);
      for (const r of tok.readings) {
        if (r.pos !== null && re.test(r.pos)) {
          let target = r.pos;
          if (m.posTagReplace !== null) target = javaReplaceAll(target, m.posTag, m.posTagReplace);
          l.push({ token, pos: target, lemma: r.lemma });
        }
      }
      if (l.length === 0) l.push(...newToken());
    } else {
      l.push(...newToken());
    }
    const lemma = tok.readings[0].lemma;
    if (hasPosTag(tok, SENT_END)) l.push({ token: tok.text, pos: SENT_END, lemma });
    if (hasPosTag(tok, PARA_END)) l.push({ token: tok.text, pos: PARA_END, lemma });
  }
  return l.length === 0 ? null : l;
}

export const disStats = { ruleRuns: 0, skipped: 0, applied: 0 };

/**
 * Stosuje reguły XML po kolei. `view` to tablica tokenów bez białych znaków; elementy mogą być
 * podmieniane (replace/filter/unify) albo zmieniane w miejscu (add/remove/immunize) — dokładnie jak w LT,
 * gdzie zmiany w miejscu są widoczne dla dalszych dopasowań tej samej reguły, a podmiany dopiero dla następnej.
 */
export function applyRules(view: SToken[], rules: DisRule[], uni: UnifierConfig, prefilter = true, addDedupe = false): SToken[] {
  let cur = view;
  for (const rule of rules) {
    if (prefilter && rule.required !== null) {
      let found = false;
      const want = rule.required.slice(2);
      const lemma = rule.required[0] === 'l';
      outer: for (const t of cur) {
        if (!lemma) {
          if (t.text.toLowerCase() === want) { found = true; break; }
          for (const r of t.readings) if (r.token !== t.text && r.token.toLowerCase() === want) { found = true; break outer; }
        } else {
          for (const r of t.readings) if ((r.lemma ?? r.token).toLowerCase() === want) { found = true; break outer; }
        }
      }
      if (!found) { disStats.skipped++; continue; }
    }
    disStats.ruleRuns++;
    const tokens = cur; // widok dopasowania na czas tej reguły
    let wh: SToken[] | null = null;
    doMatch(rule.pattern, tokens, uni, false, (m) => {
      const fromPos = tokens[m.first].start;
      const toPos = tokens[m.last].start + tokens[m.last].text.length;
      // keepByDisambig: antywzorzec nachodzący na trafienie blokuje akcję
      for (const a of rule.anti) {
        for (const am of matchOnce({ pattern: a.pattern, suggCommaStart: false }, tokens, uni)) {
          if ((am.from <= fromPos && am.to >= fromPos) || (am.from <= toPos && am.to >= toPos) || (am.from >= fromPos && am.to <= toPos)) return;
        }
      }
      if (!wh) wh = tokens.slice();
      execute(rule, wh, m, addDedupe);
      disStats.applied++;
    });
    if (wh) cur = wh;
  }
  return cur;
}

function execute(rule: DisRule, wh: SToken[], m: RawMatch, addDedupe = false): void {
  const { start, count } = actionRange(rule.startCorr, rule.endCorr, m);
  // startPositionCorrection po korekcie o pominięte tokeny opcjonalne (potrzebne w filterall)
  let startCorr = rule.startCorr;
  if (startCorr > 0) {
    const w = startCorr;
    for (let j = 0; j <= w; j++) if (j < m.tokenPositions.length && m.tokenPositions[j] === 0) startCorr--;
  }
  const at = (i: number): SToken | undefined => wh[start + i];
  switch (rule.action) {
    case 'unify': {
      const u = m.unified;
      if (u && u.length === count) {
        const lastTok = at(u.length - 1);
        const sets = u.map((rs) => rs.map((r) => ({ ...r })));
        if (lastTok && hasPosTag(lastTok, SENT_END) && !sets[u.length - 1].some((r) => r.pos === SENT_END)) {
          const lastSet = sets[u.length - 1];
          // setSentEnd() na zunifikowanym tokenie: dopisuje odczytanie końca zdania (wypierając ostatnie bez tagu)
          const tmp = finishToken({ text: lastSet[0].token, start: 0, ws: false, immunized: false, readings: lastSet });
          setSentEnd(tmp);
          sets[u.length - 1] = tmp.readings;
        }
        for (let i = 0; i < u.length; i++) if (at(i)) wh[start + i] = replaceReadings(at(i)!, sets[i]);
      }
      break;
    }
    case 'remove': {
      if (rule.wd.length > 0) {
        if (rule.wd.length === count) for (let i = 0; i < count; i++) if (at(i)) removeReading(at(i)!, rule.wd[i]);
      } else if (rule.postag) {
        const re = javaRegex(rule.postag, false, false);
        const t = at(0);
        if (t) for (const r of [...t.readings]) if (r.pos !== null && re.test(r.pos)) removeReading(t, r);
      }
      break;
    }
    case 'add': {
      if (rule.wd.length === count) {
        for (let i = 0; i < count; i++) {
          const t = at(i);
          if (!t) continue;
          const token = rule.wd[i].token === '' ? t.text : rule.wd[i].token;
          const lemma = rule.wd[i].lemma ?? token;
          // LT 6.9: odczytanie identyczne (token, tag, lemat) z istniejącym nie jest dodawane drugi raz
          if (addDedupe && t.readings.some((r) => r.token === token && r.pos === rule.wd[i].pos && r.lemma === lemma)) continue;
          addReading(t, { token, pos: rule.wd[i].pos, lemma });
        }
      }
      break;
    }
    case 'filterall': {
      const pts = rule.pattern.tokens;
      for (let i = 0; i < count; i++) {
        const t = at(i);
        if (!t) continue;
        let p: CTok;
        if (m.tokenPositions[i + startCorr] > 0) p = pts[i + startCorr];
        else {
          let k = 1;
          while (i + startCorr + k < pts.length + rule.endCorr && m.tokenPositions[i + startCorr + k] === 0) k++;
          p = pts[i + k + startCorr];
        }
        if (!p || p.posTag === null) continue;
        const nr = filterReadings(t, { posTag: p.posTag, posRegexp: true, posTagReplace: null, regexMatch: p.posTag, regexReplace: null });
        wh[start + i] = replaceReadings(t, nr ?? t.readings);
      }
      break;
    }
    case 'immunize':
      for (let i = 0; i < count; i++) if (at(i)) at(i)!.immunized = true;
      break;
    case 'ignore_spelling':
      for (let i = 0; i < count; i++) if (at(i)) at(i)!.ignoredBySpeller = true;
      break;
    case 'filter':
      if (rule.match === null) {
        const t = at(0);
        if (t && rule.postag) {
          const re = javaRegex(rule.postag, false, false);
          if (!t.noTag && t.readings.some((r) => r.pos !== null && re.test(r.pos))) {
            const nr = filterReadings(t, { posTag: rule.postag, posRegexp: true, posTagReplace: null, regexMatch: rule.postag, regexReplace: null });
            wh[start] = replaceReadings(t, nr ?? t.readings);
          }
        }
        break;
      }
    // filter z elementem <match> działa jak replace
    // eslint-disable-next-line no-fallthrough
    case 'replace':
    default: {
      if (rule.wd.length > 0) {
        if (rule.wd.length === count) {
          for (let i = 0; i < count; i++) {
            const t = at(i);
            if (!t) continue;
            const token = rule.wd[i].token === '' ? t.text : rule.wd[i].token;
            wh[start + i] = replaceReadings(t, [{ token, pos: rule.wd[i].pos, lemma: rule.wd[i].lemma ?? token }]);
          }
        }
      } else if (rule.match === null) {
        const t = at(0);
        if (t) {
          let lemma: string | null = '';
          for (const r of t.readings) if (r.pos !== null && r.pos === rule.postag && r.lemma !== null) lemma = r.lemma;
          if (lemma === '') lemma = t.readings[0].lemma;
          wh[start] = replaceReadings(t, [{ token: t.text, pos: rule.postag, lemma }]);
        }
      } else {
        const t = at(0);
        if (t) {
          const nr = filterReadings(t, rule.match);
          wh[start] = replaceReadings(t, nr ?? t.readings);
        }
      }
    }
  }
}

// ───────────────────────── wyrażenia wielowyrazowe (MultiWordChunker) ─────────────────────────

const MAX_TOKENS_IN_MULTIWORD = 20;

export class MultiWordChunker {
  private readonly startSpace = new Map<string, number>();
  private readonly startNoSpace = new Map<string, number>();
  private readonly fullSpace = new Map<string, { tag: string; lemma: string }>();
  private readonly fullNoSpace = new Map<string, { tag: string; lemma: string }>();

  constructor(multiwordsTxt: string) {
    for (let line of multiwordsTxt.split('\n')) {
      line = line.trim();
      if (line === '' || line[0] === '#') continue;
      const hash = line.indexOf('#');
      if (hash !== -1) line = line.slice(0, hash).trim();
      const parts = line.split('\t');
      if (parts.length !== 2) continue;
      const [str, tag] = parts;
      if (str.indexOf(' ') > 0) {
        const words = str.split(' ');
        this.startSpace.set(words[0], Math.max(this.startSpace.get(words[0]) ?? 0, words.length));
        this.fullSpace.set(str, { tag, lemma: str });
      } else {
        const first = str.substring(0, 1);
        this.startNoSpace.set(first, Math.max(this.startNoSpace.get(first) ?? 0, str.length));
        this.fullNoSpace.set(str, { tag, lemma: str });
      }
    }
  }

  apply(s: Sentence): void {
    const an = s.full;
    for (let i = 0; i < an.length; i++) {
      let tok = an[i].text;
      if (tok.length < 1) continue;
      let k = i + 1;
      while (k < an.length && !an[k].isWs) {
        tok += an[k].text;
        k++;
      }
      if (this.startSpace.has(tok)) {
        let finalLen = 0;
        let key = '';
        const len = this.startSpace.get(tok)!;
        let j = i;
        let lenCounter = 0;
        while (j < an.length && j - i < MAX_TOKENS_IN_MULTIWORD) {
          if (!an[j].isWs) {
            key += an[j].text;
            const hit = this.fullSpace.get(key);
            if (hit) {
              if (finalLen === 0) {
                addReading(an[i], { token: an[j].text, pos: hit.tag, lemma: hit.lemma });
              } else {
                addReading(an[i], { token: an[i].text, pos: `<${hit.tag}>`, lemma: hit.lemma });
                addReading(an[finalLen], { token: an[finalLen].text, pos: `</${hit.tag}>`, lemma: hit.lemma });
              }
            }
          } else {
            if (j > 1 && !an[j - 1].isWs) {
              key += ' ';
              lenCounter++;
            }
            if (lenCounter === len) break;
          }
          j++;
          finalLen = j;
        }
      }
      if (this.startNoSpace.has(tok.substring(0, 1))) {
        let j = i;
        let key = '';
        while (j < an.length && !an[j].isWs && j - i < MAX_TOKENS_IN_MULTIWORD) {
          key += an[j].text;
          const hit = this.fullNoSpace.get(key);
          if (hit) {
            if (i === j) {
              addReading(an[i], { token: an[j].text, pos: hit.tag, lemma: hit.lemma });
            } else {
              addReading(an[i], { token: an[i].text, pos: `<${hit.tag}>`, lemma: hit.lemma });
              addReading(an[j], { token: an[j].text, pos: `</${hit.tag}>`, lemma: hit.lemma });
            }
          }
          j++;
        }
      }
    }
  }
}

// ───────────────────────── cały etap ─────────────────────────

export class Disambiguator {
  readonly rules: DisRule[];
  readonly uni: UnifierConfig;
  readonly chunker: MultiWordChunker;
  readonly unsupported: { id: string; reason: string }[];
  prefilter = true;
  /** LT 6.9: akcja add pomija odczytania już obecne. */
  addDedupe = false;

  constructor(disambiguationJson: { unification: any; rules: DisRuleJson[] }, multiwordsTxt: string) {
    const l = loadDisambiguation(disambiguationJson);
    this.rules = l.rules;
    this.uni = l.uni;
    this.unsupported = l.unsupported;
    this.chunker = new MultiWordChunker(multiwordsTxt);
  }

  /** Surowe tokeny zdania (z taggera) → tokeny bez białych znaków po ujednoznacznieniu. */
  analyze(raw: RawToken[], lastInParagraph: boolean): SToken[] {
    return this.analyzeFull(raw, lastInParagraph).tokens;
  }

  /**
   * Jak `analyze`, a do tego pełne zdanie z białymi znakami (AnalyzedSentence.getTokens) — potrzebne regułom Javy
   * (src/javarules.ts), które patrzą na spacje.
   */
  analyzeFull(raw: RawToken[], lastInParagraph: boolean): { full: (SToken & { isWs: boolean })[]; tokens: SToken[] } {
    const s = assemble(raw);
    const view = s.full.filter(nonBlank);
    const after = applyRules(view, this.rules, this.uni, this.prefilter, this.addDedupe);
    // podmienione tokeny trzeba odłożyć do pełnej tablicy (z białymi znakami)
    let vi = 0;
    for (let i = 0; i < s.full.length; i++) {
      if (!nonBlank(s.full[i])) continue;
      const t = after[vi++];
      if (t !== s.full[i]) s.full[i] = Object.assign(t, { isWs: s.full[i].isWs });
    }
    this.chunker.apply(s);
    if (lastInParagraph && s.full.length > 0) setParaEnd(s.full[s.full.length - 1]);
    return { full: s.full, tokens: s.full.filter(nonBlank) };
  }
}
