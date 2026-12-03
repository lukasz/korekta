// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Czytnik słowników Morfologika (automat CFSA2 + metadane .info) — port z Javy (Morfologik 2.1.9):
 * morfologik.fsa.{FSAHeader,CFSA2,FSATraversal,ByteSequenceIterator} oraz
 * morfologik.stemming.{DictionaryMetadata,DictionaryLookup,TrimPrefixAndSuffixEncoder}.
 *
 * Bez zależności i bez API Node'a: bajty słownika i tekst .info przychodzą jako argumenty.
 */

/** Cel łuku to węzeł leżący zaraz za ostatnim łukiem bieżącego węzła (brak pola goto). */
const BIT_TARGET_NEXT = 1 << 7;
/** Ostatni łuk węzła. */
const BIT_LAST_ARC = 1 << 6;
/** Łuk kończy sekwencję zapisaną w automacie. */
const BIT_FINAL_ARC = 1 << 5;
/** Maska indeksu etykiety w bajcie flag (0 = etykieta jawna w następnym bajcie). */
const LABEL_INDEX_MASK = (1 << 5) - 1;

/** FSAFlags: bity znane Morfologikowi. */
const FSA_FLAGS_KNOWN = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 8) | (1 << 9);
const FSA_FLAG_NUMBERS = 1 << 8;

const CFSA2_VERSION = 0xc6;

/** Port morfologik.fsa.CFSA2 (tylko odczyt). Identyfikatory węzłów i łuków to przesunięcia w `arcs`. */
export class CFSA2 {
  /** Surowe łuki automatu (wszystko po nagłówku i tablicy etykiet). */
  readonly arcs: Uint8Array;
  /** Tablica najczęstszych etykiet (indeks 1..31; pozycja 0 nieużywana). */
  readonly labelMapping: Uint8Array;
  readonly flags: number;
  readonly hasNumbers: boolean;

  /** `data` — cały plik .dict razem z nagłówkiem `\fsa`. */
  constructor(data: Uint8Array) {
    // FSAHeader.read
    if (data.length < 4 || data[0] !== 0x5c || data[1] !== 0x66 || data[2] !== 0x73 || data[3] !== 0x61) {
      throw new Error('Invalid file header, probably not an FSA.');
    }
    if (data.length < 5) throw new Error('Truncated file, no version number.');
    if (data[4] !== CFSA2_VERSION) {
      throw new Error('Unsupported automaton version: 0x' + data[4].toString(16).padStart(2, '0') + ' (only CFSA2 is ported)');
    }
    if (data.length < 8) throw new Error('Truncated CFSA2 header.');
    // CFSA2(InputStream): readShort (big-endian) + rozmiar tablicy etykiet + tablica + łuki.
    const flagBits = (data[5] << 8) | data[6];
    if ((flagBits & ~FSA_FLAGS_KNOWN) !== 0) throw new Error('Unrecognized flags: 0x' + flagBits.toString(16));
    this.flags = flagBits;
    this.hasNumbers = (flagBits & FSA_FLAG_NUMBERS) !== 0;
    const labelMappingSize = data[7];
    if (data.length < 8 + labelMappingSize) throw new Error('Truncated CFSA2 label mapping.');
    this.labelMapping = data.subarray(8, 8 + labelMappingSize);
    this.arcs = data.subarray(8 + labelMappingSize);
  }

  getRootNode(): number {
    // Pomija sztuczny węzeł epsilon (przesunięcie 0).
    return this.getDestinationNodeOffset(this.getFirstArc(0));
  }

  getFirstArc(node: number): number {
    return this.hasNumbers ? this.skipVInt(node) : node;
  }

  getNextArc(arc: number): number {
    return this.isArcLast(arc) ? 0 : this.skipArc(arc);
  }

  /** Łuk wychodzący z `node` o etykiecie `label` (bajt 0..255) albo 0. */
  getArc(node: number, label: number): number {
    for (let arc = this.getFirstArc(node); arc !== 0; arc = this.getNextArc(arc)) {
      if (this.getArcLabel(arc) === label) return arc;
    }
    return 0;
  }

  getEndNode(arc: number): number {
    return this.getDestinationNodeOffset(arc);
  }

  getArcLabel(arc: number): number {
    const index = this.arcs[arc] & LABEL_INDEX_MASK;
    return index > 0 ? this.labelMapping[index] : this.arcs[arc + 1];
  }

