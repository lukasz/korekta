// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Słownik projektu/konta: słowa i frazy, które autor chce używać. Kod własny Splota (nie port LanguageToola).
 *
 * Trzy rodzaje wpisów:
 *  - forma dokładna („Ksyl”, „R2”) — przyjmowana przez pisownię, bez odmiany i bez odczytań gramatycznych;
 *  - lemat z odmianą („Borowit” jak „Hipolit”) — formy powstają przez analogię do słowa ze słownika syntezy;
 *    każda forma dostaje odczytania (lemat + tag), więc reguły gramatyczne widzą w niej rzeczownik, nie nieznane słowo;
 *  - fraza („Lorem ipsum dolor sit amet”) — jej tokeny są pomijane przez pisownię i reguły.
 *
 * Wzorzec odmiany: podany przez autora (`like`) albo dobrany automatycznie, gdy koniec słowa sam jest lematem
 * w słowniku („Gwiazdosieć” → „sieć”, „odfuknąć” → „fuknąć”). Zmiany działają od razu, bez przebudowy silnika.
 *
 * Nazwy (słowa pisane wielką literą) mają dwa przypadki szczególne — oba rozstrzyga `addEntry`:
 *  - nazwa równa słowu ze słownika („Kamień” — nazwisko, „kamień” — słowo pospolite): formy osobowe na temacie
 *    tego słowa („Kamieniowie”, „Kamieniów”), zob. `personalForms`;
 *  - nazwa podana w dopełniaczu liczby mnogiej („Lud Miralitów”): odmiana podstawy („Miralit”: „Miralitom”,
 *    „Miralitami”), zob. `genitivePluralForms`.
 * Oba dotyczą nazw osób i grup ludzi. Od 0.5.0 wpis może powiedzieć, czego nazwą jest słowo (`entity`): nazwa
 * miejsca albo rzeczy nie dostaje form osobowych („Stare Miasto” — bez „Miastowie”), a nazwa rzeczy, która odmienia
 * się jak imię (statek „Huragan”), dostaje z nich tylko dopełniacz i biernik na -a („Huragana”).
 */
import type { Dictionary } from './fsa.ts';
import { findByCase } from './spell.ts';
import type { Reading } from './types.ts';

/**
 * Czego nazwą jest słowo wpisu (od 0.5.0): `person` — osoby albo innej istoty z imieniem, `group` — grupy ludzi
 * (ród, plemię, zakon), `thing` — rzeczy, która nosi imię i odmienia się jak ono (statek, pojazd, maszyna, broń:
 * „Huragan” — „Huragana”), `place` — miejsca, `other` — czegokolwiek innego (przedmiot, pojęcie). Decyduje o formach
 * osobowych w `addEntry`.
 */
export type EntityKind = 'person' | 'group' | 'thing' | 'place' | 'other';
export const ENTITY_KINDS: readonly EntityKind[] = ['person', 'group', 'thing', 'place', 'other'];

/** Rodzaj z komunikatu wątku: znana wartość albo undefined (brak pola, wartość nieznana — jak w 0.4.1). */
export function entityKind(raw: unknown): EntityKind | undefined {
  return (ENTITY_KINDS as readonly unknown[]).includes(raw) ? raw as EntityKind : undefined;
}

export interface UserEntry {
  /** Forma dokładna albo lemat (mianownik / bezokolicznik). */
  word: string;
  /** Wzorzec odmiany: słowo ze słownika odmieniające się tak samo. Bez niego — próba automatyczna. */
  like?: string;
  /** Zawężenie tagów wzorca, np. „:m1” (rodzaj męskoosobowy), gdy wzorzec ma kilka rodzajów. */
  only?: string;
  /** Tylko forma dokładna, bez prób odmiany. */
  exact?: boolean;
  /**
   * Filtr form (także samego słowa): do słownika trafiają tylko formy, dla których zwraca true. Wątek używa go dla
   * słów, które pisownia już zna w innym znaczeniu („Kwarcyt” — imię, „kwarcyt” — skała): dodaje tylko formy nieznane
   * („Kwarcyta”), a znane zostają przy odczytaniach ze słownika (wpis zastępuje odczytania, więc zubożyłby je).
   */
  keep?: (form: string) => boolean;
  /**
   * Czego nazwą jest słowo (od 0.5.0; tylko `addEntry`). Brak — jak w 0.4.1: każda nazwa może być nazwą osoby
   * albo grupy.
   */
  entity?: EntityKind;
}

