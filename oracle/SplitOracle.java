// Wzorzec podziału na zdania: uruchamiany w kontenerze LanguageToola 6.8 albo 6.9-SNAPSHOT (java SplitOracle.java <tryb>).
// Wejście: jeden ciąg JSON w wierszu (akapit może zawierać \n, \r, tabulatory…). Wyjście: jedna tablica JSON zdań w wierszu.
// Tryby:
//   two   — JLanguageTool(pl-PL).sentenceTokenize(tekst), czyli to, czego używa LT (kod reguł "pl_two")
//   one   — SRXSentenceTokenizer z setSingleLineBreaksMarksParagraph(true) (kod "pl_one")
//   dump  — (bez wejścia) reguły po wyborze języka, wzorce wyjątków zbudowane przez RuleManager, rmin/rmax lookbehindu
//           każdej reguły wyjątku (pole „lb”, odczytane refleksją z Pattern$Behind) i stan tokenizera
//           oraz flagi, z jakimi LT kompiluje wzorce SRX (defaultPatternFlags: SrxTools.TOKENIZE_PARAMETERS, od LT 6.9 / segment 2.0.4)
//   regex — wiersz wejścia: ["wzorzec Javy", "tekst", od, "find"|"lookingAt", przezroczyste(true/false), flagi?];
//           wyjście: [start, koniec] dopasowania albo null (do sprawdzania semantyki java.util.regex)
//   classes — wiersz wejścia: ["wzorzec Javy", flagi]; wyjście: {"p":…, "r":"a-b,c-d,…"} — wszystkie znaki kodowe
//           0..10FFFF (w tym samotne połówki par zastępczych), do których wzorzec pasuje w całości (Matcher.matches)
//   ci    — wiersz wejścia: ciąg JSON ze znakami; wyjście: dla każdego znaku c wszystkie znaki BMP x,
//           dla których "(?iu)" + c pasuje do x (Pattern.matches)
import org.languagetool.*;
import org.languagetool.tokenizers.*;
import net.loomchild.segment.srx.*;
import net.loomchild.segment.srx.io.Srx2SaxParser;
import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;

