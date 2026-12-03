#!/bin/sh
# Użycie: oracle/spell.sh <meta|speller|rule> [odległość] < słowa.txt > wyjście.jsonl   (zawsze LT 6.8, kontener splot-lt-probe — wzorzec dla test/fixtures/literowki*)
#   meta    — metadane słownika pisowni i wersja Morfologika (nie czyta wejścia)
#   speller — podpowiedzi na poziomie MorfologikSpeller (pl_PL.dict, odległość 1); jedno słowo w wierszu
#   rule    — to samo + podpowiedzi reguły MORFOLOGIK_RULE_PL_PL z serwera HTTP w kontenerze
# Błędy Javy trafiają na stderr (ustaw SPELL_STDERR=/dev/null, żeby je ukryć).
# Inny wzorzec: LT_CONTAINER, LT_HOME (np. splot-lt-snapshot, /snapshot — tryb rule wymaga serwera HTTP, którego tam nie ma).
C=${LT_CONTAINER:-splot-lt-probe}
H=${LT_HOME:-/LanguageTool}
docker cp "$(dirname "$0")/SpellOracle.java" "$C":/tmp/SpellOracle.java >/dev/null
exec docker exec -i "$C" java -Xmx700m -cp "$H:$H/libs/*:$H/languagetool-commandline.jar" /tmp/SpellOracle.java "${1:-speller}" "${2:-1}" 2>"${SPELL_STDERR:-/dev/stderr}"
