// SPDX-License-Identifier: LGPL-2.1-or-later
/**
 * Cały potok: tekst zdania → tokeny → tagi → ujednoznacznianie → reguły.
 * Bez API Node — dane (słownik, reguły) wchodzą jako bajty/obiekty, więc moduł nadaje się do Web Workera.
 * Podział akapitu na zdania: `checkParagraph` (reguły SRX z `EngineData.segment`, src/sentences.ts); metody
 * check, checkDetailed, checkSpelling i analyze przyjmują też gotowe zdania.
 * Zmiana 2026-12-03: reguły Javy (src/javarules.ts) w `checkParagraph` i `checkParagraphShown`.
 */
import { Checker } from './checker.ts';
import { checkJavaRules } from './javarules.ts';
import type { FullToken, JavaHit, JavaMessages, JavaSentence } from './javarules.ts';
import type { DetailedHit, Hit } from './checker.ts';
import { MessageRenderer } from './messages.ts';
import { PolishSynthesizer } from './synth.ts';
import type { EngineExtension, ExtensionFactory, ExtensionHost, ParagraphView } from './extension.ts';
import { SentenceSplitter } from './sentences.ts';
import { UserDictionary } from './userdict.ts';
import type { NameModels } from './userdict.ts';
import { Disambiguator } from './disambig.ts';
import type { SToken } from './engine.ts';
import { Dictionary } from './fsa.ts';
import { loadGrammar } from './load.ts';
import { filterShown } from './overlap.ts';
import { SPELL_RULE_ID, SpellChecker, matchPhrases } from './spell.ts';
import { SpellSuggester } from './spellsuggest.ts';
import { Suggester } from './suggest.ts';
import type { SpellData } from './spell.ts';
import { Tagger } from './tagger.ts';
import { setTagger, setUrlProtocols, tokenize, URL_PROTOCOLS_6_9 } from './tokenize.ts';

export interface EngineData {
  dict: Uint8Array;
  dictInfo: string;
  added: string;
  removed: string;
  multiwords: string;
  grammar: any;
  disambiguation: any;
  /** Dane pisowni; bez nich silnik sprawdza tylko reguły. */
  spell?: SpellData;
  /**
   * Wersja zachowania LanguageToola — obowiązkowa, musi odpowiadać danym: '6.9' (wersja rozwojowa z regułami po reformie
   * pisowni: łączne „nie” ze stopniem wyższym w tagerze — wymaga `negationExceptions` — więcej protokołów w adresach,
   * akcja add bez duplikatów) albo '6.8' (wydanie sprzed reformy).
   */
  ltVersion: '6.8' | '6.9';
  /**
   * Reguły „picky” (styl, typografia), których LT domyślnie nie pokazuje. Domyślnie wyłączone. To ustawienie
   * domyślne: `checkParagraphShown` może je zmienić dla jednego sprawdzenia (`ParagraphContext.picky`).
   */
  picky?: boolean;
  /** nie_compar_exceptions.txt (tylko 6.9) */
  negationExceptions?: string;
  /** Słownik syntezy (polish_synth.dict + .info) i polish_tags.txt — do komunikatów reguł i słownika projektu. */
  synth?: { dict: Uint8Array; info: string; tags: string };
  /** Skompilowane reguły podziału na zdania (build/segment-pl.json z tools/compile-srx.ts). */
  segment?: unknown;
  /** Wzorce odmiany według końcówki (build/name-models.json) — dla słownika projektu. */
  nameModels?: NameModels;
  /** Komunikaty reguł Javy (build/java-messages.json); bez nich reguły Javy (poza pisownią) są wyłączone. */
  javaMessages?: JavaMessages;
  /**
   * Poza LT: “…” i „…" (prosty znak zamykający) jako pary cudzysłowów w regule nawiasów (LT zgłasza zamykające ”
   * albo oba znaki „…"). Domyślnie wyłączone — testy zgodności z LT; aplikacja włącza.
   */
  extraQuotePairs?: boolean;
  /** Poza LT: rozszerzenia — własne reguły i podpowiedzi (src/extension.ts). Domyślnie żadne. */
  extensions?: ExtensionFactory[];
}

/** Trafienie pisowni w akapicie: słowo (bez znaków ukrytych) i znacznik wielkiej litery dla podpowiedzi. */
export interface SpellingHit extends Hit {
  word: string;
  sentenceStart?: boolean;
}

