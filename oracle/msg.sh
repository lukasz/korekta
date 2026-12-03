#!/bin/sh
# Użycie: oracle/msg.sh < wejście.txt > build/oracle-msg-<nazwa>.jsonl
# Surowe trafienia reguł XML z komunikatem, krótkim komunikatem i listą podpowiedzi (MsgOracle.java).
# Domyślnie LT 6.9-SNAPSHOT (splot-lt-snapshot); wydanie 6.8 jak w oracle/run.sh (LT_CONTAINER, LT_HOME).
# Błędy Javy idą do /dev/null (ustaw MSG_STDERR=/dev/stderr, żeby je zobaczyć).
C=${LT_CONTAINER:-splot-lt-snapshot}
H=${LT_HOME:-/snapshot}
docker cp "$(dirname "$0")/MsgOracle.java" "$C":/tmp/MsgOracle.java >/dev/null
exec docker exec -i "$C" java -Xmx700m -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/MsgOracle.java 2>"${MSG_STDERR:-/dev/null}"
