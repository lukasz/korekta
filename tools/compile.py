#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
# Zmieniono w projekcie Splot: przeniesione z Javy do TypeScriptu (kompilator: do Pythona) i dostosowane, 2026-11-30 – 2026-12-03; źródła i licencje: nagłówek poniżej i NOTICE.md.
"""Kompiluje grammar.xml i disambiguation.xml LanguageToola (6.8, polski) do JSON dla silnika.

Odwzorowuje semantykę ładowania reguł z XMLRuleHandler / PatternRuleHandler /
DisambiguationRuleHandler (data/ref/*.java). Konstrukcja, której kompilator nie obsługuje,
NIE jest po cichu pomijana: reguła dostaje pole "unsupported" z powodem i liczy się jako
nieprzechodząca w teście zgodności.

Użycie: python3 tools/compile.py data/pl68 build

Zmiana 2026-12-02 (komunikaty i podpowiedzi): reguły dostają też krótki komunikat (<short>, pole "short") i flagi
suppress_misspelled (pole "messageSuppress" oraz "sm" przy sugestii) — semantyka jak w PatternRuleHandler.

Zmiana 2026-12-03 (frazy): <phrases> i <phraseref> we wzorcach reguł — fraza rozwijana w miejscu użycia, każda
alternatywa (<includephrases>) to osobny wariant reguły; odwołania <match no> w tokenach frazy przesuwane jak
w XMLRuleHandler.processElement (preparePhrase, finalizePhrase, endElement RULE w PatternRuleHandler).
"""
import copy
import json
import re
import sys
import xml.etree.ElementTree as ET

YES = "yes"
JAVA_WS = "".join(chr(i) for i in range(0x21))  # String.trim(): znaki <= U+0020


def jtrim(s):
    return (s or "").strip(JAVA_WS)


class Unsupported(Exception):
    pass


def has_posix(s):
    return "\\p{Lu}" in s or "\\p{Ll}" in s


TOKEN_ATTRS = {"negate", "inflected", "skip", "min", "max", "postag", "postag_regexp", "negate_pos",
               "regexp", "spacebefore", "case_sensitive", "chunk", "chunk_re"}
EXC_ATTRS = {"negate", "scope", "inflected", "postag", "postag_regexp", "negate_pos", "regexp",
             "spacebefore", "case_sensitive"}
MATCH_ATTRS = {"no", "postag", "postag_regexp", "postag_replace", "regexp_match", "regexp_replace",
               "case_conversion", "include_skipped", "setpos"}


def parse_match(el):
    for a in el.attrib:
        if a not in MATCH_ATTRS:
            raise Unsupported(f"match@{a}")
    m = {k: el.get(k) for k in sorted(MATCH_ATTRS) if el.get(k) is not None}  # sorted: stała kolejność kluczy w JSON
    if el.text and el.text.strip():
        m["text"] = el.text.strip()
    return m