/** Wynik sprawdzenia akapitu; pozycje liczone od początku akapitu. */
export interface ParagraphResult {
  sentences: string[];
  /** Reguły gramatyczne (z komunikatami, jeśli silnik ma dane syntezy) — surowe trafienia, przed odsiewem nakładania. */
  grammar: (Hit | DetailedHit)[];
  /** Pisownia (gdy silnik ma dane pisowni). */
  spelling: SpellingHit[];
  /** Reguły Javy poza pisownią (gdy silnik ma `javaMessages`) — surowe trafienia, w kolejności zbierania w LT. */
  java: JavaHit[];
}

/** Podkreślenie do pokazania: trafienie po odsiewie nakładania (`checkParagraphShown`). */
export interface ShownHit {
  kind: 'spelling' | 'grammar';
  id: string;
  sub: string;
  from: number;
  to: number;
  /** Kategoria reguły z grammar.xml (pisownia: TYPOS). */
  category: string;
  /** Komunikat reguły (pisownia: pusty — treść daje interfejs). */
  message: string;
  shortMessage: string;
  /** Podpowiedzi reguły; dla pisowni pusta lista — liczy je `suggestSpelling(word, sentenceStart)` na żądanie. */
  suggestions: string[];
  /** Tylko pisownia. */
  word?: string;
  sentenceStart?: boolean;
}

export const SPELLING_CATEGORY = 'TYPOS';

/**
 * Kontekst sprawdzenia akapitu (opcjonalny): dane z reszty dokumentu i ustawienia tego sprawdzenia. Każde pole
 * opcjonalne; brak pola = zachowanie jak bez kontekstu.
 */
export interface ParagraphContext {
  /** Słowa z wielkiej litery powtarzane w całym dokumencie — dla rozszerzeń (`ParagraphView.context`). */
  names?: ReadonlySet<string>;
  /** Reguły „picky” w tym sprawdzeniu (od 0.4.0); brak = jak `EngineData.picky`. */
  picky?: boolean;
  /**
   * Tylko trafienia tych kategorii (od 0.4.0), np. sama pisownia: `[SPELLING_CATEGORY, 'SPELLING']`. Dotyczy reguł
   * LT, reguł Javy, pisowni i trafień rozszerzeń; odsiew przed rozstrzyganiem nakładania, więc pominięte trafienie
   * nie zasłania innych. Brak = wszystkie kategorie.
   */
  categories?: readonly string[];
  /**
   * Rodzaj tekstu (od 0.4.0) — dowolna etykieta aplikacji, np. 'prose' albo 'poetry'. Silnik jej nie interpretuje;
   * czytają ją rozszerzenia (`ParagraphView.context.kind`).
   */
  kind?: string;
  /**
   * Zapis tekstu wybrany w aplikacji (od 0.6.0), np. rodzaj myślnika: pary klucz → wartość. Silnik ich nie
   * interpretuje; czytają je rozszerzenia (`ParagraphView.context.notation`).
   */
  notation?: Readonly<Record<string, string>>;
  /**
   * Tryb rygorystyczny wybrany w aplikacji (od 0.6.1): rozszerzenie może wtedy pokazać uwagi, które zwykle ukrywa
   * (częściej fałszywe). Silnik go nie interpretuje; czyta go rozszerzenie (`ParagraphView.context.rigorous`).
   */
  rigorous?: boolean;
}

export class Engine {
  readonly tagger: Tagger;
  readonly disambiguator: Disambiguator;
  readonly checker: Checker;
  readonly speller: SpellChecker | null;
  /** Podpowiedzi dla trafień pisowni (liczone na żądanie). */
  readonly spellSuggester: SpellSuggester | null;
  /** Słownik analizy (polish.dict) — udostępniony, bo potrzebuje go słownik projektu. */
  readonly dictionary: Dictionary;
  /** Synteza dla rozszerzeń (tworzona przy pierwszym użyciu). */
  private extSynth: PolishSynthesizer | undefined;
  /** Słownik syntezy i lista tagów (gdy podano `synth`). */
  readonly synthDictionary: Dictionary | null;
  private readonly synthTags: string;
  private readonly nameModels: NameModels;
  readonly splitter: SentenceSplitter | null;
  private userDict: UserDictionary | null = null;
  /** Kategoria i „picky” reguły po kluczu id#sub (do odsiewu nakładania). */
  private readonly ruleMeta = new Map<string, { category: string; picky: boolean }>();
  private readonly javaMessages: JavaMessages | null;
  private readonly extraQuotePairs: boolean;
  private readonly extensions: EngineExtension[];
  readonly timing = { tag: 0, disambiguate: 0, rules: 0, spell: 0 };

