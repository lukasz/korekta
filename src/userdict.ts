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
 */
import type { Dictionary } from './fsa.ts';
import { findByCase } from './spell.ts';
import type { Reading } from './types.ts';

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

  /** Wszystkie formy wzorca: [forma, tag]. */
  paradigm(lemma: string, only?: string): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    for (const tag of this.tags) {
      if (only !== undefined && !tag.includes(only)) continue;
      for (const r of this.synth.lookup(lemma + '|' + tag)) out.push([r.stem, tag]);
    }
    return out;
  }

  /**
   * Czy słowo znane słownikowi można odmieniać przez analogię jak imię: pisane wielką literą (imię albo nazwa —
   * słowo pospolite pisane małą literą odmienia się po swojemu, a cudza odmiana przepuściłaby jego literówki:
   * „talizmana” zamiast „talizmanu”) i o stałym temacie w słowniku — każda forma dopełniacza zaczyna się od słowa
   * bez ostatniej litery („kwarcyt” → „kwarcytu”, „mgła” → „mgły”). Słowo z wymianą w temacie („orzeł” → „orła”,
   * „sokół” → „sokoła”) dałoby przez analogię formy błędne („Orzła”), więc zostaje bez wpisu.
   */
  canInflectKnown(word: string): boolean {
    if (!/^\p{Lu}\p{Ll}+$/u.test(word)) return false;
    const lower = word.toLowerCase();
    const gen = this.paradigm(lower, ':sg:gen').map(([f]) => f.toLowerCase());
    const stem = lower.slice(0, -1);
    // bez dopełniacza (forma odmieniona, np. „Kwarcyty”, albo słowo nieodmienne) — nie ma czego porównać
    return gen.length > 0 && gen.every((f) => f.startsWith(stem));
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
    const lower = word.toLowerCase();
    const tail = (min: number, max: number): string | null => {
      for (let start = 2; start <= lower.length - min; start++) {
        const t = lower.substring(start);
        if (t.length <= max && this.isLemma(t)) return t;
      }
      return null;
    };
    const fromTable = (table: Record<string, string> | undefined, lengths: number[]): string | null => {
      if (!table) return null;
      for (const n of lengths) {
        if (lower.length <= n + 1) continue;
        const m = table[lower.slice(-n)];
        if (m !== undefined) return m;
      }
      return null;
    };
    const long = tail(MIN_TAIL + 1, Infinity);
    if (long !== null) return long;
    if (/^\p{Lu}\p{Ll}+$/u.test(word)) {
      const m = fromTable(this.nameModels.models, [4, 3, 2]);
      if (m !== null) return m;
    }
    if (/^\p{L}\p{Ll}+$/u.test(word)) {
      const m = fromTable(this.nameModels.lower, [5, 4, 3]);
      if (m !== null) return m;
    }
    return tail(MIN_TAIL, MIN_TAIL);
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
      const para = this.paradigm(model, e.only);
      if (para.length === 0) throw new Error(`Wzorzec „${model}” nie ma form w słowniku syntezy`);
      const lowerWord = word.toLowerCase();
      for (const [form, tag] of para) {
        // wspólny początek wzorca i jego formy; resztę wzorca zastępujemy resztą formy
        const ml = model.toLowerCase();
        const fl = form.toLowerCase();
        let p = 0;
        while (p < ml.length && p < fl.length && ml[p] === fl[p]) p++;
        const mSuf = ml.substring(p);
        if (!lowerWord.endsWith(mSuf)) { skipped++; continue; }
        const f = word.substring(0, word.length - mSuf.length) + form.substring(p);
        if (e.keep !== undefined && !e.keep(f)) { skipped++; continue; }
        const rs = this.forms.get(f);
        const reading: Reading = { lemma: word, pos: tag };
        if (rs) {
          if (!rs.some((r) => r.lemma === word && r.pos === tag)) rs.push(reading);
        } else {
          this.forms.set(f, [reading]);
        }
        this.own(f, word, added);
      }
    }
    if (e.keep === undefined || e.keep(word)) {
      if (!this.forms.has(word)) this.forms.set(word, []);
      this.own(word, word, added);
    }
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
        // forma zostaje dla innych wpisów — znikają tylko odczytania tego lematu
        const rs = this.forms.get(f)!;
        for (let i = rs.length - 1; i >= 0; i--) if (rs[i].lemma === word) rs.splice(i, 1);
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
      const tags = (this.forms.get(f) ?? []).filter((r) => r.lemma === word).map((r) => r.pos ?? '');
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
