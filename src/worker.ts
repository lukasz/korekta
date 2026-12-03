// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Wątek silnika (Web Worker, moduł ES): wczytuje dane z katalogu wydania, buduje silnik i odpowiada na pytania edytora.
 * Kod własny Splota; ta sama licencja co reszta modułu (LGPL 2.1 lub nowsza).
 *
 * Protokół (pola `id` wracają w odpowiedzi; treść akapitów nigdy nie trafia do komunikatów o błędach):
 *   → { type: 'init', base, cacheName? }             base: adres katalogu wydania (z manifest.json), np. '/korekta/0.1.0/';
 *                                                    cacheName: pamięć Service Workera aplikacji z plikami wydania (do naprawy)
 *   ← { type: 'ready', version, ms: { fetch, build } }  albo  { type: 'failed', stage: 'load' | 'build', message }
 *   → { type: 'check', id, paragraphs: string[] }
 *   ← { type: 'checked', id, results: ShownHit[][] }    (pozycje liczone w akapicie; kolejność jak `paragraphs`)
 *   → { type: 'suggest', id, word, sentenceStart }
 *   ← { type: 'suggested', id, suggestions: string[] }
 *   → { type: 'userWords', id, entries: UserWord[] }   słownik projektu/konta — zastępuje poprzedni w całości
 *   ← { type: 'userWordsSet', id, results: { word, model, forms }[] }   (forms: ile form doszło; słowo znane pisowni
 *                                                    dostaje tylko formy nieznane — 0, gdy wszystkie są znane)
 *   → { type: 'tryWord', id, entry: UserWord, form }   czy sam ten wpis sprawi, że pisownia przyjmie `form`
 *   ← { type: 'triedWord', id, accepted: boolean }      (słownik projektu silnika się nie zmienia)
 *   ← { type: 'failed', stage: 'check' | 'suggest' | 'userWords' | 'tryWord', id, message }
 *
 * Dane: manifest.json wydania wymienia pliki (spakowane gzipem) z rozmiarem i sumą SHA-256 treści po rozpakowaniu.
 * Plik, który się nie zgadza (np. serwer podał stronę aplikacji zamiast danych), przerywa start — silnik nie
 * buduje się z niepewnych danych.
 */
import { Engine } from './pipeline.ts';
import type { ShownHit } from './pipeline.ts';
import type { UserDictionary } from './userdict.ts';

export interface UserWord {
  /** Słowo (lemat) albo fraza kilkuwyrazowa. */
  word: string;
  /** Wzorzec odmiany (słowo odmieniające się tak samo); bez niego — próba automatyczna. */
  like?: string;
  /** Tylko ta forma, bez odmiany. */
  exact?: boolean;
}

interface ManifestFile { path: string; bytes: number; sha256: string }
interface Manifest { name: string; version: string; files: Record<string, ManifestFile> }

const scope = self as unknown as {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: any }) => void) | null;
};
const post = (m: unknown) => scope.postMessage(m);

let engine: Engine | null = null;
const CACHE_MAX = 4000;
const cache = new Map<string, ShownHit[]>();