  constructor(d: EngineData) {
    if (d.ltVersion !== '6.8' && d.ltVersion !== '6.9') throw new Error(`Engine: nieznana wersja ltVersion: ${String(d.ltVersion)} (podaj '6.9' albo '6.8')`);
    if (d.ltVersion === '6.9' && d.negationExceptions === undefined) throw new Error('Engine: ltVersion 6.9 wymaga negationExceptions (nie_compar_exceptions.txt)');
    this.dictionary = Dictionary.load(d.dict, d.dictInfo);
    const v69 = d.ltVersion === '6.9';
    this.tagger = new Tagger(this.dictionary, { added: d.added, removed: d.removed, negationExceptions: v69 ? d.negationExceptions ?? '' : undefined });
    setUrlProtocols(v69 ? URL_PROTOCOLS_6_9 : ['http', 'https', 'ftp']);
    setTagger(this.tagger);
    this.disambiguator = new Disambiguator(d.disambiguation, d.multiwords);
    this.disambiguator.addDedupe = v69;
    // reguły picky wczytane zawsze; domyślnie wyłączone, sprawdzenie może je włączyć (ParagraphContext.picky)
    this.checker = new Checker(loadGrammar(d.grammar), false, true);
    this.checker.picky = d.picky ?? false;
    for (const r of d.grammar.rules as Array<{ id: string; sub: string; cat?: string; picky?: boolean }>) {
      this.ruleMeta.set(r.id + '#' + r.sub, { category: r.cat ?? '', picky: !!r.picky });
    }
    this.splitter = d.segment !== undefined ? new SentenceSplitter(d.segment) : null;
    this.synthDictionary = d.synth ? Dictionary.load(d.synth.dict, d.synth.info) : null;
    this.synthTags = d.synth?.tags ?? '';
    this.nameModels = d.nameModels ?? { models: {} };
    this.javaMessages = d.javaMessages ?? null;
    this.extraQuotePairs = !!d.extraQuotePairs;
    if (this.synthDictionary !== null) {
      this.checker.messages = new MessageRenderer({ synth: new PolishSynthesizer(this.synthDictionary, this.synthTags), tagger: this.tagger });
    }
    // po setTagger: tokenizer rozpoznaje złożenia z dywizem przez tager
    this.speller = d.spell ? new SpellChecker(d.spell, this.tagger, tokenize) : null;
    this.spellSuggester = d.spell && this.speller ? new SpellSuggester(new Suggester(d.spell.dict, d.spell.info), this.speller) : null;
    const synthDict = this.synthDictionary;
    const host: ExtensionHost = {
      tagger: this.tagger, speller: this.speller, extraQuotePairs: this.extraQuotePairs, keepsShown: true,
      synthesize: synthDict === null ? null : (lemma, pos, re) => {
        this.extSynth ??= new PolishSynthesizer(synthDict, this.synthTags);
        return this.extSynth.synthesizeRegexp({ lemma, pos }, re, true) ?? [];
      },
    };
    this.extensions = (d.extensions ?? []).map((f) => f(host));
  }

  /**
   * Podpina słownik projektu/konta (null = odpina). Działa od następnego sprawdzenia; późniejsze zmiany
   * w słowniku (add/remove) też działają od razu, bo silnik pyta słownik przy każdym słowie.
   */
  setUserDictionary(ud: UserDictionary | null, mode: 'replace' | 'add' = 'replace'): void {
    this.userDict = ud;
    this.tagger.overlay = ud === null ? null : (w) => ud.readings(w);
    this.tagger.overlayMode = mode;
    if (this.speller) {
      this.speller.accept = ud === null ? null : (w) => ud.accepts(w);
      this.speller.userPhrases = ud === null ? null : ud.phrases;
    }
    if (this.spellSuggester) this.spellSuggester.userDict = ud;
  }

  analyze(sentence: string, lastInParagraph: boolean): SToken[] {
    return this.analyzeFull(sentence, lastInParagraph).tokens;
  }