/** Wzorce odmiany według końcówki (tools/build-name-models.ts). */
export interface NameModels {
  models: Record<string, string>;
  lower?: Record<string, string>;
}

export interface AddResult {
  word: string;
  /** Wzorzec użyty do odmiany albo null (forma dokładna). */
  model: string | null;
  /** Czy wzorzec dobrano automatycznie. */
  auto: boolean;
  /** Liczba różnych form dodanych do słownika. */
  forms: number;
  /** Formy wzorca, których nie dało się przenieść na słowo (inna końcówka tematu). */
  skipped: number;
  ms: number;
}

const MIN_TAIL = 4;
const MIN_CANDIDATE_LENGTH = 4;

export class UserDictionary {
  private readonly synth: Dictionary;
  private readonly analysis: Dictionary;
  private readonly tags: string[];
  private readonly tokenize: (text: string) => string[];
  /** forma → odczytania (puste dla form dokładnych) */
  private readonly forms = new Map<string, Reading[]>();
  /** wpis → wszystkie formy, które wniósł (także wspólne z innymi wpisami) */
  private readonly byEntry = new Map<string, string[]>();
  /** forma → wpisy, które ją wniosły (forma znika dopiero, gdy nie zostanie żaden) */
  private readonly owners = new Map<string, Set<string>>();
  /** odczytanie → wpisy, które je wniosły (lemat odczytania bywa inny niż wpis: „Miralitów” wnosi formy „Miralit”) */
  private readonly readers = new WeakMap<Reading, Set<string>>();
  readonly phrases = new Map<string, string[][]>();

  /**
   * @param synth słownik syntezy (polish_synth.dict): „lemat|tag” → forma
   * @param tags lista tagów (polish_tags.txt)
   * @param analysis słownik analizy (polish.dict) — do sprawdzania, czy koniec słowa jest lematem
   * @param nameModels wzorce odmiany według końcówki (build/name-models.json): `models` — nazwy własne (2–4 litery),
   *   `lower` — rzeczowniki i przymiotniki pisane małą literą (3–5 liter)
   */
  constructor(synth: Dictionary, tags: string[], analysis: Dictionary, tokenize: (text: string) => string[],
    nameModels: NameModels = { models: {} }) {
    this.synth = synth;
    this.tags = tags.filter((t) => t.length > 0 && !t.startsWith('brev'));
    this.analysis = analysis;
    this.tokenize = tokenize;
    this.nameModels = nameModels;
  }

  private readonly nameModels: NameModels;

  get size(): number {
    return this.byEntry.size;
  }

  /** odmiany już policzone („lemat|filtr”): wzorce powtarzają się między wpisami, a jedna odmiana to przejście po wszystkich tagach */
  private readonly paradigms = new Map<string, ReadonlyArray<[string, string]>>();

  /** Wszystkie formy wzorca: [forma, tag]. Wynik jest wspólny dla kolejnych wywołań — nie zmieniać. */
  paradigm(lemma: string, only?: string): ReadonlyArray<[string, string]> {
    const key = lemma + '|' + (only ?? '');
    let out = this.paradigms.get(key);
    if (out === undefined) {
      const forms: Array<[string, string]> = [];
      for (const tag of this.tags) {
        if (only !== undefined && !tag.includes(only)) continue;
        for (const r of this.synth.lookup(lemma + '|' + tag)) forms.push([r.stem, tag]);
      }
      this.paradigms.set(key, (out = forms));
    }
    return out;
  }

