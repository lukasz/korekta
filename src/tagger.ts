// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Tager morfologiczny — port tego, co dla polskiego składa LanguageTool 6.8 (Polish.createDefaultTagger):
 * PolishTagger.tag (nadpisuje BaseTagger.tag w całości) nad CombiningTagger(MorfologikTagger, ManualTagger
 * z added.txt, ManualTagger z removed.txt).
 *
 * Bez ujednoznaczniania; kolejność odczytań dokładnie jak w LanguageToolu.
 */
import type { Dictionary } from './fsa.ts';
import { isWhitespace, javaTrim } from './tokenize.ts';
import type { Reading, Token } from './types.ts';

/** Odpowiednik org.languagetool.tagging.TaggedWord (tag jeszcze nierozbity na części po `+`). */
interface TaggedWord {
  lemma: string | null;
  posTag: string | null;
}

const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;

/**
 * Port ManualTagger.loadMapping: wiersze „forma<TAB>lemat<TAB>tag”, komentarze od `#`,
 * opcjonalny wiersz `#separatorRegExp=...`. Kolejność odczytań formy = kolejność wierszy.
 */
function loadMapping(text: string): Map<string, TaggedWord[]> {
  const map = new Map<string, TaggedWord[]>();
  // BufferedReader.readLine: koniec wiersza to \n, \r albo \r\n; końcowy pusty fragment nie jest wierszem.
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  let separator: string | RegExp = '\t';
  let lineCount = 0;
  for (const rawLine of lines) {
    let line = javaTrim(rawLine);
    lineCount++;
    if (line.startsWith('#separatorRegExp=')) {
      separator = new RegExp(line.replaceAll('#separatorRegExp=', ''), 'u');
    }
    if (line.length === 0 || line[0] === '#') continue;
    if (line.includes('\u00A0')) {
      throw new Error('Non-breaking space found in line #' + lineCount + ": '" + line + "', please remove it");
    }
    const hash = line.indexOf('#');
    line = javaTrim(hash < 0 ? line : line.substring(0, hash));
    const parts = javaSplit(line, separator);
    if (parts.length !== 3) {
      throw new Error(
        'Unknown line format in line ' + lineCount + ' when loading manual tagger dictionary, ' +
          "expected three tab-separated fields: '" + line + "'",
      );
    }
    const form = parts[0];
    const lemma = parts[1];
    const tag = javaTrim(parts[2]);
    let list = map.get(form);
    if (list === undefined) map.set(form, (list = []));
    list.push({ lemma, posTag: tag });
  }
  return map;
}

/** String.split z Javy (limit 0): końcowe puste łańcuchy są usuwane; brak dopasowania = cały łańcuch. */
const NEGATION_PREFIX = 'nie';
/** Pattern.compile("(adv|adj:.+):(com|sup)").matcher(tag).matches() */
const COMPAR_SUPERL = /^(?:adv|adj:[\s\S]+):(?:com|sup)$/;
const T_LETTER = /\p{L}/u;
const T_LOWER = /\p{Lowercase}/u;
const T_UPPER = /\p{Uppercase}/u;
/** StringTools.isMixedCase */
function isMixedCase(s: string): boolean {
  let allUpper = true;
  for (const c of s) if (T_LETTER.test(c) && T_LOWER.test(c)) { allUpper = false; break; }
  if (allUpper) return false;
  let capitalized = s.length > 0 && T_UPPER.test(s[0]);
  if (capitalized) for (let i = 1; i < s.length; i++) if (T_LETTER.test(s[i]) && !T_LOWER.test(s[i])) { capitalized = false; break; }
  if (capitalized) return false;
  for (const c of s) if (T_LETTER.test(c) && !T_LOWER.test(c)) return true;
  return false;
}
/** CachingWordListLoader.loadWords */
function loadWordList(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.length === 0 || line.startsWith('#')) continue;
    const t = javaTrim(line);
    const i = t.indexOf('#');
    out.add(javaTrim(i === -1 ? t : t.substring(0, i)));
  }
  return out;
}

function javaSplit(s: string, separator: string | RegExp): string[] {
  let parts: string[];
  if (typeof separator === 'string') {
    parts = s.split(separator);
  } else {
    // Wersja z wyrażeniem regularnym: bez wstawiania grup do wyniku (inaczej niż String.prototype.split w JS)
    // i bez pustego początkowego fragmentu dla dopasowania zerowej szerokości na pozycji 0.
    parts = [];
    const re = new RegExp(separator.source, separator.flags.includes('g') ? separator.flags : separator.flags + 'g');
    let index = 0;
    for (let m = re.exec(s); m !== null; m = re.exec(s)) {
      if (m[0].length === 0) {
        re.lastIndex++;
        if (m.index === 0 || m.index >= s.length) continue;
      }
      parts.push(s.substring(index, m.index));
      index = m.index + m[0].length;
    }
    parts.push(s.substring(index));
  }
  let end = parts.length;
  while (end > 0 && parts[end - 1] === '') end--;
  if (end === 0 && s.length === 0) return ['']; // "" bez dopasowania -> [""]
  return end === parts.length ? parts : parts.slice(0, end);
}

