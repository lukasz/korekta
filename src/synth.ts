// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
/**
 * Synteza form wyrazowych dla polskiego (odmiana lematu według tagu) — port z LanguageToola 6.8:
 *   org.languagetool.synthesis.pl.PolishSynthesizer (synthesize w obu wariantach, getPosTagCorrection, getWordForms),
 *   org.languagetool.synthesis.BaseSynthesizer (getTargetPosTag),
 *   org.languagetool.synthesis.SynthesizerTools (loadWords — lista tagów polish_tags.txt).
 * Słownik syntezy (polish_synth.dict, wpisy „lemat|tag;forma”) czyta src/fsa.ts (port Morfologika).
 *
 * Bez API Node: bajty słownika, tekst .info i lista tagów przychodzą jako argumenty.
 *
 * Źródła Javy (LanguageTool, a natural language style checker), licencja GNU LGPL 2.1 lub nowsza:
 *   Copyright (C) 2005 Daniel Naber (http://www.danielnaber.de) — PolishSynthesizer
 *   Copyright (C) 2009 Marcin Miłkowski — BaseSynthesizer
 *   Copyright (C) 2008 Daniel Naber (http://www.danielnaber.de) — SynthesizerTools
 * Translated to TypeScript and modified, 2026-12-02.
 *
 * Słownik polish_synth.dict: Copyright (c) 2016, Marcin Miłkowski, licencja BSD (2 klauzule) — nota w polish_synth.info.
 */
import { Dictionary } from './fsa.ts';
import { javaRegex } from './regex.ts';

/** Odczytanie, z którego powstają formy (AnalyzedToken: lemat i tag). */
export interface SynthToken {
  lemma: string | null;
  pos: string | null;
}

const POTENTIAL_NEGATION_TAG = ':aff';
const NEGATION_TAG = ':neg';
const COMP_TAG = 'com';
const SUP_TAG = 'sup';
/** Pattern.compile(".*[a-z]\\.[a-z].*") — pełne dopasowanie. */
const PATTERN = /^.*[a-z]\.[a-z].*$/;

/** SynthesizerTools.loadWords: wiersze przycięte (String.trim), bez pustych i komentarzy „#”. */
export function loadWords(text: string): string[] {
  const out: string[] = [];
  // Scanner.nextLine dzieli na \n, \r\n, \r, \u2028, \u2029, \u0085
  for (const raw of text.split(/\r\n|[\n\r\u2028\u2029\u0085]/)) {
    const line = javaTrim(raw);
    if (line.length === 0 || line[0] === '#') continue;
    out.push(line);
  }
  return out;
}

/** String.trim(): znaki ≤ U+0020 z obu stron. */
function javaTrim(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s.charCodeAt(a) <= 0x20) a++;
  while (b > a && s.charCodeAt(b - 1) <= 0x20) b--;
  return s.substring(a, b);
}

export class PolishSynthesizer {
  private readonly dict: Dictionary;
  /** Wszystkie tagi z polish_tags.txt (PolishSynthesizer.possibleTags) w kolejności pliku. */
  readonly possibleTags: string[];
  /** Pamięć: wzorzec tagu → tagi z listy, które pasują do niego w całości (wynik nie zależy od lematu). */
  private readonly tagsByPattern = new Map<string, string[] | null>();

  constructor(dict: Dictionary, tagsText: string) {
    this.dict = dict;
    this.possibleTags = loadWords(tagsText);
  }

  /** Wczytanie z surowych danych: polish_synth.dict (bajty), polish_synth.info i polish_tags.txt (tekst). */
  static load(dictBytes: Uint8Array, info: string, tagsText: string): PolishSynthesizer {
    return new PolishSynthesizer(Dictionary.load(dictBytes, info), tagsText);
  }

  /** Warunek z obu metod synthesize (z priorytetem operatorów jak w Javie: a || (b && !c && !d)). */
  private static isNegated(token: SynthToken, posTag: string): boolean {
    if (token.pos === null) return false;
    return posTag.indexOf(NEGATION_TAG) > 0 ||
      (token.pos.indexOf(NEGATION_TAG) > 0 && !(posTag.indexOf(COMP_TAG) > 0) && !(posTag.indexOf(SUP_TAG) > 0));
  }