  /**
   * Odmiana nazwy równej rzeczownikowi ze słownika („Koń” — nazwisko, „koń” — słowo pospolite): [forma, tag].
   * Idzie na temacie samego rzeczownika, wziętym z jego dopełniacza („konia” → „Koni-”, „orła” → „Orł-”), więc
   * wymiana w temacie wychodzi tak jak w słowniku. Zwraca formy, którymi nazwa osoby różni się od słowa
   * pospolitego, a z `full` (odmiana do pokazania) także formy liczby pojedynczej samego rzeczownika:
   *  - liczba mnoga rodziny: „Koniowie”, „Koniów”, „Koniom”, „Koniami”, „Koniach” (słowo pospolite: „konie”,
   *    „koni”, „końmi”);
   *  - rzeczownik męski na spółgłoskę: dopełniacz i biernik na -a („Kwarcyta”, „Mroza” przy „kwarcytu”, „mrozu”)
   *    i celownik na -owi; gdy temat jest miękki tylko w odmianie („żuraw” → „żurawia”), także wariant twardy, bo
   *    takie nazwisko odmienia się na oba sposoby („Żurawia” i „Żurawa”, „Żurawem”, „Żurawowie”);
   *  - rzeczownik nijaki na -o („Sitko”): liczba pojedyncza nazwiska, które odmienia się jak rzeczownik żeński
   *    („Sitki”, „Sitce”, „Sitkę”, „Sitką”; słowo pospolite: „sitka”, „sitku”) — przez analogię do nazwiska na -o
   *    o tej samej końcówce, jeśli tabela wzorców takie ma („-tko”, „-sło”). Bez takiego wzorca zostaje sama
   *    liczba mnoga: reguła dla każdego słowa na -o przyjmowałaby też „Miastą”, „Miastę” przy nazwie miejsca.
   * Rzeczownik na -a („Sikora”) w liczbie pojedynczej odmienia się jak słowo pospolite, więc dostaje tylko liczbę
   * mnogą („Sikorowie”, „Sikorów”). Bez form: słowo pisane małą literą (słowo pospolite odmienia się po swojemu,
   * a cudza odmiana przepuściłaby jego literówki: „talizmana” zamiast „talizmanu”), słowo, które nie jest
   * mianownikiem rzeczownika, rzeczownik nieodmienny („euro”, „guru”, także z odmianą oboczną: „awokado”) albo
   * odmieniany jak przymiotnik, nijaki o innym zakończeniu i żeński na spółgłoskę (odmiana męska dałaby „Koleja”
   * — a to także „Koleją” bez ogonka).
   * Z `singular` (nazwa rzeczy, która odmienia się jak imię: statek „Huragan”) zostaje sam dopełniacz i biernik na -a
   * rzeczownika męskiego („Huragana”), a z `full` także liczba pojedyncza samego rzeczownika.
   */
  personalForms(word: string, full = false, singular = false): Array<[string, string]> {
    if (!/^\p{Lu}\p{Ll}+$/u.test(word)) return [];
    const lower = word.toLowerCase();
    const noun = (part: string) => this.paradigm(lower, part).filter(([, t]) => t.startsWith('subst:'));
    const nom = noun(':sg:nom').filter(([f]) => f === lower);
    if (nom.length === 0) return [];
    const genitives = noun(':sg:gen');
    const stems = new Set<string>();
    let masculine = false;
    let hard = false; // twardy wariant tematu miękkiego tylko w odmianie
    let neuter = false; // nazwisko na -o: liczba pojedyncza jak rzeczownik żeński
    if (/[ao]$/u.test(lower)) {
      // tylko odmiana rzeczownikowa („sikory”, „ziemi”, „sitka”): nie słowo nieodmienne („awokado”) ani odmieniane
      // jak przymiotnik („była” → „byłej”)
      const stem = lower.slice(0, -1);
      const endings = lower.endsWith('o') ? ['a'] : stem.endsWith('i') ? ['', 'i'] : ['y', 'i'];
      const indeclinable = genitives.some(([f]) => f === lower); // także obok odmiany obocznej („awokado”, „awokada”)
      if (!indeclinable && genitives.some(([f]) => endings.some((e) => f === stem + e))) {
        stems.add(stem);
        neuter = lower.endsWith('o');
      }
    } else if (nom.some(([, t]) => /:m[123]$/.test(t))) {
      masculine = true;
      // dopełniacz równy słowu to rzeczownik nieodmienny („guru”): bez tematu, więc bez form
      for (const [f, t] of genitives) {
        if (f !== lower && /:m[123]$/.test(t) && /[au]$/u.test(f)) stems.add(f.slice(0, -1));
      }
      hard = /[bfmpw]$/u.test(lower) && stems.has(lower + 'i');
      if (hard) stems.add(lower);
    }
    if (stems.size === 0) return [];
    const out: Array<[string, string]> = [];
    const seen = new Set<string>();
    const push = (form: string, tag: string) => {
      const f = word[0] + form.slice(1);
      if (!seen.has(f + '|' + tag)) { seen.add(f + '|' + tag); out.push([f, tag]); }
    };
    if (full) for (const [f, t] of noun(':sg:')) push(f, masculine ? t.replace(/:m[123]$/, ':m1') : t);
    for (const stem of stems) {
      if (masculine) for (const c of ['gen', 'acc']) push(stem + 'a', `subst:sg:${c}:m1`);
      if (singular) continue;
      if (masculine) push(stem + 'owi', 'subst:sg:dat:m1');
      for (const c of ['nom', 'voc']) push(stem + 'owie', `subst:pl:${c}:m1`);
      for (const c of ['gen', 'acc']) push(stem + 'ów', `subst:pl:${c}:m1`);
      push(stem + 'om', 'subst:pl:dat:m1');
      push(stem + 'ami', 'subst:pl:inst:m1');
      push(stem + 'ach', 'subst:pl:loc:m1');
    }
    if (singular) return out;
    if (hard) push(lower + 'em', 'subst:sg:inst:m1');
    if (neuter) {
      const model = this.autoModel(word);
      const personal = model !== null && model.endsWith('o') && this.paradigm(model).some(([f, t]) => t === 'subst:sg:acc:m1' && f.endsWith('ę'));
      if (personal) for (const [f, t] of this.analogy(word, model).forms) if (t.includes(':sg:')) push(f, t);
    }
    return out;
  }

