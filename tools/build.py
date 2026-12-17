"""Build the offline data pack from a Wikipedia dump.
usage: build.py DUMP.xml.bz2 OUTDIR "Display name" [LIMIT]

Files written (each split into PART-sized pieces so downloads can resume):
 text.bin     zstd blocks of articles, each "title\\n body\\0"
 blocks.bin   u64 offset per block (+1 end marker)
 docs.bin     per article: u32 block, u32 index inside the block
 prior.bin    u8 per article: how widely linked it is
 terms.bin    front-coded dictionary blocks; terms.idx = JSON [first term, offset]
 postings.bin per term: gap varints, then one impact byte per posting
 titles.bin   sorted titles and redirects; titles.idx likewise
"""
import sys, os, re, bz2, json, time, hashlib, unicodedata, collections, math
import xml.etree.ElementTree as ET
from multiprocessing import Pool
import numpy as np, zstandard
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from clean import clean, RE_DISAMBIG

PART = 40 * 1024 * 1024
BLOCK = 160 * 1024
WORD = re.compile(r"[^\W_]+")
IMPACT_MAX = 6.0


def norm(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if unicodedata.category(c) != "Mn")


def stem(w):
    if len(w) > 3 and w[-1] == "s" and w[-2] not in "sui":
        return w[:-3] + "y" if w.endswith("ies") and len(w) > 4 else w[:-1]
    return w


def toks(s):
    return [stem(w) for w in WORD.findall(norm(s)) if len(w) <= 24]


def pages(path, limit):
    n = 0
    with bz2.open(path, "rb") as f:
        it = ET.iterparse(f, events=("start", "end"))
        _, root = next(it)
        for ev, el in it:
            if ev != "end" or not el.tag.endswith("}page"):
                continue
            ns = el.tag[:-4]
            if el.findtext(ns + "ns") == "0":
                r = el.find(ns + "redirect")
                yield (el.findtext(ns + "title"), r.get("title") if r is not None else None,
                       "" if r is not None else (el.findtext(f"{ns}revision/{ns}text") or ""))
                n += 1
                if limit and n >= limit:
                    return
            root.clear()


def work(p):
    title, redir, raw = p
    if redir is not None:
        return title, redir, None, None, None
    if RE_DISAMBIG.search(raw) or title.endswith("(disambiguation)"):
        return title, None, None, None, None
    links = []
    text = clean(raw, links)
    if len(text) < 40:
        return title, None, None, None, None
    body = toks(text)
    intro = set(toks(text[:350]))
    return title, None, text, list(set(links)), (collections.Counter(body), len(body), intro)


def varint(a):
    """Vectorised LEB128 of a non-negative int array."""
    a = a.astype(np.uint64)
    n = np.ones(len(a), np.int64)
    for s in (7, 14, 21, 28):
        n += a >= (1 << s)
    out = np.zeros(int(n.sum()), np.uint8)
    start = np.concatenate(([0], np.cumsum(n)[:-1]))
    for i in range(5):
        m = n > i
        out[start[m] + i] = ((a[m] >> np.uint64(7 * i)) & np.uint64(127)).astype(np.uint8) | ((n[m] > i + 1) * 128).astype(np.uint8)
    return out


def vi(n):
    b = bytearray()
    while n > 127:
        b.append(n & 127 | 128); n >>= 7
    b.append(n)
    return bytes(b)


def coded(entries, per, bin_path):
    """entries: sorted [(key, payload bytes)]. Returns the sparse index."""
    idx, off = [], 0
    with open(bin_path, "wb") as f:
        for i in range(0, len(entries), per):
            buf, prev = bytearray(), b""
            for k, pay in entries[i:i + per]:
                kb = k.encode()
                c = 0
                while c < min(len(kb), len(prev), 255) and kb[c] == prev[c]:
                    c += 1
                buf += vi(c) + vi(len(kb) - c) + kb[c:] + pay
                prev = kb
            idx.append([entries[i][0], off])
            f.write(buf); off += len(buf)
    return idx


