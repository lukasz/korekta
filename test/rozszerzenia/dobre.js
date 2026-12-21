// SPDX-License-Identifier: LGPL-2.1-or-later
// Rozszerzenie testowe dla test/dist-check.ts (plik wczytywany przez wątek, `ExtensionModule` w src/extension.ts):
// pomija podkreślenia pisowni słów z opcji `words` i z kontekstu akapitu (`context.names` w komunikacie `check`),
// a przy rodzaju tekstu `bez-pisowni` (`context.kind`) albo zapisie `pisownia: 'bez'` (`context.notation`) — wszystkie.
export const name = 'test';
export const version = '1';
export default (options) => () => ({
  keepSpelling: (hit, p) => p.context.kind !== 'bez-pisowni' && p.context.notation?.pisownia !== 'bez'
    && !(options?.words ?? []).includes(hit.word) && !p.context.names?.has(hit.word),
});