  /** Rzeczowniki pospolite (lematy), których temat dopełniacza to `stem`: „kamieni” → „kamień”, „kowal” → „kowal”. */
  private nounsByStem(stem: string): string[] {
    const out = new Set<string>();
    for (const ending of ['a', 'u']) {
      for (const r of this.analysis.lookup(stem + ending)) {
        if (r.stem.length > 0 && r.tag.split('+').some((t) => /^subst:sg:gen:m[123]$/.test(t))) out.add(r.stem);
      }
    }
    return [...out];
  }

  /**
   * Nazwa podana w dopełniaczu liczby mnogiej („Lud Miralitów”, „Ród Wilkomirskich”, „Dom Kamieniów”) — słowo
   * nie jest formą podstawową, więc sama analogia do nazw na -ów („Bytów”) nie da form „Miralitom”, „Miralitami”.
   * Zwraca formy podstaw, których dopełniaczem liczby mnogiej jest słowo: [forma, tag, lemat]. Podstawy słowa na -ów
   * to temat i temat z -a („Miralit” i „Miralita”: po samym dopełniaczu nie widać, jak nazywa się jeden członek
   * grupy), słowa na -ich, -ych — przymiotnik na -i, -y („Wilkomirski”).
   *  - podstawa nieznana pisowni: jej odmiana przez analogię do każdego wzorca tej końcówki (`candidateModels`),
   *    który oddaje słowo jako dopełniacz liczby mnogiej — osoby („Miralitowie”, „Miralici”), a gdy taki wzorzec
   *    jest, także istoty i rzeczy („Mirality”); wzorzec, który słowa nie oddaje, odpada;
   *  - podstawa znana („Kowal”, „Sikora”, temat „Kamieni-” od „kamień”): formy osobowe rzeczownika (`personalForms`).
   * Tylko dla słowa nieznanego pisowni: znany dopełniacz liczby mnogiej („Gildia Kupców”, „Dolina Dźwięków”) to
   * zwykle słowo pospolite, nie nazwa rodu.
   * Celownik, narzędnik i miejscownik liczby mnogiej są pewne — takie same przy każdej podstawie; mianownik liczby
   * mnogiej i liczba pojedyncza zależą od podstawy, stąd wszystkie pasujące naraz. Słowo na -ów bywa też nazwą
   * miejscowości w mianowniku („Bytów”), a samo słowo tego nie rozstrzyga — dlatego `addEntry` dodaje te formy obok
   * odmiany samego słowa, nie zamiast niej.
   */
  private genitivePluralForms(word: string, isKnown: (form: string) => boolean): Array<[string, string, string]> {
    const m = /^(\p{Lu}\p{Ll}{2,})(ów|ich|ych)$/u.exec(word);
    if (m === null) return [];
    const masculine = m[2] === 'ów';
    const out: Array<[string, string, string]> = [];
    for (const base of masculine ? [m[1], m[1] + 'a'] : [word.slice(0, -2)]) {
      if (!isKnown(base)) {
        for (const model of this.candidateModels(base)) {
          const forms = this.paradigm(model).length > 0 ? this.analogy(base, model).forms : [];
          if (forms.some(([f, t]) => f === word && /:pl:gen(?::|$)/.test(t))) for (const [f, t] of forms) out.push([f, t, base]);
        }
      } else if (masculine) {
        const names = new Set([base]);
        if (base === m[1]) for (const lemma of this.nounsByStem(base.toLowerCase())) names.add(word[0] + lemma.slice(1));
        for (const name of names) {
          const forms = this.personalForms(name);
          if (forms.some(([f]) => f === word)) for (const [f, t] of forms) out.push([f, t, name]);
        }
      }
    }
    return out;
  }

