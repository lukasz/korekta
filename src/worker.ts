// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Wątek silnika (Web Worker, moduł ES): wczytuje dane z katalogu wydania, buduje silnik i odpowiada na pytania edytora.
 * Kod własny Splota; ta sama licencja co reszta modułu (LGPL 2.1 lub nowsza).
 *
 * Protokół (pola `id` wracają w odpowiedzi; treść akapitów nigdy nie trafia do komunikatów o błędach):
 *   → { type: 'init', base, cacheName?, extensions? } base: adres katalogu wydania (z manifest.json), np. '/korekta/0.1.0/';
 *                                                    cacheName: pamięć Service Workera aplikacji z plikami wydania (do naprawy);
 *                                                    extensions: [{ url, options? }] — pliki rozszerzeń (moduły ES,
 *                                                    `ExtensionModule` w extension.ts), w tej kolejności
 *   ← { type: 'extensionFailed', url, stage: 'load' | 'build', message }   rozszerzenie pominięte; silnik startuje bez
 *                                                    niego (korekta podstawowa działa dalej)
 *   ← { type: 'ready', version, extensions: { url, name?, version? }[], ms: { fetch, build } }
 *                                                    albo  { type: 'failed', stage: 'load' | 'build', message }
 *   → { type: 'check', id, paragraphs: string[], context? }   context: { names?: string[], picky?: boolean,
 *                                                    categories?: string[], kind?: string,
 *                                                    notation?: Record<string, string>, rigorous?: boolean }
 *                                                    (ParagraphContext): names —
 *                                                    słowa z wielkiej litery powtarzane w całym dokumencie (dla
 *                                                    rozszerzeń); od 0.4.0 picky — reguły „picky” w tym sprawdzeniu,
 *                                                    categories — tylko trafienia tych kategorii, kind — rodzaj tekstu
 *                                                    dla rozszerzeń; od 0.6.0 notation — zapis tekstu dla rozszerzeń,
 *                                                    np. { dash: '–' } (tylko pary z wartością tekstową; bez takich
 *                                                    par jak bez pola); od 0.6.1 rigorous: true — tryb rygorystyczny
 *                                                    dla rozszerzeń (inna wartość jak bez pola); dotyczy wszystkich
 *                                                    akapitów tego wywołania
 *   ← { type: 'checked', id, results: ShownHit[][] }    (pozycje liczone w akapicie; kolejność jak `paragraphs`)
 *   → { type: 'suggest', id, word, sentenceStart }
 *   ← { type: 'suggested', id, suggestions: string[] }
 *   → { type: 'userWords', id, entries: UserWord[] }   słownik projektu/konta — zastępuje poprzedni w całości;
 *                                                    UserWord: { word, like?, exact?, entity? } (niżej); to samo
 *                                                    słowo podane drugi raz zastępuje swój wcześniejszy wpis
 *   ← { type: 'userWordsSet', id, results: { word, model, forms }[] }   (forms: ile form doszło; słowo znane pisowni
 *                                                    dostaje tylko formy nieznane — 0, gdy wszystkie są znane)
 *   → { type: 'tryWord', id, entry: UserWord, form }   czy sam ten wpis sprawi, że pisownia przyjmie `form`
 *   ← { type: 'triedWord', id, accepted: boolean }      (słownik projektu silnika się nie zmienia)
 *   → { type: 'inflect', id, entry: UserWord }          odmiana wpisu do pokazania (np. w słowniku aplikacji)
 *   ← { type: 'inflected', id, word, model, auto, forms: [forma, tag][] }   model: wzorzec odmiany albo null (forma
 *                                                    dokładna, fraza, słowo znane bez form osobowych); tag pusty
 *                                                    = forma bez odczytań; słownik projektu silnika się nie zmienia
 *   ← { type: 'failed', stage: 'check' | 'suggest' | 'userWords' | 'tryWord' | 'inflect', id, message }
 *
 * Dane: manifest.json wydania wymienia pliki (spakowane gzipem) z rozmiarem i sumą SHA-256 treści po rozpakowaniu.
 * Plik, który się nie zgadza (np. serwer podał stronę aplikacji zamiast danych), przerywa start — silnik nie
 * buduje się z niepewnych danych.
 */
