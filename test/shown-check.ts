// SPDX-License-Identifier: LGPL-2.1-or-later
// To, co widzi użytkownik: Engine.checkParagraphShown (bez reguł „picky”, po odsiewie nakładania) wobec lt.check
// ograniczonego do reguł obsługiwanych przez silnik (oracle/shown.sh → test/data/oracle-shown-<korpus>.jsonl).
// Porównuje zbiór podkreśleń (reguła, podreguła, zakres) i pierwszą podpowiedź każdego z nich.
// Użycie: node test/shown-check.ts [korpus ...]
import { existsSync } from 'node:fs';
import { CORPORA, TEST_DATA, jsonl, nodeEngine, paragraphs } from './node-engine.ts';

const engine = nodeEngine(false);
const key = (h: { id: string; sub: string; from: number; to: number }) => `${h.id}#${h.sub}@${h.from}-${h.to}`;
let bad = false;
const names = process.argv.slice(2);
for (const name of names.length ? names : CORPORA) {
  const oracle = `${TEST_DATA}oracle-shown-${name}.jsonl`;
  if (!existsSync(oracle)) { console.log(`${name}: brak wzorca (${oracle})`); bad = true; continue; }
  const paras = paragraphs(`${TEST_DATA}${name}.txt`);
  const lt: any[][] = jsonl(oracle);
  let same = 0, nLt = 0, nMine = 0, s0Cmp = 0, s0Same = 0;
  const diffs: string[] = [];
  paras.forEach((p, i) => {
    const mine = engine.checkParagraphShown(p);
    const exp = lt[i];
    nLt += exp.length; nMine += mine.length;
    const mk = new Map(mine.map((h) => [key(h), h]));
    const ek = new Map(exp.map((h: any) => [key(h), h]));
    let ok = true;
    for (const k of ek.keys()) if (!mk.has(k)) { ok = false; diffs.push(`BRAK ${k} ← ${name} ${i + 1}`); }
    for (const k of mk.keys()) if (!ek.has(k)) { ok = false; diffs.push(`NADMIAR ${k} ← ${name} ${i + 1}`); }
    for (const [k, e] of ek) {
      const h = mk.get(k);
      if (!h) continue;
      const s0 = h.kind === 'grammar' ? h.suggestions[0] : engine.suggestSpelling(h.word ?? '', h.sentenceStart ?? false)[0];
      s0Cmp++;
      if ((s0 ?? null) === e.s0) s0Same++;
      else { ok = false; diffs.push(`PODPOWIEDŹ ${k} ← ${name} ${i + 1}: LT ${JSON.stringify(e.s0)} | moja ${JSON.stringify(s0 ?? null)}`); }
    }
    if (ok) same++;
  });
  if (diffs.length) bad = true;
  console.log(`${name}: akapity zgodne ${same}/${paras.length}; podkreślenia LT ${nLt}, moje ${nMine}; pierwsza podpowiedź ${s0Same}/${s0Cmp}`);
  for (const d of diffs.slice(0, 10)) console.log('   ' + d);
}
process.exit(bad ? 1 : 0);