/**
 * Character.toUpperCase(char) z Javy: proste odwzorowanie 1:1 na jednej jednostce UTF-16 (nigdy nie wydłuża
 * łańcucha — w JS „ß”.toUpperCase() daje „SS”).
 */
function javaCharToUpperCase(ch: string): string {
  const up = ch.toUpperCase();
  if (up.length === 1) return up;
  // Znaki z pełnym odwzorowaniem wieloznakowym: proste odwzorowanie mają tylko greckie litery z iota subscriptum.
  const c = ch.charCodeAt(0);
  if ((c >= 0x1f80 && c <= 0x1f87) || (c >= 0x1f90 && c <= 0x1f97) || (c >= 0x1fa0 && c <= 0x1fa7)) {
    return String.fromCharCode(c + 8);
  }
  if (c === 0x1fb3 || c === 0x1fc3 || c === 0x1ff3) return String.fromCharCode(c + 9);
  return ch;
}

/**
 * Port StringTools.uppercaseFirstChar: jednoznakowy łańcuch — pełne toUpperCase; dłuższy — wielka litera
 * w pierwszej jednostce UTF-16 będącej literą lub cyfrą (z pominięciem np. cudzysłowu na początku).
 */
export function uppercaseFirstChar(str: string): string {
  if (str.length === 0) return str;
  if (str.length === 1) return str.toUpperCase();
  let pos = 0;
  const len = str.length - 1;
  while (!LETTER_OR_DIGIT.test(str[pos]) && len > pos) pos++;
  return str.substring(0, pos) + javaCharToUpperCase(str[pos]) + str.substring(pos + 1);
}

export class Tagger {
  private readonly dict: Dictionary;
  private readonly frequencyIncluded: boolean;
  /** Odczytania dopisane ręcznie (added.txt); null = brak pliku, wtedy LanguageTool nie stosuje też usunięć. */
  private readonly manual: Map<string, TaggedWord[]> | null;
  /** Odczytania do usunięcia (removed.txt). */
  private readonly removal: Map<string, TaggedWord[]> | null;
  /**
   * Nakładka (słownik projektu/konta, poza LanguageToolem): odczytania dla słów, które zna użytkownik.
   * `replace` — zastępują odczytania ze słownika (np. nazwisko „Biały” przestaje być przymiotnikiem „biały”),
   * `add` — są dopisywane przed nimi. Bez nakładki tager działa jak w LanguageToolu.
   */
  overlay: ((word: string) => Reading[] | null) | null = null;
  overlayMode: 'replace' | 'add' = 'replace';
  /**
   * LT 6.9 (reforma pisowni 2026): słowa pisane łącznie z „nie” w stopniu wyższym/najwyższym („nielepiej”) dostają
   * odczytania formy bez „nie”. Włączone, gdy podano wyjątki (nie_compar_exceptions.txt); null = zachowanie LT 6.8.
   */
  private readonly negationExceptions: Set<string> | null;

  /**
   * @param opts.added   treść `added.txt` + `added_custom.txt` sklejona wprost jedna za drugą
   *                     (LanguageTool czyta je przez SequenceInputStream, bez wstawiania znaku nowego wiersza)
   * @param opts.removed analogicznie `removed.txt` + `removed_custom.txt`; brane pod uwagę tylko gdy podano `added`
   *                     (BaseTagger.initWordTagger tworzy CombiningTagger tylko wtedy, gdy istnieje plik dodatków)
   */
  constructor(dict: Dictionary, opts?: { added?: string; removed?: string; negationExceptions?: string }) {
    this.dict = dict;
    this.frequencyIncluded = dict.metadata.frequencyIncluded;
    const added = opts?.added;
    const removed = opts?.removed;
    this.manual = added === undefined ? null : loadMapping(added);
    this.removal = added === undefined || removed === undefined ? null : loadMapping(removed);
    this.negationExceptions = opts?.negationExceptions === undefined ? null : loadWordList(opts.negationExceptions);
  }