import { Engine } from './pipeline.ts';
import type { ParagraphContext, ShownHit } from './pipeline.ts';
import { entityKind } from './userdict.ts';
import type { EntityKind, UserDictionary } from './userdict.ts';
import type { ExtensionFactory, ExtensionModule } from './extension.ts';

export interface UserWord {
  /** Słowo (lemat) albo fraza kilkuwyrazowa. */
  word: string;
  /** Wzorzec odmiany (słowo odmieniające się tak samo); bez niego — próba automatyczna. */
  like?: string;
  /** Tylko ta forma, bez odmiany. */
  exact?: boolean;
  /**
   * Od 0.5.0: czego nazwą jest słowo — 'person', 'group', 'thing', 'place' albo 'other' (EntityKind w userdict.ts).
   * Formy osobowe nazw dostają tylko osoby i grupy, a rzecz odmieniana jak imię ('thing') — sam dopełniacz i biernik
   * na -a; brak pola albo inna wartość — jak w 0.4.1 (każda nazwa jak osoba).
   * Nie dotyczy wpisu ze wzorcem (`like`), formy dokładnej ani frazy.
   */
  entity?: EntityKind;
}

interface ManifestFile { path: string; bytes: number; sha256: string }
interface Manifest { name: string; version: string; files: Record<string, ManifestFile> }
interface ExtensionSpec { url: string; options?: unknown }
interface LoadedExtension { url: string; name?: string; version?: string; factory: ExtensionFactory }

const scope = self as unknown as {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: any }) => void) | null;
};
const post = (m: unknown) => scope.postMessage(m);

let engine: Engine | null = null;
const CACHE_MAX = 4000;
const cache = new Map<string, ShownHit[]>();

