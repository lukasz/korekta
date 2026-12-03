// SPDX-License-Identifier: LGPL-2.1-or-later
// Komunikaty reguł Javy (src/javarules.ts) z pakietu komunikatów LanguageToola (data/lt/MessagesBundle_pl.properties,
// plik bez zmian) → build/java-messages.json z samymi potrzebnymi kluczami. Brak klucza = błąd budowania.
// Format .properties jak java.util.Properties.load: komentarze # i !, łączenie wierszy ukośnikiem, separator = : albo
// biały znak, sekwencje \uXXXX \t \n \r \f i \x → x.
// Użycie: node tools/compile-messages.ts [wejście] [wyjście]
import { readFileSync, writeFileSync } from 'node:fs';
import { JAVA_MESSAGE_KEYS } from '../src/javarules.ts';

export function parseProperties(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/^[ \t\f]+/, '');
    if (line === '' || line[0] === '#' || line[0] === '!') continue;
    // łączenie: nieparzysta liczba ukośników na końcu
    while (/(^|[^\\])(\\\\)*\\$/.test(line) && i + 1 < lines.length) {
      line = line.slice(0, -1) + lines[++i].replace(/^[ \t\f]+/, '');
    }
    let k = 0;
    let key = '';
    while (k < line.length) {
      const c = line[k];
      if (c === '\\') { key += line.slice(k, k + 2); k += 2; continue; }
      if (c === '=' || c === ':' || c === ' ' || c === '\t' || c === '\f') break;
      key += c;
      k++;
    }
    while (k < line.length && (line[k] === ' ' || line[k] === '\t' || line[k] === '\f')) k++;
    if (k < line.length && (line[k] === '=' || line[k] === ':')) k++;
    while (k < line.length && (line[k] === ' ' || line[k] === '\t' || line[k] === '\f')) k++;
    out.set(unescape(key), unescape(line.slice(k)));
  }
  return out;
}

function unescape(s: string): string {
  return s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, e: string) => {
    if (e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
    return ({ t: '\t', n: '\n', r: '\r', f: '\f' } as Record<string, string>)[e] ?? e;
  });
}

if (import.meta.main) {
  const input = process.argv[2] ?? 'data/lt/MessagesBundle_pl.properties';
  const output = process.argv[3] ?? 'build/java-messages.json';
  const all = parseProperties(readFileSync(input, 'utf8'));
  const picked: Record<string, string> = {};
  const missing = JAVA_MESSAGE_KEYS.filter((k) => !all.has(k));
  if (missing.length) throw new Error(`${input}: brak kluczy ${missing.join(', ')}`);
  for (const k of JAVA_MESSAGE_KEYS) picked[k] = all.get(k)!;
  writeFileSync(output, JSON.stringify(picked, null, 1) + '\n');
  console.log(`${output}: ${JAVA_MESSAGE_KEYS.length} komunikatów reguł Javy`);
}