  isArcFinal(arc: number): boolean {
    return (this.arcs[arc] & BIT_FINAL_ARC) !== 0;
  }

  isArcTerminal(arc: number): boolean {
    return this.getDestinationNodeOffset(arc) === 0;
  }

  isArcLast(arc: number): boolean {
    return (this.arcs[arc] & BIT_LAST_ARC) !== 0;
  }

  isNextSet(arc: number): boolean {
    return (this.arcs[arc] & BIT_TARGET_NEXT) !== 0;
  }

  getDestinationNodeOffset(arc: number): number {
    if (this.isNextSet(arc)) {
      // Węzeł docelowy zaczyna się zaraz za ostatnim łukiem bieżącego węzła.
      while (!this.isArcLast(arc)) arc = this.getNextArc(arc);
      return this.skipArc(arc);
    }
    // Adres zakodowany v-int: po bajcie flag (etykieta indeksowana) albo po bajcie etykiety (jawna).
    return this.readVInt(arc + ((this.arcs[arc] & LABEL_INDEX_MASK) === 0 ? 2 : 1));
  }

  private skipArc(offset: number): number {
    const flag = this.arcs[offset++];
    if ((flag & LABEL_INDEX_MASK) === 0) offset++; // etykieta jawna
    if ((flag & BIT_TARGET_NEXT) === 0) offset = this.skipVInt(offset); // jawne goto
    return offset;
  }

  private readVInt(offset: number): number {
    const arcs = this.arcs;
    let b = arcs[offset];
    let value = b & 0x7f;
    for (let shift = 7; (b & 0x80) !== 0; shift += 7) {
      b = arcs[++offset];
      value |= (b & 0x7f) << shift;
    }
    return value;
  }

  private skipVInt(offset: number): number {
    const arcs = this.arcs;
    while ((arcs[offset++] & 0x80) !== 0) {
      // nic
    }
    return offset;
  }
}

/** Metadane słownika (.info) w zakresie potrzebnym do wyszukiwania. */
export interface DictionaryMetadata {
  /** fsa.dict.separator — znak rozdzielający formę, kod lematu i tag. */
  separator: string;
  /** Ten sam separator jako bajt w kodowaniu słownika. */
  separatorByte: number;
  /** fsa.dict.encoding (obsługiwane tylko UTF-8). */
  encoding: string;
  /** fsa.dict.encoder (obsługiwane tylko PREFIX). */
  encoder: string;
  /** fsa.dict.frequency-included — czy ostatni znak tagu to częstość (obcina ją tager, jak w LanguageToolu). */
  frequencyIncluded: boolean;
  /** Wszystkie pary klucz=wartość z pliku .info. */
  attributes: Record<string, string>;
}

const KNOWN_ATTRIBUTES = new Set([
  'fsa.dict.separator',
  'fsa.dict.encoding',
  'fsa.dict.frequency-included',
  'fsa.dict.speller.ignore-numbers',
  'fsa.dict.speller.ignore-punctuation',
  'fsa.dict.speller.ignore-camel-case',
  'fsa.dict.speller.ignore-all-uppercase',
  'fsa.dict.speller.ignore-diacritics',
  'fsa.dict.speller.convert-case',
  'fsa.dict.speller.runon-words',
  'fsa.dict.speller.locale',
  'fsa.dict.encoder',
  'fsa.dict.input-conversion',
  'fsa.dict.output-conversion',
  'fsa.dict.speller.replacement-pairs',
  'fsa.dict.speller.equivalent-chars',
  'fsa.dict.license',
  'fsa.dict.author',
  'fsa.dict.created',
]);