function remember(key: string, hits: ShownHit[]): void {
  cache.set(key, hits);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

/** Nazwa pamięci podręcznej Service Workera aplikacji (z `init`), w której naprawiamy złe wpisy; null = brak. */
let cacheName: string | null = null;

async function download(url: URL, bypassCaches: boolean): Promise<ArrayBuffer> {
  const u = new URL(url);
  if (bypassCaches) u.searchParams.set('r', String(Date.now()));
  const res = await fetch(u, { credentials: 'same-origin', cache: bypassCaches ? 'no-store' : 'default' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

/**
 * Pobranie z kontrolą treści. Adresy wydania są z wersją i serwowane jako niezmienne, więc zła odpowiedź (np. strona
 * aplikacji podana przez serwer, zanim plik trafił na hosting) potrafi utknąć w pamięci podręcznej przeglądarki, CDN
 * albo Service Workera. Wtedy jedno ponowienie z pominięciem tych pamięci, a dobra treść nadpisuje wpis Service Workera.
 */
async function verified<T>(url: URL, decode: (buf: ArrayBuffer) => Promise<T>): Promise<T> {
  try {
    return await decode(await download(url, false));
  } catch (first) {
    let buf: ArrayBuffer;
    let value: T;
    try {
      buf = await download(url, true);
      value = await decode(buf);
    } catch {
      throw first;
    }
    if (cacheName !== null && typeof caches !== 'undefined') {
      try { await (await caches.open(cacheName)).put(url.href, new Response(buf)); } catch { /* naprawa jest tylko ułatwieniem */ }
    }
    return value;
  }
}

async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

function fetchFile(base: string, f: ManifestFile): Promise<Uint8Array> {
  // Pliki leżą spakowane gzipem. Serwer może je podać tak, jak leżą (rozpakowujemy tutaj), albo z nagłówkiem
  // Content-Encoding: gzip — wtedy przeglądarka rozpakowała je sama (tak robi np. serwer deweloperski Vite).
  // Rozpoznajemy po sygnaturze gzip; o tym, czy treść jest dobra, rozstrzyga i tak rozmiar i SHA-256.
  return verified(new URL(f.path, base), async (buf) => {
    const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    let bytes: Uint8Array;
    if (head[0] === 0x1f && head[1] === 0x8b) {
      try {
        bytes = await gunzip(buf);
      } catch {
        throw new Error(`${f.path}: uszkodzony plik gzip`);
      }
    } else {
      bytes = new Uint8Array(buf);
    }
    if (bytes.length !== f.bytes) throw new Error(`${f.path}: rozmiar ${bytes.length}, oczekiwano ${f.bytes}`);
    if ((await sha256(bytes)) !== f.sha256) throw new Error(`${f.path}: niezgodna suma SHA-256`);
    return bytes;
  });
}

/** Wczytanie rozszerzeń; nieudane są zgłaszane (`extensionFailed`) i pomijane. */
async function loadExtensions(specs: ExtensionSpec[]): Promise<LoadedExtension[]> {
  const loaded = await Promise.all(specs.map(async (spec): Promise<LoadedExtension | null> => {
    try {
      const mod = (await import(spec.url)) as Partial<ExtensionModule>;
      if (typeof mod.default !== 'function') throw new Error('brak domyślnego eksportu (options) => ExtensionFactory');
      const factory = mod.default(spec.options);
      if (typeof factory !== 'function') throw new Error('domyślny eksport nie zwrócił fabryki rozszerzenia');
      return { url: spec.url, name: mod.name, version: mod.version, factory };
    } catch (e) {
      post({ type: 'extensionFailed', url: spec.url, stage: 'load', message: String((e as Error)?.message ?? e) });
      return null;
    }
  }));
  return loaded.filter((x): x is LoadedExtension => x !== null);
}

function extensionSpecs(raw: unknown): ExtensionSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => typeof x?.url === 'string').map((x) => ({ url: x.url as string, options: x.options }));
}

async function init(base: string, specs: ExtensionSpec[]): Promise<void> {
  const t0 = performance.now();
  let files: Record<string, Uint8Array>;
  let manifest: Manifest;
  let extensions: LoadedExtension[] = [];
  try {
    manifest = await verified(new URL('manifest.json', base), async (buf) => {
      let m: Manifest;
      try { m = JSON.parse(new TextDecoder().decode(buf)) as Manifest; } catch { throw new Error('manifest.json: to nie jest JSON'); }
      if (typeof m?.files !== 'object' || m.files === null) throw new Error('manifest.json: brak listy plików');
      return m;
    });
    const names = Object.keys(manifest.files);
    const [loaded, exts] = await Promise.all([Promise.all(names.map((n) => fetchFile(base, manifest.files[n]))), loadExtensions(specs)]);
    files = Object.fromEntries(names.map((n, i) => [n, loaded[i]]));
    extensions = exts;
  } catch (e) {
    post({ type: 'failed', stage: 'load', message: String((e as Error)?.message ?? e) });
    return;
  }
  const t1 = performance.now();
  const dec = new TextDecoder();
  const text = (n: string) => dec.decode(files[n]);
  const json = (n: string) => JSON.parse(text(n));
  const build = (factories: ExtensionFactory[]): Engine => {
    const e = new Engine({
      ltVersion: '6.9', negationExceptions: text('nie_compar_exceptions'), picky: false,
      dict: files['polish.dict'], dictInfo: text('polish.info'),
      added: text('added') + text('added_custom'), removed: text('removed') + text('removed_custom'),
      multiwords: text('multiwords'), grammar: json('grammar'), disambiguation: json('disambiguation'),
      spell: {
        dict: files['pl_PL.dict'], info: text('pl_PL.info'), spelling: text('spelling'), ignore: text('ignore'),
        prohibit: text('prohibit'), extraSpelling: [text('spelling_global')],
      },
      synth: { dict: files['polish_synth.dict'], info: text('polish_synth.info'), tags: text('polish_tags') },
      segment: json('segment'),
      nameModels: json('nameModels'),
      // reguły Javy (spacje, przecinki, wielka litera, powtórzenia, nawiasy); w edytorze “…” i „…" to pary cudzysłowów
      javaMessages: json('javaMessages'),
      extraQuotePairs: true,
      extensions: factories,
    });
    // pierwsze sprawdzenie rozgrzewa kod (inaczej pierwszy akapit użytkownika trwa kilka razy dłużej) i sprawdza
    // rozszerzenia na prawdziwym akapicie
    e.checkParagraphShown('Pierwsze zdanie, które rozgrzewa silnik.');
    return e;
  };
  engine = null;
  cache.clear();
  try {
    try {
      engine = build(extensions.map((x) => x.factory));
    } catch (e) {
      if (extensions.length === 0) throw e;
      // błąd w rozszerzeniu nie może wyłączyć korekty: silnik bez rozszerzeń
      for (const x of extensions) post({ type: 'extensionFailed', url: x.url, stage: 'build', message: String((e as Error)?.message ?? e) });
      extensions = [];
      engine = build([]);
    }
  } catch (e) {
    engine = null;
    post({ type: 'failed', stage: 'build', message: String((e as Error)?.message ?? e) });
    return;
  }
  post({
    type: 'ready', version: manifest.version,
    extensions: extensions.map(({ url, name, version }) => ({ url, ...(name !== undefined && { name }), ...(version !== undefined && { version }) })),
    ms: { fetch: Math.round(t1 - t0), build: Math.round(performance.now() - t1) },
  });
}

/** Czy pisownia modułu zna formę (sam słownik główny — słownik projektu działa dopiero w SpellChecker.check). */
function knownToSpeller(form: string): boolean {
  const e = engine!;
  return e.speller !== null && !e.speller.isMisspelled(form);
}

/**
 * Dodaje wpis do słownika. O tym, jakie formy wnosi słowo (także takie, które pisownia już zna: „Kwarcyt” — imię,
 * a słownik zna skałę „kwarcyt”; „Las” z „Czarny Las”), decyduje UserDictionary.addEntry. forms 0 = nic nowego.
 */
function addEntry(ud: UserDictionary, w: UserWord): { word: string; model: string | null; forms: number } | null {
  const word = w.word.trim();
  if (word.length === 0) return null;
  if (/\s/.test(word)) {
    ud.addPhrase(word);
    return { word, model: null, forms: 1 };
  }
  try {
    const r = ud.addEntry({ word, like: w.like, exact: w.exact, entity: entityKind(w.entity) }, knownToSpeller);
    return { word, model: r.model, forms: r.forms };
  } catch {
    // wzorzec spoza słownika itp. — słowo zostaje przynajmniej w tej formie (znane — bez zmian)
    const r = !w.exact && knownToSpeller(word) ? { forms: 0 } : ud.add({ word, exact: true });
    return { word, model: null, forms: r.forms };
  }
}

function setUserWords(entries: UserWord[]): Array<{ word: string; model: string | null; forms: number }> {
  const e = engine!;
  const ud: UserDictionary = e.createUserDictionary();
  const out: Array<{ word: string; model: string | null; forms: number }> = [];
  for (const w of entries) {
    const r = addEntry(ud, w);
    if (r !== null) out.push(r);
  }
  e.setUserDictionary(entries.length > 0 ? ud : null);
  cache.clear();
  return out;
}

/**
 * Czy sam ten wpis sprawi, że pisownia przyjmie formę `form`? Np. „Kwarcyt” → „Kwarcyta”: tak (odmiana jak imię),
 * „kwarcyt” → „kwarcyta”: nie (odmiana jak „deficyt”). Wpis trafia do osobnego, tymczasowego słownika — słownik
 * projektu silnika się nie zmienia.
 */
function tryWord(entry: UserWord, form: string): boolean {
  const e = engine!;
  if (e.speller === null) return false;
  const ud = e.createUserDictionary();
  addEntry(ud, entry);
  return ud.accepts(form) || !e.speller.isMisspelled(form);
}

/**
 * Odmiana wpisu do pokazania: wszystkie formy (także znane słownikowi — słownik projektu silnika dostaje tylko nieznane,
 * zob. addEntry). Wpis trafia do osobnego, tymczasowego słownika.
 */
function inflect(w: UserWord): { word: string; model: string | null; auto: boolean; forms: Array<[string, string]> } {
  const e = engine!;
  const word = w.word.trim();
  if (word.length === 0 || /\s/.test(word) || w.exact) return { word, model: null, auto: false, forms: word ? [[word, '']] : [] };
  const ud = e.createUserDictionary();
  try {
    const r = ud.addEntry({ word, like: w.like, entity: entityKind(w.entity) }, knownToSpeller, true);
    return { word, model: r.model, auto: r.auto, forms: ud.entryForms(word) };
  } catch {
    return { word, model: null, auto: false, forms: [[word, '']] };
  }
}

/** Lista napisów bez powtórzeń, posortowana (pusta, gdy pole nie jest listą). */
function stringList(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((n): n is string => typeof n === 'string'))].sort() : [];
}