  /**
   * Port PolishTagger.tag. Dla każdego tokenu: odczytania formy w oryginalnej pisowni, potem (jeśli token
   * nie jest cały małymi literami) odczytania formy zamienionej na małe litery; gdy oba zbiory są puste,
   * a token jest małymi literami — odczytania formy z wielką pierwszą literą. Brak odczytań = [null, null].
   * Tagi łączone `+` są rozbijane na osobne odczytania. Niczego nie deduplikujemy.
   */
  tag(tokens: string[]): Token[] {
    const tokenReadings: Token[] = [];
    let pos = 0;
    for (const word of tokens) {
      const ov = this.overlay !== null ? this.overlay(word) : null;
      if (ov !== null && this.overlayMode === 'replace') {
        tokenReadings.push({ text: word, start: pos, whitespace: isWhitespace(word), readings: ov.map((r) => ({ lemma: r.lemma, pos: r.pos })) });
        pos += word.length;
        continue;
      }
      const l: Reading[] = [];
      const lowerWord = word.toLowerCase(); // Locale("pl") nie ma reguł specjalnych — jak ustawienia domyślne JS
      const isLowercase = word === lowerWord;
      const taggerTokens = this.tagWord(word);
      const lowerTaggerTokens = isLowercase ? taggerTokens : this.tagWord(lowerWord);

      addTokens(taggerTokens, l); // pisownia oryginalna
      if (!isLowercase) addTokens(lowerTaggerTokens, l); // małe litery

      if (lowerTaggerTokens.length === 0 && taggerTokens.length === 0) {
        if (isLowercase) {
          const upperTaggerTokens = this.tagWord(uppercaseFirstChar(word)); // wielka pierwsza litera
          if (upperTaggerTokens.length > 0) addTokens(upperTaggerTokens, l);
        }
        // LT 6.9: PolishTagger.additionalTags (łączne „nie” + stopień wyższy/najwyższy)
        if (l.length === 0 && this.negationExceptions !== null) addTokens(this.negatedComparative(word), l);
        if (l.length === 0) l.push({ lemma: null, pos: null });
      }
      // Nieosiągalne dla poprawnego słownika (tag złożony z samych „+”); Java rzuciłaby tu wyjątek.
      if (l.length === 0) l.push({ lemma: null, pos: null });
      if (ov !== null) {
        if (l.length === 1 && l[0].lemma === null && l[0].pos === null) l.length = 0;
        l.unshift(...ov.map((r) => ({ lemma: r.lemma, pos: r.pos })));
      }
      tokenReadings.push({ text: word, start: pos, whitespace: isWhitespace(word), readings: l });
      pos += word.length;
    }
    return tokenReadings;
  }

  /** PolishTagger.additionalTags z LT 6.9: „nie” + forma w stopniu wyższym/najwyższym, lemat „nie” + lemat. */
  private negatedComparative(word: string): TaggedWord[] {
    const lowerWord = word.toLowerCase();
    if (lowerWord.length < NEGATION_PREFIX.length + 4 || !lowerWord.startsWith(NEGATION_PREFIX) || isMixedCase(word) || this.negationExceptions!.has(lowerWord)) {
      return [];
    }
    const out: TaggedWord[] = [];
    for (const tw of this.tagWord(lowerWord.substring(NEGATION_PREFIX.length))) {
      if (tw.posTag !== null && tw.lemma !== null && COMPAR_SUPERL.test(tw.posTag)) out.push({ lemma: NEGATION_PREFIX + tw.lemma, posTag: tw.posTag });
    }
    return out;
  }

  /** CombiningTagger.tag: najpierw dodatki ręczne, potem słownik binarny, na końcu usunięcia (lemat + cały tag). */
  private tagWord(word: string): TaggedWord[] {
    if (this.manual === null) return this.tagWithDictionary(word);
    const added = this.manual.get(word);
    const fromDict = this.tagWithDictionary(word);
    let result = added === undefined ? fromDict : added.concat(fromDict);
    if (this.removal !== null) {
      const removalTags = this.removal.get(word);
      if (removalTags !== undefined) {
        result = result.filter((tw) => !removalTags.some((r) => r.lemma === tw.lemma && r.posTag === tw.posTag));
      }
    }
    return result;
  }

  /** MorfologikTagger.tag: wyniki wyszukiwania w słowniku (pusty lemat/tag = null, ewentualna częstość obcięta). */
  private tagWithDictionary(word: string): TaggedWord[] {
    const lookup = this.dict.lookup(word);
    const result: TaggedWord[] = new Array(lookup.length);
    for (let i = 0; i < lookup.length; i++) {
      const wd = lookup[i];
      let tag: string | null = wd.tag === '' ? null : wd.tag;
      // Częstość (jeśli jest) to ostatni znak tagu, bez separatora.
      if (this.frequencyIncluded && tag !== null && tag.length > 1) tag = tag.substring(0, tag.length - 1);
      result[i] = { lemma: wd.stem === '' ? null : wd.stem, posTag: tag };
    }
    return result;
  }
}

/**
 * PolishTagger.addTokens: tag jest przycinany (AnalyzedToken robi posTag.trim()), dzielony na `+`
 * (String.split z Javy — bez końcowych pustych części) i każda część daje osobne odczytanie.
 */
function addTokens(taggedTokens: TaggedWord[], l: Reading[]): void {
  for (const at of taggedTokens) {
    if (at.posTag === null) {
      // Wpis bez tagu: Java rzuciłaby tu NullPointerException; w słowniku polskim takich wpisów nie ma.
      l.push({ lemma: at.lemma, pos: null });
      continue;
    }
    const posTag = javaTrim(at.posTag);
    if (!posTag.includes('+')) {
      l.push({ lemma: at.lemma, pos: posTag });
      continue;
    }
    for (const currTag of javaSplit(posTag, '+')) {
      l.push({ lemma: at.lemma, pos: javaTrim(currTag) });
    }
  }
}