def parse_token(el, pattern_cs):
    for a in el.attrib:
        if a not in TOKEN_ATTRS:
            raise Unsupported(f"token@{a}")
    parts = [el.text or ""]
    exc_els = []
    ref = None
    for ch in el:
        if ch.tag == "exception":
            exc_els.append(ch)
        elif ch.tag == "match":
            ref = parse_match(ch)
            if "no" not in ref:
                raise Unsupported("token/match bez no")
            parts.append("\\" + ref["no"])
        else:
            raise Unsupported(f"token/{ch.tag}")
        parts.append(ch.tail or "")
    text = jtrim("".join(parts))
    level_set = "case_sensitive" in el.attrib
    level = el.get("case_sensitive") == YES
    if not exc_els:
        cs0 = level if level_set else pattern_cs
        cs = level if level_set else (pattern_cs or has_posix(text))
    else:
        cs0 = level if level_set else pattern_cs
        cs = cs0 or has_posix(text)
    tok = {
        "text": text,
        "regexp": el.get("regexp") == YES,
        "inflected": el.get("inflected") == YES,
        "negate": el.get("negate") == YES,
        "cs": cs,
    }
    if "postag" in el.attrib:
        tok["pos"] = el.get("postag")
        tok["posRegexp"] = el.get("postag_regexp") == YES
        tok["posNegate"] = el.get("negate_pos") == YES
    if "skip" in el.attrib:
        tok["skip"] = int(el.get("skip"))
    if "min" in el.attrib:
        tok["min"] = int(el.get("min"))
    if "max" in el.attrib:
        tok["max"] = int(el.get("max"))
    if "spacebefore" in el.attrib and el.get("spacebefore") != "ignore":
        tok["spaceBefore"] = el.get("spacebefore") == YES
    if "chunk" in el.attrib or "chunk_re" in el.attrib:
        tok["chunk"] = True  # polski nie ma chunkera: warunek nigdy nie jest spełniony (chyba że z negacją)
    if ref is not None:
        tok["ref"] = ref
    excs = []
    for ex in exc_els:
        for a in ex.attrib:
            if a not in EXC_ATTRS:
                raise Unsupported(f"exception@{a}")
        if len(ex):
            raise Unsupported("exception z elementami potomnymi")
        etext = jtrim(ex.text or "")
        has_pos = "postag" in ex.attrib
        if not etext and not has_pos:
            continue
        ecs = (ex.get("case_sensitive") == YES) if "case_sensitive" in ex.attrib else None
        if has_posix(ex.text or ""):
            ecs = True
        e = {
            "text": etext,
            "regexp": ex.get("regexp") == YES,
            "inflected": ex.get("inflected") == YES,
            "negate": ex.get("negate") == YES,
            "cs": cs0 if ecs is None else ecs,
            "scope": ex.get("scope") if ex.get("scope") in ("next", "previous") else "current",
        }
        if has_pos:
            e["pos"] = ex.get("postag")
            e["posRegexp"] = ex.get("postag_regexp") == YES
            e["posNegate"] = ex.get("negate_pos") == YES
        excs.append(e)
        if "spacebefore" in ex.attrib and ex.get("spacebefore") != "ignore":
            # setExceptionSpaceBefore(): trafia na ostatni wyjątek "previous", jeśli taki jest, inaczej na ostatni pozostały
            prevs = [x for x in excs if x["scope"] == "previous"]
            others = [x for x in excs if x["scope"] != "previous"]
            target = prevs[-1] if prevs else (others[-1] if others else None)
            if target is not None:
                target["spaceBefore"] = ex.get("spacebefore") == YES
    if excs:
        tok["exceptions"] = excs
    return tok


class PatternState:
    def __init__(self, cs, phrase_ids=frozenset()):
        self.cs = cs
        self.phrase_ids = phrase_ids  # id() elementów <token> wstawionych z frazy (expand_phraseref)
        self.tokens = []
        self.count = 0          # tokenCounter / tokenCountForMarker (liczone po tokenach XML)
        self.in_marker = False
        self.marker_start = -1
        self.marker_end = -1
        self.uni = None
        self.neutral = False

    def add(self, tok):
        if self.in_marker:
            tok["marker"] = True
        if self.uni is not None:
            tok["unify"] = self.uni
        if self.neutral:
            tok["uniNeutral"] = True
        self.tokens.append(tok)
        self.count += 1