/** Pary zapisu tekstu (`context.notation`, od 0.6.0): tylko z wartością tekstową, posortowane według klucza; pusta
 *  lista, gdy pole nie jest obiektem (także tablica i null). */
function notationPairs(raw: unknown): Array<[string, string]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
  return Object.entries(raw)
    .filter((e): e is [string, string] => typeof e[1] === 'string')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Kontekst akapitów z komunikatu `check` i przedrostek klucza pamięci wyników (ten sam tekst w innym kontekście
 *  może dać inne trafienia — klucz obejmuje każde pole kontekstu). Bez kontekstu klucz jest pusty; zapis tekstu
 *  bez par z wartością tekstową nie zmienia ani kontekstu, ani klucza (jak w 0.5.0). Eksport dla testów. */
export function paragraphContext(raw: unknown): { context: ParagraphContext; key: string } {
  const r = (raw ?? {}) as { names?: unknown; picky?: unknown; categories?: unknown; kind?: unknown; notation?: unknown; rigorous?: unknown };
  const context: ParagraphContext = {};
  const key: string[] = [];
  const names = stringList(r.names);
  if (names.length > 0) { context.names = new Set(names); key.push('n' + names.join('\u0001')); }
  if (typeof r.picky === 'boolean') { context.picky = r.picky; key.push('p' + (r.picky ? 1 : 0)); }
  if (Array.isArray(r.categories)) { context.categories = stringList(r.categories); key.push('c' + context.categories.join('\u0001')); }
  if (typeof r.kind === 'string') { context.kind = r.kind; key.push('k' + r.kind); }
  const notation = notationPairs(r.notation);
  if (notation.length > 0) {
    context.notation = Object.fromEntries(notation);
    key.push('z' + notation.map(([k, v]) => `${k}=${v}`).join('\u0001'));
  }
  // od 0.6.1: tryb rygorystyczny; tylko wartość logiczna, `false` jak bez pola (ten sam klucz co w 0.6.0)
  if (r.rigorous === true) { context.rigorous = true; key.push('r1'); }
  return { context, key: key.length ? key.join('\u0002') + '\u0000' : '' };
}

