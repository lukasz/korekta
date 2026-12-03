// SPDX-License-Identifier: LGPL-2.1-or-later
/** Jedno odczytanie tokenu: lemat + tag morfosyntaktyczny (odpowiednik AnalyzedToken w LanguageToolu). */
export interface Reading {
  lemma: string | null;
  pos: string | null;
}

/** Token z odczytaniami (odpowiednik AnalyzedTokenReadings). */
export interface Token {
  /** Tekst tokenu dokładnie jak w zdaniu. */
  text: string;
  /** Pozycja pierwszego znaku w tekście zdania (jednostki UTF-16, jak w JS i w Javie). */
  start: number;
  /** Token jest białym znakiem (występuje tylko przed analizą zdania). */
  whitespace: boolean;
  /** Co najmniej jedno odczytanie; nieznane słowo = [{ lemma: null, pos: null }]. */
  readings: Reading[];
  /** Ustawiane przy składaniu zdania: czy przed tokenem był biały znak. */
  whitespaceBefore?: boolean;
  /** Ustawiane przez ujednoznacznianie (akcja immunize): reguły nie mogą dopasować tokenu. */
  immunized?: boolean;
  /** Ustawiane przez ujednoznacznianie (akcja ignore_spelling). */
  ignoredBySpeller?: boolean;
}
