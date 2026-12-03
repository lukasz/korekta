#!/bin/sh
# Wzorzec podkreśleń po odsiewie nakładania (Oracle.java, tryb shown) dla reguł obsługiwanych przez silnik.
# Użycie (z katalogu modułu, po `npm run compile`): oracle/shown.sh < akapity.txt > wzorzec.jsonl
# Kontener jak w oracle/run.sh (domyślnie splot-lt-snapshot z LT 6.9-SNAPSHOT pod /snapshot).
set -e
C=${LT_CONTAINER:-splot-lt-snapshot}
H=${LT_HOME:-/snapshot}
LIST=$(mktemp)
JAVA=$(mktemp)
# Lista z samego silnika (loadGrammar), jak w test/standalone-check.ts — część reguł odrzuca dopiero wczytanie.
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { loadGrammar } from "./src/load.ts";
  const g = loadGrammar(JSON.parse(readFileSync("build/grammar.json", "utf8")));
  for (const r of g.rules) if (r.unsupported) console.log(r.json.id + "\t" + r.json.sub);
' > "$LIST"
# Reguły Javy przeniesione do silnika (src/javarules.ts) — w LT zostają włączone, pozostałe (poza pisownią) nie.
node --input-type=module -e '
  import { JAVA_RULE_IDS } from "./src/javarules.ts";
  for (const id of JAVA_RULE_IDS) console.log(id);
' > "$JAVA"
chmod 644 "$LIST" "$JAVA" # mktemp daje 0600, a Java w kontenerze działa jako inny użytkownik
docker cp "$(dirname "$0")/Oracle.java" "$C":/tmp/Oracle.java >/dev/null
docker cp "$LIST" "$C":/tmp/unsupported.txt >/dev/null
docker cp "$JAVA" "$C":/tmp/java-rules.txt >/dev/null
rm -f "$LIST" "$JAVA"
exec docker exec -i "$C" java -Xmx900m -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/Oracle.java shown /tmp/unsupported.txt /tmp/java-rules.txt 2>/dev/null