scope.onmessage = ({ data: m }) => {
  if (m?.type === 'init') {
    cacheName = typeof m.cacheName === 'string' ? m.cacheName : null;
    void init(String(m.base), extensionSpecs(m.extensions));
    return;
  }
  if (engine === null) {
    post({ type: 'failed', stage: m?.type ?? 'unknown', id: m?.id, message: 'silnik nie jest gotowy' });
    return;
  }
  try {
    if (m.type === 'check') {
      const { context, key } = paragraphContext(m.context);
      const results = (m.paragraphs as string[]).map((p) => {
        const hit = cache.get(key + p);
        if (hit !== undefined) return hit;
        const hits = p.trim().length === 0 ? [] : engine!.checkParagraphShown(p, context);
        remember(key + p, hits);
        return hits;
      });
      post({ type: 'checked', id: m.id, results });
    } else if (m.type === 'suggest') {
      post({ type: 'suggested', id: m.id, suggestions: engine.suggestSpelling(String(m.word), !!m.sentenceStart) });
    } else if (m.type === 'userWords') {
      post({ type: 'userWordsSet', id: m.id, results: setUserWords(m.entries as UserWord[]) });
    } else if (m.type === 'tryWord') {
      post({ type: 'triedWord', id: m.id, accepted: tryWord(m.entry as UserWord, String(m.form)) });
    } else if (m.type === 'inflect') {
      post({ type: 'inflected', id: m.id, ...inflect(m.entry as UserWord) });
    }
  } catch (e) {
    // bez treści akapitu — sam rodzaj i komunikat błędu
    post({ type: 'failed', stage: m.type, id: m.id, message: String((e as Error)?.message ?? e) });
  }
};