public class SplitOracle {
  static String q(String s) {
    if (s == null) return "null";
    StringBuilder b = new StringBuilder("\"");
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '"' || c == '\\') b.append('\\').append(c);
      else if (c == '\n') b.append("\\n"); else if (c == '\t') b.append("\\t"); else if (c == '\r') b.append("\\r");
      else if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c == '\u2028' || c == '\u2029' || c == '\ufeff') b.append(String.format("\\u%04x", (int) c));
      else if (Character.isHighSurrogate(c) && i + 1 < s.length() && Character.isLowSurrogate(s.charAt(i + 1))) { b.append(c).append(s.charAt(i + 1)); i++; }
      else if (Character.isSurrogate(c)) b.append(String.format("\\u%04x", (int) c));
      else b.append(c);
    }
    return b.append('"').toString();
  }
  static String arr(List<String> xs) {
    StringBuilder b = new StringBuilder("[");
    for (int i = 0; i < xs.size(); i++) { if (i > 0) b.append(','); b.append(q(xs.get(i))); }
    return b.append(']').toString();
  }

  // Minimalny czytnik JSON: ciąg, liczba, true/false/null, tablica.
  static int pos; static String src;
  static Object parse(String s) { src = s; pos = 0; Object v = value(); return v; }
  static void ws() { while (pos < src.length() && " \t\r\n".indexOf(src.charAt(pos)) >= 0) pos++; }
  static Object value() {
    ws();
    char c = src.charAt(pos);
    if (c == '"') return string();
    if (c == '[') {
      pos++; List<Object> l = new ArrayList<>(); ws();
      if (src.charAt(pos) == ']') { pos++; return l; }
      while (true) { l.add(value()); ws(); char d = src.charAt(pos++); if (d == ']') return l; if (d != ',') throw new RuntimeException("JSON: oczekiwano ,"); }
    }
    if (src.startsWith("true", pos)) { pos += 4; return Boolean.TRUE; }
    if (src.startsWith("false", pos)) { pos += 5; return Boolean.FALSE; }
    if (src.startsWith("null", pos)) { pos += 4; return null; }
    int st = pos; while (pos < src.length() && "-0123456789".indexOf(src.charAt(pos)) >= 0) pos++;
    return Integer.parseInt(src.substring(st, pos));
  }
  static String string() {
    StringBuilder b = new StringBuilder(); pos++;
    while (true) {
      char c = src.charAt(pos++);
      if (c == '"') return b.toString();
      if (c != '\\') { b.append(c); continue; }
      char e = src.charAt(pos++);
      switch (e) {
        case 'n': b.append('\n'); break; case 't': b.append('\t'); break; case 'r': b.append('\r'); break;
        case 'b': b.append('\b'); break; case 'f': b.append('\f'); break;
        case 'u': b.append((char) Integer.parseInt(src.substring(pos, pos + 4), 16)); pos += 4; break;
        default: b.append(e);
      }
    }
  }

  /** rmin/rmax węzła Pattern$Behind (wymaga --add-opens java.base/java.util.regex=ALL-UNNAMED) jako [rmin,rmax,"Behind"|"BehindS"]. */
  static String behind(String regex, int flags) throws Exception {
    Pattern pat = Pattern.compile(regex, flags);
    Field rf = Pattern.class.getDeclaredField("root"); rf.setAccessible(true);
    Object n = rf.get(pat);
    for (int k = 0; n != null && k < 10; k++) {
      String cn = n.getClass().getName();
      if (cn.endsWith("$Behind") || cn.endsWith("$BehindS")) {
        Field mx = n.getClass().getDeclaredField("rmax"); mx.setAccessible(true);
        Field mn = n.getClass().getDeclaredField("rmin"); mn.setAccessible(true);
        return "[" + mn.get(n) + "," + mx.get(n) + "," + q(cn.substring(cn.indexOf('$') + 1)) + "]";
      }
      Field nf = null; Class<?> c = n.getClass();
      while (c != null && nf == null) { try { nf = c.getDeclaredField("next"); } catch (NoSuchFieldException e) { c = c.getSuperclass(); } }
      nf.setAccessible(true); n = nf.get(n);
    }
    return "null";
  }

  static SrxDocument loadSrx() throws Exception {
    // tak samo jak org.languagetool.tokenizers.SrxTools.createSrxDocument("/segment.srx")
    try (InputStream in = JLanguageTool.getDataBroker().getFromResourceDirAsStream("/segment.srx");
         BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
      Map<String, Object> p = new HashMap<>();
      p.put(Srx2SaxParser.VALIDATE_PARAMETER, true);
      return new Srx2SaxParser(p).parse(r);
    }
  }

  /** Flagi Pattern, które SrxTools przekazuje do SrxTextIterator (segment 2.0.4: DEFAULT_PATTERN_FLAGS_PARAMETER); 0, gdy brak. */
  static int ltPatternFlags() throws Exception {
    Class<?> st = Class.forName("org.languagetool.tokenizers.SrxTools");
    Field tp;
    try { tp = st.getDeclaredField("TOKENIZE_PARAMETERS"); } catch (NoSuchFieldException e) { return 0; }
    tp.setAccessible(true);
    Object v = ((Map<?, ?>) tp.get(null)).get("defaultPatternFlags");
    return v == null ? 0 : (Integer) v;
  }

  public static void main(String[] a) throws Exception {
    String mode = a.length > 0 ? a[0] : "two";
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    Language pl = Languages.getLanguageForShortCode("pl-PL");
    if (mode.equals("dump")) {
      SentenceTokenizer st = pl.getSentenceTokenizer();
      Field f = st.getClass().getDeclaredField("parCode"); f.setAccessible(true);
      int flags = ltPatternFlags();
      out.println("{\"tokenizer\":" + q(st.getClass().getName()) + ",\"shortCode\":" + q(pl.getShortCode()) + ",\"parCode\":" + q((String) f.get(st))
        + ",\"java\":" + q(System.getProperty("java.version")) + ",\"defaultPatternFlags\":" + flags
        + ",\"segment\":" + q(SrxTextIterator.class.getPackage().getImplementationVersion())
        + ",\"languagetool\":" + q(JLanguageTool.class.getPackage().getImplementationVersion()) + "}");
      SrxDocument doc = loadSrx();
      for (String code : new String[] {"pl_two", "pl_one"}) {
        List<LanguageRule> lrs = doc.getLanguageRuleList(code);
        RuleManager rm = new RuleManager(doc, lrs, SrxTextIterator.DEFAULT_MAX_LOOKBEHIND_CONSTRUCT_LENGTH);
        StringBuilder names = new StringBuilder("[");
        for (LanguageRule lr : lrs) { if (names.length() > 1) names.append(','); names.append(q(lr.getName())); }
        out.println("{\"code\":" + q(code) + ",\"cascade\":" + doc.getCascade() + ",\"languageRules\":" + names + "]}");
        for (LanguageRule lr : lrs) for (net.loomchild.segment.srx.Rule r : lr.getRuleList()) {
          StringBuilder b = new StringBuilder("{\"code\":" + q(code) + ",\"lr\":" + q(lr.getName()) + ",\"break\":" + r.isBreak()
            + ",\"before\":" + q(r.getBeforePattern()) + ",\"after\":" + q(r.getAfterPattern()));
          if (!r.isBreak()) {
            String fin = net.loomchild.segment.util.Util.finitize(r.getBeforePattern(), SrxTextIterator.DEFAULT_MAX_LOOKBEHIND_CONSTRUCT_LENGTH);
            b.append(",\"finitized\":" + q(fin));
            if (!fin.isEmpty()) b.append(",\"lb\":" + behind("(?<=" + fin + ")", flags));
          }
          else { Pattern p = rm.getExceptionPattern(r); b.append(",\"exception\":" + q(p == null ? null : p.pattern())); }
          out.println(b.append('}'));
        }
      }
      out.flush();
      return;
    }
    SentenceTokenizer one = null;
    JLanguageTool lt = null;
    if (mode.equals("two")) lt = new JLanguageTool(pl);
    else if (mode.equals("one")) { one = new SRXSentenceTokenizer(pl); one.setSingleLineBreaksMarksParagraph(true); }
    String line;
    while ((line = in.readLine()) != null) {
      if (mode.equals("two")) out.println(arr(lt.sentenceTokenize((String) parse(line))));
      else if (mode.equals("one")) out.println(arr(one.tokenize((String) parse(line))));
      else if (mode.equals("regex")) {
        @SuppressWarnings("unchecked") List<Object> l = (List<Object>) parse(line);
        Matcher m = Pattern.compile((String) l.get(0), l.size() > 5 ? (Integer) l.get(5) : 0).matcher((String) l.get(1));
        m.useTransparentBounds((Boolean) l.get(4));
        m.region((Integer) l.get(2), ((String) l.get(1)).length());
        boolean ok = "find".equals(l.get(3)) ? m.find() : m.lookingAt();
        out.println(ok ? "[" + m.start() + "," + m.end() + "]" : "null");
      } else if (mode.equals("classes")) {
        @SuppressWarnings("unchecked") List<Object> l = (List<Object>) parse(line);
        Pattern p = Pattern.compile((String) l.get(0), (Integer) l.get(1));
        StringBuilder b = new StringBuilder();
        int start = -1;
        for (int cp = 0; cp <= 0x110000; cp++) {
          boolean hit = cp <= 0x10FFFF && p.matcher(new String(Character.toChars(cp))).matches();
          if (hit && start < 0) start = cp;
          if (!hit && start >= 0) { if (b.length() > 0) b.append(','); b.append(Integer.toHexString(start)).append('-').append(Integer.toHexString(cp - 1)); start = -1; }
        }
        out.println("{\"p\":" + q((String) l.get(0)) + ",\"f\":" + l.get(1) + ",\"r\":" + q(b.toString()) + "}");
      } else if (mode.equals("ci")) {
        String chars = (String) parse(line);
        StringBuilder b = new StringBuilder("{");
        for (int i = 0; i < chars.length(); i++) {
          String c = chars.substring(i, i + 1);
          Pattern p = Pattern.compile("(?iu)" + Pattern.quote(c));
          StringBuilder m = new StringBuilder();
          for (int x = 0; x < 0x10000; x++) if (!Character.isSurrogate((char) x) && p.matcher(String.valueOf((char) x)).matches()) m.append((char) x);
          if (i > 0) b.append(',');
          b.append(q(c)).append(':').append(q(m.toString()));
        }
        out.println(b.append('}'));
      }
    }
    out.flush();
  }
}
