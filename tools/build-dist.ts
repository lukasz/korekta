// SPDX-License-Identifier: LGPL-2.1-or-later
// Wydanie modułu dla przeglądarki: dist/korekta/<wersja>/ z kodem silnika (moduły ES bez zależności), danymi
// spakowanymi gzipem i manifest.json (rozmiar + SHA-256 każdego pliku po rozpakowaniu), plus licencje.
// Wymaga wcześniejszego `npm run compile` (build/grammar.json, build/disambiguation.json, build/segment-pl.json).
// Użycie: node tools/build-dist.ts
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { gzipSync } from 'node:zlib';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const version: string = pkg.version;
const OUT = `dist/korekta/${version}`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/engine`, { recursive: true });
mkdirSync(`${OUT}/data`, { recursive: true });

// kod: src/*.ts → engine/*.js (usuwanie typów wbudowane w Node, importy „./x.ts” → „./x.js”)
let codeBytes = 0;
for (const f of readdirSync('src')) {
  if (!f.endsWith('.ts') || f === 'oracle-format.ts') continue;
  let js = stripTypeScriptTypes(readFileSync(`src/${f}`, 'utf8'), { mode: 'strip' });
  js = js.replace(/((?:from|import)\s+['"]\.\/[\w-]+)\.ts(['"])/g, '$1.js$2');
  if (/from\s+['"]node:/.test(js)) throw new Error(`${f}: import z node: — kod silnika ma działać w przeglądarce`);
  writeFileSync(`${OUT}/engine/${f.replace(/\.ts$/, '.js')}`, js);
  codeBytes += js.length;
}

// dane: klucz (nazwa, pod którą czyta je src/worker.ts) → plik źródłowy
const R = 'data/lt/resource/';
const DATA: Record<string, string> = {
  'polish.dict': R + 'polish.dict', 'polish.info': R + 'polish.info',
  'polish_synth.dict': R + 'polish_synth.dict', 'polish_synth.info': R + 'polish_synth.info', polish_tags: R + 'polish_tags.txt',
  added: R + 'added.txt', added_custom: R + 'added_custom.txt', removed: R + 'removed.txt', removed_custom: R + 'removed_custom.txt',
  multiwords: R + 'multiwords.txt', nie_compar_exceptions: R + 'nie_compar_exceptions.txt', spelling_global: R + 'spelling_global.txt',
  'pl_PL.dict': R + 'hunspell/pl_PL.dict', 'pl_PL.info': R + 'hunspell/pl_PL.info', spelling: R + 'hunspell/spelling.txt',
  ignore: R + 'hunspell/ignore.txt', prohibit: R + 'hunspell/prohibit.txt',
  grammar: 'build/grammar.json', disambiguation: 'build/disambiguation.json', segment: 'build/segment-pl.json',
  nameModels: 'build/name-models.json', javaMessages: 'build/java-messages.json',
};
const files: Record<string, { path: string; bytes: number; sha256: string }> = {};
let raw = 0, packed = 0;
for (const [key, src] of Object.entries(DATA)) {
  const bytes = readFileSync(src);
  const gz = gzipSync(bytes, { level: 9 });
  const name = `data/${key}.gz`;
  writeFileSync(`${OUT}/${name}`, gz);
  files[key] = { path: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  raw += bytes.length;
  packed += gz.length;
}
writeFileSync(`${OUT}/manifest.json`,
  JSON.stringify({ name: pkg.name, version, license: pkg.license, source: pkg.homepage, files }, null, 1) + '\n');

// Licencje jadą z wydaniem, bo to wydanie (nie repozytorium) trafia do przeglądarki użytkownika:
// tekst LGPL, pochodzenie (NOTICE.md) i noty autorów danych w takiej postaci, w jakiej przyszły z LanguageToolem.
const LICENSE_FILES: Record<string, string> = {
  'LICENSE.txt': 'LICENSE',
  'NOTICE.md': 'NOTICE.md',
  'licenses/Morfologik-BSD.txt': 'licenses/Morfologik-BSD.txt',
  'licenses/segment-MIT.txt': 'licenses/segment-MIT.txt',
  'licenses/PoliMorf-README.txt': R + 'README.txt',
  'licenses/sjp-hunspell-README.txt': R + 'hunspell/README_en.txt',
};
mkdirSync(`${OUT}/licenses`, { recursive: true });
for (const [to, from] of Object.entries(LICENSE_FILES)) cpSync(from, `${OUT}/${to}`);

const mb = (n: number) => (n / 1048576).toFixed(2) + ' MB';
console.log(`${OUT}: kod ${(codeBytes / 1024).toFixed(0)} KB, dane ${Object.keys(files).length} plików — ${mb(raw)} → ${mb(packed)} po gzip`);
