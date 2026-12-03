// Wzorzec podpowiedzi pisowni: uruchamiany w kontenerze LanguageToola 6.8 (java SpellOracle.java <tryb> [odległość]).
// Czyta ze stdin po jednym słowie w wierszu i dla każdego wypisuje jeden wiersz JSON.
// Tryby:
//   meta    — nic nie czyta; wypisuje wersje, efektywne metadane słownika i sygnatury metod Spellera (kontrola wersji Morfologika)
//   speller — w, miss, in, sugg, wt, cand, runon (poziom MorfologikSpeller, słownik binarny pl_PL.dict, odległość 1)
//   rule    — to samo + pole "rule": trafienia MORFOLOGIK_RULE_PL_PL zwrócone przez serwer HTTP w tym samym kontenerze
//             (http://localhost:8010/v2/check, language=pl-PL, tekst = samo słowo)
// Drugi argument (domyślnie 1) to największa odległość edycyjna; reguła polska używa 1.
// Pola:
//   miss  — MorfologikSpeller.isMisspelled(word)                       (jeden egzemplarz na cały przebieg, jak w LT)
//   in    — new Speller(dict, 1).isInDictionary(word)                  (surowe „jest w słowniku”, bez zmiany wielkości liter)
//   sugg  — MorfologikSpeller.getSuggestions(word), słowa w kolejności; wt — ich wagi
//   cand  — new Speller(dict, 1).findReplacementCandidates(word): [słowo, waga] (tylko dla słów krótszych niż 50 znaków)
//   runon — new Speller(dict, 1).replaceRunOnWordCandidates(word): słowa
//   err   — wyjątek rzucony przez LT/Morfologika dla tego słowa (wtedy pozostałe pola mogą być niepełne)
import morfologik.speller.Speller;
import morfologik.stemming.Dictionary;
import morfologik.stemming.DictionaryMetadata;
import org.languagetool.rules.spelling.morfologik.MorfologikSpeller;
import org.languagetool.rules.spelling.morfologik.WeightedSuggestion;