/** Minimalny odpowiednik java.util.Properties.load (komentarze #/!, separatory = : spacja, kontynuacje, \uXXXX). */
function parseProperties(text: string): Record<string, string> {
  const props: Record<string, string> = Object.create(null);
  const natural = text.split(/\r\n|\r|\n/);
  const isWs = (c: string) => c === ' ' || c === '\t' || c === '\f';
  for (let i = 0; i < natural.length; i++) {
    let line = natural[i].replace(/^[ \t\f]+/, '');
    if (line === '' || line[0] === '#' || line[0] === '!') continue;
    // Linia logiczna: nieparzysta liczba ukośników na końcu = kontynuacja w następnej linii.
    for (;;) {
      let bs = 0;
      while (bs < line.length && line[line.length - 1 - bs] === '\\') bs++;
      if (bs % 2 === 0 || i + 1 >= natural.length) {
        if (bs % 2 === 1) line = line.slice(0, -1);
        break;
      }
      line = line.slice(0, -1) + natural[++i].replace(/^[ \t\f]+/, '');
    }
    let k = 0;
    while (k < line.length) {
      const c = line[k];
      if (c === '\\') {
        k += 2;
        continue;
      }
      if (c === '=' || c === ':' || isWs(c)) break;
      k++;
    }
    let v = k;
    while (v < line.length && isWs(line[v])) v++;
    if (v < line.length && (line[v] === '=' || line[v] === ':')) {
      v++;
      while (v < line.length && isWs(line[v])) v++;
    }
    props[unescapeProperty(line.slice(0, k))] = unescapeProperty(line.slice(v));
  }
  return props;
}

function unescapeProperty(s: string): string {
  if (!s.includes('\\')) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\' || i + 1 >= s.length) {
      out += c;
      continue;
    }
    const n = s[++i];
    if (n === 'u') {
      const hex = s.slice(i + 1, i + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('Malformed \\uxxxx encoding.');
      out += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else if (n === 't') out += '\t';
    else if (n === 'r') out += '\r';
    else if (n === 'n') out += '\n';
    else if (n === 'f') out += '\f';
    else out += n;
  }
  return out;
}

function booleanValue(value: string): boolean {
  const v = value.toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === 'false' || v === 'no' || v === 'off') return false;
  throw new Error('Not a boolean value: ' + v);
}

/** Port DictionaryMetadata.read w zakresie potrzebnym do wyszukiwania (bez korektora pisowni). */
function readMetadata(info: string): DictionaryMetadata {
  const attributes = parseProperties(info);
  for (const key of Object.keys(attributes)) {
    if (!KNOWN_ATTRIBUTES.has(key)) throw new Error('No attribute for property: ' + key);
  }
  const need = (key: string): string => {
    const v = attributes[key];
    if (v === undefined) throw new Error('At least one the required attributes was not provided: ' + key);
    return v;
  };
  const encoder = need('fsa.dict.encoder').trim().toUpperCase();
  const separator = need('fsa.dict.separator');
  const encoding = need('fsa.dict.encoding');
  if (separator.length !== 1) throw new Error('Attribute fsa.dict.separator must be a single character.');
  const sepCode = separator.charCodeAt(0);
  if (sepCode >= 0xd800 && sepCode <= 0xdfff) {
    throw new Error('Field separator character cannot be part of a surrogate pair: ' + separator);
  }
  if (!/^utf-?8$/i.test(encoding.trim())) {
    throw new Error('Encoding not supported by this port (only UTF-8): ' + encoding);
  }
  if (sepCode > 0x7f) throw new Error('Separator character is not a single byte in encoding ' + encoding + ': ' + separator);
  if (encoder !== 'PREFIX') {
    throw new Error("Encoder '" + encoder + "' is not supported by this port (only PREFIX)");
  }
  for (const key of ['fsa.dict.input-conversion', 'fsa.dict.output-conversion']) {
    if (attributes[key] !== undefined && attributes[key].trim() !== '') {
      throw new Error('Attribute ' + key + ' is not supported by this port');
    }
  }
  const freq = attributes['fsa.dict.frequency-included'];
  return {
    separator,
    separatorByte: sepCode,
    encoding,
    encoder,
    frequencyIncluded: freq === undefined ? false : booleanValue(freq),
    attributes: { ...attributes },
  };
}

/** Liczba bajtów sterujących kodera PREFIX (TrimPrefixAndSuffixEncoder.prefixBytes). */
const PREFIX_BYTES = 2;
const REMOVE_EVERYTHING = 255;
const A = 0x41;

/** Słownik form: forma -> lista (lemat, tag). Odpowiednik morfologik.stemming.Dictionary + DictionaryLookup. */
export class Dictionary {
  readonly fsa: CFSA2;
  readonly metadata: DictionaryMetadata;

