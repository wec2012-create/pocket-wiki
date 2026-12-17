"""Turn Wikipedia markup into readable plain text."""
import re, html

MONTHS = ["", "January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]
SKIP_SECTIONS = {"references", "external links", "other websites", "further reading", "see also",
                 "related pages", "notes", "gallery", "sources", "bibliography", "citations",
                 "footnotes", "notes and references", "other pages", "more reading", "works cited"}
SKIP_FACTS = re.compile(r"(image|logo|map|caption|width|size|alt|file|flag|seal|coat|coord|lat|long|website|url|"
                        r"signature|footnote|ref|note|module|color|colour|align|style|embed|label|pushpin|"
                        r"title|_type|blank|demographics\d|free|iso|symbol|shield|anthem|audio|icon)", re.I)
RE_COMMENT = re.compile(r"<!--.*?-->", re.S)
RE_REF = re.compile(r"<ref\b[^>]*/\s*>|<ref\b[^>]*>.*?</ref\s*>", re.S | re.I)
RE_DROP = re.compile(r"<(gallery|timeline|imagemap|syntaxhighlight|source|score|graph|templatestyles|hiero|mapframe)\b[^>]*>.*?</\1\s*>", re.S | re.I)
RE_LINK = re.compile(r"\[\[([^\[\]]*)\]\]")
RE_TPL = re.compile(r"\{\{([^{}]*)\}\}")
RE_PARAM = re.compile(r"\{\{\{[^{}]*\}\}\}")
RE_EXT = re.compile(r"\[(?:https?:)?//[^\s\]]+\s*([^\]]*)\]")
RE_TAG = re.compile(r"</?[a-zA-Z][^<>]*>")
RE_BR = re.compile(r"<br\s*/?\s*>", re.I)
RE_HEAD = re.compile(r"^(={2,6})\s*(.*?)\s*\1\s*$")
RE_NS = re.compile(r"^\s*:?\s*(file|image|category|media|wikt|wiktionary|commons|s|[a-z]{2,3})\s*:", re.I)
RE_DISAMBIG = re.compile(r"\{\{\s*(disambig|disambiguation|dab|hndis|geodis|human name disambiguation|surname|given name)\s*[|}]", re.I)


def template(inner, facts):
    parts = inner.split("|")
    name = parts[0].strip().replace("_", " ").lower()
    pos, named = [], {}
    for p in parts[1:]:
        k, eq, v = p.partition("=")
        if eq and len(k) < 40:
            k, v = k.strip().lower(), v.strip()
            if k.isdigit():
                pos.append(v)
            else:
                named[k] = v
        else:
            pos.append(p.strip())
    if name.startswith(("infobox", "taxobox", "automatic taxobox", "speciesbox", "geobox", "chembox")) or name.endswith("infobox"):
        for k, v in named.items():
            v = re.sub(r"\s+", " ", RE_TAG.sub(" ", RE_BR.sub(", ", v))).strip(" ,*")
            if v and len(v) < 160 and not SKIP_FACTS.search(k) and len(facts) < 24:
                facts.append(k.replace("_", " ").strip().capitalize() + ": " + v)
        return ""
    if name in ("convert", "cvt"):
        if len(pos) >= 4 and pos[1] in ("-", "–", "to", "and", "by", "x", "or"):
            return f"{pos[0]} {pos[1]} {pos[2]} {pos[3]}"
        return " ".join(pos[:2])
    if name in ("birth date", "birth date and age", "death date", "death date and age", "start date", "end date",
                "start date and age", "film date", "dob", "bda", "birth-date", "death-date", "birth-date and age",
                "release date", "start-date", "end-date", "death-date and age"):
        n = [p for p in pos if p][:3]
        if len(n) == 3 and all(x.isdigit() for x in n) and 1 <= int(n[1]) <= 12:
            return f"{MONTHS[int(n[1])]} {int(n[2])}, {n[0]}"
        return n[0] if n else ""
    if name in ("nowrap", "nobr", "small", "big", "nbsp", "formatnum", "flag", "flagcountry", "center", "smaller", "larger",
                "abbr", "sup", "sub", "tooltip", "pl", "noitalic", "ill", "interlanguage link", "val", "sortname", "strong",
                "em", "color", "transl", "nihongo", "visible anchor", "country", "fb", "birth year and age", "mono", "math",
                "mvar", "angbr", "circa", "c.", "ca.", "death year and age", "currency", "us$", "usd", "inflation"):
        if name == "sortname":
            return " ".join(pos[:2])
        if name == "color":
            return pos[1] if len(pos) > 1 else ""
        pre = "c. " if name in ("circa", "c.", "ca.") else ""
        return pre + (pos[0] if pos else "")
    if name.startswith("formatnum:"):
        return inner.split(":", 1)[1]
    if name == "lang" or name.startswith("lang-") or name == "langx":
        return pos[-1] if pos else ""
    if name in ("ubl", "unbulleted list", "plainlist", "flatlist", "hlist", "plain list", "collapsible list", "marriage"):
        return ", ".join(re.sub(r"\s*\n\*\s*", ", ", "\n" + p).strip(" ,") for p in pos if p)
    if name in ("cite quote", "quote", "blockquote", "cquote", "quotation"):
        return (pos[0] if pos else named.get("text", "")) or ""
    if name in ("frac", "fraction", "sfrac"):
        return "/".join(pos)
    if name in ("snd", "spnd", "spaced ndash", "ndash", "–", "dash"):
        return " – "
    if name in ("=", "!", "'"):
        return {"!": " "}.get(name, name)
    return ""


def drop_tables(t):
    if "{|" not in t:
        return t
    out, depth = [], 0
    for line in t.split("\n"):
        s = line.lstrip(" :*")
        if s.startswith("{|"):
            depth += 1
        elif s.startswith("|}") and depth:
            depth -= 1
            rest = s[2:].strip()
            if not depth and rest:
                out.append(rest)
        elif not depth:
            out.append(line)
    return "\n".join(out)


def clean(t, links=None):
    """Returns plain text. `links`, if given, collects the titles linked to."""
    facts = []
    t = RE_COMMENT.sub("", t)
    t = RE_REF.sub("", t)
    t = RE_DROP.sub("", t)
    t = t.replace("&nbsp;", " ")

    def link(m):
        s = m.group(1)
        if RE_NS.match(s):
            return ""
        target, bar, label = s.partition("|")
        target = target.split("#")[0].strip()
        if links is not None and target:
            links.append(target)
        return (label if bar else s).strip() if (label or not bar) else target
    for _ in range(6):
        n = RE_LINK.sub(link, t)
        if n == t:
            break
        t = n
    t = re.sub(r"\[\[\s*Help:[^|\]]*\|(\[[^\]]*\])\]\]", r"\1", t, flags=re.I)
    t = re.sub(r"\[\[\s*(?:File|Image|Category):[^\n]*", "", t, flags=re.I)
    t = RE_PARAM.sub("", t)
    for _ in range(12):
        n = RE_TPL.sub(lambda m: template(m.group(1), facts), t)
        if n == t:
            break
        t = n
    t = RE_LINK.sub(link, t)
    t = drop_tables(t)
    t = RE_EXT.sub(r"\1", t)
    t = RE_BR.sub("\n", t)
    t = RE_TAG.sub("", t)
    t = html.unescape(t).replace(" ", " ")
    t = re.sub(r"'{2,5}", "", t)
    t = re.sub(r"__[A-Z]+__", "", t)
    t = re.sub(r"\(\s*[;,:]?\s*\)", "", t)
    t = re.sub(r"\(\s*[;,]\s*", "(", t)

    out, skip, pending = [], False, None
    for line in t.split("\n"):
        line = re.sub(r"[ \t]+", " ", line).strip()
        line = re.sub(r" +([,.;:])(?=\s|$)", r"\1", line)
        if not line:
            continue
        m = RE_HEAD.match(line)
        if m:
            h = m.group(2).strip("= ")
            skip = h.lower() in SKIP_SECTIONS
            pending = None if skip else ("#" * min(len(m.group(1)), 4) + " " + h)
            continue
        if skip or line[0] in "|!{}" or "}}" in line or "||" in line or line in ("*", "#", ":", ";"):
            continue
        b = re.match(r"^([*#:;]+)\s*(.*)$", line)
        if b:
            if not b.group(2):
                continue
            line = ("- " if b.group(1)[-1] in "*#" else "") + b.group(2)
        if pending:
            out.append(pending)
            pending = None
        out.append(line)
    if facts:
        out.append("## Quick facts")
        out += ["- " + re.sub(r"'{2,5}", "", html.unescape(f)).replace(" ,", ",") for f in facts]
    return "\n".join(out)