  private isLemma(word: string): boolean {
    return this.analysis.lookup(word).some((r) => r.stem === word);
  }

  /**
   * Wzorzec dobrany automatycznie, w tej kolejności:
   *  1. koniec słowa (≥ 5 znaków, z co najmniej 2 znakami przed nim), który sam jest lematem („Wszechświat” → „świat”);
   *  2. tabela końcówek z tools/build-name-models.ts — słowo ze słownika o tej samej końcówce i najczęstszej dla niej
   *     odmianie: dla nazwy pisanej wielką literą najpierw nazwy własne („Borowit” → „Miłowit”, „Ksylański” → „Feński”),
   *     potem słowa pospolite („osnownik” → „cewnik”, „-arski” → „awarski”);
   *  3. krótszy koniec słowa (4 znaki), który jest lematem („Wszechsieć” → „sieć”) — na końcu, bo czteroliterowy lemat
   *     bywa rzadkim słowem o innej odmianie niż większość słów z tą końcówką („wnik”: „wniku”, a „-ownik”: „-ownika”).
   */
  autoModel(word: string): string | null {
    return this.candidateModels(word)[0] ?? null;
  }

  /**
   * Wszystkie wzorce, które pasują do końca słowa, w kolejności `autoModel` (pierwszy to wzorzec dobierany
   * automatycznie); z tabel końcówek — każda pasująca długość, nie tylko najdłuższa. Do wyboru wzorca, który spełnia
   * dodatkowy warunek (`genitivePluralForms`).
   */
  private candidateModels(word: string): string[] {
    const lower = word.toLowerCase();
    const out: string[] = [];
    const push = (m: string | null | undefined) => { if (m != null && !out.includes(m)) out.push(m); };
    const tail = (min: number, max: number): string | null => {
      for (let start = 2; start <= lower.length - min; start++) {
        const t = lower.substring(start);
        if (t.length <= max && this.isLemma(t)) return t;
      }
      return null;
    };
    const fromTable = (table: Record<string, string> | undefined, lengths: number[]): void => {
      if (!table) return;
      for (const n of lengths) if (lower.length > n + 1) push(table[lower.slice(-n)]);
    };
    push(tail(MIN_TAIL + 1, Infinity));
    if (/^\p{Lu}\p{Ll}+$/u.test(word)) fromTable(this.nameModels.models, [4, 3, 2]);
    if (/^\p{L}\p{Ll}+$/u.test(word)) fromTable(this.nameModels.lower, [5, 4, 3]);
    push(tail(MIN_TAIL, MIN_TAIL));
    return out;
  }