  private readonly rootNode: number;
  private readonly separatorByte: number;
  private readonly separatorChar: number;
  private readonly decoder: TextDecoder;
  /** Bufor na słowo zakodowane w UTF-8 (wielokrotnego użytku). */
  private wordBytes: Uint8Array = new Uint8Array(64);
  /** Bufor iteratora sekwencji (ByteSequenceIterator.buffer). */
  private seqBuffer: Uint8Array = new Uint8Array(64);
  /** Stos łuków iteratora sekwencji (ByteSequenceIterator.arcs). */
  private arcStack: Int32Array = new Int32Array(64);
  /** Bufor na zdekodowany lemat. */
  private stemBytes: Uint8Array = new Uint8Array(64);

  private constructor(fsa: CFSA2, metadata: DictionaryMetadata) {
    this.fsa = fsa;
    this.metadata = metadata;
    this.rootNode = fsa.getRootNode();
    this.separatorByte = metadata.separatorByte;
    this.separatorChar = metadata.separator.charCodeAt(0);
    // Dekoder Javy zgłasza błąd na niepoprawnym wejściu (CodingErrorAction.REPORT) i nie zjada BOM-u.
    this.decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  }

  /**
   * @param dict zawartość pliku .dict (z nagłówkiem `\fsa`); tablica nie jest kopiowana, nie wolno jej potem zmieniać
   * @param info zawartość pliku .info (tekst)
   */
  static load(dict: Uint8Array, info: string): Dictionary {
    return new Dictionary(new CFSA2(dict), readMetadata(info));
  }

  /**
   * Port DictionaryLookup.lookup: wszystkie (lemat, tag) dla dokładnie tej formy (bez zmiany wielkości liter),
   * w kolejności zapisu w automacie. Tagi łączone znakiem `+` są zwracane tak, jak je zapisano.
   * Pusty łańcuch w `stem`/`tag` odpowiada `null` w Javie (wpis bez lematu / bez tagu).
   */
  lookup(word: string): Array<{ stem: string; tag: string }> {
    const result: Array<{ stem: string; tag: string }> = [];
    const fsa = this.fsa;
    const separator = this.separatorByte;

    // Żadne poprawne wejście nie zawiera separatora.
    const sepChar = this.separatorChar;
    for (let i = 0; i < word.length; i++) {
      if (word.charCodeAt(i) === sepChar) return result;
    }
    // Słowo -> bajty w kodowaniu słownika; niesparowany surogat = brak wyników (UnmappableInputException).
    const wordLen = this.encodeWord(word);
    if (wordLen < 0) return result;
    const wordBytes = this.wordBytes;

    // FSATraversal.match: wynik inny niż SEQUENCE_IS_A_PREFIX oznacza brak wpisu.
    let node = this.rootNode;
    if (node === 0) return result;
    for (let i = 0; i < wordLen; i++) {
      const arc = fsa.getArc(node, wordBytes[i]);
      if (arc === 0) return result; // NO_MATCH / AUTOMATON_HAS_PREFIX
      if (i + 1 === wordLen && fsa.isArcFinal(arc)) return result; // EXACT_MATCH
      if (fsa.isArcTerminal(arc)) return result; // AUTOMATON_HAS_PREFIX
      node = fsa.getEndNode(arc);
    }

    // Całe słowo jest prefiksem jakiejś sekwencji; następnym symbolem ma być separator.
    const sepArc = fsa.getArc(node, separator);
    if (sepArc === 0 || fsa.isArcFinal(sepArc)) return result;

    // ByteSequenceIterator.restartFrom(endNode) + advance(): przejście w głąb w kolejności łuków.
    let arcStack = this.arcStack;
    let buffer = this.seqBuffer;
    let position = 0;
    arcStack[position++] = fsa.getFirstArc(fsa.getEndNode(sepArc));
    while (position > 0) {
      const lastIndex = position - 1;
      const arc = arcStack[lastIndex];
      if (arc === 0) {
        position--; // węzeł wyczerpany
        continue;
      }
      // Następny łuk tego węzła zostaje na stosie, żeby głębokość rekurencji się zgadzała.
      arcStack[lastIndex] = fsa.getNextArc(arc);
      if (lastIndex >= buffer.length) {
        const grown = new Uint8Array(buffer.length * 2);
        grown.set(buffer);
        this.seqBuffer = buffer = grown;
      }
      buffer[lastIndex] = fsa.getArcLabel(arc);
      if (!fsa.isArcTerminal(arc)) {
        if (position === arcStack.length) {
          const grown = new Int32Array(arcStack.length * 2);
          grown.set(arcStack);
          this.arcStack = arcStack = grown;
        }
        arcStack[position++] = fsa.getFirstArc(fsa.getEndNode(arc));
      }
      if (fsa.isArcFinal(arc)) {
        // Sekwencja buffer[0..bbSize) = {kod lematu}{separator}{tag}.
        const bbSize = lastIndex + 1;
        let sepPos = PREFIX_BYTES;
        while (sepPos < bbSize && buffer[sepPos] !== separator) sepPos++;
        const stem = this.decodeStem(wordLen, buffer, Math.min(sepPos, bbSize));
        sepPos++; // pomiń separator
        const tag = bbSize - sepPos > 0 ? this.bytesToString(buffer, sepPos, bbSize) : '';
        result.push({ stem, tag });
      }
    }
    return result;
  }