def walk_pattern(el, st):
    for ch in el:
        t = ch.tag
        if t == "token":
            tok = parse_token(ch, st.cs)
            if id(ch) in st.phrase_ids:
                tok["_phrase"] = True
            st.add(tok)
        elif t in ("and", "or"):
            members = []
            wrapped = False  # <and><marker>…</marker></and>: cała grupa leży w znaczniku
            for c in ch:
                if c.tag == "marker":
                    wrapped = True
                    for c2 in c:
                        if c2.tag != "token":
                            raise Unsupported(f"{t}/marker/{c2.tag}")
                        members.append(parse_token(c2, st.cs))
                elif c.tag != "token":
                    raise Unsupported(f"{t}/{c.tag}")
                else:
                    members.append(parse_token(c, st.cs))
            if not members:
                raise Unsupported(f"pusty <{t}>")
            base = members[0]
            if t == "and":
                for m in members[1:]:
                    if "min" in m or "max" in m:
                        raise Unsupported("min/max na dalszym tokenie grupy and")
            base[t] = members[1:]
            if wrapped:
                if st.in_marker:
                    raise Unsupported("zagnieżdżony marker")
                st.in_marker = True
                st.marker_start = st.count
                st.add(base)
                st.marker_end = st.count
                st.in_marker = False
            else:
                st.add(base)
        elif t == "marker":
            if st.in_marker:
                raise Unsupported("zagnieżdżony marker")
            st.in_marker = True
            st.marker_start = st.count
            walk_pattern(ch, st)
            st.marker_end = st.count
            st.in_marker = False
        elif t == "unify":
            feats = {}
            for f in ch.findall("feature"):
                feats[f.get("id")] = [ty.get("id") for ty in f.findall("type")]
            st.uni = feats
            before = len(st.tokens)
            walk_pattern(ch, st)
            st.uni = None
            if len(st.tokens) == before:
                raise Unsupported("unify bez tokenów")
            st.tokens[-1]["uniLast"] = True
            if ch.get("negate") == YES:
                st.tokens[-1]["uniNegated"] = True
        elif t == "feature":
            pass
        elif t == "unify-ignore":
            st.neutral = True
            walk_pattern(ch, st)
            st.neutral = False
        elif t == "example":
            pass  # przykłady wewnątrz <antipattern> — nie należą do wzorca
        elif t == "phraseref":
            raise Unsupported("phraseref")
        else:
            raise Unsupported(f"pattern/{t}")


def shift_phrase_refs(tokens):
    """XMLRuleHandler.processElement: token z frazy, który ma <match no=N> i nie stoi na początku wzorca, dostaje
    N + pozycja − 1 (także w tekście „\\N”). Wzór LT — przenoszony 1:1, łącznie z tym, że dla tokenu nie będącego
    drugim we frazie daje inne przesunięcie niż „początek frazy”."""
    for counter, tok in enumerate(tokens):
        if tok.pop("_phrase", False) and counter > 0 and "ref" in tok:
            old = int(tok["ref"]["no"])
            new = old + counter - 1
            tok["ref"] = dict(tok["ref"], no=str(new))
            tok["text"] = tok["text"].replace("\\" + str(old), "\\" + str(new))


def parse_pattern(el, phrase_ids=frozenset()):
    for a in el.attrib:
        if a not in ("case_sensitive", "raw_pos"):
            raise Unsupported(f"pattern@{a}")
    st = PatternState(el.get("case_sensitive") == YES, phrase_ids)
    walk_pattern(el, st)
    shift_phrase_refs(st.tokens)
    out = {"tokens": st.tokens}
    if st.marker_start != -1:
        out["markerStart"] = st.marker_start
        out["markerEndCorr"] = st.marker_end - st.count
    if el.get("raw_pos") == YES:
        out["rawPos"] = True
    return out


def parse_antipattern(el):
    for a in el.attrib:
        if a not in ("case_sensitive",):
            raise Unsupported(f"antipattern@{a}")
    st = PatternState(el.get("case_sensitive") == YES)
    walk_pattern(el, st)
    out = {"tokens": st.tokens}
    if st.marker_start != -1:
        out["markerStart"] = st.marker_start
        out["markerEndCorr"] = st.marker_end - st.count
    return out


def template(el, msg_suppress=False):
    """Treść <message>/<suggestion> jako lista części: napis | {"m": match} | {"s": [części sugestii]}.

    Sugestia dostaje "sm": true, gdy jej dopasowania mają być sprawdzane tagerem (suppress_misspelled na samej
    sugestii albo na komunikacie, w którym leży — PatternRuleHandler: isSuggestionSuppressMisspelled || isRuleSuppressMisspelled).
    """
    parts = []

    def push(s):
        if s:
            parts.append(s)

    push(el.text)
    for ch in el:
        if ch.tag == "suggestion":
            sug = {"s": template(ch)}
            if ch.get("suppress_misspelled") == YES or msg_suppress:
                sug["sm"] = True
            parts.append(sug)
        elif ch.tag == "match":
            parts.append({"m": parse_match(ch)})
        else:
            push("".join(ch.itertext()))  # inne znaczniki (np. <i>) — sam tekst
        push(ch.tail)
    return parts


