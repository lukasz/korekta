// SPDX-License-Identifier: LGPL-2.1-or-later
// Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-02; źródła i licencje: nagłówek poniżej i NOTICE.md.
// Kompiluje plik SRX LanguageToola (segment.srx) do JSON-a dla src/sentences.ts — przeglądarka nie parsuje XML-a
// ani nie tłumaczy wyrażeń Javy. Zachowuje się jak SrxTools.createSrxDocument + Srx2SaxParser (segment 2.0.3 i 2.0.4)
// i RuleManager (wzorce wyjątków: finitize, lookbehind/lookahead, kolejność reguł).
//
// Pochodzenie: port fragmentów net.loomchild.segment.srx.io.Srx2SaxParser (SrxHandler), SrxDocument.getLanguageRuleList
// i RuleManager.createExceptionPatternString z biblioteki segment 2.0.3 (https://github.com/loomchild/segment, tagi 2.0.3 i 2.0.4 —
// w tych miejscach bez zmian; 2.0.4 dodaje tylko flagi kompilacji wzorców, Util.compile z defaultPatternFlags),
// licencja MIT, Copyright (c) 2006-2015 Jarek Lipski — pełna nota licencji MIT w nagłówku src/sentences.ts.
// Wywołanie odpowiada org.languagetool.tokenizers.SrxTools.createSrxDocument (LanguageTool 6.8, Copyright (C) 2014
// Daniel Naber, LGPL 2.1 lub nowsza). Translated to TypeScript and modified, 2026-12-02.
//
// Użycie (z katalogu spike'a):
//   node tools/compile-srx.ts [segment.srx] [wyjście.json] [--unicode-classes] [--check zrzut.jsonl]
// Domyślnie: data/pl68/resource/segment.srx → build/segment-pl.json, kody pl_two i pl_one.
// --unicode-classes: wzorce jak skompilowane z Pattern.UNICODE_CHARACTER_CLASS — tak robi LT 6.9 (SrxTools przekazuje
//   ją do SrxTextIterator jako defaultPatternFlags, co umie dopiero segment 2.0.4); LT 6.8 kompiluje bez flag.
//   LT 6.9-SNAPSHOT: node tools/compile-srx.ts data/plsnap/resource/segment.srx build-snap/segment-pl.json --unicode-classes \
//                      --check build-snap/oracle-split-dump.jsonl
// --check porównuje wynik z zrzutem z Javy (oracle/split.sh dump): reguły po wyborze języka, finitize, pełne wzorce
// wyjątków zbudowane przez RuleManager — muszą być identyczne co do znaku — i flagi, z jakimi LT kompiluje wzorce
// (zrzut z flagą UNICODE_CHARACTER_CLASS bez --unicode-classes i odwrotnie to błąd).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { finitize, javaToJs } from './srx-regex.ts';

const args = process.argv.slice(2);
const checkAt = args.indexOf('--check');
const checkFile = checkAt >= 0 ? args.splice(checkAt, 2)[1] : null;
const uccAt = args.indexOf('--unicode-classes');
const UCC = uccAt >= 0;
if (UCC) args.splice(uccAt, 1);
/** flagi Pattern dla wzorców reguł (LanguageMap kompiluje swoje wzorce zawsze bez flag) */
const PATTERN_FLAGS = UCC ? 0x100 : 0; // Pattern.UNICODE_CHARACTER_CLASS
const rx = (src: string) => javaToJs(src, { unicodeCharacterClass: UCC });
const srxPath = args[0] ?? 'data/pl68/resource/segment.srx';
const outPath = args[1] ?? 'build/segment-pl.json';
const CODES = ['pl_two', 'pl_one'];
const MAX_LOOKBEHIND = 100; // SrxTextIterator.DEFAULT_MAX_LOOKBEHIND_CONSTRUCT_LENGTH

// ---------------------------------------------------------------- minimalny parser XML (zdarzenia jak w SAX)

