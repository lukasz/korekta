// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Podpowiedzi dla trafienia pisowni na poziomie reguły (to, co LT pokazuje użytkownikowi) + słownik projektu.
 *
 * Tłumaczenie na TypeScript, ze zmianami, 2026-12-02 — LanguageTool 6.8 (LGPL 2.1 lub nowsza;
 * Copyright (C) Daniel Naber, Marcin Miłkowski):
 *  - org.languagetool.rules.pl.MorfologikPolishSpellerRule (getRuleMatches: podpowiedź małymi literami,
 *    pruneSuggestions z listą zakazanych końcówek),
 *  - org.languagetool.rules.spelling.morfologik.MorfologikSpellerRule (match: wielka litera na początku zdania),
 *  - org.languagetool.rules.spelling.morfologik.MorfologikMultiSpeller (getSuggestionsFromSpellers: scalanie i sortowanie),
 *  - org.languagetool.rules.spelling.SpellingCheckRule (getAdditionalTopSuggestions).
 *
 * Brakuje względem LT: podpowiedzi z list tekstowych (spelling.txt, spelling_global.txt) — LT buduje z nich
 * osobny automat; tu te listy służą tylko do przyjmowania słów.
 * Dodatek własny: kandydaci ze słownika projektu (UserDictionary.candidates) mają pierwszeństwo przed słowami
 * ze słownika ogólnego o tej samej odległości.
 */
import type { SpellChecker } from './spell.ts';
import type { Suggester, WeightedSuggestion } from './suggest.ts';
import type { UserDictionary } from './userdict.ts';

const BANNED_SUFFIXES = new Set(['ami', 'ach', 'e', 'ego', 'em', 'emu', 'ie', 'im', 'm', 'om', 'owie', 'owi', 'ze']);
const FREQ_RANGES = 26;
const UPPER = /\p{Uppercase}/u;
const LOWER = /\p{Lowercase}/u;
const LETTER = /\p{L}/u;

function isAllUppercase(s: string): boolean {
  for (const c of s) if (LETTER.test(c) && LOWER.test(c)) return false;
  return true;
}
function isMixedCase(s: string): boolean {
  if (isAllUppercase(s)) return false;
  let capitalized = s.length > 0 && UPPER.test(s[0]);
  if (capitalized) for (let i = 1; i < s.length; i++) if (LETTER.test(s[i]) && !LOWER.test(s[i])) { capitalized = false; break; }
  if (capitalized) return false;
  for (const c of s) if (LETTER.test(c) && !LOWER.test(c)) return true;
  return false;
}
const uppercaseFirst = (s: string) => (s.length === 0 ? s : s[0].toUpperCase() + s.substring(1));

export class SpellSuggester {
  private readonly sug: Suggester;
  private readonly checker: SpellChecker;
  userDict: UserDictionary | null = null;

  constructor(sug: Suggester, checker: SpellChecker) {
    this.sug = sug;
    this.checker = checker;
  }

  /**
   * Podpowiedzi dla słowa zgłoszonego przez pisownię, liczone na żądanie (np. po najechaniu na podkreślenie).
   * @param sentenceStart słowo jest pierwszym w zdaniu i nie ostatnim tokenem — podpowiedzi z wielkiej litery
   */
  suggest(word: string, sentenceStart = false): string[] {
    let list: string[];
    const lower = word.toLowerCase();
    if (!this.checker.isMisspelled(lower)) {
      // słowo jest poprawne małymi literami → jedyna podpowiedź
      list = [lower];
    } else {
      // MorfologikMultiSpeller: scalenie (bez powtórzeń i bez samego słowa) + stabilne sortowanie po wadze
      const merged: WeightedSuggestion[] = [];
      const seen = new Set<string>();
      const push = (s: WeightedSuggestion) => {
        if (!seen.has(s.word) && s.word !== word) merged.push(s);
        seen.add(s.word);
      };
      // słownik projektu: waga jak słowo o najwyższej częstości przy tej samej odległości, minus 1
      if (this.userDict !== null) for (const c of this.userDict.candidates(word)) push({ word: this.applyCase(word, c.word), weight: c.distance * FREQ_RANGES - 1 });
      for (const s of this.sug.suggestWeighted(word)) push(s);
      merged.sort((a, b) => a.weight - b.weight);
      list = merged.map((s) => s.word);
      // SpellingCheckRule.getAdditionalTopSuggestions
      const top: string[] = [];
      if ((word === 'Languagetool' || word === 'languagetool') && !list.includes('LanguageTool')) top.push('LanguageTool');
      if ((word === 'Languagetooler' || word === 'languagetooler') && !list.includes('LanguageTooler')) top.push('LanguageTooler');
      list = [...top, ...list];
      // pruneSuggestions: rozbicie zrostu, którego druga część jest samą końcówką fleksyjną
      list = list.filter((s) => {
        if (!s.includes(' ')) return true;
        const parts = s.split(' ');
        while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop(); // String.split z Javy
        return parts.length > 1 && !BANNED_SUFFIXES.has(parts[1]);
      });
    }
    if (sentenceStart) {
      const out: string[] = [];
      for (const r of list) {
        const v = r === r.toLowerCase() ? uppercaseFirst(r) : r;
        if (!out.includes(v)) out.push(v);
      }
      list = out;
    }
    return list;
  }

  /** Wielkość liter jak w MorfologikSpeller.getSuggestions, z zachowaniem wielkiej litery w nazwach własnych. */
  private applyCase(word: string, cand: string): string {
    if (isMixedCase(cand)) return cand;
    if (isAllUppercase(word)) return cand.toUpperCase();
    if (word.length > 0 && UPPER.test(word[0])) return uppercaseFirst(cand);
    return cand;
  }
}
