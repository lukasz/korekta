// Wzorzec etapowy: uruchamiany w kontenerze LanguageToola 6.8 (java Oracle.java <tryb>), czyta wiersze ze stdin.
// Tryby: rules (lista reguł XML), split (podział na zdania), raw / rawsent (tokeny+tagi bez ujednoznaczniania; rawsent zdaniami), ana (pełna analiza tekstu, zdaniami),
//        match (surowe trafienia reguł XML na zdaniu), ex (trafienia jednej reguły: wiersz = "ID\tSUBID\ttekst"),
//        spell (surowe trafienia reguły pisowni MORFOLOGIK_RULE_PL_PL),
//        shown <plik-nieobsługiwanych> (to, co pokazuje lt.check — po odsiewie nakładania — dla reguł obsługiwanych przez silnik).
import org.languagetool.*;
import org.languagetool.rules.*;
import org.languagetool.rules.patterns.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class Oracle {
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
  static String readings(AnalyzedTokenReadings t) {
    StringBuilder b = new StringBuilder("[");
    boolean first = true;
    for (AnalyzedToken r : t.getReadings()) {
      if (!first) b.append(','); first = false;
      b.append('[').append(q(r.getLemma())).append(',').append(q(r.getPOSTag()));
      if (r.getToken() != null && !r.getToken().equals(t.getToken())) b.append(',').append(q(r.getToken()));
      b.append(']');
    }
    return b.append(']').toString();
  }
  public static void main(String[] a) throws Exception {
    String mode = a[0];
    Language pl = Languages.getLanguageForShortCode("pl-PL");
    JLanguageTool lt = new JLanguageTool(pl);
    List<AbstractPatternRule> xml = new ArrayList<>();
    Map<String, AbstractPatternRule> byId = new HashMap<>();
    for (Rule r : lt.getAllRules()) if (r instanceof AbstractPatternRule) { AbstractPatternRule p = (AbstractPatternRule) r; xml.add(p); byId.put(p.getId() + "\t" + p.getSubId(), p); }
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
    if (mode.equals("rules")) {
      for (AbstractPatternRule p : xml) {
        int n = p.getPatternTokens() == null ? -1 : p.getPatternTokens().size();
        out.println("{\"id\":" + q(p.getId()) + ",\"sub\":" + q(p.getSubId()) + ",\"off\":" + p.isDefaultOff() + ",\"n\":" + n + ",\"cls\":" + q(p.getClass().getSimpleName()) + "}");
      }
      out.flush();
      return;
    }
    if (mode.equals("javarules")) {
      // reguły napisane w Javie (wszystko poza regułami XML): id, klasa, czy domyślnie wyłączona, kategoria, priorytet,
      // czy działa na całym tekście (TextLevelRule) — po to, by wiedzieć, co LT naprawdę włącza dla polskiego
      for (Rule r : lt.getAllRules()) {
        if (r instanceof AbstractPatternRule) continue;
        out.println("{\"id\":" + q(r.getId()) + ",\"cls\":" + q(r.getClass().getName()) + ",\"off\":" + r.isDefaultOff()
          + ",\"cat\":" + q(r.getCategory() == null ? null : r.getCategory().getId().toString())
          + ",\"prio\":" + pl.getRulePriority(r) + ",\"text\":" + (r instanceof TextLevelRule) + "}");
      }
      out.flush();
      return;
    }
    if (mode.equals("shown")) {
      // to, co LT pokazuje (lt.check: filtry tej samej reguły i nakładania), ograniczone do reguł, które ma silnik:
      // reguły XML bez nieobsługiwanych (plik a[1]: wiersze "ID\tSUBID") i pisownia; pozostałe reguły Javy wyłączone
      Set<String> unsupported = new HashSet<>(java.nio.file.Files.readAllLines(java.nio.file.Paths.get(a[1]), StandardCharsets.UTF_8));
      // a[2] (opcjonalnie): reguły Javy przeniesione do silnika (src/javarules.ts, JAVA_RULE_IDS) — zostają włączone
      Set<String> javaRules = a.length > 2 ? new HashSet<>(java.nio.file.Files.readAllLines(java.nio.file.Paths.get(a[2]), StandardCharsets.UTF_8)) : new HashSet<>();
      for (Rule r : lt.getAllRules()) {
        if (r instanceof AbstractPatternRule) {
          AbstractPatternRule p = (AbstractPatternRule) r;
          if (unsupported.contains(p.getId() + "\t" + p.getSubId())) lt.disableRule(p.getFullId());
        } else if (!r.getId().equals("MORFOLOGIK_RULE_PL_PL") && !javaRules.contains(r.getId())) {
          lt.disableRule(r.getId());
        }
      }
    }
    String line;
    while ((line = in.readLine()) != null) {
      StringBuilder b = new StringBuilder();
      if (mode.equals("shown")) {
        b.append('['); boolean first = true;
        for (RuleMatch m : lt.check(line)) {
          if (!first) b.append(','); first = false;
          Rule r = m.getRule();
          String sub = r instanceof AbstractPatternRule ? ((AbstractPatternRule) r).getSubId() : "";
          List<String> rep = m.getSuggestedReplacements();
          b.append("{\"id\":").append(q(r.getId())).append(",\"sub\":").append(q(sub)).append(",\"from\":").append(m.getFromPos())
           .append(",\"to\":").append(m.getToPos()).append(",\"s0\":").append(rep.isEmpty() ? "null" : q(rep.get(0))).append('}');
        }
        b.append(']');
        out.println(b);
        continue;
      }
      if (mode.equals("split")) {
        for (String s : lt.sentenceTokenize(line)) out.println(q(s));
        continue;
      } else if (mode.equals("rawsent")) {
        b.append('[');
        boolean firstS = true;
        for (String sent : lt.sentenceTokenize(line)) {
          if (!firstS) b.append(','); firstS = false;
          List<String> toks = pl.getWordTokenizer().tokenize(sent);
          List<AnalyzedTokenReadings> atr = pl.getTagger().tag(toks);
          b.append("{\"text\":").append(q(sent)).append(",\"tokens\":[");
          for (int i = 0; i < atr.size(); i++) { if (i > 0) b.append(','); b.append("{\"t\":").append(q(atr.get(i).getToken())).append(",\"r\":").append(readings(atr.get(i))).append('}'); }
          b.append("]}");
        }
        b.append(']');
      } else if (mode.equals("raw")) {
        List<String> toks = pl.getWordTokenizer().tokenize(line);
        List<AnalyzedTokenReadings> atr = pl.getTagger().tag(toks);
        b.append('[');
        for (int i = 0; i < atr.size(); i++) { if (i > 0) b.append(','); b.append("{\"t\":").append(q(atr.get(i).getToken())).append(",\"r\":").append(readings(atr.get(i))).append('}'); }
        b.append(']');
      } else if (mode.equals("ana")) {
        b.append('[');
        boolean firstS = true;
        for (AnalyzedSentence s : lt.analyzeText(line)) {
          if (!firstS) b.append(','); firstS = false;
          b.append("{\"text\":").append(q(s.getText())).append(",\"tokens\":[");
          AnalyzedTokenReadings[] ts = s.getTokensWithoutWhitespace();
          for (int i = 0; i < ts.length; i++) {
            AnalyzedTokenReadings t = ts[i];
            if (i > 0) b.append(',');
            b.append("{\"t\":").append(q(t.getToken())).append(",\"s\":").append(t.getStartPos()).append(",\"ws\":").append(t.isWhitespaceBefore())
             .append(",\"imm\":").append(t.isImmunized()).append(",\"ign\":").append(t.isIgnoredBySpeller()).append(",\"r\":").append(readings(t)).append('}');
          }
          b.append("]}");
        }
        b.append(']');
      } else if (mode.equals("match") || mode.equals("ex")) {
        List<AbstractPatternRule> rules = xml; String text = line;
        if (mode.equals("ex")) {
          String[] p = line.split("\t", 3);
          AbstractPatternRule r = byId.get(p[0] + "\t" + p[1]);
          rules = r == null ? Collections.emptyList() : Collections.singletonList(r); text = p[2];
          if (r == null) { out.println("{\"err\":\"no rule\"}"); continue; }
        }
        if (mode.equals("ex")) {
          List<AbstractPatternRule> same = new ArrayList<>();
          for (AbstractPatternRule r0 : xml) if (r0.getId().equals(rules.get(0).getId()) && r0.getSubId().equals(rules.get(0).getSubId())) same.add(r0);
          rules = same;
        }
        b.append('['); boolean first = true;
        int off = 0;
        for (AnalyzedSentence s : lt.analyzeText(text)) {
          for (AbstractPatternRule r : rules) {
            if (mode.equals("match") && r.isDefaultOff()) continue;
            for (RuleMatch m : r.match(s)) {
              if (!first) b.append(','); first = false;
              b.append("{\"id\":").append(q(r.getId())).append(",\"sub\":").append(q(r.getSubId())).append(",\"from\":").append(m.getFromPos() + off).append(",\"to\":").append(m.getToPos() + off).append(",\"rep\":[");
              List<String> rep = m.getSuggestedReplacements();
              for (int i = 0; i < rep.size() && i < 5; i++) { if (i > 0) b.append(','); b.append(q(rep.get(i))); }
              b.append("]}");
            }
          }
          off += s.getText().length();
        }
        b.append(']');
      } else if (mode.equals("java")) {
        // surowe trafienia domyślnie włączonych reguł Javy poza pisownią (bez filtrów nakładania), z komunikatem
        // i podpowiedziami; reguły zdaniowe dostają przesunięcie zdania, reguły tekstu (TextLevelRule) liczą je same
        List<AnalyzedSentence> sents = lt.analyzeText(line);
        b.append('['); boolean first = true;
        for (Rule r : lt.getAllRules()) {
          if (r instanceof AbstractPatternRule || r.isDefaultOff() || r.getId().equals("MORFOLOGIK_RULE_PL_PL")) continue;
          List<RuleMatch> ms = new ArrayList<>();
          if (r instanceof TextLevelRule) {
            ms.addAll(Arrays.asList(((TextLevelRule) r).match(sents)));
          } else {
            int off = 0;
            for (AnalyzedSentence s : sents) {
              for (RuleMatch m : r.match(s)) { m.setOffsetPosition(m.getFromPos() + off, m.getToPos() + off); ms.add(m); }
              off += s.getText().length();
            }
          }
          for (RuleMatch m : ms) {
            if (!first) b.append(','); first = false;
            b.append("{\"id\":").append(q(r.getId())).append(",\"from\":").append(m.getFromPos()).append(",\"to\":").append(m.getToPos())
             .append(",\"msg\":").append(q(m.getMessage())).append(",\"short\":").append(q(m.getShortMessage())).append(",\"rep\":[");
            List<String> rep = m.getSuggestedReplacements();
            for (int i = 0; i < rep.size() && i < 5; i++) { if (i > 0) b.append(','); b.append(q(rep.get(i))); }
            b.append("]}");
          }
        }
        b.append(']');
      } else if (mode.equals("spell")) {
        // surowe trafienia reguły pisowni (MORFOLOGIK_RULE_PL_PL) — ta sama instancja reguły dla wszystkich wierszy,
        // bo reguła ma stan (słowa uznane za złożenia trafiają na listę ignorowanych)
        Rule sp = null;
        for (Rule r : lt.getAllRules()) if (r.getId().equals("MORFOLOGIK_RULE_PL_PL")) sp = r;
        b.append('['); boolean first = true;
        int off = 0;
        for (AnalyzedSentence s : lt.analyzeText(line)) {
          for (RuleMatch m : sp.match(s)) {
            if (!first) b.append(','); first = false;
            b.append("{\"from\":").append(m.getFromPos() + off).append(",\"to\":").append(m.getToPos() + off)
             .append(",\"w\":").append(q(line.substring(m.getFromPos() + off, m.getToPos() + off))).append('}');
          }
          off += s.getText().length();
        }
        b.append(']');
      }
      out.println(b);
    }
    out.flush();
  }
}
