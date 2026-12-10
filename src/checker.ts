// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Sprawdzanie zdania wszystkimi regułami, z tanim odsiewem reguł, które na pewno nie mogą trafić.
 * Zmiana 2026-12-02: checkDetailed() — trafienia z komunikatem, krótkim komunikatem i podpowiedziami (src/messages.ts).
 */
import { matchRule } from './engine.ts';
import type { CTok, GrammarRule, SToken, UnifierConfig } from './engine.ts';
import type { LoadedRule } from './load.ts';
import type { MessageRenderer } from './messages.ts';

export interface Hit {
  id: string;
  sub: string;
  from: number;
  to: number;
}

/** Trafienie z treścią: to, co LT zwraca jako RuleMatch reguły XML (getMessage, getShortMessage, getSuggestedReplacements). */
export interface DetailedHit extends Hit {
  message: string;
  shortMessage: string;
  suggestions: string[];
}

interface Entry {
  rule: GrammarRule;
  /** Słowo (t:…) albo lemat (l:…), które musi wystąpić w zdaniu, żeby reguła mogła trafić. */
  required: string | null;
}

/** Token wzorca, który musi dopasować się do dokładnie tego słowa/lematu (dosłowny, obowiązkowy, bez negacji). */
function requiredKey(tokens: CTok[]): string | null {
  for (const t of tokens) {
    if (t.minOcc === 0 || t.negate || !t.testString || t.textRe !== null) continue;
    return (t.inflected ? 'l:' : 't:') + t.textLitLower;
  }
  return null;
}

export class Checker {
  private readonly entries: Entry[] = [];
  private readonly uni: UnifierConfig;
  prefilter = true;
  stats = { ruleRuns: 0, skipped: 0 };
  /**
   * Czy `check`/`checkDetailed` bez podanego `picky` puszczają reguły „picky”. Domyślnie jak `includePicky`; reguły
   * picky pominięte w konstruktorze (`includePicky` = false) nie wrócą także przy `picky` = true w wywołaniu.
   */
  picky: boolean;

  constructor(loaded: { uni: UnifierConfig; rules: LoadedRule[] }, includeOff = false, includePicky = true) {
    this.uni = loaded.uni;
    this.picky = includePicky;
    for (const lr of loaded.rules) {
      for (const rule of lr.rules) {
        if (rule.off && !includeOff) continue;
        if (rule.picky && !includePicky) continue;
        this.entries.push({ rule, required: requiredKey(rule.pattern.tokens) });
      }
    }
  }

  /** Generator komunikatów dla checkDetailed() (src/messages.ts: new MessageRenderer({ synth, tagger })). */
  messages: MessageRenderer | null = null;

  /** Reguły, które mogą trafić w tym zdaniu (odsiew po wymaganym słowie/lemacie; bez „picky”, gdy `picky` = false). */
  private candidates(tokens: SToken[], picky: boolean): GrammarRule[] {
    const keys = new Set<string>();
    for (const t of tokens) {
      keys.add('t:' + t.text.toLowerCase());
      for (const r of t.readings) {
        if (r.token !== t.text) keys.add('t:' + r.token.toLowerCase());
        keys.add('l:' + (r.lemma ?? r.token).toLowerCase());
      }
    }
    const out: GrammarRule[] = [];
    for (const e of this.entries) {
      if (e.rule.picky && !picky) continue;
      if (this.prefilter && e.required !== null && !keys.has(e.required)) {
        this.stats.skipped++;
        continue;
      }
      this.stats.ruleRuns++;
      out.push(e.rule);
    }
    return out;
  }

  /** @param picky reguły „picky” w tym wywołaniu (domyślnie pole `picky`) */
  check(tokens: SToken[], picky = this.picky): Hit[] {
    const hits: Hit[] = [];
    for (const rule of this.candidates(tokens, picky)) {
      for (const m of matchRule(rule, tokens, this.uni)) hits.push({ id: rule.id, sub: rule.sub, from: m.from, to: m.to });
    }
    return hits;
  }

  /**
   * Jak check(), ale każde trafienie ma komunikat, krótki komunikat i listę podpowiedzi — identyczne z tym, co zwraca
   * AbstractPatternRule.match() w LT (przed CleanOverlappingFilter i obróbką serwera). Pozycje liczone jak
   * w createRuleMatch (przesunięcie początku przy podpowiedzi od przecinka — na podstawie gotowego komunikatu).
   * Reguły z suppress_misspelled mogą tu dać mniej trafień niż check(): LT nie tworzy trafienia, gdy żadna podpowiedź
   * nie przeszła przez tager.
   * @param text tekst zdania (pozycje tokenów są względem niego); bez niego odtwarzany z tokenów
   * @param picky reguły „picky” w tym wywołaniu (domyślnie pole `picky`)
   */
  checkDetailed(tokens: SToken[], text?: string, picky = this.picky): DetailedHit[] {
    const r = this.messages;
    if (r === null) throw new Error('Checker.checkDetailed: brak generatora komunikatów (Checker.messages)');
    const hits: DetailedHit[] = [];
    for (const rule of this.candidates(tokens, picky)) {
      for (const m of matchRule(rule, tokens, this.uni, (raw, toks) => r.create(rule, raw, toks, text ?? null))) {
        const d = m.detail!;
        hits.push({ id: rule.id, sub: rule.sub, from: d.from, to: d.to, message: d.message, shortMessage: d.shortMessage, suggestions: d.suggestions });
      }
    }
    return hits;
  }
}
