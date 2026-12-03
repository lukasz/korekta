// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Budowa reguł silnika ze skompilowanego JSON-a (build/grammar.json). Bez API Node — dane wchodzą jako obiekt.
 * Zmiana 2026-12-02: reguła dostaje `src` (szablony komunikatu i podpowiedzi, <short>, suppress_misspelled) dla src/messages.ts.
 */
import { compilePattern, compileTok, makePattern, UnsupportedRule } from './engine.ts';
import type { AntiPattern, CTok, GrammarRule, TokSpec, UnifierConfig } from './engine.ts';

export interface RuleJson {
  id: string;
  sub: string;
  name?: string;
  cat?: string;
  off?: boolean;
  unsupported?: string;
  tokens?: TokSpec[];
  variants?: TokSpec[][];
  anti?: { tokens: TokSpec[]; markerStart?: number; markerEndCorr?: number }[];
  message?: any[];
  suggestionsOut?: any[][];
  /** Flagi suppress_misspelled sugestii spoza komunikatu (tylko gdy któraś jest ustawiona). */
  suggestionsOutSm?: boolean[];
  /** Krótki komunikat (<short>). */
  short?: string;
  /** <message suppress_misspelled="yes">. */
  messageSuppress?: boolean;
  filter?: { class: string; args: string };
  examples: ExampleJson[];
  markerStart?: number;
  markerEndCorr?: number;
  rawPos?: boolean;
}
export interface ExampleJson {
  type: 'incorrect' | 'correct' | 'triggers_error' | 'ambiguous' | 'untouched';
  text: string;
  from?: number;
  to?: number;
  corrections?: string[];
  noMarker?: boolean;
  inputform?: string;
  outputform?: string;
}

export function unifierConfig(defs: Record<string, Record<string, TokSpec>>): UnifierConfig {
  const features = new Map<string, string[]>();
  const types = new Map<string, CTok>();
  for (const [feat, tys] of Object.entries(defs)) {
    features.set(feat, Object.keys(tys));
    for (const [ty, spec] of Object.entries(tys)) types.set(feat + '\0' + ty, compileTok(spec));
  }
  return { features, types };
}

function suggestionStartsWithComma(parts: any[] | undefined): boolean {
  if (!parts) return false;
  for (const p of parts) {
    if (typeof p === 'object' && p.s) {
      const first = p.s[0];
      if (typeof first === 'string' && first.startsWith(',')) return true;
    }
  }
  return false;
}

export function compileAnti(a: { tokens: TokSpec[]; markerStart?: number; markerEndCorr?: number }): AntiPattern {
  const hasMarker = a.markerStart !== undefined;
  // bez <marker> LT oznacza wszystkie tokeny antywzorca jako „w znaczniku”
  const specs = hasMarker ? a.tokens : a.tokens.map((t) => ({ ...t, marker: true }));
  return { pattern: makePattern(compilePattern(specs)), startCorr: hasMarker ? a.markerStart! : 0, endCorr: hasMarker ? a.markerEndCorr! : 0 };
}

export interface LoadedRule {
  json: RuleJson;
  /** Warianty reguły (rozwinięcie grup <or>); puste, gdy reguła nieobsługiwana. */
  rules: GrammarRule[];
  unsupported: string | null;
}

export function loadGrammar(g: { unification: any; rules: RuleJson[] }): { uni: UnifierConfig; rules: LoadedRule[] } {
  const uni = unifierConfig(g.unification);
  const rules: LoadedRule[] = [];
  for (const r of g.rules) {
    if (r.unsupported) {
      rules.push({ json: r, rules: [], unsupported: r.unsupported });
      continue;
    }
    try {
      if (r.filter) throw new UnsupportedRule('filtr w Javie: ' + r.filter.class.split('.').pop());
      if (r.rawPos) throw new UnsupportedRule('raw_pos');
      const anti = (r.anti ?? []).map(compileAnti);
      // sugestia w <message> zaczynająca się od przecinka albo osobna <suggestion> poza komunikatem
      const comma = suggestionStartsWithComma(r.message) ||
        (r.suggestionsOut ?? []).some((s) => typeof s[0] === 'string' && s[0].startsWith(','));
      const variants = r.variants ?? [r.tokens!];
      const out: GrammarRule[] = variants.map((v) => ({
        id: r.id,
        sub: r.sub,
        off: !!r.off,
        pattern: makePattern(compilePattern(v)),
        anti,
        suggCommaStart: comma,
        hasMax: v.some((t) => (t.max ?? 1) !== 1),
        picky: !!(r as any).picky,
        src: r,
      }));
      rules.push({ json: r, rules: out, unsupported: null });
    } catch (e) {
      const msg = e instanceof UnsupportedRule ? e.message : 'błąd kompilacji: ' + String((e as Error).message).slice(0, 80);
      rules.push({ json: r, rules: [], unsupported: msg });
    }
  }
  return { uni, rules };
}