def example(el):
    raw = el.text or ""
    for ch in el:
        if ch.tag == "marker":
            raw += "<marker>" + "".join(ch.itertext()) + "</marker>"
        else:
            raw += "".join(ch.itertext())
        raw += ch.tail or ""
    raw = re.sub(r"[\n\t]+", "", raw)
    typ = el.get("type")
    out = {}
    if typ == "triggers_error":
        out["type"] = "triggers_error"
        out["text"] = re.sub(r"<([^<].*?)>", "", raw)
    elif typ == "incorrect" or el.get("correction") is not None:
        out["type"] = "incorrect"
        ms = raw.find("<marker>")
        me = raw.find("</marker>")
        if ms == -1 or me == -1:
            out["noMarker"] = True
            out["text"] = raw
        else:
            out["from"] = ms
            out["to"] = me - len("<marker>")
            out["text"] = raw.replace("<marker>", "").replace("</marker>", "")
        if el.get("correction") is not None:
            out["corrections"] = el.get("correction").split("|")
    else:
        out["type"] = "correct"
        out["text"] = re.sub(r"<([^<].*?)>", "", raw)
    for k in ("inputform", "outputform", "reason"):
        if el.get(k) is not None:
            out[k] = el.get(k)
    if typ in ("ambiguous", "untouched"):
        out["type"] = typ
    return out


def unification_defs(root):
    feats = {}
    for u in root.findall("unification"):
        f = feats.setdefault(u.get("feature"), {})
        for eq in u.findall("equivalence"):
            tok = eq.find("token")
            f[eq.get("type")] = parse_token(tok, False)
    return feats


def expand_or(tokens):
    """createRules(): token z grupą <or> rozwija regułę na warianty (alternatywy, na końcu token bazowy)."""
    variants = [[]]
    for tok in tokens:
        if tok.get("or"):
            alts = tok["or"] + [tok]
            variants = [v + [a] for a in alts for v in variants] if False else [v + [a] for v in variants for a in alts]
        else:
            variants = [v + [tok] for v in variants]
    return variants


def phrase_defs(root):
    """<phrases>: id → alternatywy, każda to lista elementów <token> (XMLRuleHandler.preparePhrase/finalizePhrase).
    <includephrases> dokłada alternatywy wskazanych (wcześniej zdefiniowanych) fraz; tokeny frazy doklejane są do
    każdej z nich. Odwołanie do nieznanej frazy LT pomija bez błędu — tu tak samo."""
    out = {}
    phr = root.find("phrases")
    if phr is None:
        return out
    for p in phr.findall("phrase"):
        alts, toks = [], []
        for ch in p:
            if ch.tag == "includephrases":
                for ref in ch:
                    if ref.tag != "phraseref":
                        raise ValueError(f"includephrases/{ref.tag} we frazie {p.get('id')}")
                    alts.extend(out.get(ref.get("idref"), []))
            elif ch.tag == "token":
                toks.append(ch)
            else:
                raise ValueError(f"phrase/{ch.tag} we frazie {p.get('id')}")
        out[p.get("id")] = [a + toks for a in alts] if alts else [toks]
    return out


def expand_phraseref(pat, phrases):
    """Wzorzec z <phraseref> → po jednej kopii wzorca na każdą alternatywę frazy, z tokenami frazy w miejscu
    odwołania (wewnątrz <marker>, jeśli odwołanie tam stało — PatternToken.setInsideMarker w preparePhrase).

    Zwraca listę (element wzorca, id() tokenów z frazy). Obsługiwane jest to, co LT robi przewidywalnie: jedno
    odwołanie we wzorcu. Znacznik liczy w LT frazę jako jeden element (tokenCountForMarker++), więc fraza
    wielotokenowa we wzorcu ze znacznikiem dałaby inne granice podkreślenia — taki przypadek nie jest kompilowany."""
    refs = list(pat.iter("phraseref"))
    if not refs:
        return [(pat, frozenset())]
    if len(refs) > 1:
        raise Unsupported("kilka phraseref we wzorcu")
    idref = refs[0].get("idref")
    alts = phrases.get(idref)
    if not alts:
        raise Unsupported(f"phraseref do nieznanej frazy {idref}")
    if any(len(a) != 1 for a in alts) and pat.find(".//marker") is not None:
        raise Unsupported("phraseref wielotokenowy we wzorcu ze znacznikiem")
    out = []
    for alt in alts:
        pc = copy.deepcopy(pat)
        parent = next(e for e in pc.iter() if any(c.tag == "phraseref" for c in e))
        i = next(k for k, c in enumerate(parent) if c.tag == "phraseref")
        parent.remove(parent[i])
        new = [copy.deepcopy(t) for t in alt]
        for j, t in enumerate(new):
            t.tail = None
            parent.insert(i + j, t)
        out.append((pc, frozenset(id(t) for t in new)))
    return out