def main():
    dump, out, name = sys.argv[1:4]
    limit = int(sys.argv[4]) if len(sys.argv) > 4 else 0
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    P = lambda n: os.path.join(out, n)
    t0 = time.time()
    titles, redirects, linkc = [], [], collections.Counter()
    vocab, T, D, F, dl, intro_f = {}, [], [], [], [], []
    cctx = zstandard.ZstdCompressor(level=19)
    blocks, docs, buf, bufn, off, inblk = [0], [], [], 0, 0, 0
    tf = open(P("text.bin"), "wb")

    def flush():
        nonlocal buf, bufn, off, inblk
        if buf:
            c = cctx.compress("\0".join(buf).encode())
            tf.write(c); off += len(c); blocks.append(off)
            buf, bufn, inblk = [], 0, 0

    with Pool(max(2, os.cpu_count() - 2)) as pool:
        for title, redir, text, links, idx in pool.imap(work, pages(dump, limit), 64):
            if redir is not None:
                redirects.append((title, redir)); continue
            if text is None:
                continue
            d = len(titles)
            titles.append(title)
            linkc.update(links)
            docs.append((len(blocks) - 1, inblk))
            s = title + "\n" + text.replace("\0", "")
            buf.append(s); bufn += len(s); inblk += 1
            if bufn >= BLOCK:
                flush()
            cnt, n, intro = idx
            dl.append(n)
            ids = np.fromiter((vocab.setdefault(w, len(vocab)) for w in cnt), np.uint32, len(cnt))
            T.append(ids); D.append(np.full(len(cnt), d, np.uint32))
            F.append(np.fromiter(cnt.values(), np.float32, len(cnt)))
            intro_f.append(np.fromiter((w in intro for w in cnt), np.bool_, len(cnt)))
            if d % 50000 == 0:
                print(d, title, round(time.time() - t0), "s", flush=True)
    flush(); tf.close()
    N = len(titles)
    byt = {t: i for i, t in enumerate(titles)}
    low = {}
    for t, i in byt.items():
        low.setdefault(t[:1].upper() + t[1:], i)
    redir = {a: b for a, b in redirects}
    get = lambda t: low.get(t[:1].upper() + t[1:])
    alias = [(a, get(b)) for a, b in redirects]
    alias = [(a, d) for a, d in alias if d is not None]
    inb = np.zeros(N)
    for t, c in linkc.items():
        t = t[:1].upper() + t[1:].replace("_", " ")
        d = get(t)
        if d is None and t in redir:
            d = get(redir[t])
        if d is not None:
            inb[d] += c
    prior = np.clip(np.log2(1 + inb) * 18, 0, 255).astype(np.uint8)
    print(N, "articles", len(alias), "redirects", len(vocab), "raw terms", flush=True)

    T, D, F, I = map(np.concatenate, (T, D, F, intro_f))
    dl = np.array(dl, np.float32)
    k1, b = 1.2, 0.6
    imp = F * (k1 + 1) / (F + k1 * (1 - b + b * dl[D] / dl.mean())) + I * 0.5
    del F, I
    # title and redirect words become strong extra postings
    tt, td, ti = [], [], []
    for d, t in enumerate(titles):
        w = set(toks(re.sub(r"\s*\(.*\)$", "", t)))
        for x in set(toks(t)):
            tt.append(vocab.setdefault(x, len(vocab))); td.append(d)
            ti.append(3.0 / math.sqrt(max(len(w), 1)) if x in w else 0.8)
    for a, d in alias:
        w = set(toks(a))
        for x in w:
            tt.append(vocab.setdefault(x, len(vocab))); td.append(d); ti.append(1.6 / math.sqrt(len(w)))
    ntitle = len(tt)
    T = np.concatenate((T, np.array(tt, np.uint32))); D = np.concatenate((D, np.array(td, np.uint32)))
    isT = np.zeros(len(T), np.bool_); isT[-ntitle:] = True
    imp = np.concatenate((imp, np.array(ti, np.float32)))
    key = (T.astype(np.uint64) << np.uint64(32)) | D
    # body impact + best title/redirect impact for each (term, doc)
    o = np.lexsort((imp, isT, key)); key, imp, isT = key[o], imp[o], isT[o]
    last = np.ones(len(key), np.bool_)
    last[:-1] = (key[1:] != key[:-1]) | (isT[1:] != isT[:-1])
    key, imp = key[last], imp[last]
    first = np.ones(len(key), np.bool_); first[1:] = key[1:] != key[:-1]
    starts = np.flatnonzero(first)
    imp = np.add.reduceat(imp, starts); key = key[starts]
    q = np.clip(imp / IMPACT_MAX * 255, 1, 255).astype(np.uint8)
    T = (key >> np.uint64(32)).astype(np.int64); D = (key & np.uint64(0xffffffff)).astype(np.int64)
    df = np.bincount(T, minlength=len(vocab)); st = np.concatenate(([0], np.cumsum(df)))
    titleterms = set(tt)
    entries, poff = [], 0
    with open(P("postings.bin"), "wb") as f:
        for w in sorted(vocab, key=lambda s: s.encode()):
            i = vocab[w]
            if df[i] == 0 or (df[i] < 2 and i not in titleterms) or len(w) > 24:
                continue
            a, z = st[i], st[i + 1]
            g = varint(np.diff(D[a:z], prepend=0))
            f.write(g.tobytes()); f.write(q[a:z].tobytes())
            entries.append((w, vi(int(df[i])) + vi(poff) + vi(len(g))))
            poff += len(g) + int(df[i])
    tidx = coded(entries, 64, P("terms.bin"))
    # titles: key = normalised title, payload = doc, kind, display text when it is a redirect
    L = []
    for d, t in enumerate(titles):
        L.append((" ".join(WORD.findall(norm(t))) or t.lower(), vi(d) + b"\0"))
    for a, d in alias:
        ab = a.encode()
        L.append((" ".join(WORD.findall(norm(a))) or a.lower(), vi(d) + vi(len(ab)) + ab))
    L.sort(key=lambda e: (e[0].encode(), e[1][-1:] != b"\0"))
    yidx = coded(L, 64, P("titles.bin"))
    json.dump(tidx, open(P("terms.idx"), "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
    json.dump(yidx, open(P("titles.idx"), "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
    np.array(blocks, np.uint64).tofile(P("blocks.bin"))
    np.array(docs, np.uint32).tofile(P("docs.bin"))
    prior.tofile(P("prior.bin"))

    files, total = [], 0
    for n in ("text.bin", "postings.bin", "terms.bin", "titles.bin", "terms.idx", "titles.idx", "blocks.bin", "docs.bin", "prior.bin"):
        parts, size = [], os.path.getsize(P(n))
        with open(P(n), "rb") as f:
            i = 0
            while chunk := f.read(PART):
                pn = f"{n}.{i:03d}"
                open(P(pn), "wb").write(chunk)
                parts.append({"n": pn, "s": len(chunk), "h": hashlib.sha256(chunk).hexdigest()}); i += 1
        os.remove(P(n)); total += size
        files.append({"name": n, "size": size, "parts": parts})
        print(f"{n:14}{size / 1e6:9.1f} MB")
    ver = hashlib.sha256("".join(p["h"] for f in files for p in f["parts"]).encode()).hexdigest()[:12]
    json.dump({"format": 1, "name": name, "version": ver, "articles": N, "bytes": total, "part": PART,
               "impactMax": IMPACT_MAX, "built": time.strftime("%Y-%m-%d"), "files": files},
              open(P("manifest.json"), "w"), indent=1)
    print("total", round(total / 1e6, 1), "MB in", round(time.time() - t0), "s")


if __name__ == "__main__":
    main()
