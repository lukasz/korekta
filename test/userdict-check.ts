// SPDX-License-Identifier: LGPL-2.1-or-later
// Słownik projektu (src/userdict.ts): formy, które wnosi wpis dodany tak jak w wątku (UserDictionary.addEntry) —
// nazwa równa słowu ze słownika, nazwa podana w dopełniaczu liczby mnogiej, odmiana przez analogię — i ich skutek
// w sprawdzaniu akapitu. Nazwy w przypadkach są zmyślone.
// Użycie: npm run compile && node test/userdict-check.ts
import { nodeEngine } from './node-engine.ts';
import type { EntityKind, UserDictionary } from '../src/userdict.ts';

let bad = false;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'OK ' : 'BŁĄD'} ${what}`); if (!ok) bad = true; };

const e = nodeEngine(false, true);
const known = (f: string) => e.speller !== null && !e.speller.isMisspelled(f);
/** Słownik z wpisami dodanymi jak w wątku. */
function dict(...words: string[]): UserDictionary {
  const ud = e.createUserDictionary();
  for (const word of words) ud.addEntry({ word }, known);
  return ud;
}
/** Czy pisownia z tym słownikiem przyjmuje formę (słownik projektu albo główny). */
const ok = (ud: UserDictionary, f: string) => ud.accepts(f) || known(f);
function forms(ud: UserDictionary, yes: string[], no: string[], what: string): void {
  const missing = yes.filter((f) => !ok(ud, f));
  const extra = no.filter((f) => ok(ud, f));
  check(missing.length === 0 && extra.length === 0, `${what}${missing.length ? ` — brak: ${missing.join(' ')}` : ''}${extra.length ? ` — przyjęte: ${extra.join(' ')}` : ''}`);
}

// 1. nazwa równa rzeczownikowi ze słownika: formy osobowe na jego własnym temacie
{
  const ud = dict('Kamień');
  forms(ud, ['Kamieniów', 'Kamieniowie', 'Kamieniami', 'Kamienia', 'Kamieniowi'], ['Kamieńów', 'Kamieńowie', 'Kamienią', 'kamieniów'],
    'nazwisko równe rzeczownikowi („Kamień”): liczba mnoga rodziny, bez form z cudzej odmiany i bez form małą literą');
  check(ud.readings('Kamieniów')?.some((r) => r.lemma === 'Kamień' && r.pos === 'subst:pl:gen:m1') === true, 'forma osobowa ma odczytanie z lematem nazwy („Kamieniów”: Kamień, dopełniacz liczby mnogiej)');
  check(ud.readings('Kamienia') === null && ud.readings('Kamień') === null, 'formy znane pisowni zostają przy odczytaniach ze słownika („Kamienia”, „Kamień”)');
}
forms(dict('Kwarcyt'), ['Kwarcyta', 'Kwarcytowie'], ['Kwarcyci', 'kwarcyta'], 'rzeczownik męski z dopełniaczem na -u („Kwarcyt”): dopełniacz i biernik osoby na -a');
forms(dict('kwarcyt'), [], ['kwarcyta', 'Kwarcyta'], 'słowo pospolite małą literą nie dostaje form osobowych („kwarcyt”)');
forms(dict('Orzeł'), ['Orłowie'], ['Orzła', 'Orzłowie'], 'wymiana w temacie jak w słowniku („Orzeł” → „Orłowie”)');
forms(dict('Premier'), ['Premierowie'], [], 'rzeczownik męski, który ma też nieodmienną postać żeńską („pani premier”), odmienia się jak męski');
{
  const ud = dict('Guru', 'Emu', 'Zulu', 'Jury', 'Hobby', 'Kamikadze');
  forms(ud, [], ['Gura', 'Gurowie', 'Gurów', 'Emowi', 'Zulowie', 'Hobbowie'], 'rzeczownik nieodmienny inny niż na -o nie dostaje form');
  for (const w of ['Guru', 'Emu', 'Zulu', 'Jury', 'Hobby', 'Kamikadze']) check(ud.entryForms(w).length === 0, `„${w}” (nieodmienne) nie wnosi form`);
}
{
  const ud = dict('Zorza');
  forms(ud, ['Zorzowie', 'Zorzów'], [], 'rzeczownik na -a („Zorza”): liczba mnoga rodziny');
  check(ud.entryForms('Zorza').every(([, t]) => t.includes(':pl:')) && !ud.accepts('Zorzowi'), 'rzeczownik na -a nie dostaje form liczby pojedynczej (odmienia się jak słowo pospolite)');
}
{
  const ud = dict('Głębia', 'Pole', 'Strzemię', 'Radość', 'Kolej', 'Zielony', 'Euro', 'Bratowa', 'Robić');
  forms(ud, ['Głębiowie'], ['Głębii', 'Strzemięta', 'Radościowie', 'Koleja'],
    'bez form z cudzej odmiany: „Głębii” z analogii do imion na -ia, „Strzemięta”, męska odmiana rzeczownika żeńskiego („Koleja”)');
  check(['Pole', 'Strzemię', 'Radość', 'Kolej', 'Zielony', 'Euro', 'Bratowa', 'Robić'].every((w) => ud.entryForms(w).length === 0),
    'bez form: rzeczownik nijaki na -e i na -ę, żeński na spółgłoskę, przymiotnik, nieodmienny, odmieniany jak przymiotnik, czasownik');
}
{
  const ud = dict('Sitko', 'Masło', 'Miasto', 'Awokado');
  forms(ud, ['Sitki', 'Sitce', 'Sitkę', 'Sitką', 'Sitkowie', 'Sitków', 'Masły', 'Masłę', 'Masłą'], ['Sitkią', 'sitkę', 'Miastą', 'Miastę', 'Awokadę', 'Awokadowie'],
    'nazwisko na -o („Sitko”, „Masło”): liczba pojedyncza jak rzeczownik żeński; nie dla każdego słowa na -o („Miasto”) i nie dla nieodmiennego („Awokado”)');
  check(ud.readings('Sitkę')?.some((r) => r.lemma === 'Sitko' && r.pos === 'subst:sg:acc:m1') === true, '„Sitkę”: biernik nazwiska „Sitko”');
}
forms(dict('Żuraw'), ['Żurawia', 'Żurawiowie', 'Żurawa', 'Żurawem', 'Żurawowi', 'Żurawowie', 'Żurawów'], ['Żurawę', 'żurawa'],
  'temat miękki tylko w odmianie („Żuraw”): nazwisko także w wariancie twardym („Żurawa” obok „Żurawia”)');

// 2. nazwa podana w dopełniaczu liczby mnogiej
{
  const ud = dict('Miralitów');
  forms(ud, ['Miralitów', 'Miralitom', 'Miralitami', 'Miralitach', 'Miralitowie', 'Miralici', 'Miralita', 'Miralitę', 'Miralitem'], ['Miralitamy', 'Miralitow', 'Miralitóm', 'miralitami'],
    'grupa znana z dopełniacza liczby mnogiej („Lud Miralitów”): liczba mnoga i obie podstawy („Miralit”, „Miralita”)');
  check(ud.readings('Miralitami')?.some((r) => r.lemma === 'Miralit' && r.pos === 'subst:pl:inst:m1') === true, '„Miralitami”: odczytanie narzędnika liczby mnogiej od podstawy „Miralit”');
  check(ud.readings('Miralitów')?.some((r) => /^subst:pl:gen/.test(r.pos ?? '')) === true, '„Miralitów”: obok mianownika nazwy miejscowej także dopełniacz liczby mnogiej');
}
forms(dict('Tarnobrzów'), ['Tarnobrzowa', 'Tarnobrzowie', 'Tarnobrzowem'], ['Tarnobrzowamy'], 'nazwa miejscowa na -ów zachowuje swoją odmianę („Tarnobrzów” → „Tarnobrzowa”)');
forms(dict('Dębiczów'), ['Dębiczom', 'Dębiczami', 'Dębiczowie', 'Dębicza', 'Dębiczowi'], ['Dębiczamy'], 'ród znany z dopełniacza („Ród Dębiczów”)');
forms(dict('Wilkomirskich'), ['Wilkomirscy', 'Wilkomirskim', 'Wilkomirskimi', 'Wilkomirskiego', 'Wilkomirska'], ['Wilkomirskig'], 'nazwisko przymiotnikowe w dopełniaczu liczby mnogiej („Ród Wilkomirskich”)');
forms(dict('Kamieniów'), ['Kamieniów', 'Kamieniowie'], ['Kamieńów'], 'dopełniacz liczby mnogiej nazwiska równego rzeczownikowi („Dom Kamieniów”)');
{
  // słowo na -ów, które pisownia zna (nazwa miejscowa, dopełniacz słowa pospolitego), nie dostaje form podstawy
  const ud = dict('Tarnów', 'Dźwięków');
  check(ud.entryForms('Tarnów').length === 0 && ud.entryForms('Dźwięków').length === 0 && !ud.accepts('Tarnami') && !ud.accepts('Dźwiękowie'),
    'słowo na -ów znane pisowni („Tarnów”, „Dolina Dźwięków”): bez nowych form');
}
forms(dict('Borowit'), ['Borowita', 'Borowitowi', 'Borowitem'], ['Borowitamy'], 'zwykła nazwa nieznana: odmiana przez analogię bez zmian („Borowit”)');

// 3. wpis ze wzorcem od autora i forma dokładna — jak dotąd
{
  const ud = e.createUserDictionary();
  ud.addEntry({ word: 'osnownik', like: 'cewnik' }, known);
  ud.addEntry({ word: 'Miralitów', exact: true }, known);
  forms(ud, ['osnownika', 'osnownikiem', 'Miralitów'], ['Miralitami'], 'wzorzec od autora („osnownik” jak „cewnik”) i forma dokładna bez odmiany');
  let threw = false;
  try { ud.addEntry({ word: 'osnownik', like: 'qqqqq' }, known); } catch { threw = true; }
  check(threw, 'wzorzec spoza słownika zgłasza błąd (wątek zostawia wtedy samą formę)');
}
{
  // wyjście dla autora, gdy nazwa równa słowu ze słownika nie dostaje form sama z siebie
  const ud = e.createUserDictionary();
  ud.addEntry({ word: 'Kolej', like: 'Maciej' }, known);
  forms(ud, ['Koleja', 'Kolejem', 'Kolejowie'], [], 'wzorzec od autora przy słowie, które pisownia zna („Kolej” jak „Maciej”)');
  const one = dict('Kolej');
  one.addEntry({ word: 'Koleja', exact: true }, known);
  forms(one, ['Koleja'], ['Kolejem', 'Kolejowie'], 'forma dokładna przy słowie, które pisownia zna, wnosi tylko siebie');
}

// 4. odmiana do pokazania (inflect): także formy znane i samo słowo
{
  const ud = e.createUserDictionary();
  ud.addEntry({ word: 'Kamień' }, known, true);
  const shown = ud.entryForms('Kamień').map(([f, t]) => `${f}/${t}`);
  check(shown.includes('Kamień/subst:sg:nom:m1') && shown.includes('Kamieniem/subst:sg:inst:m1') && shown.includes('Kamieniom/subst:pl:dat:m1') && shown.includes('Kamieniów/subst:pl:gen:m1'),
    `odmiana do pokazania: cała odmiana nazwy, także formy znane pisowni: ${shown.slice(0, 4).join(' ')} …`);
  ud.addEntry({ word: 'Pole' }, known, true);
  check(JSON.stringify(ud.entryForms('Pole')) === '[["Pole",""]]', 'odmiana do pokazania: słowo znane bez form osobowych zostaje samo („Pole”)');
}

// 5. dwa wpisy z tymi samymi formami: usunięcie jednego nie zabiera odczytań drugiego
{
  const ud = dict('Miralitów', 'Miralit');
  ud.remove('Miralitów');
  check(ud.accepts('Miralitami') && ud.readings('Miralitami')?.length === 1 && !ud.accepts('Miralitę'), 'po usunięciu „Miralitów” zostają formy i odczytania wpisu „Miralit”, znikają formy podstawy „Miralita”');
  ud.remove('Miralit');
  check(!ud.accepts('Miralitami') && ud.size === 0, 'po usunięciu obu wpisów słownik jest pusty');
}

// 6. skutek w sprawdzaniu akapitu
{
  const spelled = (p: string) => e.checkParagraphShown(p).filter((h) => h.kind === 'spelling').map((h) => p.slice(h.from, h.to)).join(' ');
  const p = 'Wczoraj rozmawiałem z Miralitami o Kamieniowie i o starym Miralitamy.';
  e.setUserDictionary(null);
  const before = spelled(p);
  e.setUserDictionary(dict('Miralitów', 'Kamień'));
  const after = spelled(p);
  e.setUserDictionary(null);
  check(before === 'Miralitami Kamieniowie Miralitamy' && after === 'Miralitamy', `pisownia w akapicie: bez słownika „${before}”, ze słownikiem „${after}”`);
}

// 7. rodzaj nazwy (`entity`, od 0.5.0): formy osobowe tylko dla osób i grup
{
  const as = (entity: EntityKind | undefined, ...words: string[]) => {
    const ud = e.createUserDictionary();
    for (const word of words) ud.addEntry({ word, entity }, known);
    return ud;
  };
  const sample = ['Kamień', 'Kwarcyt', 'Zorza', 'Sitko', 'Żuraw', 'Orzeł', 'Miasto', 'Głębia', 'Miralitów', 'Dębiczów',
    'Wilkomirskich', 'Tarnobrzów', 'Borowit', 'Ksylański', 'Pole', 'Tarnów'];
  const dump = (ud: UserDictionary) => JSON.stringify(sample.map((w) => ud.entryForms(w)));
  const plain = dump(as(undefined, ...sample));
  check(dump(as('person', ...sample)) === plain && dump(as('group', ...sample)) === plain,
    'osoba i grupa (`person`, `group`): te same formy co wpis bez rodzaju (0.4.1)');
  const place = as('place', ...sample);
  check(dump(as('other', ...sample)) === dump(place), 'nazwa inna (`other`): te same formy co nazwa miejsca');
  // rzecz odmieniana jak imię (`thing`): z form osobowych tylko dopełniacz i biernik na -a słowa znanego
  const thing = as('thing', ...sample, 'Huragan');
  const unknown = ['Miralitów', 'Dębiczów', 'Wilkomirskich', 'Tarnobrzów', 'Borowit', 'Ksylański'];
  check(JSON.stringify(unknown.map((w) => thing.entryForms(w))) === JSON.stringify(unknown.map((w) => place.entryForms(w))),
    'rzecz (`thing`): słowo nieznane pisowni — te same formy co nazwa miejsca');
  forms(thing, ['Huragana', 'Kwarcyta', 'Żurawa', 'Orła', 'Tarnobrzowa', 'Borowita'],
    ['Huraganowie', 'Żurawowi', 'Kwarcytowie', 'Kamieniowie', 'Kamieniów', 'Zorzowie', 'Sitkę', 'Sitką',
      'Żurawem', 'Żurawowie', 'Miastowie', 'Miastów', 'Głębiowie', 'Miralitom', 'Dębiczom', 'Wilkomirscy', 'Tarnobrzom'],
    'rzecz (`thing`): dopełniacz i biernik na -a, bez liczby mnogiej rodziny, celownika na -owi, narzędnika twardego i form na -o');
  check(['Huragan', 'Kwarcyt', 'Żuraw'].every((w) => thing.entryForms(w).length > 0 && thing.entryForms(w).every(([, t]) => /^subst:sg:(gen|acc):m1$/.test(t))),
    'rzecz: słowo znane wnosi tylko dopełniacz i biernik liczby pojedynczej');
  check(['Kamień', 'Zorza', 'Sitko', 'Miasto', 'Głębia', 'Pole', 'Tarnów'].every((w) => thing.entryForms(w).length === 0),
    'rzecz: słowo znane bez formy na -a różnej od słownikowej (żeńskie, nijakie, „kamienia”) nie wnosi nic');
  forms(place, ['Tarnobrzowa', 'Tarnobrzowie', 'Miralitowa', 'Borowita', 'Borowitowi', 'Ksylańskiego'],
    ['Kamieniowie', 'Kamieniów', 'Kwarcyta', 'Kwarcytowie', 'Zorzowie', 'Sitkę', 'Sitką', 'Żurawa', 'Żurawem',
      'Miastowie', 'Miastów', 'Głębiowie', 'Miralitami', 'Miralitom', 'Miralici', 'Dębiczom', 'Dębiczami', 'Wilkomirscy',
      'Wilkomirskim', 'Tarnobrzom', 'Tarnobrzami'],
    'miejsce (`place`): bez liczby mnogiej rodziny i dopełniacza osoby; słowo na -ów tylko jak nazwa miejscowa; nieznane z odmianą automatyczną');
  check(['Kamień', 'Kwarcyt', 'Zorza', 'Sitko', 'Żuraw', 'Orzeł', 'Miasto', 'Głębia', 'Pole', 'Tarnów'].every((w) => place.entryForms(w).length === 0),
    'miejsce: słowo znane pisowni nie wnosi żadnych form (odmienia się jak słowo pospolite)');
  check(place.readings('Miralitów')?.every((r) => r.lemma === 'Miralitów' && /^subst:sg:(nom|acc)/.test(r.pos ?? '')) === true,
    `miejsce: „Miralitów” to tylko mianownik i biernik nazwy miejscowej (${place.readings('Miralitów')?.map((r) => r.pos).join(' ')})`);
  const shown = e.createUserDictionary();
  shown.addEntry({ word: 'Kamień', entity: 'place' }, known, true);
  shown.addEntry({ word: 'Tarnobrzów', entity: 'place' }, known, true);
  check(JSON.stringify(shown.entryForms('Kamień')) === '[["Kamień",""]]' && shown.entryForms('Tarnobrzów').some(([f, t]) => f === 'Tarnobrzowa' && t.includes(':sg:gen')),
    'odmiana do pokazania: miejsce znane pisowni zostaje samo („Kamień”), nieznane z odmianą miejscową („Tarnobrzowa”)');
  shown.addEntry({ word: 'Huragan', entity: 'thing' }, known, true);
  const shownThing = shown.entryForms('Huragan').map(([f]) => f);
  check(['Huragan', 'Huraganu', 'Huragana', 'Huraganowi'].every((f) => shownThing.includes(f)) && !shownThing.some((f) => /owie$|ów$|ami$/.test(f)),
    `odmiana do pokazania: rzecz — liczba pojedyncza rzeczownika i „Huragana”, bez liczby mnogiej (${shownThing.join(' ')})`);
  // to samo słowo drugi raz: późniejszy wpis zastępuje wcześniejszy razem z rodzajem
  const swap = as('place', 'Kamień', 'Miralitów');
  swap.addEntry({ word: 'Kamień', entity: 'person' }, known);
  swap.addEntry({ word: 'Miralitów', entity: 'group' }, known);
  forms(swap, ['Kamieniowie', 'Miralitami'], [], 'nazwa miejsca podana potem jako osoba albo grupa: formy osobowe wracają');
  swap.addEntry({ word: 'Kamień', entity: 'other' }, known);
  swap.addEntry({ word: 'Miralitów', entity: 'place' }, known);
  forms(swap, ['Miralitowa'], ['Kamieniowie', 'Miralitami'], 'i odwrotnie: późniejsza nazwa miejsca albo inna zabiera formy osobowe');
  swap.addEntry({ word: 'Kwarcyt', entity: 'person' }, known);
  swap.addEntry({ word: 'Kwarcyt', entity: 'thing' }, known);
  forms(swap, ['Kwarcyta'], ['Kwarcytowie'], 'osoba zastąpiona rzeczą: zostaje dopełniacz na -a, liczba mnoga rodziny znika');
  // wzorzec od autora i forma dokładna nie zależą od rodzaju
  const like = e.createUserDictionary();
  like.addEntry({ word: 'Kolej', like: 'Maciej', entity: 'place' }, known);
  like.addEntry({ word: 'Ksyl', exact: true, entity: 'thing' }, known);
  forms(like, ['Koleja', 'Kolejowie', 'Ksyl'], ['Ksyla'], 'wzorzec od autora i forma dokładna: rodzaj bez znaczenia');
  // skutek w akapicie
  const spelled = (p: string) => e.checkParagraphShown(p).filter((h) => h.kind === 'spelling').map((h) => p.slice(h.from, h.to)).join(' ');
  const p = 'Miastowie z Dębiczowa pomogli Miralitom, a Dębiczom nie.';
  const ud = e.createUserDictionary();
  ud.addEntry({ word: 'Miasto', entity: 'place' }, known);
  ud.addEntry({ word: 'Dębiczów', entity: 'place' }, known);
  ud.addEntry({ word: 'Miralitów', entity: 'group' }, known);
  e.setUserDictionary(ud);
  const after = spelled(p);
  e.setUserDictionary(as(undefined, 'Miasto', 'Dębiczów', 'Miralitów'));
  const before = spelled(p);
  e.setUserDictionary(null);
  check(before === '' && after === 'Miastowie Dębiczom',
    `pisownia w akapicie: bez rodzaju „${before}”, z rodzajem (miejsca: „Miasto”, „Dębiczów”; grupa: „Miralitów”) „${after}”`);
}

if (bad) { console.error('userdict-check: BŁĘDY'); process.exit(1); }
console.log('userdict-check: wszystko OK');