PHRASES = {}


def compile_grammar(path):
    root = ET.parse(path).getroot()
    PHRASES.clear()
    PHRASES.update(phrase_defs(root))
    out = {"unification": unification_defs(root), "rules": [], "categories": []}
    stats = {"rules": 0, "groups": 0, "unsupported": {}}
    for cat in root.findall("category"):
        cat_off = cat.get("default") == "off"
        out["categories"].append({"id": cat.get("id"), "name": cat.get("name"), "off": cat_off, "type": cat.get("type")})
        for node in cat:
            if node.tag == "rulegroup":
                stats["groups"] += 1
                group_anti = node.findall("antipattern")
                g_off = node.get("default") in ("off", "temp_off")
                for i, r in enumerate(node.findall("rule")):
                    emit_rule(out, stats, r, r.get("id") or node.get("id"), str(i + 1), node.get("name"), cat, g_off or cat_off, group_anti, node)
            elif node.tag == "rule":
                emit_rule(out, stats, node, node.get("id"), "1", node.get("name"), cat, cat_off, [])
    return out, stats


def emit_rule(out, stats, r, rid, sub, name, cat, parent_off, group_anti, group=None):
    stats["rules"] += 1
    rule = {
        "id": rid, "sub": sub, "name": r.get("name") or name, "cat": cat.get("id"),
        "off": parent_off or r.get("default") in ("off", "temp_off"),
        "picky": any("picky" in (x.get("tags") or "").split() for x in (r, cat) + ((group,) if group is not None else ())),
        "examples": [example(e) for e in r.findall("example")],
    }
    try:
        for ch in r:
            if ch.tag not in ("pattern", "antipattern", "message", "suggestion", "example", "short", "url", "filter", "regexp"):
                raise Unsupported(f"rule/{ch.tag}")
        if r.find("regexp") is not None:
            raise Unsupported("reguła <regexp>")
        pat = r.find("pattern")
        if pat is None:
            raise Unsupported("brak <pattern>")
        # Każda alternatywa frazy to osobna reguła o tym samym id i sub (endElement RULE → createRules dla każdej).
        parsed = [parse_pattern(pc, ids) for pc, ids in expand_phraseref(pat, PHRASES)]
        p = parsed[0]
        rule.update(p)
        rule["anti"] = [parse_antipattern(a) for a in group_anti + r.findall("antipattern")]
        msg = r.find("message")
        kids = list(r)
        msg_supp = msg is not None and msg.get("suppress_misspelled") == YES
        rule["message"] = template(msg, msg_supp) if msg is not None else []
        if msg_supp:
            rule["messageSuppress"] = True
        outs = []
        for s in r.findall("suggestion"):
            t = {"s": template(s)}
            # flaga komunikatu działa na sugestie poza nim tylko wtedy, gdy <message> stoi wcześniej (stan parsera SAX)
            if s.get("suppress_misspelled") == YES or (msg_supp and kids.index(msg) < kids.index(s)):
                t["sm"] = True
            outs.append(t)
        rule["suggestionsOut"] = [t["s"] for t in outs]
        if any(t.get("sm") for t in outs):
            rule["suggestionsOutSm"] = [bool(t.get("sm")) for t in outs]
        # <short>: najpierw reguły, potem grupy (createRules); tekst bez przycinania, jak z characters()
        short = r.find("short")
        short_text = "".join(short.itertext()) if short is not None else ""
        if not short_text and group is not None:
            gshort = group.find("short")
            if gshort is not None and list(group).index(gshort) < list(group).index(r):
                short_text = "".join(gshort.itertext())
        if short_text:
            rule["short"] = short_text
        f = r.find("filter")
        if f is not None:
            rule["filter"] = {"class": f.get("class"), "args": f.get("args")}
        variants = [v for q in parsed for v in expand_or(q["tokens"])]
        if len(variants) > 1:
            rule["variants"] = variants
    except Unsupported as e:
        rule["unsupported"] = str(e)
        stats["unsupported"][str(e)] = stats["unsupported"].get(str(e), 0) + 1
    out["rules"].append(rule)