import java.io.*;
import java.lang.reflect.Method;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class SpellOracle {
  static final String DICT = "/pl/hunspell/pl_PL.dict";
  static int MAX_DISTANCE = 1;

  static String q(String s) {
    if (s == null) return "null";
    StringBuilder b = new StringBuilder("\"");
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '"' || c == '\\') b.append('\\').append(c);
      else if (c == '\n') b.append("\\n");
      else if (c == '\t') b.append("\\t");
      else if (c == '\r') b.append("\\r");
      else if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c == 0x2028 || c == 0x2029 || Character.isSurrogate(c)) b.append(String.format("\\u%04x", (int) c));
      else b.append(c);
    }
    return b.append('"').toString();
  }

  static String list(List<String> l) {
    StringBuilder b = new StringBuilder("[");
    for (int i = 0; i < l.size(); i++) { if (i > 0) b.append(','); b.append(q(l.get(i))); }
    return b.append(']').toString();
  }

  public static void main(String[] a) throws Exception {
    String mode = a.length > 0 ? a[0] : "speller";
    if (a.length > 1) MAX_DISTANCE = Integer.parseInt(a[1]);
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), false, "UTF-8");
    Dictionary dict = MorfologikSpeller.getDictionaryWithCaching(DICT);
    DictionaryMetadata md = dict.metadata;

    if (mode.equals("meta")) {
      StringBuilder b = new StringBuilder("{");
      b.append("\"java\":").append(q(System.getProperty("java.version")));
      b.append(",\"defaultLocale\":").append(q(Locale.getDefault().toString()));
      b.append(",\"fileEncoding\":").append(q(System.getProperty("file.encoding")));
      b.append(",\"spellerJar\":").append(q(String.valueOf(Speller.class.getProtectionDomain().getCodeSource().getLocation())));
      b.append(",\"spellerVersion\":").append(q(Speller.class.getPackage().getImplementationVersion()));
      b.append(",\"fsaClass\":").append(q(dict.fsa.getClass().getName()));
      b.append(",\"fsaFlags\":").append(q(String.valueOf(dict.fsa.getFlags())));
      b.append(",\"separator\":").append(q(String.valueOf(md.getSeparatorAsChar())));
      b.append(",\"encoding\":").append(q(md.getEncoding()));
      b.append(",\"locale\":").append(q(md.getLocale().toString()));
      b.append(",\"frequencyIncluded\":").append(md.isFrequencyIncluded());
      b.append(",\"ignorePunctuation\":").append(md.isIgnoringPunctuation());
      b.append(",\"ignoreNumbers\":").append(md.isIgnoringNumbers());
      b.append(",\"ignoreCamelCase\":").append(md.isIgnoringCamelCase());
      b.append(",\"ignoreAllUppercase\":").append(md.isIgnoringAllUppercase());
      b.append(",\"ignoreDiacritics\":").append(md.isIgnoringDiacritics());
      b.append(",\"convertCase\":").append(md.isConvertingCase());
      b.append(",\"runOnWords\":").append(md.isSupportingRunOnWords());
      b.append(",\"inputConversion\":").append(q(String.valueOf(md.getInputConversionPairs())));
      b.append(",\"outputConversion\":").append(q(String.valueOf(md.getOutputConversionPairs())));
      b.append(",\"replacementPairs\":").append(q(String.valueOf(md.getReplacementPairs())));
      b.append(",\"equivalentChars\":").append(q(String.valueOf(md.getEquivalentChars())));
      List<String> methods = new ArrayList<>();
      for (Method m : Speller.class.getDeclaredMethods()) methods.add(m.getName() + "/" + m.getParameterCount());
      Collections.sort(methods);
      b.append(",\"spellerMethods\":").append(list(methods));
      List<String> inner = new ArrayList<>();
      for (Class<?> c : Speller.class.getDeclaredClasses()) inner.add(c.getSimpleName());
      Collections.sort(inner);
      b.append(",\"spellerInnerClasses\":").append(list(inner));
      b.append('}');
      out.println(b);
      out.flush();
      return;
    }

    boolean withRule = mode.equals("rule");
    MorfologikSpeller sp = new MorfologikSpeller(DICT, MAX_DISTANCE);
    HttpClient http = withRule ? HttpClient.newHttpClient() : null;
    com.fasterxml.jackson.databind.ObjectMapper json = withRule ? new com.fasterxml.jackson.databind.ObjectMapper() : null;

    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    String word;
    while ((word = in.readLine()) != null) {
      StringBuilder b = new StringBuilder("{\"w\":").append(q(word));
      try {
        b.append(",\"miss\":").append(sp.isMisspelled(word));
        b.append(",\"in\":").append(new Speller(dict, MAX_DISTANCE).isInDictionary(word));
        List<WeightedSuggestion> sugg = sp.getSuggestions(word);
        b.append(",\"sugg\":[");
        for (int i = 0; i < sugg.size(); i++) { if (i > 0) b.append(','); b.append(q(sugg.get(i).getWord())); }
        b.append("],\"wt\":[");
        for (int i = 0; i < sugg.size(); i++) { if (i > 0) b.append(','); b.append(sugg.get(i).getWeight()); }
        b.append("]");
        if (word.length() < 50) {
          b.append(",\"cand\":[");
          List<Speller.CandidateData> cand = new Speller(dict, MAX_DISTANCE).findReplacementCandidates(word);
          for (int i = 0; i < cand.size(); i++) { if (i > 0) b.append(','); b.append('[').append(q(cand.get(i).getWord())).append(',').append(cand.get(i).getDistance()).append(']'); }
          b.append("]");
        }
        b.append(",\"runon\":[");
        List<Speller.CandidateData> runon = new Speller(dict, MAX_DISTANCE).replaceRunOnWordCandidates(word);
        for (int i = 0; i < runon.size(); i++) { if (i > 0) b.append(','); b.append(q(runon.get(i).getWord())); }
        b.append("]");
      } catch (Throwable t) {
        b.append(",\"err\":").append(q(String.valueOf(t)));
      }
      if (withRule) {
        try {
          String body = "language=pl-PL&text=" + URLEncoder.encode(word, StandardCharsets.UTF_8);
          HttpRequest req = HttpRequest.newBuilder(URI.create("http://localhost:8010/v2/check"))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8)).build();
          HttpResponse<String> resp = http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
          if (resp.statusCode() != 200) {
            b.append(",\"ruleErr\":").append(q("HTTP " + resp.statusCode() + ": " + resp.body()));
          } else {
            com.fasterxml.jackson.databind.JsonNode root = json.readTree(resp.body());
            b.append(",\"rule\":[");
            boolean first = true;
            int other = 0;
            for (com.fasterxml.jackson.databind.JsonNode m : root.get("matches")) {
              if (!"MORFOLOGIK_RULE_PL_PL".equals(m.get("rule").get("id").asText())) { other++; continue; }
              if (!first) b.append(','); first = false;
              b.append("{\"o\":").append(m.get("offset").asInt()).append(",\"l\":").append(m.get("length").asInt()).append(",\"r\":[");
              boolean f2 = true;
              for (com.fasterxml.jackson.databind.JsonNode r : m.get("replacements")) {
                if (!f2) b.append(','); f2 = false;
                b.append(q(r.get("value").asText()));
              }
              b.append("]}");
            }
            b.append("],\"otherRules\":").append(other);
          }
        } catch (Throwable t) {
          b.append(",\"ruleErr\":").append(q(String.valueOf(t)));
        }
      }
      b.append('}');
      out.println(b);
    }
    out.flush();
  }
}