  /** Formy wzorca przeniesione na słowo: [forma, tag]; `skipped` — formy wzorca o innej końcówce tematu. */
  private analogy(word: string, model: string, only?: string): { forms: Array<[string, string]>; skipped: number } {
    const para = this.paradigm(model, only);
    if (para.length === 0) throw new Error(`Wzorzec „${model}” nie ma form w słowniku syntezy`);
    const lowerWord = word.toLowerCase();
    const ml = model.toLowerCase();
    const forms: Array<[string, string]> = [];
    let skipped = 0;
    for (const [form, tag] of para) {
      // wspólny początek wzorca i jego formy; resztę wzorca zastępujemy resztą formy
      const fl = form.toLowerCase();
      let p = 0;
      while (p < ml.length && p < fl.length && ml[p] === fl[p]) p++;
      const mSuf = ml.substring(p);
      if (!lowerWord.endsWith(mSuf)) { skipped++; continue; }
      forms.push([word.substring(0, word.length - mSuf.length) + form.substring(p), tag]);
    }
    return { forms, skipped };
  }

  /** Zapisuje formę wpisu; `lemma` null — forma bez odczytań (dokładna, słowo bez wzorca). */
  private put(entry: string, form: string, lemma: string | null, tag: string, added: string[]): void {
    let rs = this.forms.get(form);
    if (!rs) this.forms.set(form, (rs = []));
    if (lemma !== null) {
      let r = rs.find((x) => x.lemma === lemma && x.pos === tag);
      if (!r) rs.push((r = { lemma, pos: tag }));
      let by = this.readers.get(r);
      if (!by) this.readers.set(r, (by = new Set()));
      by.add(entry);
    }
    this.own(form, entry, added);
  }

