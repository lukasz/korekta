// SPDX-License-Identifier: LGPL-2.1-or-later
// Punkt rozszerzeń (src/extension.ts): każde wpięcie na rozszerzeniu testowym, kolejność przy dwóch rozszerzeniach
// i to, co silnik daje rozszerzeniu. Bez rozszerzeń silnik działa jak LT — to sprawdzają testy zgodności.
// Użycie: npm run compile && node test/extension-check.ts
import { nodeEngine } from './node-engine.ts';
import type { ExtensionFactory, ExtensionHost, ParagraphView } from '../src/extension.ts';
import type { ParagraphContext, ShownHit } from '../src/pipeline.ts';

let bad = false;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'OK ' : 'BŁĄD'} ${what}`); if (!ok) bad = true; };

const own = (id: string, from: number, to: number, suggestion: string): ShownHit =>
  ({ kind: 'grammar', id, sub: '', from, to, category: 'TEST', message: 'test', shortMessage: 'test', suggestions: [suggestion] });

let host: ExtensionHost | null = null;
let view: ParagraphView | null = null;
let baseForName = 0;
const test: ExtensionFactory = (h) => {
  host = h;
  return {
    keepSpelling: (hit) => hit.word !== 'Smuda',
    keepGrammar: (hit) => hit.id !== 'PREP_CASUS',
    grammarSuggestions: (hit, sugg) => (hit.id === 'DYWIZ' ? [...sugg].reverse() : sugg),
    spellingSuggestions: (word, _start, base) => {
      if (word === 'Smudy') return [];
      if (word === 'sie') return ['siee', ...base()];
      return base();
    },
    spellingSuggestionsAt: (_paragraph, _from, word, _start, sugg) => (word === 'sie' ? [...sugg, 'koniec'] : sugg),
    hitsBeforeOverlap: (p) => { view = p; return p.text.startsWith('Wczoraj') ? [own('TEST_PRZED', 0, 7, 'Dziś')] : []; },
    hitsInFreeSlots: (p) => {
      const at = p.text.indexOf('przyszedł'), sie = p.text.indexOf(' sie ');
      return [...(at >= 0 ? [own('TEST_WOLNE', at, at + 9, 'przybył')] : []), ...(sie >= 0 ? [own('TEST_ZAJETE', sie + 1, sie + 4, 'się')] : [])];
    },
  };
};
const ext = nodeEngine(false, true, [test]);
const lt = nodeEngine(false, true);
const ids = (e: typeof lt, p: string) => e.checkParagraphShown(p).map((h) => h.id).join(' ');

// odsiew trafień pisowni i reguł
{
  const p = 'Wczoraj przyszedł Smuda.';
  check(!ids(ext, p).includes('MORFOLOGIK') && ids(lt, p).includes('MORFOLOGIK'), `keepSpelling: ${p} → ${ids(ext, p)}; bez rozszerzenia ${ids(lt, p)}`);
  const q = 'Wchodzi się do przedpokoju z szafom na buty.';
  check(!ids(ext, q).includes('PREP_CASUS') && ids(lt, q).includes('PREP_CASUS'), `keepGrammar: ${q} → ${ids(ext, q) || 'nic'}; bez rozszerzenia ${ids(lt, q)}`);
}
// podpowiedzi reguły
{
  const p = 'Czekamy na rozmowy o płacach - poinformowali związkowcy.';
  const a = ext.checkParagraphShown(p).find((h) => h.id === 'DYWIZ')?.suggestions ?? [];
  const b = lt.checkParagraphShown(p).find((h) => h.id === 'DYWIZ')?.suggestions ?? [];
  check(b.length > 1 && JSON.stringify(a) === JSON.stringify([...b].reverse()), `grammarSuggestions: DYWIZ ${a.join(' | ')}; bez rozszerzenia ${b.join(' | ')}`);
}
// podpowiedzi pisowni: bez kontekstu (z leniwym base) i w akapicie
{
  const a = ext.suggestSpelling('sie'), b = lt.suggestSpelling('sie');
  check(a[0] === 'siee' && JSON.stringify(a.slice(1)) === JSON.stringify(b), `spellingSuggestions: sie → ${a.slice(0, 3).join(' ')}; bez rozszerzenia ${b.slice(0, 2).join(' ')}`);
  const wrapped: ExtensionFactory = () => ({ spellingSuggestions: (w, _s, base) => { if (w === 'Smudy') baseForName++; return base(); } });
  const lazy = nodeEngine(false, true, [wrapped, test]);
  check(lazy.suggestSpelling('Smudy').length === 0 && baseForName === 0, 'spellingSuggestions: base liczone tylko na żądanie (rozszerzenie zwraca [] bez base)');
  const at = ext.suggestSpellingAt('Nie wiem co sie stało.', 12, 'sie');
  check(at[0] === 'siee' && at[at.length - 1] === 'koniec', `spellingSuggestionsAt: ${at.slice(0, 2).join(' ')} … ${at[at.length - 1]}`);
}
// własne trafienia: przed odsiewem nakładania i w wolnych miejscach
{
  const p = 'Wczoraj przyszedł Kowalski i powiedział sie zaraz.';
  const hs = ext.checkParagraphShown(p);
  const by = (id: string) => hs.find((h) => h.id === id);
  check(by('TEST_PRZED')?.suggestions[0] === 'Dziś', 'hitsBeforeOverlap: własne trafienie w odsiewie nakładania');
  check(by('TEST_WOLNE') !== undefined && by('TEST_ZAJETE') === undefined && hs.some((h) => h.kind === 'spelling' && h.word === 'sie'),
    `hitsInFreeSlots: wolne miejsce zostaje, zajęte przez pisownię odpada → ${hs.map((h) => h.id).join(' ')}`);
  check(hs.every((h, i) => i === 0 || hs[i - 1].from <= h.from), 'hitsInFreeSlots: wynik w kolejności pozycji');
  const v = view as ParagraphView | null;
  check(v !== null && v.sentences.join('') === p && v.tokens.length === v.sentences.length && v.starts[0] === 0 && v.sentenceBefore(8) === 'Wczoraj ',
    'ParagraphView: zdania, początki, tokeny i tekst zdania przed pozycją');
}
// ustawienia jednego sprawdzenia (ParagraphContext, od 0.4.0): reguły „picky”, kategorie, rodzaj tekstu
{
  const p = 'kliknął przycisk "Zapisz" i wyszedł bez słowa';
  const of = (e: typeof lt, c?: ParagraphContext) => e.checkParagraphShown(p, c).map((h) => h.id);
  const plain = of(lt), picky = of(lt, { picky: true }), after = of(lt);
  check(!plain.includes('CUDZYSLOW_DRUKARSKI') && picky.includes('CUDZYSLOW_DRUKARSKI') && picky.includes('BRAK_KROPKI') && JSON.stringify(after) === JSON.stringify(plain),
    `picky w sprawdzeniu: ${p} → ${picky.join(' ')}; bez ${plain.join(' ')}; potem znowu ${after.join(' ')}`);
  const pk = nodeEngine(true, true);
  check(of(pk).includes('CUDZYSLOW_DRUKARSKI') && !of(pk, { picky: false }).includes('CUDZYSLOW_DRUKARSKI'),
    'picky: false w sprawdzeniu wyłącza reguły „picky” silnika zbudowanego z picky');
}
{
  const spellingOnly = ['TYPOS', 'SPELLING'];
  const q = 'Napewno przyjdę jutro - powiedziała cicho.';
  const all = ids(lt, q), only = lt.checkParagraphShown(q, { categories: spellingOnly }).map((h) => h.id).join(' ');
  check(all.includes('DYWIZ') && only === 'MORFOLOGIK_RULE_PL_PL', `kategorie (reguły XML i pisownia): ${q} → ${only}; wszystkie ${all}`);
  const r = 'kliknął i wyszedł';
  check(ids(lt, r).includes('UPPERCASE_SENTENCE_START') && lt.checkParagraphShown(r, { categories: spellingOnly }).length === 0,
    `kategorie (reguły Javy): ${r} → nic; wszystkie ${ids(lt, r)}`);
  // trafienia rozszerzeń też; pominięta pisownia nie zajmuje miejsca trafieniu w wolnym miejscu
  const s = 'Wczoraj przyszedł Kowalski i powiedział sie zaraz.';
  const typos = ext.checkParagraphShown(s, { categories: ['TYPOS'] }).map((h) => h.id).join(' ');
  const test = ext.checkParagraphShown(s, { categories: ['TEST'] }).map((h) => h.id).join(' ');
  check(typos === 'MORFOLOGIK_RULE_PL_PL' && test === 'TEST_PRZED TEST_WOLNE TEST_ZAJETE',
    `kategorie (rozszerzenia): TYPOS → ${typos}; TEST → ${test}`);
}
{
  ext.checkParagraphShown('Wczoraj padało.', { kind: 'poezja-test' });
  const k1 = (view as ParagraphView | null)?.context.kind;
  ext.checkParagraphShown('Wczoraj padało.');
  const k2 = (view as ParagraphView | null)?.context.kind;
  check(k1 === 'poezja-test' && k2 === undefined, `rodzaj tekstu w ParagraphView.context: ${k1}, bez kontekstu ${k2}`);
}
// dwa rozszerzenia: wynik jednego jest wejściem następnego
{
  const mark = (m: string): ExtensionFactory => () => ({
    grammarSuggestions: (hit, sugg) => (hit.id === 'DYWIZ' ? [m, ...sugg] : sugg),
    spellingSuggestions: (_w, _s, base) => [m, ...base()],
  });
  const two = nodeEngine(false, true, [mark('A'), mark('B')]);
  const g = two.checkParagraphShown('Czekamy na rozmowy o płacach - poinformowali związkowcy.').find((h) => h.id === 'DYWIZ')?.suggestions ?? [];
  const s = two.suggestSpelling('sie');
  check(g[0] === 'B' && g[1] === 'A' && s[0] === 'B' && s[1] === 'A', `kolejność rozszerzeń: reguła ${g.slice(0, 2).join(' ')}, pisownia ${s.slice(0, 2).join(' ')}`);
}
// co silnik daje rozszerzeniu
{
  const h = host as ExtensionHost | null;
  const forms = h?.synthesize?.('kot', 'subst:sg:nom:m2', 'subst:pl:nom:m2') ?? [];
  check(h !== null && h.extraQuotePairs && h.speller !== null && h.tagger.tag(['kota']).some((t) => t.readings.some((r) => r.lemma === 'kot')) && forms.includes('koty'),
    `ExtensionHost: tager, pisownia, extraQuotePairs, synteza (kot → ${forms.join(' ') || 'nic'})`);
}
// obiekt opcji zamiast listy rozszerzeń (dawny parametr) nie jest przyjmowany po cichu
{
  let threw = false;
  try { nodeEngine(false, true, { opcja: true }); } catch { threw = true; }
  check(threw, 'nodeEngine: obiekt opcji zamiast listy rozszerzeń — błąd');
}
process.exit(bad ? 1 : 0);
