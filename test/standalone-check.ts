// SPDX-License-Identifier: LGPL-2.1-or-later
// Silnik bez LanguageToola wobec wzorca LT, akapit po akapicie: surowe trafienia reguł XML (z regułami „picky”),
// komunikaty, krótkie komunikaty i podpowiedzi oraz pisownia. Wzorce: test/data/oracle-{match,msg,spell}-<korpus>.jsonl.
// Użycie: node test/standalone-check.ts [korpus ...]   (domyślnie wszystkie z test/data)
import { existsSync, readFileSync } from 'node:fs';
import type { DetailedHit } from '../src/checker.ts';
import { JAVA_RULE_IDS } from '../src/javarules.ts';
import { loadGrammar } from '../src/load.ts';
import { BUILD, CORPORA, TEST_DATA, jsonl, nodeEngine, paragraphs } from './node-engine.ts';

const engine = nodeEngine(true);
// Reguły, których silnik nie wykonuje — według samego silnika (loadGrammar), nie tylko kompilatora: część konstrukcji
// (filtry w Javie, raw_pos, odwołania z setpos w tokenach) odrzuca dopiero wczytanie reguły.
const unsupported = new Set(loadGrammar(JSON.parse(readFileSync(BUILD + 'grammar.json', 'utf8'))).rules
  .filter((r) => r.unsupported).map((r) => r.json.id + '#' + r.json.sub));
console.log(`reguły nieobsługiwane przez silnik: ${unsupported.size}`);
const key = (h: { id: string; sub: string; from: number; to: number }) => `${h.id}#${h.sub}@${h.from}-${h.to}`;
let bad = false;
const names = process.argv.slice(2);
for (const name of names.length ? names : CORPORA) {
  const paras = paragraphs(`${TEST_DATA}${name === 'examples' ? 'examples' : name}.txt`);
  const ltMatch: any[][] = jsonl(`${TEST_DATA}oracle-match-${name}.jsonl`);
  const opt = (k: string) => existsSync(`${TEST_DATA}oracle-${k}-${name}.jsonl`) ? jsonl(`${TEST_DATA}oracle-${k}-${name}.jsonl`) : null;
  const ltMsg: any[][] | null = opt('msg');
  const ltSpell: any[][] | null = opt('spell');
  const ltJava: any[][] | null = opt('java');
  let gSame = 0, gLt = 0, gMine = 0, sSame = 0, mCmp = 0, mSame = 0, jSame = 0, jLt = 0, jMine = 0;
  const diffs: string[] = [];
  const times: number[] = [];
  paras.forEach((p, i) => {
    const t = performance.now();
    const res = engine.checkParagraph(p);
    times.push(performance.now() - t);
    const mine = new Map(res.grammar.map((h) => [key(h), h]));
    const exp = ltMatch[i].filter((m: any) => !unsupported.has(m.id + '#' + m.sub));
    gLt += exp.length; gMine += mine.size;
    const ek = new Set(exp.map(key));
    let ok = true;
    for (const k of ek) if (!mine.has(k)) { ok = false; diffs.push(`BRAK ${k} ← ${name} ${i + 1}`); }
    for (const k of mine.keys()) if (!ek.has(k)) { ok = false; diffs.push(`NADMIAR ${k} ← ${name} ${i + 1}`); }
    if (ok) gSame++;
    if (ltMsg) for (const m of ltMsg[i]) {
      const h = mine.get(key(m)) as DetailedHit | undefined;
      if (!h) continue;
      mCmp++;
      if (h.message === m.msg && h.shortMessage === m.short && JSON.stringify(h.suggestions) === JSON.stringify(m.sugg)) mSame++;
      else diffs.push(`KOMUNIKAT ${key(m)} ← ${name} ${i + 1}`);
    }
    if (ltJava) {
      // reguły Javy: zakres, komunikat, krótki komunikat i podpowiedzi (wzorzec: do 5 podpowiedzi)
      const jk = (h: any) => `${h.id}@${h.from}-${h.to}`;
      const jv = (h: any, msg: string, short: string, rep: string[]) => JSON.stringify([msg, short, rep.slice(0, 5)]);
      const exp = new Map(ltJava[i].filter((m: any) => JAVA_RULE_IDS.includes(m.id)).map((m: any) => [jk(m), jv(m, m.msg, m.short, m.rep)]));
      const got = new Map(res.java.map((h) => [jk(h), jv(h, h.message, h.shortMessage, h.suggestions)]));
      jLt += exp.size; jMine += got.size;
      let ok = true;
      for (const [k, v] of exp) if (got.get(k) !== v) { ok = false; diffs.push(`${got.has(k) ? 'JAVA-INNE' : 'JAVA-BRAK'} ${k} ← ${name} ${i + 1}${got.has(k) ? `: LT ${v} | moje ${got.get(k)}` : ''}`); }
      for (const k of got.keys()) if (!exp.has(k)) { ok = false; diffs.push(`JAVA-NADMIAR ${k} ← ${name} ${i + 1}`); }
      if (ok) jSame++;
    }
    if (ltSpell) {
      const se = ltSpell[i].map((m: any) => `${m.from}-${m.to}`).sort().join(',');
      const sm = res.spelling.map((h) => `${h.from}-${h.to}`).sort().join(',');
      if (se === sm) sSame++;
      else diffs.push(`PISOWNIA ← ${name} ${i + 1}: LT ${se} | moje ${sm}`);
    }
  });
  times.sort((a, b) => a - b);
  if (diffs.length) bad = true;
  console.log(`${name}: reguły ${gSame}/${paras.length} akapitów zgodnych (LT ${gLt}, moje ${gMine})` +
    (ltMsg ? `; komunikaty ${mSame}/${mCmp}` : '') + (ltSpell ? `; pisownia ${sSame}/${paras.length}` : '') +
    (ltJava ? `; reguły Javy ${jSame}/${paras.length} (LT ${jLt}, moje ${jMine})` : '') +
    `; mediana ${times[times.length >> 1].toFixed(1)} ms`);
  for (const d of diffs.slice(0, 8)) console.log('   ' + d);
}
process.exit(bad ? 1 : 0);
