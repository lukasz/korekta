#!/bin/sh
# Użycie: oracle/split.sh [two|one|dump|regex|ci] < akapity.jsonl > zdania.jsonl   (domyślnie kontener splot-lt-snapshot — LT 6.9-SNAPSHOT; 6.8: LT_CONTAINER=splot-lt-probe LT_HOME=/LanguageTool)
#   wejście: jeden ciąg JSON w wierszu (akapit; może zawierać \n), wyjście: jedna tablica JSON zdań w wierszu
#   two  — JLanguageTool.sentenceTokenize dla pl-PL (domyślnie), one — wariant „pojedynczy \n kończy akapit”,
#   dump — reguły SRX po wyborze języka i wzorce wyjątków zbudowane w Javie (bez wejścia)
# Błędy Javy trafiają na stderr (SPLIT_STDERR=/dev/null, żeby je ukryć).
# Inny wzorzec jak w oracle/run.sh: LT_CONTAINER, LT_HOME.
C=${LT_CONTAINER:-splot-lt-snapshot}
H=${LT_HOME:-/snapshot}
docker cp "$(dirname "$0")/SplitOracle.java" "$C":/tmp/SplitOracle.java >/dev/null
exec docker exec -i "$C" java -Xmx700m --add-opens java.base/java.util.regex=ALL-UNNAMED -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/SplitOracle.java "${1:-two}" 2>"${SPLIT_STDERR:-/dev/stderr}"
