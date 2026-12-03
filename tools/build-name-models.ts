// SPDX-License-Identifier: LGPL-2.1-or-later
// Wzorce odmiany wymyślonych słów według końcówki (build/name-models.json), wyuczone ze słownika fleksyjnego:
// nazw własnych (`models`) oraz rzeczowników i przymiotników pisanych małą literą (`lower`).
//
// Słownik projektu odmienia słowo przez analogię do wzorca (src/userdict.ts). Dla imion i nazw z powieści
// („Borowit”, „Ksylański”) koniec słowa zwykle nie jest osobnym lematem, więc automat nie miał wzorca i znał tylko
// mianownik. Tu dla każdej końcówki (2–4 ostatnie litery) wybieramy nazwę własną ze słownika (polish.dict),
// która odmienia się tak jak większość nazw o tej końcówce: rodzaj i zestaw końcówek form (paradygmat) najczęstszy
// w tej grupie. Wybierane tylko końcówki, które dzieli co najmniej MIN_LEMMAS nazw i w których najczęstszy paradygmat
// ma wyraźną przewagę — inaczej lepiej nie zgadywać.
// Użycie: node tools/build-name-models.ts   (część `npm run compile`)
import { readFileSync, writeFileSync } from 'node:fs';
import { Dictionary } from '../src/fsa.ts';

const R = 'data/lt/resource/';
const u8 = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
const dict = Dictionary.load(u8(readFileSync(R + 'polish.dict')), readFileSync(R + 'polish.info', 'utf8'));
const fsa = dict.fsa;
const SEP = dict.metadata.separatorByte;
const MIN_LEMMAS = 3;
const MIN_SHARE = 0.5;

// 1. wszystkie formy słownika (ścieżki automatu do separatora)
const dec = new TextDecoder('utf-8', { fatal: true });
const forms: string[] = [];
const path = new Uint8Array(512);
function walk(node: number, depth: number): void {
  for (let arc = fsa.getFirstArc(node); arc !== 0; arc = fsa.getNextArc(arc)) {
    const label = fsa.getArcLabel(arc);
    if (label === SEP) {
      try { forms.push(dec.decode(path.subarray(0, depth))); } catch { /* niepełny znak — pomijamy */ }
      continue;
    }
    if (fsa.isArcTerminal(arc)) continue;
    path[depth] = label;
    walk(fsa.getEndNode(arc), depth + 1);
  }
}
const t0 = performance.now();
walk(fsa.getRootNode(), 0);

// 2. lemat + klasa → formy liczby pojedynczej (bez wołacza: wołacz dzieli grupy bez potrzeby — „Olu” obok „Kamilo”
//    przy tej samej odmianie w pozostałych przypadkach; wołacz bierze się potem ze wzorca).
//    Klasa: rodzaj rzeczownika z formy podstawowej (m1, m2, m3, f, n1, n2) albo „adj” (przymiotnik, stopień równy).
interface Entry { lemma: string; cls: string; forms: Array<[string, string]> }
const entries = new Map<string, Entry>();
const NOUN_BASE = /^subst:sg:nom:(m1|m2|m3|f|n1|n2)$/;
for (const form of forms) {
  for (const r of dict.lookup(form)) {
    for (const tag of r.tag.split('+')) {
      let cls: string | null = null;
      if (tag.startsWith('subst:sg:') && !tag.startsWith('subst:sg:voc')) cls = 'subst';
      else if (/^adj:sg:(?!voc)[a-z]+:[a-z0-9.]+:pos$/.test(tag)) cls = 'adj';
      if (cls === null) continue;
      const key = r.stem + '|' + cls;
      let e = entries.get(key);
      if (!e) entries.set(key, (e = { lemma: r.stem, cls: cls === 'adj' ? 'adj' : '', forms: [] }));
      e.forms.push([form, tag]);
      const g = cls === 'subst' && form === r.stem ? NOUN_BASE.exec(tag) : null;
      if (g && e.cls === '') e.cls = g[1];
    }
  }
}

// 3. paradygmat: klasa + końcówki form względem wspólnego początku z lematem (jak w UserDictionary.add)
function signature(e: Entry): string {
  const items = new Set<string>();
  const l = e.lemma.toLowerCase();
  for (const [form, tag] of e.forms) {
    const f = form.toLowerCase();
    let p = 0;
    while (p < l.length && p < f.length && l[p] === f[p]) p++;
    items.add(`${tag.split(':').slice(0, 4).join(':')}=${l.slice(p)}>${f.slice(p)}`);
  }
  return e.cls + '|' + [...items].sort().join(',');
}

// 4. dla każdej końcówki: najczęstszy paradygmat i jego przedstawiciel (lemat o najkrótszej nazwie, potem alfabetycznie)
function table(accept: (e: Entry) => boolean, suffixLengths: number[]): Record<string, string> {
  const groups = new Map<string, Map<string, string[]>>();
  for (const e of entries.values()) {
    if (e.cls === '' || !accept(e)) continue;
    const sig = signature(e);
    for (const n of suffixLengths) {
      if (e.lemma.length <= n + 1) continue;
      const suf = e.lemma.slice(-n).toLowerCase();
      let g = groups.get(suf);
      if (!g) groups.set(suf, (g = new Map()));
      let list = g.get(sig);
      if (!list) g.set(sig, (list = []));
      list.push(e.lemma);
    }
  }
  const out: Record<string, string> = {};
  for (const [suf, g] of groups) {
    let total = 0;
    let best: string[] = [];
    for (const list of g.values()) {
      total += list.length;
      if (list.length > best.length) best = list;
    }
    if (total < MIN_LEMMAS || best.length / total < MIN_SHARE) continue;
    best.sort((a, b) => a.length - b.length || a.localeCompare(b, 'pl'));
    out[suf] = best[0];
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// nazwy własne: rzeczowniki pisane wielką literą (imiona, nazwiska, nazwy miejsc)
const models = table((e) => e.cls !== 'adj' && e.lemma.length >= 4 && /^\p{Lu}\p{Ll}+$/u.test(e.lemma), [4, 3, 2]);
// słowa pospolite: rzeczowniki i przymiotniki pisane małą literą; końcówki dłuższe, bo grupy są większe i bardziej mieszane
const lower = table((e) => e.lemma.length >= 5 && /^\p{Ll}+$/u.test(e.lemma), [5, 4, 3]);
writeFileSync('build/name-models.json', JSON.stringify({
  note: 'Wzorce odmiany według końcówki (tools/build-name-models.ts); źródło: polish.dict (BSD).',
  minLemmas: MIN_LEMMAS, minShare: MIN_SHARE, models, lower,
}) + '\n');
console.log(`build/name-models.json: ${forms.length} form, ${entries.size} lematów; końcówek: nazwy ${Object.keys(models).length}, małą literą ${Object.keys(lower).length}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