  /** Analiza zdania: tokeny bez białych znaków i pełne zdanie z białymi znakami (dla reguł Javy). */
  analyzeFull(sentence: string, lastInParagraph: boolean): { full: FullToken[]; tokens: SToken[] } {
    const t0 = performance.now();
    // znaki ignorowane (miękki dywiz) usuwane przed tagowaniem; pozycje i tekst tokenu zostają oryginalne
    const toks = tokenize(sentence);
    const orig: (string | undefined)[] = [];
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].includes('\u00AD')) {
        orig[i] = toks[i];
        toks[i] = toks[i].replace(/\u00AD/g, '');
      }
    }
    const raw = this.tagger.tag(toks).map((t, i) =>
      orig[i] === undefined ? { text: t.text, readings: t.readings } : { text: orig[i]!, clean: t.text, readings: t.readings });
    const t1 = performance.now();
    const res = this.disambiguator.analyzeFull(raw, lastInParagraph);
    const out = res.tokens;
    // frazy ze słownika projektu: reguły (i pisownia) nie dotykają ich tokenów (te same obiekty są w `full`)
    if (this.userDict !== null && this.userDict.phrases.size > 0) {
      const idx = matchPhrases(out, this.userDict.phrases);
      if (idx !== null) for (const i of idx) { out[i].immunized = true; out[i].ignoredBySpeller = true; }
    }
    this.timing.tag += t1 - t0;
    this.timing.disambiguate += performance.now() - t1;
    return res;
  }

  /** Sprawdza akapit podany jako lista zdań; pozycje trafień liczone od początku akapitu. */
  check(sentences: string[]): Hit[] {
    const hits: Hit[] = [];
    let off = 0;
    sentences.forEach((s, i) => {
      const toks = this.analyze(s, i === sentences.length - 1);
      const t0 = performance.now();
      for (const h of this.checker.check(toks)) hits.push({ id: h.id, sub: h.sub, from: h.from + off, to: h.to + off });
      this.timing.rules += performance.now() - t0;
      off += s.length;
    });
    return hits;
  }

  /** Tylko pisownia: trafienia reguły MORFOLOGIK_RULE_PL_PL dla akapitu podanego jako lista zdań. */
  checkSpelling(sentences: string[]): Hit[] {
    if (!this.speller) return [];
    const hits: Hit[] = [];
    let off = 0;
    sentences.forEach((s, i) => {
      const toks = this.analyze(s, i === sentences.length - 1);
      const t0 = performance.now();
      for (const h of this.speller!.check(toks)) hits.push({ id: SPELL_RULE_ID, sub: '', from: h.from + off, to: h.to + off });
      this.timing.spell += performance.now() - t0;
      off += s.length;
    });
    return hits;
  }

  /** Reguły i pisownia w jednym przebiegu (jedna analiza zdania). */
  checkAll(sentences: string[]): Hit[] {
    const hits: Hit[] = [];
    let off = 0;
    sentences.forEach((s, i) => {
      const toks = this.analyze(s, i === sentences.length - 1);
      const t0 = performance.now();
      for (const h of this.checker.check(toks)) hits.push({ id: h.id, sub: h.sub, from: h.from + off, to: h.to + off });
      const t1 = performance.now();
      if (this.speller) for (const h of this.speller.check(toks)) hits.push({ id: SPELL_RULE_ID, sub: '', from: h.from + off, to: h.to + off });
      this.timing.rules += t1 - t0;
      this.timing.spell += performance.now() - t1;
      off += s.length;
    });
    return hits;
  }

  /** Reguły z komunikatem, krótkim komunikatem i podpowiedziami (wymaga `synth`); pozycje od początku akapitu. */
  checkDetailed(sentences: string[]): DetailedHit[] {
    const hits: DetailedHit[] = [];
    let off = 0;
    sentences.forEach((s, i) => {
      const toks = this.analyze(s, i === sentences.length - 1);
      const t0 = performance.now();
      for (const h of this.checker.checkDetailed(toks, s)) hits.push({ ...h, from: h.from + off, to: h.to + off });
      this.timing.rules += performance.now() - t0;
      off += s.length;
    });
    return hits;
  }

  /** Podział akapitu na zdania jak w LT (wymaga `segment`); złączenie wyniku daje akapit. */
  splitSentences(paragraph: string): string[] {
    if (this.splitter === null) throw new Error('Engine: podział na zdania wymaga reguł SRX (EngineData.segment)');
    return this.splitter.split(paragraph);
  }

  /**
   * Cały akapit jednym przebiegiem: podział na zdania, analiza każdego zdania raz, reguły (z komunikatami, jeśli są
   * dane syntezy) i pisownia. To jest punkt wejścia dla edytora — nie potrzebuje niczego z LanguageToola.
   */
  checkParagraph(paragraph: string): ParagraphResult {
    return this.paragraphPass(paragraph).result;
  }

  /**
   * `checkParagraph` z tokenami zdań po ujednoznacznieniu (dla własnych reguł bez drugiej analizy).
   * @param picky reguły „picky” w tym przebiegu (domyślnie jak `EngineData.picky`)
   */
  private paragraphPass(paragraph: string, picky = this.checker.picky): { result: ParagraphResult; tokens: SToken[][] } {
    const sentences = this.splitSentences(paragraph);
    const grammar: (Hit | DetailedHit)[] = [];
    const spelling: SpellingHit[] = [];
    const analyzed: JavaSentence[] = [];
    const detailed = this.checker.messages !== null;
    let off = 0;
    sentences.forEach((s, i) => {
      const { full, tokens: toks } = this.analyzeFull(s, i === sentences.length - 1);
      analyzed.push({ text: s, full, tokens: toks });
      const t0 = performance.now();
      const hs = detailed ? this.checker.checkDetailed(toks, s, picky) : this.checker.check(toks, picky);
      for (const h of hs) grammar.push({ ...h, from: h.from + off, to: h.to + off });
      const t1 = performance.now();
      if (this.speller) {
        for (const h of this.speller.check(toks)) {
          const hit: SpellingHit = { id: SPELL_RULE_ID, sub: '', from: h.from + off, to: h.to + off, word: h.word };
          if (h.sentenceStart) hit.sentenceStart = true;
          spelling.push(hit);
        }
      }
      this.timing.rules += t1 - t0;
      this.timing.spell += performance.now() - t1;
      off += s.length;
    });
    const t2 = performance.now();
    const java = this.javaMessages !== null ? checkJavaRules(analyzed, this.javaMessages, { extraQuotePairs: this.extraQuotePairs }) : [];
    this.timing.rules += performance.now() - t2;
    return { result: { sentences, grammar, spelling, java }, tokens: analyzed.map((a) => a.tokens) };
  }

  /**
   * Akapit w postaci do pokazania w edytorze: trafienia reguł (z komunikatami) i pisowni po odsiewie nakładania
   * w kolejności i według zasad LT (src/overlap.ts). Wymaga danych syntezy (komunikaty) i pisowni.
   */
  checkParagraphShown(paragraph: string, context: ParagraphContext = {}): ShownHit[] {
    const { result: r, tokens } = this.paragraphPass(paragraph, context.picky ?? this.checker.picky);
    const categories = context.categories !== undefined ? new Set(context.categories) : null;
    /** Kategoria pokazywana w tym sprawdzeniu (`ParagraphContext.categories`). */
    const allowed = (category: string) => categories === null || categories.has(category);
    const starts: number[] = [];
    let off = 0;
    for (const s of r.sentences) { starts.push(off); off += s.length; }
    const sentenceOf = (pos: number) => {
      let i = starts.length - 1;
      while (i > 0 && starts[i] > pos) i--;
      return i;
    };
    const bySentence: ShownHit[][] = starts.map(() => []);
    /** Tekst zdania (według podziału silnika) od jego początku do pozycji. */
    const sentenceBefore = (pos: number) => paragraph.slice(starts[sentenceOf(pos)], pos);
    const view: ParagraphView = { text: paragraph, sentences: r.sentences, starts, tokens, context, sentenceBefore };
    const ext = this.extensions;
    const javaShown = (h: JavaHit): ShownHit =>
      ({ kind: 'grammar', id: h.id, sub: '', from: h.from, to: h.to, category: h.category, message: h.message,
        shortMessage: h.shortMessage, suggestions: h.suggestions });
    // LT (TextCheckCallable): najpierw trafienia reguł tekstu, potem zdanie po zdaniu reguły w kolejności z
    // getRelevantRules — reguły Javy (przecinki, powtórzenia, pisownia), na końcu reguły XML
    // od 0.6.1: trafienia reguł Javy przez `keepJava` rozszerzeń (bez haka — jak w 0.6.0)
    const keepJava = (h: JavaHit) => allowed(h.category) && ext.every((x) => x.keepJava?.(h, view) ?? true);
    const textLevel = r.java.filter((h) => h.textLevel && keepJava(h)).map(javaShown);
    for (const h of r.java) if (!h.textLevel && keepJava(h)) bySentence[h.sentence].push(javaShown(h));
    for (const h of allowed(SPELLING_CATEGORY) ? r.spelling : []) {
      if (!ext.every((x) => x.keepSpelling?.(h, view) ?? true)) continue;
      const hit: ShownHit = { kind: 'spelling', id: h.id, sub: '', from: h.from, to: h.to, category: SPELLING_CATEGORY,
        message: '', shortMessage: '', suggestions: [], word: h.word };
      if (h.sentenceStart) hit.sentenceStart = true;
      bySentence[sentenceOf(h.from)].push(hit);
    }
    for (const h of r.grammar) {
      const meta = this.ruleMeta.get(h.id + '#' + h.sub);
      const d = h as Partial<DetailedHit>;
      if (!allowed(meta?.category ?? '')) continue;
      if (!ext.every((x) => x.keepGrammar?.(h, view) ?? true)) continue;
      let suggestions = d.suggestions ?? [];
      for (const x of ext) if (x.grammarSuggestions) suggestions = x.grammarSuggestions({ id: h.id, from: h.from, to: h.to }, suggestions, view);
      bySentence[sentenceOf(h.from)].push({ kind: 'grammar', id: h.id, sub: h.sub, from: h.from, to: h.to,
        category: meta?.category ?? '', message: d.message ?? '', shortMessage: d.shortMessage ?? '', suggestions });
    }
    for (const x of ext) for (const h of x.hitsBeforeOverlap?.(view) ?? []) if (allowed(h.category)) bySentence[sentenceOf(h.from)].push(h);
    const spellFirst = new Map<ShownHit, string | undefined>();
    const withPicky = (h: ShownHit) => Object.assign(h, { picky: this.ruleMeta.get(h.id + '#' + h.sub)?.picky ?? false });
    const shown = filterShown(bySentence.map((hs) => hs.map(withPicky)), {
      text: paragraph,
      firstSuggestion: (h) => {
        if (h.kind === 'grammar') return h.suggestions[0];
        if (!spellFirst.has(h)) spellFirst.set(h, this.suggestSpelling(h.word ?? '', h.sentenceStart ?? false)[0]);
        return spellFirst.get(h);
      },
    }, textLevel.map(withPicky)).map(({ picky: _picky, ...h }) => h)
      // od 0.6.2: odsiew rozszerzeń po odsiewie nakładania (`keepShown`; bez haka — jak w 0.6.1)
      .filter((h) => ext.every((x) => x.keepShown?.(h, view) ?? true));
    return this.freeSlotHits(shown, view, allowed);
  }

  /**
   * Trafienia rozszerzeń po odsiewie nakładania (`hitsInFreeSlots`): tylko tam, gdzie nie ma innego podkreślenia,
   * więc zachowanie reguł LT się nie zmienia.
   */
  private freeSlotHits(shown: ShownHit[], view: ParagraphView, allowed: (category: string) => boolean): ShownHit[] {
    const extra: ShownHit[] = [];
    const free = (from: number, to: number) => !shown.some((h) => h.from < to && h.to > from);
    for (const x of this.extensions) {
      for (const h of x.hitsInFreeSlots?.(view) ?? []) if (allowed(h.category) && free(h.from, h.to)) extra.push(h);
    }
    return extra.length ? [...shown, ...extra].sort((a, b) => a.from - b.from) : shown;
  }

  /** Nowy, pusty słownik projektu/konta korzystający ze słownika syntezy silnika (wymaga `synth`). */
  createUserDictionary(): UserDictionary {
    if (this.synthDictionary === null) throw new Error('Engine: słownik projektu wymaga danych syntezy (EngineData.synth)');
    return new UserDictionary(this.synthDictionary, this.synthTags.split('\n'), this.dictionary, tokenize, this.nameModels);
  }

  /** Podpowiedzi dla słowa zgłoszonego przez pisownię (z uwzględnieniem słownika projektu i rozszerzeń). */
  suggestSpelling(word: string, sentenceStart = false): string[] {
    let base = (): string[] => this.spellSuggester ? this.spellSuggester.suggest(word, sentenceStart) : [];
    for (const x of this.extensions) {
      if (!x.spellingSuggestions) continue;
      const prev = base;
      base = () => x.spellingSuggestions!(word, sentenceStart, prev);
    }
    return base();
  }

  /**
   * Podpowiedzi pisowni dla zgłoszenia w akapicie: jak `suggestSpelling`, a rozszerzenia mogą je zmienić według
   * kontekstu (`spellingSuggestionsAt`).
   */
  suggestSpellingAt(paragraph: string, from: number, word: string, sentenceStart = false): string[] {
    let sugg = this.suggestSpelling(word, sentenceStart);
    for (const x of this.extensions) if (x.spellingSuggestionsAt) sugg = x.spellingSuggestionsAt(paragraph, from, word, sentenceStart, sugg);
    return sugg;
  }
}
