// SPDX-License-Identifier: LGPL-2.1-or-later
// Silnik w Node z danymi modułu: data/lt (zasoby LanguageToola) + build/ (reguły skompilowane przez `npm run compile`).
import { existsSync, readFileSync } from 'node:fs';
import { Engine } from '../src/pipeline.ts';
import type { ExtensionFactory } from '../src/extension.ts';

export const RES = 'data/lt/resource/';
export const BUILD = 'build/';
export const TEST_DATA = 'test/data/';

const u8 = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
const txt = (p: string) => readFileSync(p, 'utf8');

/**
 * @param picky true = także reguły „picky” (surowe trafienia jak we wzorcu `match`); edytor używa false
 * @param extraQuotePairs poprawka Splota w regule nawiasów (“…” i „…" jako pary) — w testach zgodności z LT wyłączona
 * @param extensions rozszerzenia silnika (src/extension.ts); obiekt opcji (dawny parametr) — błąd
 */
export function nodeEngine(picky: boolean, extraQuotePairs = false, extensions: ExtensionFactory[] | Record<string, unknown> = []): Engine {
  if (!Array.isArray(extensions)) {
    if (Object.keys(extensions).length) throw new Error('nodeEngine: trzeci argument to lista rozszerzeń (ExtensionFactory[]); własne reguły podaje się jako rozszerzenia');
    extensions = [];
  }
  const H = RES + 'hunspell/';
  return new Engine({
    ltVersion: '6.9', negationExceptions: txt(RES + 'nie_compar_exceptions.txt'), picky, extraQuotePairs,
    javaMessages: JSON.parse(txt(BUILD + 'java-messages.json')),
    dict: u8(readFileSync(RES + 'polish.dict')), dictInfo: txt(RES + 'polish.info'),
    added: txt(RES + 'added.txt') + txt(RES + 'added_custom.txt'),
    removed: txt(RES + 'removed.txt') + txt(RES + 'removed_custom.txt'),
    multiwords: txt(RES + 'multiwords.txt'),
    grammar: JSON.parse(txt(BUILD + 'grammar.json')), disambiguation: JSON.parse(txt(BUILD + 'disambiguation.json')),
    spell: {
      dict: u8(readFileSync(H + 'pl_PL.dict')), info: txt(H + 'pl_PL.info'), spelling: txt(H + 'spelling.txt'),
      ignore: txt(H + 'ignore.txt'), prohibit: txt(H + 'prohibit.txt'), extraSpelling: [txt(RES + 'spelling_global.txt')],
    },
    synth: { dict: u8(readFileSync(RES + 'polish_synth.dict')), info: txt(RES + 'polish_synth.info'), tags: txt(RES + 'polish_tags.txt') },
    segment: JSON.parse(txt(BUILD + 'segment-pl.json')),
    nameModels: JSON.parse(txt(BUILD + 'name-models.json')),
    extensions,
  });
}

export function paragraphs(file: string): string[] {
  const p = txt(file).split('\n');
  if (p.length && p[p.length - 1] === '') p.pop();
  return p;
}

export const jsonl = (f: string) => txt(f).split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l));

/** `podrecznik` (podręcznik Splota, prawa zastrzeżone) nie jest w repozytorium (.gitignore) — testy biorą go, gdy leży lokalnie. */
const LOCAL_ONLY = new Set(['podrecznik']);
export const CORPORA = ['zdania61', 'proza', 'java', 'podrecznik', 'examples']
  .filter((n) => !LOCAL_ONLY.has(n) || existsSync(`${TEST_DATA}${n}.txt`));