  /** PolishSynthesizer.synthesize(token, posTag): tag dosłowny (z „+” — jak wyrażenie regularne). */
  synthesize(token: SynthToken, posTag: string | null): string[] | null {
    if (posTag === null) return null;
    const isNegated = PolishSynthesizer.isNegated(token, posTag);
    if (posTag.indexOf('+') > 0) return this.synthesizeRegexp(token, posTag, true);
    return this.getWordForms(token, posTag, isNegated);
  }

  /** PolishSynthesizer.synthesize(token, pos, posTagRegExp). Kolejność wyniku nieistotna (Java zwraca ją z HashSet). */
  synthesizeRegexp(token: SynthToken, pos: string | null, posTagRegExp: boolean): string[] | null {
    if (pos === null) return null;
    let posTag = pos;
    if (!posTagRegExp) return this.synthesize(token, posTag);
    const isNegated = PolishSynthesizer.isNegated(token, posTag);
    if (isNegated) posTag = posTag.replaceAll(NEGATION_TAG, POTENTIAL_NEGATION_TAG + '?');
    const results: string[] = [];
    const tags = this.matchingTags(posTag.replaceAll('+', '|'));
    if (tags !== null) {
      for (const tag of tags) {
        const forms = this.getWordForms(token, tag, isNegated);
        for (const f of forms) results.push(f);
      }
    }
    return [...new Set(results)];
  }

  /** Tagi z listy dopasowane w całości przez wyrażenie; null = wyrażenie niepoprawne (Java: PatternSyntaxException, wynik pusty). */
  private matchingTags(src: string): string[] | null {
    let tags = this.tagsByPattern.get(src);
    if (tags !== undefined) return tags;
    try {
      const re = javaRegex(src, false, false);
      tags = this.possibleTags.filter((t) => re.test(t));
    } catch {
      tags = null;
    }
    this.tagsByPattern.set(src, tags);
    return tags;
  }

  /** PolishSynthesizer.getPosTagCorrection: człon „a.b” tagu zamienia na alternatywę „(.*a.*|.*b.*)”. */
  getPosTagCorrection(posTag: string): string {
    if (!posTag.includes('.')) return posTag;
    const tags = javaSplitColon(posTag);
    let pos = -1;
    for (let i = 0; i < tags.length; i++) {
      if (PATTERN.test(tags[i])) {
        tags[i] = '(.*' + tags[i].replaceAll('.', '.*|.*') + '.*)';
        pos = i;
      }
    }
    if (pos === -1) return posTag;
    return tags.join(':');
  }

  /** BaseSynthesizer.getTargetPosTag: ostatni z pasujących tagów, a bez nich — tag z reguły. */
  getTargetPosTag(posTags: string[], targetPosTag: string | null): string | null {
    if (posTags.length === 0) return targetPosTag;
    return posTags[posTags.length - 1];
  }

  /** PolishSynthesizer.getWordForms: formy „lemat|tag”; przy przeczeniu — tag z :aff i przedrostek „nie”. */
  private getWordForms(token: SynthToken, posTag: string, isNegated: boolean): string[] {
    const forms: string[] = [];
    // Java skleja lemat przez „+”, więc brak lematu daje dosłowne „null”
    const lemma = token.lemma === null ? 'null' : token.lemma;
    if (isNegated) {
      for (const wd of this.dict.lookup(lemma + '|' + posTag.replace(NEGATION_TAG, POTENTIAL_NEGATION_TAG))) {
        forms.push('nie' + (wd.stem === '' ? 'null' : wd.stem));
      }
    } else {
      for (const wd of this.dict.lookup(lemma + '|' + posTag)) {
        if (wd.stem !== '') forms.push(wd.stem);
      }
    }
    return forms;
  }
}

/** String.split(":") z Javy (limit 0): końcowe puste człony są usuwane. */
function javaSplitColon(s: string): string[] {
  const parts = s.split(':');
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  if (parts.length === 1 && parts[0] === '' && s.length > 0) return [];
  return parts;
}