type XmlEvent = { t: 'start'; name: string; attrs: Record<string, string>; line: number } | { t: 'end'; name: string } | { t: 'text'; text: string };
const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(?:(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);)?/g, (m, e: string | undefined) => {
    if (e === undefined) throw new Error('goły znak & w XML');
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    if (!(e in ENT)) throw new Error(`nieznana encja ${m}`);
    return ENT[e];
  });
}
function* xmlEvents(xml: string): Generator<XmlEvent> {
  xml = xml.replace(/\r\n?/g, '\n'); // normalizacja końców wierszy (XML 1.0, 2.11)
  let i = 0;
  let line = 1;
  const lineAt = (p: number) => { for (let k = i; k < p; k++) if (xml.charCodeAt(k) === 10) line++; };
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { yield { t: 'text', text: decode(xml.slice(i)) }; break; }
    if (lt > i) yield { t: 'text', text: decode(xml.slice(i, lt)) };
    lineAt(lt);
    i = lt;
    if (xml.startsWith('<!--', i)) { const e = xml.indexOf('-->', i); lineAt(e); i = e + 3; continue; }
    if (xml.startsWith('<?', i)) { i = xml.indexOf('?>', i) + 2; continue; }
    if (xml.startsWith('<![CDATA[', i)) { const e = xml.indexOf(']]>', i); yield { t: 'text', text: xml.slice(i + 9, e) }; lineAt(e); i = e + 3; continue; }
    if (xml.startsWith('<!', i)) { i = xml.indexOf('>', i) + 1; continue; }
    const gt = xml.indexOf('>', i);
    const tag = xml.slice(i + 1, gt);
    i = gt + 1;
    if (tag[0] === '/') { yield { t: 'end', name: tag.slice(1).trim().replace(/^.*:/, '') }; continue; }
    const selfClose = tag.endsWith('/');
    const body = selfClose ? tag.slice(0, -1) : tag;
    const m = /^([^\s]+)/.exec(body)!;
    const name = m[1].replace(/^.*:/, ''); // nazwa lokalna (bez przedrostka przestrzeni nazw)
    const attrs: Record<string, string> = {};
    for (const a of body.slice(m[0].length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      attrs[a[1].replace(/^.*:/, '')] = decode((a[3] ?? a[4]).replace(/[\t\n\r]/g, ' '));
    }
    yield { t: 'start', name, attrs, line };
    if (selfClose) yield { t: 'end', name };
  }
}

// ---------------------------------------------------------------- dokument SRX (Srx2SaxParser.SrxHandler)

interface SrxRule { brk: boolean; before: string; after: string; line: number }
const srxText = readFileSync(srxPath, 'utf8');
let cascade = false;
const languageRules = new Map<string, SrxRule[]>();
const languageMaps: { pattern: string; rule: string }[] = [];
{
  let elementName: string | null = null;
  let current: SrxRule[] | null = null;
  let brk = false, before = '', after = '', line = 0;
  for (const e of xmlEvents(srxText)) {
    if (e.t === 'start') {
      elementName = e.name;
      if (e.name === 'header') cascade = e.attrs.cascade === 'yes';
      else if (e.name === 'languagerule') { current = []; languageRules.set(e.attrs.languagerulename, current); }
      else if (e.name === 'languagemap') languageMaps.push({ pattern: e.attrs.languagepattern, rule: e.attrs.languagerulename });
      else if (e.name === 'rule') { brk = e.attrs.break !== 'no'; before = ''; after = ''; line = e.line; }
    } else if (e.t === 'end') {
      elementName = null;
      if (e.name === 'rule') current!.push({ brk, before, after, line });
    } else if (elementName === 'beforebreak') before += e.text;
    else if (elementName === 'afterbreak') after += e.text;
  }
}