  /**
   * Wpis słownika projektu tak, jak dodaje go wątek — jedno miejsce decyzji dla `setUserWords`, `tryWord`, `inflect`
   * i narzędzi w Node:
   *  - forma dokładna i wpis ze wzorcem od autora (`like`) — jak `add`; słowo, które pisownia już zna, wnosi wtedy
   *    tylko formy nieznane (znane zostają przy odczytaniach ze słownika — wpis by je zastąpił i zubożył);
   *  - słowo, które pisownia już zna, bez wzorca („Kamień”, „Kwarcyt”, „Las” z „Czarny Las”): formy osobowe na jego
   *    własnym temacie (`personalForms`), nie analogia do nazw o tej samej końcówce;
   *  - słowo nieznane: odmiana automatyczna (`add`), a dla nazwy w dopełniaczu liczby mnogiej także formy jej
   *    podstawy (`genitivePluralForms`).
   * Formy osobowe i formy podstawy (dwa ostatnie punkty) dostaje tylko nazwa osoby albo grupy: wpis bez `entity`
   * (jak w 0.4.1), `person` albo `group`. Nazwa miejsca i inna (`place`, `other`) zostaje przy słowniku — słowo znane
   * bez nowych form („Stare Miasto” — bez „Miastowie”, „Miastów”), nieznane z samą odmianą automatyczną (słowo na
   * -ów odmienia się wtedy tylko jak nazwa miejscowa: „Tarnobrzów” → „Tarnobrzowa”, bez „Tarnobrzom”). Nazwa rzeczy
   * odmienianej jak imię (`thing`) jest jak `place`, ale słowo znane dostaje z form osobowych dopełniacz i biernik
   * na -a („Huragan” → „Huragana”; bez „Huraganowie”).
   * Wpis zastępuje wcześniejszy wpis tego samego słowa w całości (także jego `entity`).
   * Błąd wzorca (`like` spoza słownika) zgłasza jak `add`.
   * @param isKnown czy pisownia modułu zna formę (sam słownik główny, bez słownika projektu)
   * @param all także formy znane pisowni — do pokazania odmiany; domyślnie do słownika trafiają tylko nieznane
   */
  addEntry(entry: UserEntry, isKnown: (form: string) => boolean, all = false): AddResult {
    const t0 = performance.now();
    const word = entry.word;
    if (entry.exact) return this.add({ word, exact: true });
    const known = isKnown(word);
    const keep = all ? undefined : (f: string) => !isKnown(f);
    if (entry.like !== undefined) return this.add({ word, like: entry.like, only: entry.only, keep: known ? keep : undefined });
    const personal = entry.entity === undefined || entry.entity === 'person' || entry.entity === 'group';
    const thing = entry.entity === 'thing';
    if (!known) {
      const r = this.add({ word });
      if (!personal) return { ...r, ms: performance.now() - t0 };
      const added = this.byEntry.get(word)!;
      const before = added.length;
      for (const [f, tag, lemma] of this.genitivePluralForms(word, isKnown)) {
        if (keep === undefined || keep(f)) this.put(word, f, lemma, tag, added);
      }
      return { ...r, forms: r.forms + added.length - before, ms: performance.now() - t0 };
    }
    this.remove(word);
    const added: string[] = [];
    for (const [f, tag] of personal || thing ? this.personalForms(word, all, thing) : []) {
      if (keep === undefined || keep(f)) this.put(word, f, word, tag, added);
    }
    // odmiana do pokazania: słowo bez własnych form zostaje samo
    if (all && !added.includes(word)) this.put(word, word, null, '', added);
    this.byEntry.set(word, added);
    return { word, model: null, auto: false, forms: added.length, skipped: 0, ms: performance.now() - t0 };
  }

  add(entry: UserEntry | string): AddResult {
    const t0 = performance.now();
    const e: UserEntry = typeof entry === 'string' ? { word: entry } : entry;
    const word = e.word;
    this.remove(word);
    const added: string[] = [];
    let model: string | null = null;
    let auto = false;
    let skipped = 0;
    if (!e.exact) {
      model = e.like ?? this.autoModel(word);
      auto = e.like === undefined && model !== null;
    }
    if (model !== null) {
      const a = this.analogy(word, model, e.only);
      skipped = a.skipped;
      for (const [f, tag] of a.forms) {
        if (e.keep !== undefined && !e.keep(f)) { skipped++; continue; }
        this.put(word, f, word, tag, added);
      }
    }
    if (e.keep === undefined || e.keep(word)) this.put(word, word, null, '', added);
    this.byEntry.set(word, added);
    return { word, model, auto, forms: added.length, skipped, ms: performance.now() - t0 };
  }

  private own(form: string, entry: string, added: string[]): void {
    let o = this.owners.get(form);
    if (!o) this.owners.set(form, (o = new Set()));
    if (!o.has(entry)) {
      o.add(entry);
      added.push(form);
    }
  }

