// Wzorzec komunikatów i podpowiedzi reguł XML: uruchamiany w kontenerze LanguageToola 6.8 (oracle/msg.sh).
// Dla każdego wiersza wejścia: lt.analyzeText(wiersz), każda domyślnie włączona AbstractPatternRule (jak tryb
// match w Oracle.java), surowe trafienia r.match(zdanie) — czyli przed CleanOverlappingFilter i obróbką serwera.
// Wyjście: jedna tablica JSON na wiersz: {id, sub, from, to, msg, short, sugg: [wszystkie podpowiedzi]},
// pozycje liczone od początku wiersza.
import org.languagetool.*;
import org.languagetool.rules.*;
import org.languagetool.rules.patterns.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class MsgOracle {
  static String q(String s) {
    if (s == null) return "null";
    StringBuilder b = new StringBuilder("\"");
    for (char c : s.toCharArray()) {
      if (c == '"' || c == '\\') b.append('\\').append(c);
      else if (c == '\n') b.append("\\n"); else if (c == '\t') b.append("\\t"); else if (c == '\r') b.append("\\r");
      else if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
    }
    return b.append('"').toString();
  }

  public static void main(String[] a) throws Exception {
    Language pl = Languages.getLanguageForShortCode("pl-PL");
    JLanguageTool lt = new JLanguageTool(pl);
    List<AbstractPatternRule> xml = new ArrayList<>();
    for (Rule r : lt.getAllRules()) if (r instanceof AbstractPatternRule && !((AbstractPatternRule) r).isDefaultOff()) xml.add((AbstractPatternRule) r);
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
    String line;
    while ((line = in.readLine()) != null) {
      StringBuilder b = new StringBuilder("[");
      boolean first = true;
      int off = 0;
      for (AnalyzedSentence s : lt.analyzeText(line)) {
        for (AbstractPatternRule r : xml) {
          for (RuleMatch m : r.match(s)) {
            if (!first) b.append(',');
            first = false;
            b.append("{\"id\":").append(q(r.getId())).append(",\"sub\":").append(q(r.getSubId()))
             .append(",\"from\":").append(m.getFromPos() + off).append(",\"to\":").append(m.getToPos() + off)
             .append(",\"msg\":").append(q(m.getMessage())).append(",\"short\":").append(q(m.getShortMessage()))
             .append(",\"sugg\":[");
            List<String> rep = m.getSuggestedReplacements();
            for (int i = 0; i < rep.size(); i++) { if (i > 0) b.append(','); b.append(q(rep.get(i))); }
            b.append("]}");
          }
        }
        off += s.getText().length();
      }
      out.println(b.append(']'));
    }
    out.flush();
  }
}