function remember(text: string, hits: ShownHit[]): void {
  cache.set(text, hits);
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

async function init(base: string): Promise<void> {
  const t0 = performance.now();
  let files: Record<string, Uint8Array>;
  let manifest: Manifest;
  try {
    manifest = await verified(new URL('manifest.json', base), async (buf) => {
      let m: Manifest;
      try { m = JSON.parse(new TextDecoder().decode(buf)) as Manifest; } catch { throw new Error('manifest.json: to nie jest JSON'); }
      if (typeof m?.files !== 'object' || m.files === null) throw new Error('manifest.json: brak listy plików');
      return m;
    });
    const names = Object.keys(manifest.files);
    const loaded = await Promise.all(names.map((n) => fetchFile(base, manifest.files[n])));
    files = Object.fromEntries(names.map((n, i) => [n, loaded[i]]));
  } catch (e) {
    post({ type: 'failed', stage: 'load', message: String((e as Error)?.message ?? e) });
    return;
  }
  const t1 = performance.now();
  try {
    const dec = new TextDecoder();
    const text = (n: string) => dec.decode(files[n]);
    const json = (n: string) => JSON.parse(text(n));
    engine = new Engine({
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
    });
    // pierwsze sprawdzenie rozgrzewa kod (inaczej pierwszy akapit użytkownika trwa kilka razy dłużej)
    engine.checkParagraphShown('Pierwsze zdanie, które rozgrzewa silnik.');
  } catch (e) {
    engine = null;
    post({ type: 'failed', stage: 'build', message: String((e as Error)?.message ?? e) });
    return;
  }
  post({ type: 'ready', version: manifest.version, ms: { fetch: Math.round(t1 - t0), build: Math.round(performance.now() - t1) } });
}

/**
 * Dodaje wpis do słownika. „Znane pisowni” = SpellChecker.isMisspelled, który patrzy tylko na słowniki modułu
 * (słownik projektu działa dopiero w SpellChecker.check przez `accept`), więc wynik nie zależy od poprzedniego wpisu.
 */
function addEntry(ud: UserDictionary, w: UserWord): { word: string; model: string | null; forms: number } | null {
  const e = engine!;
  const unknown = (f: string) => e.speller === null || e.speller.isMisspelled(f);
  const word = w.word.trim();
  if (word.length === 0) return null;
  if (/\s/.test(word)) {
    ud.addPhrase(word);
    return { word, model: null, forms: 1 };
  }
  // Słowo, które pisownia już przyjmuje („Kwarcyt” — imię, a słownik zna skałę „kwarcyt”; „Las” z „Czarny Las”):
  // odmiana tak, ale do słownika projektu trafiają tylko formy nieznane („Kwarcyta”). Formy znane zostają przy
  // odczytaniach ze słownika — wpis by je zastąpił, zubożył i zmylił reguły gramatyczne. forms 0 = nic nowego.
  // Tylko imiona i nazwy o stałym temacie (UserDictionary.canInflectKnown) — inaczej analogia dałaby formy błędne.
  const known = !w.exact && !unknown(word);
  if (known && w.like === undefined && !ud.canInflectKnown(word)) return { word, model: null, forms: 0 };
  try {
    const r = ud.add({ word, like: w.like, exact: w.exact, keep: known ? unknown : undefined });
    return { word, model: r.model, forms: r.forms };
  } catch {
    // wzorzec spoza słownika itp. — słowo zostaje przynajmniej w tej formie (znane — bez zmian)
    const r = known ? { forms: 0 } : ud.add({ word, exact: true });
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

scope.onmessage = ({ data: m }) => {
  if (m?.type === 'init') {
    cacheName = typeof m.cacheName === 'string' ? m.cacheName : null;
    void init(String(m.base));
    return;
  }
  if (engine === null) {
    post({ type: 'failed', stage: m?.type ?? 'unknown', id: m?.id, message: 'silnik nie jest gotowy' });
    return;
  }
  try {
    if (m.type === 'check') {
      const results = (m.paragraphs as string[]).map((p) => {
        const hit = cache.get(p);
        if (hit !== undefined) return hit;
        const hits = p.trim().length === 0 ? [] : engine!.checkParagraphShown(p);
        remember(p, hits);
        return hits;
      });
      post({ type: 'checked', id: m.id, results });
    } else if (m.type === 'suggest') {
      post({ type: 'suggested', id: m.id, suggestions: engine.suggestSpelling(String(m.word), !!m.sentenceStart) });
    } else if (m.type === 'userWords') {
      post({ type: 'userWordsSet', id: m.id, results: setUserWords(m.entries as UserWord[]) });
    } else if (m.type === 'tryWord') {
      post({ type: 'triedWord', id: m.id, accepted: tryWord(m.entry as UserWord, String(m.form)) });
    }
  } catch (e) {
    // bez treści akapitu — sam rodzaj i komunikat błędu
    post({ type: 'failed', stage: m.type, id: m.id, message: String((e as Error)?.message ?? e) });
  }
};