  remove(word: string): void {
    const prev = this.byEntry.get(word);
    if (!prev) return;
    for (const f of prev) {
      const o = this.owners.get(f);
      o?.delete(word);
      if (!o || o.size === 0) {
        this.forms.delete(f);
        this.owners.delete(f);
      } else {
        // forma zostaje dla innych wpisów — znikają tylko odczytania, których nie wniósł nikt inny
        const rs = this.forms.get(f)!;
        for (let i = rs.length - 1; i >= 0; i--) {
          const by = this.readers.get(rs[i]);
          by?.delete(word);
          if (!by || by.size === 0) rs.splice(i, 1);
        }
      }
    }
    this.byEntry.delete(word);
  }

  addPhrase(text: string): void {
    const seq = this.tokenize(text).filter((t) => t.trim().length > 0);
    if (seq.length === 0) return;
    const list = this.phrases.get(seq[0]);
    if (list) list.push(seq);
    else this.phrases.set(seq[0], [seq]);
  }

  /**
   * Formy ze słownika podobne do błędnego słowa (do podpowiedzi): odległość edycyjna z przestawieniem sąsiednich
   * liter, liczona bez wielkości liter i znaków diakrytycznych. Przeszukanie wprost — słownik projektu jest mały.
   */
  candidates(word: string, maxDistance = 1): Array<{ word: string; distance: number }> {
    const w = fold(word);
    // dla bardzo krótkich słów odległość 1 to szum („mc” → „R2”); takie słowa nie dostają kandydatów z projektu
    if (w.length < MIN_CANDIDATE_LENGTH) return [];
    const wl = word.toLowerCase();
    const found: Array<{ word: string; distance: number; exact: number }> = [];
    for (const f of this.forms.keys()) {
      const ff = fold(f);
      if (Math.abs(ff.length - w.length) > maxDistance) continue;
      const d = osa(w, ff, maxDistance);
      // przy równej odległości wyżej forma bliższa z diakrytykami („Mirća” → „Mirča” przed „Mirčą”)
      if (d <= maxDistance && f !== word) found.push({ word: f, distance: d, exact: osa(wl, f.toLowerCase(), maxDistance + 3) });
    }
    found.sort((a, b) => a.distance - b.distance || a.exact - b.exact);
    return found.map((c) => ({ word: c.word, distance: c.distance }));
  }

  /**
   * Formy, które wniósł wpis, z tagami: [forma, tag]. Forma wnosząca kilka odczytań występuje kilka razy; forma bez
   * odczytań (dokładna, słowo bez wzorca) ma tag pusty. Kolejność jak w słowniku syntezy wzorca.
   */
  entryForms(word: string): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    for (const f of this.byEntry.get(word) ?? []) {
      const tags = (this.forms.get(f) ?? []).filter((r) => this.readers.get(r)?.has(word)).map((r) => r.pos ?? '');
      if (tags.length === 0) out.push([f, '']);
      else for (const t of tags) out.push([f, t]);
    }
    return out;
  }

  /** Czy pisownia ma przyjąć słowo (te same reguły wielkości liter co słownik główny). */
  accepts(word: string): boolean {
    return findByCase(word, (w) => this.forms.has(w)) !== null;
  }

  /** Odczytania dla tagera albo null, gdy słowa nie ma lub to forma dokładna bez odczytań. */
  readings(word: string): Reading[] | null {
    const f = findByCase(word, (w) => this.forms.has(w));
    if (f === null) return null;
    const rs = this.forms.get(f)!;
    return rs.length > 0 ? rs : null;
  }
}

/** Małe litery bez znaków diakrytycznych (ł → l). */
function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/ł/g, 'l');
}

/** Odległość Damerau-Levenshteina w wariancie OSA; wynik > max oznacza „za daleko”. */
function osa(a: string, b: string, max: number): number {
  const n = a.length, m = b.length;
  let prev2 = new Array<number>(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}
