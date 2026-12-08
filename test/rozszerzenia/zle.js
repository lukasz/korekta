// SPDX-License-Identifier: LGPL-2.1-or-later
// Rozszerzenie testowe dla test/dist-check.ts: wczytuje się, ale zgłasza błąd przy pierwszym akapicie (rozgrzewka
// przy budowie silnika). Wątek ma je pominąć i wystartować bez niego.
export default () => () => ({
  hitsBeforeOverlap() { throw new Error('zepsute rozszerzenie'); },
});