/** SrxDocument.getLanguageRuleList: wszystkie pasujące mapy (cascade="yes") albo pierwsza. */
function ruleNamesFor(code: string): string[] {
  const out: string[] = [];
  for (const m of languageMaps) {
    if (new RegExp(`^(?:${javaToJs(m.pattern).source})$`, 'u').test(code)) {
      out.push(m.rule);
      if (!cascade) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- tłumaczenie reguł

/** RuleManager.createExceptionPatternString */
function exceptionPatternJava(r: SrxRule): string {
  const b = finitize(r.before, MAX_LOOKBEHIND);
  return '(?:' + (b.length > 0 ? `(?<=${b})` : '') + (r.after.length > 0 ? `(?=${r.after})` : '') + ')';
}

type RuleOut = { x: string; s?: [number, number]; xb?: string; xa?: string; l: number } | { b: string; a: string; lb?: 1; la?: 1; l: number };
/** Pattern.TreeInfo lookbehindu reguły wyjątku: [rmin, rmax] albo null, gdy część „przed” jest pusta. */
function behindInfo(r: SrxRule): { rmin: number; rmax: number; astral: boolean; supplementary: boolean } | null {
  const b = finitize(r.before, MAX_LOOKBEHIND);
  if (!b) return null;
  const j = rx(b);
  return { rmin: j.minLength, rmax: j.maxLength, astral: j.astral, supplementary: j.supplementaryInPattern };
}
function compileRule(r: SrxRule, lrName: string): RuleOut {
  const where = `${lrName}, wiersz ${r.line}`;
  if (!r.brk) {
    // wyjątek: sprawdzany w miejscu podziału z przezroczystymi granicami, więc ^ w lookbehind = początek tekstu
    // (Pattern.Behind ustawia from = 0); ^ w części „po” oznaczałoby miejsce podziału — tego JS nie wyrazi
    if (r.after && rx(r.after).caret) throw new Error(`^ w afterbreak reguły wyjątku (${where})`);
    const o: RuleOut = { x: rx(exceptionPatternJava(r)).source, l: r.line };
    // Pattern.Behind (JDK 17) próbuje początków od i-rmin do i-rmax liczonych w jednostkach UTF-16, a rmax liczy
    // znak spoza BMP jako 1: dopasowanie z takim znakiem może się „nie zmieścić”. Dla reguł, których część „przed”
    // może objąć znak spoza BMP, zapisujemy rmin/rmax i osobne wyrażenia, żeby src/sentences.ts mógł to odtworzyć.
    const bi = behindInfo(r);
    if (bi && bi.astral && !bi.supplementary) {
      if (!Number.isFinite(bi.rmax)) throw new Error(`nieograniczony lookbehind (${where})`);
      // src/sentences.ts dopasowuje tę część do tekstu uciętego w miejscu podziału, więc nie może ona zaglądać za
      // swój koniec: bez $, \z, \Z i lookahead; \b / \B tylko na samym początku (za nim jest co najmniej jeden znak)
      const body = finitize(r.before, MAX_LOOKBEHIND).replace(/^\(\?[a-zA-Z]+\)/, '').replace(/^\\[bB]/, '').replace(/\\\\/g, '');
      if (/\$|\(\?[=!]|\\[bBzZ]/.test(body) || bi.rmin === 0) throw new Error(`lookbehind zagląda za swój koniec (${where})`);
      o.s = [bi.rmin, bi.rmax];
      o.xb = rx(finitize(r.before, MAX_LOOKBEHIND)).source;
      o.xa = r.after ? rx(r.after).source : '';
    }
    return o;
  }
  const b = rx(r.before);
  const a = rx(r.after);
  // ^ w lookbehind przestawia w Javie początek dopasowania (Pattern.Begin ustawia matcher.first) — nieobsługiwane
  if (b.caretInLookaround || a.caretInLookaround) throw new Error(`^ w lookaround reguły podziału (${where})`);
  const o: RuleOut = { b: b.source, a: a.source, l: r.line };
  // lb/la: wynik zależy od tekstu przed początkiem obszaru dopasowania (granice nieprzezroczyste → trzeba ciąć tekst)
  if (b.leftContext) o.lb = 1;
  if (a.leftContext) o.la = 1;
  return o;
}

const usedNames = new Set<string>();
const codes: Record<string, string[]> = {};
for (const code of CODES) {
  codes[code] = ruleNamesFor(code);
  for (const n of codes[code]) usedNames.add(n);
}
const lrOut: Record<string, RuleOut[]> = {};
let nRules = 0;
for (const n of usedNames) {
  lrOut[n] = languageRules.get(n)!.map((r) => compileRule(r, n));
  nRules += lrOut[n].length;
}

const out = {
  format: 'splot-srx/1',
  source: {
    file: srxPath,
    sha1: createHash('sha1').update(srxText).digest('hex'),
    bytes: Buffer.byteLength(srxText),
    license: 'LGPL-2.1-or-later (LanguageTool)',
    note: 'Wyrażenia przetłumaczone z java.util.regex (JDK 17) na RegExp JS z flagą u przez tools/compile-srx.ts; znaczniki \\j (\\b Javy), \\J (\\B Javy) i \\l (\\b przed znakiem słowa) — przy UNICODE_CHARACTER_CLASS \\y, \\Y, \\i — rozwija src/sentences.ts; s = [rmin, rmax] lookbehindu (Pattern.Behind) dla reguł, których część „przed” może objąć znak spoza BMP',
  },
  /** flagi Pattern, z jakimi skompilowano wzorce reguł (256 = UNICODE_CHARACTER_CLASS); już uwzględnione w wyrażeniach */
  defaultPatternFlags: PATTERN_FLAGS,
  cascade,
  maxLookbehindConstructLength: MAX_LOOKBEHIND,
  defaultCode: 'pl_two',
  codes,
  languageRules: lrOut,
};
writeFileSync(outPath, JSON.stringify(out));
console.log(`${outPath}${UCC ? ' (UNICODE_CHARACTER_CLASS)' : ''}: ${Object.keys(lrOut).length} zestawów reguł, ${nRules} reguł; kody: ${CODES.map((c) => `${c} = ${codes[c].join(' + ')}`).join('; ')}`);

// ---------------------------------------------------------------- porównanie ze zrzutem z Javy

if (checkFile) {
  const lines = readFileSync(checkFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let bad = 0;
  let nLb = 0;
  const fail = (m: string) => { if (bad++ < 20) console.log('  RÓŻNICA: ' + m); };
  const top = lines.find((l) => 'parCode' in l);
  if (top && (top.defaultPatternFlags ?? 0) !== PATTERN_FLAGS) {
    fail(`LT kompiluje wzorce z flagami ${top.defaultPatternFlags} (segment ${top.segment}), a tu ${PATTERN_FLAGS}` +
      (top.defaultPatternFlags === 0x100 ? ' — dodaj --unicode-classes' : ' — usuń --unicode-classes'));
  }
  for (const code of CODES) {
    const head = lines.find((l) => l.code === code && l.languageRules);
    if (!head) { fail(`brak kodu ${code} w zrzucie`); continue; }
    if (JSON.stringify(head.languageRules) !== JSON.stringify(codes[code])) fail(`${code}: zestawy ${head.languageRules} ≠ ${codes[code]}`);
    if (head.cascade !== cascade) fail(`${code}: cascade`);
    const java = lines.filter((l) => l.code === code && 'break' in l);
    const mine = codes[code].flatMap((n) => languageRules.get(n)!.map((r) => ({ lr: n, r })));
    if (java.length !== mine.length) fail(`${code}: liczba reguł ${java.length} ≠ ${mine.length}`);
    const prefix: string[] = [];
    for (let k = 0; k < Math.min(java.length, mine.length); k++) {
      const j = java[k], m = mine[k];
      if (j.lr !== m.lr || j.break !== m.r.brk || j.before !== m.r.before || j.after !== m.r.after) { fail(`${code} #${k}: reguła ${JSON.stringify(j)} ≠ ${JSON.stringify(m)}`); continue; }
      if (!m.r.brk) {
        if (j.finitized !== finitize(m.r.before, MAX_LOOKBEHIND)) fail(`${code} #${k}: finitize ${j.finitized} ≠ ${finitize(m.r.before, MAX_LOOKBEHIND)}`);
        const bi = behindInfo(m.r);
        const mineLb = bi ? [bi.rmin, bi.rmax === Infinity ? 2147483647 : bi.rmax, bi.supplementary ? 'BehindS' : 'Behind'] : undefined;
        if (JSON.stringify(j.lb) !== JSON.stringify(mineLb)) fail(`${code} #${k}: lookbehind rmin/rmax Java ${JSON.stringify(j.lb)} ≠ ${JSON.stringify(mineLb)}`);
        else if (j.lb) nLb++;
        prefix.push(exceptionPatternJava(m.r));
      } else {
        const expect = prefix.length ? prefix.join('|') : null;
        if (j.exception !== expect) fail(`${code} #${k}: wzorzec wyjątków różny (długość ${j.exception?.length} ≠ ${expect?.length})`);
      }
    }
    console.log(`  ${code}: ${java.length} reguł porównanych ze zrzutem z Javy`);
  }
  console.log(bad ? `zrzut z Javy: ${bad} różnic` : `zrzut z Javy: zgodny (flagi ${PATTERN_FLAGS}, reguły, finitize, wzorce wyjątków, rmin/rmax ${nLb} lookbehindów)`);
  if (bad) process.exit(1);
}
