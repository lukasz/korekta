// SPDX-License-Identifier: LGPL-2.1-or-later
// Zbudowane wydanie (dist/korekta/<wersja>/) przez protokół wątku, tak jak użyje go przeglądarka: init z manifestu
// (z kontrolą rozmiaru i SHA-256), sprawdzenie akapitów wobec silnika z src/, podpowiedzi, słownik projektu,
// odrzucenie uszkodzonego pliku. Wątek działa w tym samym procesie (podstawiony `self` i `fetch`).
// Użycie: npm run build && node test/dist-check.ts
import { existsSync, readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { CORPORA, TEST_DATA, nodeEngine, paragraphs } from './node-engine.ts';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const DIST = `dist/korekta/${version}/`;
const BASE = `https://splot.test/korekta/${version}/`;
let corrupt: string | null = null;
let staleOnly: string | null = null;
let decodedByServer: string | null = null;

const inbox: any[] = [];
const waiters: Array<(m: any) => void> = [];
const self_ = {
  onmessage: null as ((e: { data: any }) => void) | null,
  postMessage(m: any) { const w = waiters.shift(); if (w) w(m); else inbox.push(m); },
};
(globalThis as any).self = self_;
(globalThis as any).fetch = async (input: URL | string) => {
  const url = new URL(String(input));
  if (!url.href.startsWith(BASE)) return new Response('nie ten adres', { status: 404 });
  const path = url.pathname.slice(new URL(BASE).pathname.length);
  const bypass = url.searchParams.has('r');
  // jak CF Pages dla brakującego pliku: strona aplikacji z kodem 200 (staleOnly: tylko z pamięci podręcznej)
  if (path === corrupt || (path === staleOnly && !bypass)) return new Response('<!doctype html><title>Splot</title>', { status: 200 });
  // serwer z Content-Encoding: gzip — przeglądarka oddaje treść już rozpakowaną
  if (path === decodedByServer) return new Response(gunzipSync(readFileSync(DIST + path)));
  return new Response(readFileSync(DIST + path));
};
const next = () => new Promise<any>((res) => { const m = inbox.shift(); if (m) res(m); else waiters.push(res); });
const send = (m: any) => self_.onmessage!({ data: m });

await import(`../${DIST}engine/worker.js`);
let bad = false;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'OK ' : 'BŁĄD'} ${what}`); if (!ok) bad = true; };

send({ type: 'init', base: BASE });
const ready = await next();
check(ready.type === 'ready' && ready.version === version, `start wydania ${version} (pobranie ${ready.ms?.fetch} ms, budowa ${ready.ms?.build} ms)`);

// wątek ma poprawkę Splota w regule nawiasów (“…” i „…" jako pary) — silnik wzorcowy z src/ też
const ref = nodeEngine(false, true);
for (const name of CORPORA) {
  const paras = paragraphs(`${TEST_DATA}${name}.txt`);
  send({ type: 'check', id: 1, paragraphs: paras });
  const r = await next();
  const same = r.type === 'checked' && paras.every((p, i) => JSON.stringify(r.results[i]) === JSON.stringify(ref.checkParagraphShown(p)));
  check(same, `${name}: ${paras.length} akapitów identycznych z silnikiem z src/`);
}

send({ type: 'suggest', id: 2, word: 'Wogóle', sentenceStart: true });
const sg = await next();
check(sg.type === 'suggested' && sg.id === 2 && JSON.stringify(sg.suggestions) === JSON.stringify(ref.suggestSpelling('Wogóle', true)), `podpowiedzi: ${sg.suggestions?.slice(0, 3).join(', ')}`);

const text = 'Spojrzał na Borowita i Borowtia, a potem na Ksyla.';
send({ type: 'check', id: 3, paragraphs: [text] });
const before = (await next()).results[0].filter((h: any) => h.kind === 'spelling').length;
send({ type: 'userWords', id: 4, entries: [{ word: 'Borowit', like: 'Hipolit' }, { word: 'Ksyl', exact: true }, { word: 'Ksyla', exact: true }, { word: 'Las' }] });
const uw = await next();
send({ type: 'check', id: 5, paragraphs: [text] });
const after = (await next()).results[0].filter((h: any) => h.kind === 'spelling');
check(uw.type === 'userWordsSet' && before === 3 && after.length === 1 && text.slice(after[0].from, after[0].to) === 'Borowtia',
  `słownik projektu: podkreśleń pisowni ${before} → ${after.length} (zostaje literówka), formy „Borowit”: ${uw.results?.[0]?.forms}`);
send({ type: 'suggest', id: 6, word: 'Borowtia', sentenceStart: false });
const sg2 = await next();
check(uw.results?.[3]?.word === 'Las', `znane słowo („Las”): dodane tylko formy nieznane pisowni (${uw.results?.[3]?.forms})`);
check(sg2.suggestions?.[0] === 'Borowita', `podpowiedź ze słownika projektu: ${sg2.suggestions?.slice(0, 2).join(', ')}`);

// Słowo znane pisowni w innym znaczeniu: imię „Kwarcyt” (słownik zna skałę „kwarcyt”, „kwarcytu”). Dostaje odmianę,
// ale tylko formy nieznane trafiają do słownika projektu — znane zostają przy odczytaniach ze słownika, więc
// podkreślenia reguł gramatycznych się nie zmieniają.
const kw = 'Spotkała Kwarcyta przy kwarcycie, a potem Kwarcytowi dała kwarcyt. Szli przez las i w lesie zabłądzili.';
const kwParas = [kw, 'Raz wraz przerywały jazdę popsute mosty.'];
send({ type: 'userWords', id: 30, entries: [] });
await next();
send({ type: 'check', id: 31, paragraphs: kwParas });
const kwBefore = (await next()).results;
// nazwa równa rzeczownikowi: formy osobowe na jego własnym temacie — „Most” dostaje nowe, formy „Orła” („Orłowie”)
// pisownia już zna, więc nowych nie ma (i nie ma błędnych z cudzej odmiany: „Orzła”); „talizman” (małą literą) bez form
send({ type: 'userWords', id: 32, entries: [{ word: 'Kwarcyt' }, { word: 'Las' }, { word: 'Most' }, { word: 'Orzeł' }, { word: 'talizman' }] });
const kwSet = await next();
send({ type: 'check', id: 33, paragraphs: kwParas });
const kwAfter = (await next()).results;
const spellW = (hs: any[]) => hs.filter((h) => h.kind === 'spelling').map((h) => kw.slice(h.from, h.to));
const grammarK = (rs: any[][]) => JSON.stringify(rs.map((hs) => hs.filter((h) => h.kind === 'grammar').map((h) => `${h.id}@${h.from}`)));
const formsOf = (w: string) => kwSet.results?.find((r: any) => r.word === w)?.forms;
check(spellW(kwBefore[0]).includes('Kwarcyta') && spellW(kwAfter[0]).length === 0 && formsOf('Kwarcyt') > 0,
  `znane słowo w innym znaczeniu („Kwarcyt”): pisownia ${spellW(kwBefore[0]).join(', ') || 'nic'} → ${spellW(kwAfter[0]).join(', ') || 'nic'}, nowe formy: ${formsOf('Kwarcyt')}`);
check(formsOf('Orzeł') === 0 && formsOf('talizman') === 0 && formsOf('Most') > 0,
  `nowe formy tylko nieznane pisowni i tylko dla nazw: Orzeł ${formsOf('Orzeł')}, talizman ${formsOf('talizman')}; Most ${formsOf('Most')}`);
check(grammarK(kwAfter).includes('RAZ_WRAZ') && grammarK(kwBefore) === grammarK(kwAfter), `…a reguły gramatyczne bez zmian (${grammarK(kwAfter)})`);

// tryWord: czy sam wpis sprawi, że pisownia przyjmie daną formę — bez zmiany słownika projektu silnika
const tries: [object, string][] = [[{ word: 'Kwarcyt' }, 'Kwarcyta'], [{ word: 'Borowit', exact: true }, 'Borowita'],
  [{ word: 'Borowit' }, 'Borowita'], [{ word: 'kwarcyt' }, 'kwarcyta']];
const tried: boolean[] = [];
for (const [entry, form] of tries) {
  send({ type: 'tryWord', id: 40, entry, form });
  tried.push((await next()).accepted);
}
send({ type: 'check', id: 41, paragraphs: kwParas });
const kwAgain = (await next()).results;
check(tried[0] === true && tried[1] === false && tried[2] === true && JSON.stringify(kwAgain) === JSON.stringify(kwAfter),
  `próba wpisu: Kwarcyt→Kwarcyta ${tried[0]}, Borowit (dokładnie)→Borowita ${tried[1]}, Borowit→Borowita ${tried[2]}, ` +
  `kwarcyt→kwarcyta ${tried[3]}; słownik projektu bez zmian`);

// odmiana wymyślonych nazw bez podanego wzorca: dobór po końcówce (build/name-models.json)
send({ type: 'userWords', id: 7, entries: [{ word: 'Borowit' }, { word: 'Ksylański' }, { word: 'Ksyla' }] });
const auto = await next();
const named = 'Spotkała Borowita i Ksylańskiego, potem rozmawiała z Ksylą o Borowicie.';
send({ type: 'check', id: 8, paragraphs: [named] });
const namedHits = (await next()).results[0].filter((h: any) => h.kind === 'spelling').map((h: any) => named.slice(h.from, h.to));
check(namedHits.length === 0, `odmiana nazw bez wzorca: ${auto.results.map((r: any) => `${r.word}~${r.model}`).join(', ')}; podkreślone: ${namedHits.join(', ') || 'nic'}`);

// nazwa podana w dopełniaczu liczby mnogiej („Lud Miralitów”) i nazwisko równe rzeczownikowi („Kamień”)
send({ type: 'userWords', id: 9, entries: [{ word: 'Lud' }, { word: 'Miralitów' }, { word: 'Kamień' }] });
const groups = await next();
const grouped = 'Dom Kamieniów stał pusty, a z Miralitami nikt nie rozmawiał, nawet z jednym Miralitamy.';
send({ type: 'check', id: 10, paragraphs: [grouped] });
const groupedHits = (await next()).results[0].filter((h: any) => h.kind === 'spelling').map((h: any) => grouped.slice(h.from, h.to));
check(JSON.stringify(groupedHits) === '["Miralitamy"]', `nazwa grupy i nazwisko rodziny: ${groups.results.map((r: any) => `${r.word} +${r.forms}`).join(', ')}; podkreślone: ${groupedHits.join(', ') || 'nic'}`);

// od 0.5.0: rodzaj nazwy (`entity`) — formy osobowe tylko dla osób i grup; nieznana wartość jak brak pola (0.4.1)
const kinded = 'Miastowie z Dębiczowa pomogli Miralitom, a Dębiczom nie.';
const spellingIn = async (id: number, entries: object[]) => {
  send({ type: 'userWords', id, entries });
  await next();
  send({ type: 'check', id: id + 1, paragraphs: [kinded] });
  return (await next()).results[0].filter((h: any) => h.kind === 'spelling').map((h: any) => kinded.slice(h.from, h.to)).join(' ');
};
const withKinds = await spellingIn(11, [{ word: 'Miasto', entity: 'place' }, { word: 'Dębiczów', entity: 'place' }, { word: 'Miralitów', entity: 'group' }]);
const withoutKinds = await spellingIn(13, [{ word: 'Miasto' }, { word: 'Dębiczów' }, { word: 'Miralitów' }]);
const oddKinds = await spellingIn(15, [{ word: 'Miasto', entity: 'miasto' }, { word: 'Dębiczów', entity: 7 }, { word: 'Miralitów', entity: null }]);
check(withKinds === 'Miastowie Dębiczom' && withoutKinds === '' && oddKinds === '',
  `rodzaj nazwy: miejsca „Miasto”, „Dębiczów”, grupa „Miralitów” — podkreślone „${withKinds}”; bez rodzaju „${withoutKinds}”; nieznany rodzaj „${oddKinds}”`);
const kindTries: [object, string][] = [[{ word: 'Dębiczów', entity: 'person' }, 'Dębiczom'], [{ word: 'Dębiczów', entity: 'place' }, 'Dębiczom'],
  [{ word: 'Dębiczów', entity: 'place' }, 'Dębiczowa'], [{ word: 'Kwarcyt', entity: 'other' }, 'Kwarcyta'],
  [{ word: 'Kwarcyt', entity: 'thing' }, 'Kwarcyta'], [{ word: 'Kwarcyt', entity: 'thing' }, 'Kwarcytowie']];
const kindTried: boolean[] = [];
for (const [entry, form] of kindTries) {
  send({ type: 'tryWord', id: 42, entry, form });
  kindTried.push((await next()).accepted);
}
check(JSON.stringify(kindTried) === '[true,false,true,false,true,false]',
  `próba wpisu z rodzajem: osoba Dębiczów→Dębiczom, miejsce →Dębiczom, miejsce →Dębiczowa, inne Kwarcyt→Kwarcyta, rzecz →Kwarcyta, rzecz →Kwarcytowie: ${kindTried.join(', ')}`);
send({ type: 'inflect', id: 43, entry: { word: 'Kwarcyt', entity: 'place' } });
const placeShown = await next();
send({ type: 'inflect', id: 44, entry: { word: 'Dębiczów', entity: 'place' } });
const placeForms = (await next()).forms as [string, string][];
send({ type: 'inflect', id: 46, entry: { word: 'Kwarcyt', entity: 'thing' } });
const thingForms = ((await next()).forms as [string, string][]).map(([f]) => f);
check(JSON.stringify(placeShown.forms) === '[["Kwarcyt",""]]' && placeForms.some(([f]) => f === 'Dębiczowa') && !placeForms.some(([f]) => f === 'Dębiczom')
  && thingForms.includes('Kwarcyta') && thingForms.includes('Kwarcytu') && !thingForms.includes('Kwarcytowie'),
  `odmiana do pokazania z rodzajem: miejsce „Kwarcyt” samo, miejsce „Dębiczów” ${placeForms.length} form bez form grupy, rzecz „Kwarcyt”: ${thingForms.join(' ')}`);

// zła odpowiedź z pamięci podręcznej (adres z wersją, zapamiętany przed wdrożeniem): ponowienie z pominięciem pamięci
staleOnly = 'data/grammar.gz';
send({ type: 'init', base: BASE });
const healed = await next();
check(healed.type === 'ready', 'zła odpowiedź z pamięci podręcznej: ponowienie pobrania i start');
staleOnly = 'manifest.json';
send({ type: 'init', base: BASE });
check((await next()).type === 'ready', 'to samo dla manifest.json');
staleOnly = null;

decodedByServer = 'data/polish.dict.gz';
send({ type: 'init', base: BASE });
check((await next()).type === 'ready', 'plik rozpakowany już przez przeglądarkę (Content-Encoding: gzip) też przyjęty');
decodedByServer = null;

// inflect: odmiana wpisu do pokazania (wszystkie formy, także znane słownikowi), bez zmiany słownika projektu silnika
const spellingOf = (p: string, hs: any[]) => hs.filter((h) => h.kind === 'spelling').map((h) => p.slice(h.from, h.to));
const inflected: Record<string, any> = {};
for (const entry of [{ word: 'Borowit', like: 'Hipolit' }, { word: 'Kwarcyt' }, { word: 'Ksyl', exact: true }, { word: 'Lorem ipsum' }, { word: 'Orzeł' }, { word: 'Pole' }, { word: 'Borowit' }, { word: 'Miralitów' }]) {
  send({ type: 'inflect', id: 45, entry });
  const r = await next();
  inflected[`${entry.word}${'like' in entry ? '~' + entry.like : ''}`] = r;
}
const fs = (k: string) => (inflected[k]?.forms ?? []) as [string, string][];
const has = (k: string, form: string, tag: string) => fs(k).some(([f, t]) => f === form && t.includes(tag));
check(inflected['Borowit~Hipolit']?.type === 'inflected' && inflected['Borowit~Hipolit'].model === 'Hipolit' && !inflected['Borowit~Hipolit'].auto
  && has('Borowit~Hipolit', 'Borowit', 'sg:nom') && has('Borowit~Hipolit', 'Borowita', 'sg:gen') && has('Borowit~Hipolit', 'Borowicie', 'sg:loc'),
  `odmiana wpisu: Borowit jak Hipolit → ${fs('Borowit~Hipolit').length} form (${fs('Borowit~Hipolit').slice(0, 3).map(([f]) => f).join(', ')}…)`);
check(inflected['Borowit']?.auto === true && inflected['Borowit'].model !== null, `odmiana z wzorcem dobranym automatycznie: Borowit ~ ${inflected['Borowit']?.model}`);
check(has('Kwarcyt', 'Kwarcyt', 'sg:nom') && has('Kwarcyt', 'Kwarcyta', 'sg:gen') && has('Kwarcyt', 'Kwarcytowi', 'sg:dat'),
  `odmiana słowa znanego w innym znaczeniu: Kwarcyt → ${fs('Kwarcyt').length} form, także znane („Kwarcyt”)`);
check(JSON.stringify(fs('Ksyl')) === '[["Ksyl",""]]' && JSON.stringify(fs('Lorem ipsum')) === '[["Lorem ipsum",""]]' && JSON.stringify(fs('Pole')) === '[["Pole",""]]',
  'bez odmiany: forma dokładna, fraza, słowo znane bez form osobowych (Pole)');
check(has('Orzeł', 'Orła', 'sg:gen') && has('Orzeł', 'Orłowie', 'pl:nom') && !fs('Orzeł').some(([f]) => f === 'Orzła'),
  `odmiana nazwy równej rzeczownikowi o zmiennym temacie: Orzeł → ${fs('Orzeł').length} form na temacie ze słownika („Orła”, „Orłowie”)`);
check(has('Miralitów', 'Miralitami', 'pl:inst') && has('Miralitów', 'Miralitów', 'pl:gen') && has('Miralitów', 'Miralitowa', 'sg:gen'),
  `odmiana nazwy w dopełniaczu liczby mnogiej: Miralitów → ${fs('Miralitów').length} form (grupa „Miralitami” i nazwa miejscowa „Miralitowa”)`);
const extText = 'Spojrzał na Borowita.';
send({ type: 'check', id: 46, paragraphs: [extText] });
check(JSON.stringify(spellingOf(extText, (await next()).results[0])) === '["Borowita"]', 'po inflect słownik projektu silnika bez zmian');

// rozszerzenia z init: wczytane i użyte; nieudane (brak pliku, błąd przy budowie) pominięte, silnik startuje bez nich
const extUrl = (f: string) => pathToFileURL(`test/rozszerzenia/${f}`).href;
send({ type: 'init', base: BASE, extensions: [{ url: extUrl('dobre.js'), options: { words: ['Borowita'] } }] });
const withExt = await next();
send({ type: 'check', id: 50, paragraphs: [extText] });
const extHits = spellingOf(extText, (await next()).results[0]);
check(withExt.type === 'ready' && withExt.extensions?.length === 1 && withExt.extensions[0].name === 'test' && withExt.extensions[0].version === '1' && extHits.length === 0,
  `rozszerzenie z init: ${withExt.extensions?.map((x: any) => `${x.name} ${x.version}`).join(', ')}; podkreślenia pisowni: ${extHits.join(', ') || 'nic'}`);
// kontekst akapitu (`check` z context.names) dochodzi do rozszerzenia; ten sam tekst bez kontekstu nie bierze wyniku z pamięci
const ctxText = 'Spojrzał na Ksyla i Borowita.';
send({ type: 'check', id: 52, paragraphs: [ctxText], context: { names: ['Ksyla'] } });
const withCtx = spellingOf(ctxText, (await next()).results[0]);
send({ type: 'check', id: 53, paragraphs: [ctxText] });
const withoutCtx = spellingOf(ctxText, (await next()).results[0]);
check(withCtx.length === 0 && JSON.stringify(withoutCtx) === '["Ksyla"]',
  `kontekst akapitu w rozszerzeniu: z names [Ksyla] ${withCtx.join(', ') || 'nic'}, bez kontekstu ${withoutCtx.join(', ') || 'nic'}`);
// od 0.4.0: rodzaj tekstu dochodzi do rozszerzenia także bez nazw; picky i kategorie w jednym sprawdzeniu; każde pole
// kontekstu oddziela wyniki w pamięci wątku (ten sam tekst w innym kontekście liczony od nowa)
send({ type: 'check', id: 54, paragraphs: [ctxText], context: { kind: 'bez-pisowni' } });
const kindHits = spellingOf(ctxText, (await next()).results[0]);
check(kindHits.length === 0, `rodzaj tekstu bez nazw w rozszerzeniu: ${kindHits.join(', ') || 'nic'} (bez kontekstu ${withoutCtx.join(', ')})`);
const pickyText = 'Kliknął przycisk "Zapisz" i wyszedł.';
const idsOf = async (id: number, context?: object) => {
  send({ type: 'check', id, paragraphs: [pickyText], ...(context ? { context } : {}) });
  return ((await next()).results[0] as { id: string }[]).map((h) => h.id);
};
const plainIds = await idsOf(55), pickyIds = await idsOf(56, { picky: true }), againIds = await idsOf(57);
const typosIds = await idsOf(58, { picky: true, categories: ['TYPOS'] });
check(!plainIds.includes('CUDZYSLOW_DRUKARSKI') && pickyIds.includes('CUDZYSLOW_DRUKARSKI') && JSON.stringify(againIds) === JSON.stringify(plainIds) && typosIds.length === 0,
  `picky i kategorie w wątku: ${pickyIds.join(' ')}; bez ${plainIds.join(' ') || 'nic'}; potem znowu ${againIds.join(' ') || 'nic'}; tylko TYPOS ${typosIds.join(' ') || 'nic'}`);
// od 0.6.0: zapis tekstu (`context.notation`) dochodzi do rozszerzenia; dwie różne mapy to dwa wpisy pamięci wątku
// (gdyby klucz był wspólny, druga mapa dostałaby wynik pierwszej), a mapa bez wartości tekstowych działa jak brak pola
const spellingWith = async (id: number, notation?: unknown) => {
  send({ type: 'check', id, paragraphs: [ctxText], ...(notation !== undefined ? { context: { notation } } : {}) });
  return spellingOf(ctxText, (await next()).results[0]).join(' ');
};
const zOff = await spellingWith(60, { pisownia: 'bez', dash: '–' }), zOn = await spellingWith(61, { pisownia: 'z', dash: '–' });
const zOffAgain = await spellingWith(62, { dash: '–', pisownia: 'bez' }), zNone = await spellingWith(63, { pisownia: 1 }), zPlain = await spellingWith(64);
check(zOff === '' && zOn === 'Ksyla' && zOffAgain === '' && zNone === 'Ksyla' && zPlain === 'Ksyla',
  `zapis tekstu w wątku: pisownia=bez „${zOff}”, pisownia=z „${zOn}”, znowu bez (inna kolejność kluczy) „${zOffAgain}”, ` +
  `bez wartości tekstowych „${zNone}”, bez kontekstu „${zPlain}”`);
send({ type: 'init', base: BASE, extensions: [{ url: extUrl('brak.js') }, { url: extUrl('zle.js') }] });
const startMsgs: any[] = [];
for (let m = await next(); ; m = await next()) { startMsgs.push(m); if (m.type === 'ready' || m.type === 'failed') break; }
const failedExt = startMsgs.filter((m) => m.type === 'extensionFailed').map((m) => `${m.url.split('/').pop()}:${m.stage}`).sort();
const lastStart = startMsgs[startMsgs.length - 1];
send({ type: 'check', id: 51, paragraphs: [extText] });
const noExtHits = spellingOf(extText, (await next()).results[0]);
check(JSON.stringify(failedExt) === '["brak.js:load","zle.js:build"]' && lastStart.type === 'ready' && lastStart.extensions?.length === 0
  && JSON.stringify(noExtHits) === '["Borowita"]',
  `nieudane rozszerzenia pominięte (${failedExt.join(', ')}), silnik bez nich: ${noExtHits.join(', ')}`);

// plik zły także bez pamięci podręcznych: start ma się nie udać, bez budowy silnika z takich danych
corrupt = 'data/grammar.gz';
send({ type: 'init', base: BASE });
const failed = await next();
check(failed.type === 'failed' && failed.stage === 'load', `uszkodzony plik odrzucony: ${failed.message}`);

// Wydanie trafia do przeglądarki użytkownika, więc musi nieść licencje i noty autorów (LGPL §6, BSD, MIT)
// oraz adres źródeł w manifeście.
const licenseFiles = ['LICENSE.txt', 'NOTICE.md', 'licenses/Morfologik-BSD.txt', 'licenses/segment-MIT.txt',
  'licenses/PoliMorf-README.txt', 'licenses/sjp-hunspell-README.txt'];
const missing = licenseFiles.filter((f) => !existsSync(DIST + f) || statSync(DIST + f).size === 0);
check(missing.length === 0, `licencje w wydaniu${missing.length ? ` — brak: ${missing.join(', ')}` : ''}`);
const lgpl = readFileSync(DIST + 'LICENSE.txt', 'utf8');
check(lgpl.includes('GNU LESSER GENERAL PUBLIC LICENSE') && lgpl.includes('Version 2.1'), 'LICENSE.txt to tekst LGPL 2.1');
const mf = JSON.parse(readFileSync(DIST + 'manifest.json', 'utf8'));
check(mf.license === 'LGPL-2.1-or-later' && /^https:\/\//.test(mf.source ?? ''), `manifest: licencja ${mf.license}, źródła ${mf.source}`);
process.exit(bad ? 1 : 0);
