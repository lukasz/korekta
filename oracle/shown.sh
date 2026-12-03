#!/bin/sh
# Wzorzec podkreśleń po odsiewie nakładania (Oracle.java, tryb shown) dla reguł obsługiwanych przez silnik.
# Użycie (z katalogu modułu, po `npm run compile`): oracle/shown.sh < akapity.txt > wzorzec.jsonl
# Kontener jak w oracle/run.sh (domyślnie splot-lt-snapshot z LT 6.9-SNAPSHOT pod /snapshot).
set -e
C=${LT_CONTAINER:-splot-lt-snapshot}
H=${LT_HOME:-/snapshot}
LIST=$(mktemp)
# Lista z samego silnika (loadGrammar), jak w test/standalone-check.ts — część reguł odrzuca dopiero wczytanie.
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { loadGrammar } from "./src/load.ts";
  const g = loadGrammar(JSON.parse(readFileSync("build/grammar.json", "utf8")));
  for (const r of g.rules) if (r.unsupported) console.log(r.json.id + "\t" + r.json.sub);
' > "$LIST"
chmod 644 "$LIST" # mktemp daje 0600, a Java w kontenerze działa jako inny użytkownik
docker cp "$(dirname "$0")/Oracle.java" "$C":/tmp/Oracle.java >/dev/null
docker cp "$LIST" "$C":/tmp/unsupported.txt >/dev/null
rm -f "$LIST"
exec docker exec -i "$C" java -Xmx900m -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/Oracle.java shown /tmp/unsupported.txt 2>/dev/null