def compile_disambiguation(path):
    root = ET.parse(path).getroot()
    out = {"unification": unification_defs(root), "rules": []}
    stats = {"rules": 0, "unsupported": {}}

    def emit(r, rid, sub, name, group_anti):
        stats["rules"] += 1
        rule = {"id": rid, "sub": sub, "name": r.get("name") or name,
                "examples": [example(e) for e in r.findall("example")]}
        try:
            for ch in r:
                if ch.tag not in ("pattern", "antipattern", "disambig", "example", "filter"):
                    raise Unsupported(f"rule/{ch.tag}")
            p = parse_pattern(r.find("pattern"))
            rule.update(p)
            rule["anti"] = [parse_antipattern(a) for a in group_anti + r.findall("antipattern")]
            d = r.find("disambig")
            for a in d.attrib:
                if a not in ("action", "postag"):
                    raise Unsupported(f"disambig@{a}")
            rule["action"] = (d.get("action") or "replace").lower()
            if d.get("postag") is not None:
                rule["postag"] = d.get("postag")
            wds = []
            for ch in d:
                if ch.tag == "wd":
                    for a in ch.attrib:
                        if a not in ("lemma", "pos"):
                            raise Unsupported(f"wd@{a}")
                    wds.append({"token": (ch.text or ""), "lemma": ch.get("lemma"), "pos": ch.get("pos")})
                elif ch.tag == "match":
                    rule["match"] = parse_match(ch)
                else:
                    raise Unsupported(f"disambig/{ch.tag}")
            if wds:
                rule["wd"] = wds
            f = r.find("filter")
            if f is not None:
                rule["filter"] = {"class": f.get("class"), "args": f.get("args")}
            variants = expand_or(rule["tokens"])
            if len(variants) > 1:
                raise Unsupported("<or> w regule ujednoznaczniania")
        except Unsupported as e:
            rule["unsupported"] = str(e)
            stats["unsupported"][str(e)] = stats["unsupported"].get(str(e), 0) + 1
        out["rules"].append(rule)

    for node in root:
        if node.tag == "rulegroup":
            group_anti = node.findall("antipattern")
            for i, r in enumerate(node.findall("rule")):
                emit(r, r.get("id") or node.get("id"), str(i + 1), node.get("name"), group_anti)
        elif node.tag == "rule":
            emit(node, node.get("id"), "1", node.get("name"), [])
    return out, stats


def main():
    src, dst = sys.argv[1], sys.argv[2]
    g, gs = compile_grammar(f"{src}/rules/grammar.xml")
    json.dump(g, open(f"{dst}/grammar.json", "w"), ensure_ascii=False)
    d, ds = compile_disambiguation(f"{src}/resource/disambiguation.xml")
    json.dump(d, open(f"{dst}/disambiguation.json", "w"), ensure_ascii=False)
    ex = sum(len(r["examples"]) for r in g["rules"])
    inc = sum(1 for r in g["rules"] for e in r["examples"] if e["type"] == "incorrect")
    corr = sum(1 for r in g["rules"] for e in r["examples"] if e.get("corrections"))
    print(f"grammar: {gs['rules']} reguł, {gs['groups']} grup, {ex} przykładów ({inc} błędnych, {corr} z poprawką), "
          f"domyślnie wyłączonych: {sum(1 for r in g['rules'] if r['off'])}")
    print("  nieobsługiwane:", json.dumps(gs["unsupported"], ensure_ascii=False))
    print(f"disambiguation: {ds['rules']} reguł; nieobsługiwane:", json.dumps(ds["unsupported"], ensure_ascii=False))


if __name__ == "__main__":
    main()
