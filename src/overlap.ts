// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-03; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Odsiew trafień przed pokazaniem — to, co LT robi z surowymi trafieniami akapitu, zanim zwróci je użytkownikowi.
 *
 * Tłumaczenie na TypeScript, ze zmianami, 2026-12-02 — LanguageTool 6.9-SNAPSHOT (LGPL 2.1 lub nowsza;
 * Copyright (C) Daniel Naber i autorzy LanguageToola):
 *   org.languagetool.rules.SameRuleGroupFilter (nakładające się trafienia tej samej reguły → zostaje pierwsze),
 *   org.languagetool.rules.CleanOverlappingFilter (nakładające się trafienia różnych reguł → wyższy priorytet,
 *     potem dłuższe, przy remisie późniejsze; „przecinek dwa razy w tym samym miejscu”; zmiany samej interpunkcji),
 *   org.languagetool.Language.getRulePriority / getPriorityForId, org.languagetool.language.Polish.getPriorityForId,
 *   kolejność z JLanguageTool.checkAnalyzedSentence i filterMatches (najpierw reguły Javy — u nas pisownia — potem XML;
 *   filtr tej samej reguły w zdaniu i jeszcze raz w całym tekście).
 * Zmiany: bez reguł premium i zdalnych (nie ma ich); `isIncludedInErrorsCorrectedAllAtOnce` = false dla wszystkich reguł
 * (wartość domyślna Rule — reguły XML i pisownia jej nie zmieniają); pierwsza podpowiedź pisowni liczona leniwie.
 */

export interface ShownInput {
  id: string;
  from: number;
  to: number;
  /** Kategoria reguły (id kategorii z grammar.xml; pisownia: TYPOS). */
  category: string;
  /** Reguła oznaczona tagiem „picky”. */
  picky?: boolean;
}

export interface OverlapOptions<T extends ShownInput> {
  /** Tekst akapitu (pozycje trafień liczone od jego początku). */
  text: string;
  /** Pierwsza podpowiedź trafienia albo undefined (dla pisowni liczona dopiero wtedy, gdy filtr jej potrzebuje). */
  firstSuggestion: (hit: T) => string | undefined;
}

/** Language.getPriorityForId + Polish.getPriorityForId */
export function priorityForId(id: string): number {
  if (id === 'ZDANIA_ZLOZONE') return -1; // Polish: żeby nie przesłaniała ważniejszych reguł
  if (id.toUpperCase() === 'TOO_LONG_SENTENCE') return -101;
  if (id === 'REPETITIONS_STYLE') return -55;
  if (id.includes('STYLE')) return -50;
  return 0;
}

/** Language.getRulePriority (reguły nie mają własnego priorytetu z XML-a, styl ITS bez osobnego priorytetu dla polskiego). */
export function rulePriority(hit: ShownInput): number {
  const byId = priorityForId(hit.id);
  if (byId !== 0) return byId;
  return priorityForId(hit.category);
}

const overlaps = (a: ShownInput, b: ShownInput) => a.from <= b.to && a.to >= b.from;

/**
 * SameRuleGroupFilter: sortowanie po początku (stabilne, jak Collections.sort) i pominięcie kolejnych trafień tej samej
 * reguły (grupy), które nakładają się na zachowane albo go dotykają.
 */
export function sameRuleGroupFilter<T extends ShownInput>(hits: T[]): T[] {
  const sorted = [...hits].sort((a, b) => a.from - b.from);
  const out: T[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    while (i < sorted.length - 1 && overlaps(m, sorted[i + 1]) && m.id === sorted[i + 1].id) i++;
    out.push(m);
  }
  return out;
}

const NEGATIVE_CONSTANT = -2147483648 + 10000; // Integer.MIN_VALUE + 10000

/** String.split(" ") z Javy: końcowe puste elementy znikają. */
function javaSplitSpace(s: string): string[] {
  const parts = s.split(' ');
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** CleanOverlappingFilter.filter — wejście posortowane po początku (wynik sameRuleGroupFilter). */
export function cleanOverlappingFilter<T extends ShownInput>(hits: T[], opts: OverlapOptions<T>): T[] {
  const clean: T[] = [];
  let prev: T | null = null;
  for (const m of hits) {
    if (prev === null) {
      prev = m;
      continue;
    }
    if (m.from < prev.from) throw new Error('cleanOverlappingFilter: trafienia nie są posortowane po początku');
    let duplicateSuggestion = false;
    // podpowiedzi są potrzebne tylko trafieniom, które się stykają albo leżą o jeden znak od siebie
    if (m.from === prev.to || m.from === prev.to + 1) {
      const suggestion = opts.firstSuggestion(m);
      const prevSuggestion = opts.firstSuggestion(prev);
      if (suggestion !== undefined && prevSuggestion !== undefined) {
        // sąsiednie błędy, z których oba dodają przecinek w tym samym miejscu
        if (m.from === prev.to && prevSuggestion.endsWith(',') && suggestion.startsWith(', ')) duplicateSuggestion = true;
        // ta sama podpowiedź dla tego samego miejsca
        if (suggestion.indexOf(' ') > 0 && prevSuggestion.indexOf(' ') > 0 && m.from === prev.to + 1) {
          const parts = javaSplitSpace(suggestion);
          const partsPrev = javaSplitSpace(prevSuggestion);
          if (partsPrev.length > 1 && parts.length > 1 && partsPrev[1] === parts[0]) duplicateSuggestion = true;
        }
      }
    }
    // bez nakładania (stykające się błędy zostają oba)
    if (m.from >= prev.to && !duplicateSuggestion) {
      clean.push(prev);
      prev = m;
      continue;
    }
    let cur = rulePriority(m);
    if (m.picky) cur += NEGATIVE_CONSTANT;
    let prv = rulePriority(prev);
    if (prev.picky) prv += NEGATIVE_CONSTANT;
    // Pominięte: gdy obie zmiany dotyczą tylko interpunkcji (isPunctuationOnlyChange), LT daje pierwszeństwo regule
    // z „popraw wszystko naraz” (isIncludedInErrorsCorrectedAllAtOnce). Żadna z naszych reguł tej cechy nie ma, więc
    // u LT ta gałąź też niczego nie zmienia; liczenie jej wymagałoby podpowiedzi pisowni dla każdego nakładania.
    if (cur === prv) {
      // dłuższy błąd wygrywa
      cur = m.to - m.from;
      prv = prev.to - prev.from;
    }
    if (cur === prv) cur++; // remis: późniejsze trafienie (jak w interfejsie WWW LT)
    if (cur > prv) prev = m;
  }
  if (prev !== null) clean.push(prev);
  return clean;
}

/**
 * Cały odsiew akapitu. `bySentence` — trafienia pogrupowane zdaniami, w każdym zdaniu w kolejności, w jakiej LT je
 * zbiera: najpierw reguły Javy (przecinki i spacje, powtórzenia, pisownia), potem reguły XML w kolejności z grammar.xml.
 * `textLevel` — trafienia reguł całego tekstu (TextLevelRule); TextCheckCallable dokłada je PRZED trafieniami zdań
 * i bez filtra tej samej reguły na poziomie zdania (zmiana 2026-12-03).
 */
export function filterShown<T extends ShownInput>(bySentence: T[][], opts: OverlapOptions<T>, textLevel: T[] = []): T[] {
  const all: T[] = [...textLevel];
  for (const s of bySentence) all.push(...sameRuleGroupFilter(s));
  return cleanOverlappingFilter(sameRuleGroupFilter(all), opts);
}
