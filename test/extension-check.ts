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
// zapis tekstu (od 0.6.0): mapa dochodzi do rozszerzenia bez zmian; silnik jej nie interpretuje
{
  const p = 'Wczoraj padało – i to jak — powiedział.';
  const zapis = { dash: '–', preset: 'Zestaw testowy' };
  const hs = ext.checkParagraphShown(p, { notation: zapis }).map((h) => `${h.id}@${h.from}`).join(' ');
  const n1 = (view as ParagraphView | null)?.context.notation;
  const plain = ext.checkParagraphShown(p).map((h) => `${h.id}@${h.from}`).join(' ');
  const n2 = (view as ParagraphView | null)?.context.notation;
  check(JSON.stringify(n1) === JSON.stringify(zapis) && n2 === undefined && hs === plain,
    `zapis tekstu w ParagraphView.context: ${JSON.stringify(n1)}, bez kontekstu ${n2}; trafienia silnika te same (${plain || 'nic'})`);
}
// kontekst z komunikatu `check` i klucz pamięci wyników wątku (src/worker.ts). Wątek przy wczytaniu przypisuje
// `self.onmessage`, więc w Node dostaje podstawiony `self` (jak w test/dist-check.ts).
{
  (globalThis as any).self = { postMessage() {}, onmessage: null };
  const { paragraphContext } = await import('../src/worker.ts');
  delete (globalThis as any).self;
  const key = (raw: unknown) => paragraphContext(raw).key;
  // klucz dla pełnego kontekstu bez zapisu, przepisany z src/worker.ts wydania 0.5.0
  const full = { names: ['Ksyla', 'Borowit', 'Ksyla'], picky: true, categories: ['TYPOS', 'SPELLING'], kind: 'prose' };
  const key050 = 'nBorowit\u0001Ksyla\u0002p1\u0002cSPELLING\u0001TYPOS\u0002kprose\u0000';
  check(key(undefined) === '' && key({}) === '' && key(full) === key050, 'klucz pamięci bez zapisu tekstu taki jak w 0.5.0');
  // pole bez par z wartością tekstową: kontekst i klucz jak bez pola
  const empty: unknown[] = [{}, { dash: 1, preset: null, x: true, y: { a: 'b' }, z: ['–'] }, ['–', '—'], null, '–', 7];
  const same = empty.every((n) => {
    const a = paragraphContext({ notation: n }), b = paragraphContext({ ...full, notation: n });
    return a.key === '' && !('notation' in a.context) && b.key === key050 && !('notation' in b.context);
  });
  check(same, 'zapis pusty, bez wartości tekstowych, tablica, null albo napis — kontekst i klucz jak bez pola');
  // tylko pary z wartością tekstową; kolejność kluczy nie zmienia klucza; zapis dochodzi na koniec klucza
  const a = paragraphContext({ notation: { preset: 'Książkowy', dash: '–', n: 5 } });
  const b = paragraphContext({ notation: { dash: '–', preset: 'Książkowy' } });
  check(JSON.stringify(a.context.notation) === '{"dash":"–","preset":"Książkowy"}' && a.key === b.key
    && a.key === 'zdash=–\u0001preset=Książkowy\u0000' && key({ ...full, notation: { dash: '–' } }) === key050.slice(0, -1) + '\u0002zdash=–\u0000',
    `zapis tekstu w kontekście: ${JSON.stringify(a.context.notation)}; klucz niezależny od kolejności, zapis na końcu klucza`);
  // ten sam akapit z dwiema różnymi mapami — dwa osobne wpisy pamięci
  const maps = [{ dash: '–' }, { dash: '—' }, { dash: '–', preset: 'Książkowy' }, { dash: '–', preset: 'Klasyczny' }, { preset: '–' }];
  const keys = new Set(maps.map((n) => key({ notation: n })));
  check(keys.size === maps.length && !keys.has(''), `różne mapy zapisu — różne klucze pamięci (${keys.size} z ${maps.length})`);
  // od 0.6.1: tryb rygorystyczny — tylko `true`; inne wartości jak bez pola (klucz z 0.6.0); `true` na końcu klucza
  const rig = paragraphContext({ ...full, notation: { dash: '–' }, rigorous: true });
  const off = [false, 'true', 1, null, {}].every((v) => { const c = paragraphContext({ ...full, rigorous: v }); return c.key === key050 && !('rigorous' in c.context); });
  check(rig.context.rigorous === true && rig.key === key050.slice(0, -1) + '\u0002zdash=–\u0002r1\u0000' && off && key({ rigorous: true }) === 'r1\u0000',
    `tryb rygorystyczny w kontekście wątku: ${JSON.stringify(rig.key)}; false, napis, liczba, null i obiekt jak bez pola`);
}
// od 0.6.1: odsiew trafień reguł Javy (`keepJava`) — trafienia zdaniowe i trafienia całego tekstu; widok trafienia
// i akapitu taki jak przy regułach XML; `keepGrammar` dalej ich nie dostaje
{
  const seen: string[] = [];
  let javaView: ParagraphView | null = null;
  const onlyJava: ExtensionFactory = () => ({
    keepJava: (hit, p) => { seen.push(`${hit.id}@${hit.from}-${hit.to}${hit.textLevel ? ':t' : ''}`); javaView = p; return hit.id !== 'UPPERCASE_SENTENCE_START' && hit.id !== 'PL_UNPAIRED_BRACKETS'; },
    keepGrammar: (hit) => { if (hit.id === 'UPPERCASE_SENTENCE_START' || hit.id === 'PL_UNPAIRED_BRACKETS') seen.push('keepGrammar:' + hit.id); return true; },
  });
  const j = nodeEngine(false, true, [onlyJava]);
  const p = 'Wczoraj padało , padało. dziś też (i jutro.';
  const before = ids(lt, p), after = ids(j, p);
  check(before.includes('UPPERCASE_SENTENCE_START') && before.includes('PL_UNPAIRED_BRACKETS')
    && !after.includes('UPPERCASE_SENTENCE_START') && !after.includes('PL_UNPAIRED_BRACKETS')
    && before.includes('COMMA_PARENTHESIS_WHITESPACE') && after.includes('COMMA_PARENTHESIS_WHITESPACE')
    && seen.some((s) => s.startsWith('COMMA_PARENTHESIS_WHITESPACE@') && !s.endsWith(':t'))
    && seen.some((s) => s.startsWith('UPPERCASE_SENTENCE_START@25-') && s.endsWith(':t')) && seen.some((s) => s.startsWith('PL_UNPAIRED_BRACKETS@') && s.endsWith(':t'))
    && !seen.some((s) => s.startsWith('keepGrammar:')) && (javaView as ParagraphView | null)?.text === p,
    `keepJava: ${p} → ${after || 'nic'}; bez rozszerzenia ${before}; hak widział ${seen.join(' ')}`);
  // bez haka (rozszerzenie bez `keepJava`) trafienia reguł Javy jak w 0.6.0
  const none = nodeEngine(false, true, [() => ({ keepGrammar: () => true })]);
  check(ids(none, p) === before, `rozszerzenie bez keepJava: ${ids(none, p)} (jak bez rozszerzenia)`);
  // kategoria wyłączona w kontekście: hak nie dostaje trafienia
  seen.length = 0;
  j.checkParagraphShown(p, { categories: ['TYPOS'] });
  check(seen.length === 0, `keepJava po filtrze kategorii: ${seen.join(' ') || 'nic'}`);
}
// od 0.6.1: tryb rygorystyczny dochodzi do rozszerzenia bez zmian; silnik go nie interpretuje
{
  const p = 'Wczoraj padało – i to jak — powiedział.';
  const hs = ext.checkParagraphShown(p, { rigorous: true }).map((h) => `${h.id}@${h.from}`).join(' ');
  const r1 = (view as ParagraphView | null)?.context.rigorous;
  const plain = ext.checkParagraphShown(p).map((h) => `${h.id}@${h.from}`).join(' ');
  const r2 = (view as ParagraphView | null)?.context.rigorous;
  check(r1 === true && r2 === undefined && hs === plain, `tryb rygorystyczny w ParagraphView.context: ${r1}, bez kontekstu ${r2}; trafienia te same`);
}
// od 0.6.2: odsiew po odsiewie nakładania (`keepShown`) — zdjęte trafienie dalej zasłania to, co zasłaniało;
// zdjęte w `keepGrammar` odsłania trafienie pod sobą; wolne miejsce dostają `hitsInFreeSlots`
{
  const p = 'Czekamy na rozmowy o płacach - poinformowali związkowcy.';
  const cover = own('TEST_ZASLONA', 11, 44, 'zasłona');
  const seen: string[] = [];
  let shownHost: ExtensionHost | null = null;
  const shadow: ExtensionFactory = (h) => {
    shownHost = h;
    return {
      hitsBeforeOverlap: () => [cover],
      keepShown: (hit) => { seen.push(hit.id); return hit.id !== 'TEST_ZASLONA'; },
    };
  };
  const early: ExtensionFactory = () => ({ hitsBeforeOverlap: () => [], keepGrammar: () => true });
  const free: ExtensionFactory = () => ({
    hitsBeforeOverlap: () => [cover],
    keepShown: (hit) => hit.id !== 'TEST_ZASLONA',
    hitsInFreeSlots: () => [own('TEST_WOLNE', 19, 28, 'wolne')],
  });
  const base = ids(lt, p), shadowed = ids(nodeEngine(false, true, [shadow]), p);
  const covered = ids(nodeEngine(false, true, [() => ({ hitsBeforeOverlap: () => [cover] })]), p);
  check(base.includes('DYWIZ') && covered === 'TEST_ZASLONA' && shadowed === '' && seen.join(' ') === 'TEST_ZASLONA'
    && (shownHost as ExtensionHost | null)?.keepsShown === true,
    `keepShown: ${p} → ${shadowed || 'nic'} (z zasłoną ${covered}, bez niej ${base}); hak widział ${seen.join(' ')}`);
  check(ids(nodeEngine(false, true, [early]), p) === base, `rozszerzenie bez keepShown: jak bez rozszerzenia (${base})`);
  check(ids(nodeEngine(false, true, [free]), p) === 'TEST_WOLNE', `keepShown zwalnia miejsce dla hitsInFreeSlots`);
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