  /**
   * Port TrimPrefixAndSuffixEncoder.decode: `encoded` = {P}{K}{sufiks}; z bajtów słowa obcinamy (P-'A') z przodu
   * i (K-'A') z tyłu, po czym doklejamy sufiks. Operacja jest bajtowa — cięcie może wypaść w środku znaku UTF-8,
   * dlatego dekodujemy dopiero złożoną całość.
   */
  private decodeStem(wordLen: number, encoded: Uint8Array, encodedLen: number): string {
    if (encodedLen < PREFIX_BYTES) throw new Error('Malformed dictionary entry (lemma code shorter than 2 bytes)');
    let truncatePrefixBytes = (encoded[0] - A) & 0xff;
    let truncateSuffixBytes = (encoded[1] - A) & 0xff;
    if (truncatePrefixBytes === REMOVE_EVERYTHING || truncateSuffixBytes === REMOVE_EVERYTHING) {
      truncatePrefixBytes = wordLen;
      truncateSuffixBytes = 0;
    }
    const len1 = wordLen - (truncateSuffixBytes + truncatePrefixBytes);
    const len2 = encodedLen - PREFIX_BYTES;
    if (len1 < 0) throw new Error('Malformed dictionary entry (lemma code trims more bytes than the word has)');
    let out = this.stemBytes;
    if (out.length < len1 + len2) this.stemBytes = out = new Uint8Array((len1 + len2) * 2);
    const wordBytes = this.wordBytes;
    for (let i = 0; i < len1; i++) out[i] = wordBytes[truncatePrefixBytes + i];
    for (let i = 0; i < len2; i++) out[len1 + i] = encoded[PREFIX_BYTES + i];
    return this.bytesToString(out, 0, len1 + len2);
  }

  private bytesToString(bytes: Uint8Array, start: number, end: number): string {
    let ascii = true;
    for (let i = start; i < end; i++) {
      if (bytes[i] >= 0x80) {
        ascii = false;
        break;
      }
    }
    if (!ascii) return this.decoder.decode(bytes.subarray(start, end));
    let s = '';
    for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  /** Koduje słowo w UTF-8 do `wordBytes`; zwraca długość albo -1 dla niesparowanego surogatu. */
  private encodeWord(word: string): number {
    const n = word.length;
    let out = this.wordBytes;
    if (out.length < n * 3) this.wordBytes = out = new Uint8Array(n * 3 + 16);
    let p = 0;
    for (let i = 0; i < n; i++) {
      let c = word.charCodeAt(i);
      if (c < 0x80) {
        out[p++] = c;
      } else if (c < 0x800) {
        out[p++] = 0xc0 | (c >> 6);
        out[p++] = 0x80 | (c & 0x3f);
      } else if (c >= 0xd800 && c <= 0xdfff) {
        if (c >= 0xdc00 || i + 1 >= n) return -1;
        const d = word.charCodeAt(i + 1);
        if (d < 0xdc00 || d > 0xdfff) return -1;
        i++;
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        out[p++] = 0xf0 | (c >> 18);
        out[p++] = 0x80 | ((c >> 12) & 0x3f);
        out[p++] = 0x80 | ((c >> 6) & 0x3f);
        out[p++] = 0x80 | (c & 0x3f);
      } else {
        out[p++] = 0xe0 | (c >> 12);
        out[p++] = 0x80 | ((c >> 6) & 0x3f);
        out[p++] = 0x80 | (c & 0x3f);
      }
    }
    return p;
  }
}
