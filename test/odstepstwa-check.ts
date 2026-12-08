// SPDX-License-Identifier: LGPL-2.1-or-later
// Odstępstwa od LanguageToola, które silnik ma celowo (opcje Engine, domyślnie wyłączone; testy zgodności sprawdzają
// zachowanie LT). Każde odstępstwo: przypadki z poprawką i ten sam tekst bez niej (jak LT). Własne reguły spoza LT
// wpina się rozszerzeniami (src/extension.ts, test/extension-check.ts).
// Użycie: npm run compile && node test/odstepstwa-check.ts
import { nodeEngine } from './node-engine.ts';

let bad = false;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'OK ' : 'BŁĄD'} ${what}`); if (!ok) bad = true; };

// extraQuotePairs: “…” i „…" (prosty zamykający, jak na zwykłej klawiaturze) to pary cudzysłowów w regule nawiasów
// (PL_UNPAIRED_BRACKETS). LT zna tylko „…”, »…« i "…", więc w takim tekście zgłasza zamykające ” albo OBA znaki „…".
// Surowe trafienia reguły (po odsiewie to samo miejsce może zająć reguła XML CUDZYSLOW_OTWIERAJACY z podpowiedzią „
// — i to jest pożądane).
const fixed = nodeEngine(false, true);
const lt = nodeEngine(false, false);
const brackets = (e: typeof lt, p: string) =>
  e.checkParagraph(p).java.filter((h) => h.id === 'PL_UNPAIRED_BRACKETS').map((h) => p.slice(h.from, h.to));
const cases: [string, string[], string[]][] = [
  // tekst, z poprawką, bez poprawki (LT)
  ['Powiedział “dobranoc” i zgasił świecę.', [], ['”']],
  ['Powiedział “dobranoc i zgasił świecę.', ['“'], []],
  ['Powiedział dobranoc” i zgasił świecę.', ['”'], ['”']],
  ['„Wróć” — szepnęła, a on odparł “zaraz”.', [], ['”']],
  // „…“ (zamykający niemiecki) to błąd także z poprawką; z nią “ otwiera nową, niedomkniętą parę
  ['Powiedział „dobranoc“ i zgasił świecę.', ['„', '“'], ['„']],
  ['Powiedział „dobranoc” i zgasił świecę.', [], []],
  ['Zostawił list (bez podpisu i wyszedł.', ['('], ['(']],
  // „…" — polskie otwarcie, prosty znak na zamknięcie
  ['Kliknij „Dodaj" i gotowe.', [], ['„', '"']],
  ['Wybierz kostkę (albo „losuj") i zatwierdź.', [], ['(', '„', '"', ')']], // LT: zepsuty cudzysłów rozbija też nawias
  ['Kliknij „Dodaj i gotowe.', ['„'], ['„']],
  ['Powiedział "dobranoc" i zgasił świecę.', [], []],
  ['Kliknij „Dodaj” albo „Anuluj" i gotowe.', [], ['„', '"']],
  // prosty zamykający po nawiasie lub pytajniku wewnątrz „…" (bez poprawki para "…" brała go za otwierający)
  ['Dostaje dopisek „(kopia)"; kopia zostaje.', [], ['„', '"']],
  ['Jest przycisk „Co to znaczy?" — obok.', [], ['„', '"']],
  ['Przełącznik „Archiwum (N)" nad listą.', [], ['„', '"']],
  ['Otwarte „bez końca i "dalej" tu.', ['„'], ['„']],
  // niesparowane zamknięcie przy innym symbolu na stosie — oba znaki zamykające (” i ") nadal zgłaszane
  ['Zostawił list (bez ” podpisu) i wyszedł.', ['”'], ['”']],
  ['Zostawił list (bez " podpisu) i wyszedł.', ['"'], ['"']],
];
for (const [p, withFix, withoutFix] of cases) {
  const a = brackets(fixed, p);
  const b = brackets(lt, p);
  check(JSON.stringify(a) === JSON.stringify(withFix) && JSON.stringify(b) === JSON.stringify(withoutFix),
    `cudzysłowy: ${p} → z poprawką ${a.join(' ') || 'nic'}, bez ${b.join(' ') || 'nic'}`);
}

process.exit(bad ? 1 : 0);
