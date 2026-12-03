#!/bin/sh
# Użycie: oracle/run.sh <rules|javarules|split|raw|rawsent|ana|match|ex|spell|java> < wejście.txt > wyjście.jsonl
# Domyślnie (od 2026-12-02) nocna kompilacja LT 6.9-SNAPSHOT (po reformie pisowni) w kontenerze splot-lt-snapshot.
# Wydanie 6.8: LT_CONTAINER=splot-lt-probe LT_HOME=/LanguageTool oracle/run.sh …
C=${LT_CONTAINER:-splot-lt-snapshot}
H=${LT_HOME:-/snapshot}
docker cp "$(dirname "$0")/Oracle.java" "$C":/tmp/Oracle.java >/dev/null
exec docker exec -i "$C" java -Xmx700m -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/Oracle.java "$1" 2>/dev/null
