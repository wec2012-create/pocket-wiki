// Downloads, storage, search and reading. Runs off the main thread.
import { decompress } from "./vendor/fzstd.mjs";
import { MODELS } from "./models.js";
const CHUNK = 8 * 1024 * 1024;
let aborter = null;
const root = () => navigator.storage.getDirectory();
async function dir(path, create) {
  let d = await root();
  for (const p of path.split("/")) d = await d.getDirectoryHandle(p, { create });
  return d;
}
async function sizeOf(d, name) { try { return (await (await d.getFileHandle(name)).getFile()).size; } catch { return -1; } }
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Fetches url into a file, continuing from whatever is already there.
async function pull(url, d, name, total, onBytes) {
  const fh = await d.getFileHandle(name, { create: true });
  const ah = await fh.createSyncAccessHandle();
  try {
    let at = ah.getSize();
    if (at > total) { ah.truncate(0); at = 0; }
    onBytes(at);
    let fails = 0;
    while (at < total) {
      try {
        const end = Math.min(at + CHUNK, total) - 1;
        const r = await fetch(url, { headers: { Range: `bytes=${at}-${end}` }, signal: aborter.signal, cache: "no-store" });
        if (!r.ok) throw new Error("The server answered " + r.status);
        let buf = new Uint8Array(await r.arrayBuffer());
        if (r.status === 200 && total > buf.length) throw new Error("Incomplete download");
        if (r.status === 200) buf = buf.subarray(at, end + 1);
        if (buf.length !== end - at + 1) throw new Error("Incomplete download");
        ah.write(buf, { at }); ah.flush();
        at += buf.length; onBytes(buf.length); fails = 0;
      } catch (e) {
        if (aborter.signal.aborted || e.name === "QuotaExceededError" || ++fails > 5) throw e;
        await sleep(800 * 2 ** fails);
      }
    }
  } finally { ah.close(); }
}

async function remoteSizes(m) {
  const r = await fetch(`https://huggingface.co/api/models/${m.id}/revision/${m.rev}?blobs=true`, { signal: aborter.signal });
  if (!r.ok) throw new Error("Couldn't reach the AI model host (" + r.status + ")");
  const all = Object.fromEntries((await r.json()).siblings.map(s => [s.rfilename, s.size]));
  return m.files.filter(f => f in all).map(f => ({ name: f, size: all[f] }));
}

const ops = {
  async status() {
    const out = { models: {}, wiki: null };
    for (const k in MODELS) {
      try { const d = await dir("model-" + k); out.models[k] = (await sizeOf(d, "done.json")) > 0; } catch { out.models[k] = false; }
    }
    try { out.wiki = await openWiki() ? { name: man.name, articles: man.articles, bytes: man.bytes, built: man.built, version: man.version } : null; } catch {}
    const e = await navigator.storage.estimate?.() || {};
    out.used = e.usage; out.quota = e.quota;
    return out;
  },
  stop() { aborter?.abort(); },
  async install({ model, wiki }, progress) {
    aborter = new AbortController();
    let done = 0, total = 0, last = 0, label = "";
    const tick = n => { done += n; if (Date.now() - last > 150 || done >= total) { last = Date.now(); progress({ done, total, label }); } };
    const jobs = [];
    if (wiki) {
      const r = await fetch("wiki/manifest.json", { cache: "no-store", signal: aborter.signal });
      if (!r.ok) throw new Error("Couldn't find the Wikipedia files");
      const m = await r.json(); total += m.bytes;
      jobs.push(async () => {
        label = m.name;
        const d = await dir("wiki", true);
        const old = await readJson(d, "manifest.json");
        if (old && old.version !== m.version) await ops.remove({ what: "wiki" });
        const w = await dir("wiki", true);
        // names carry the version so parts of two builds can never mix
        for (const f of m.files) for (const p of f.parts) {
          const local = m.version + "." + p.n;
          for (let tries = 0; ; tries++) {
            await pull("wiki/" + p.n, w, local, p.s, tick);
            const h = hex(await crypto.subtle.digest("SHA-256", await (await (await w.getFileHandle(local)).getFile()).arrayBuffer()));
            if (h === p.h) break;
            await w.removeEntry(local); tick(-p.s);
            if (tries) throw new Error("A Wikipedia file arrived damaged. Try again.");
          }
        }
        await writeJson(w, "manifest.json", m); man = null;
      });
    }
    if (model) {
      const m = MODELS[model], files = await remoteSizes(m);
      total += files.reduce((a, f) => a + f.size, 0);
      jobs.push(async () => {
        label = "AI model";
        const d = await dir("model-" + model, true);
        const tag = await readJson(d, "rev.json");
        if (tag && tag.rev !== m.rev) { await ops.remove({ what: "model-" + model }); }
        const e = await dir("model-" + model, true);
        await writeJson(e, "rev.json", { rev: m.rev });
        for (const f of files)
          await pull(`https://huggingface.co/${m.id}/resolve/${m.rev}/${f.name}`, e, f.name.replace("/", "~"), f.size, tick);
        await writeJson(e, "done.json", { rev: m.rev, files });
      });
    }
    const e = await navigator.storage.estimate?.();
    for (const j of jobs) await j();
    return { ok: true, quota: e?.quota };
  },
  async remove({ what }) { if (what === "wiki") man = null; try { await (await root()).removeEntry(what, { recursive: true }); } catch {} },
  suggest: ({ q }) => suggest(q), search: ({ q, n }) => search(q, n), context: a => context(a),
  article: ({ id }) => article(id), random: () => article(Math.floor(Math.random() * man.articles)),
  async find({ title }) { if (!await openWiki()) return null; const e = (await titleRange(key(title), 1, true))[0]; return e ? e.doc : null; },
};
async function readJson(d, n) { try { return JSON.parse(await (await (await d.getFileHandle(n)).getFile()).text()); } catch { return null; } }
async function writeJson(d, n, v) {
  const a = await (await d.getFileHandle(n, { create: true })).createSyncAccessHandle();
  try { a.truncate(0); a.write(new TextEncoder().encode(JSON.stringify(v))); a.flush(); } finally { a.close(); }
}

// ---------- reading the pack ----------
let man = null, opening = null, F = {}, blocks, docs, prior, tidx, yidx;
const dec = new TextDecoder();
async function read(name, off, len) {
  const f = F[name], out = [];
  while (len > 0) {
    const p = Math.floor(off / man.part), o = off % man.part, n = Math.min(len, man.part - o);
    f[p] ||= await f.dir.getFileHandle(f.names[p]).then(h => h.getFile());
    out.push(f[p].slice(o, o + n)); off += n; len -= n;
  }
  return new Uint8Array(await new Blob(out).arrayBuffer());
}
function openWiki() { return man ? true : opening ||= load().finally(() => opening = null); }
async function load() {
  let d; try { d = await dir("wiki"); } catch { return false; }
  const m = await readJson(d, "manifest.json"); if (!m) return false;
  F = {}; const size = {};
  for (const f of m.files) { F[f.name] = { dir: d, names: f.parts.map(p => m.version + "." + p.n) }; size[f.name] = f.size; }
  const prev = man; man = m;
  try {
    const all = n => read(n, 0, size[n]);
    blocks = new BigUint64Array((await all("blocks.bin")).buffer);
    docs = new Uint32Array((await all("docs.bin")).buffer);
    prior = await all("prior.bin");
    tidx = JSON.parse(dec.decode(await all("terms.idx"))); yidx = JSON.parse(dec.decode(await all("titles.idx")));
    tidx.size = size["terms.bin"]; yidx.size = size["titles.bin"];
  } catch (e) { man = prev; throw e; }
  return true;
}
const cache = new Map();
async function block(b) {
  let v = cache.get(b);
  if (v) { cache.delete(b); cache.set(b, v); return v; }
  const a = Number(blocks[b]);
  v = dec.decode(decompress(await read("text.bin", a, Number(blocks[b + 1]) - a))).split("\0");
  cache.set(b, v); if (cache.size > 12) cache.delete(cache.keys().next().value);
  return v;
}
async function article(id) {
  if (!await openWiki()) return null;
  const s = (await block(docs[id * 2]))[docs[id * 2 + 1]], i = s.indexOf("\n");
  return { id, title: s.slice(0, i), text: s.slice(i + 1) };
}

// Must match tools/build.py exactly.
const norm = s => s.toLowerCase().normalize("NFKD").replace(/\p{Mn}/gu, "");
const words = s => norm(s).match(/[\p{L}\p{N}]+/gu) || [];
const key = s => words(s).join(" ") || s.toLowerCase();
const stem = w => w.length > 3 && w.at(-1) === "s" && !"sui".includes(w.at(-2))
  ? (w.endsWith("ies") && w.length > 4 ? w.slice(0, -3) + "y" : w.slice(0, -1)) : w;
const STOP = new Set(("a an the of in on at to for from by with and or but is are was were be been being am do does did done have has had " +
  "i me my you your we our he him his she her it its they them their this that these those what whats which who whom whose when where why how " +
  "can could would should will shall may might must there here as if then than so not no about into over under tell explain describe give please " +
  "know want find show say much many some any just also very really more most s t re ve ll don isn using use between happened mean called get " +
  "got make made hi hello hey thanks thank ok okay im").split(" "));
const cmp = (a, b) => { const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };
function locate(idx, k) { // last block whose first key <= k
  let lo = 0, hi = idx.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; cmp(idx[m][0], k) <= 0 ? lo = m : hi = m - 1; }
  return lo;
}
function* entries(buf, readPayload) {
  let p = 0, prev = new Uint8Array(0);
  const vi = () => { let r = 0, m = 1, b; do { b = buf[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; };
  while (p < buf.length) {
    const c = vi(), n = vi(), k = new Uint8Array(c + n);
    k.set(prev.subarray(0, c)); k.set(buf.subarray(p, p + n), c); p += n; prev = k;
    yield [dec.decode(k), readPayload(vi, n => dec.decode(buf.subarray(p, p += n)))];
  }
}
async function term(w) {
  const i = locate(tidx, w), a = tidx[i][1], z = tidx[i + 1]?.[1] ?? tidx.size;
  for (const [k, v] of entries(await read("terms.bin", a, z - a), vi => ({ df: vi(), off: vi(), glen: vi() }))) if (k === w) return v;
  return null;
}
async function titleRange(prefix, max, exact) {
  // equal keys can straddle blocks, so step back while the block starts on the prefix itself
  let i = locate(yidx, prefix); while (i > 0 && cmp(yidx[i][0], prefix) >= 0) i--;
  const out = [];
  for (; i < yidx.length && out.length < max; i++) {
    const a = yidx[i][1], z = yidx[i + 1]?.[1] ?? yidx.size;
    for (const [k, v] of entries(await read("titles.bin", a, z - a), (vi, str) => { const doc = vi(), n = vi(); return { doc, as: n ? str(n) : "" }; })) {
      if (exact ? k === prefix : k.startsWith(prefix)) { out.push({ k, ...v }); if (out.length >= max) break; }
      else if (cmp(k, prefix) > 0) return out;
    }
  }
  return out;
}
async function suggest(q) {
  if (!await openWiki()) return [];
  const k = key(q); if (!k) return [];
  const seen = new Set(), all = (await titleRange(k, 3000)).sort((a, b) => (b.k === k) - (a.k === k) || prior[b.doc] - prior[a.doc]);
  const out = [];
  for (const e of all) { if (seen.has(e.doc)) continue; seen.add(e.doc);
    const a = await article(e.doc); out.push({ id: e.doc, title: a.title, as: e.as, snip: a.text.slice(0, 110).replace(/\n/g, " ") }); if (out.length >= 12) break; }
  if (out.length < 8) for (const r of await search(q, 10)) if (!seen.has(r.id)) out.push(r);
  return out;
}
async function rank(q, n) {
  const ws = [...new Set(words(q).filter(w => !STOP.has(w)).map(stem))].slice(0, 14);
  const N = man.articles, acc = new Map(), idf = {};
  let sum = 0;
  const ts = (await Promise.all(ws.map(async w => ({ w, t: await term(w) })))).filter(x => x.t).sort((a, b) => a.t.df - b.t.df);
  for (const { w, t } of ts) { idf[w] = Math.log(1 + (N - t.df + .5) / (t.df + .5)); sum += idf[w]; }
  for (const { w, t } of ts) {
    const b = await read("postings.bin", t.off, t.glen + t.df), grow = acc.size < 400000;
    let p = 0, d = 0;
    for (let i = 0; i < t.df; i++) {
      let r = 0, m = 1, x; do { x = b[p++]; r += (x & 127) * m; m *= 128; } while (x & 128);
      d += r;
      const s = idf[w] * (b[t.glen + i] / 255 * man.impactMax + 1.2); // the constant rewards matching more of the question
      const o = acc.get(d); if (o !== undefined) acc.set(d, o + s); else if (grow) acc.set(d, s);
    }
  }
  // an article whose title is spelled out in the question is nearly always the right one
  const qw = words(q), tried = new Set(), boost = new Map();
  for (let len = Math.min(5, qw.length); len > 0; len--) for (let i = 0; i + len <= qw.length; i++) {
    const g = qw.slice(i, i + len); if (g.every(w => STOP.has(w))) continue;
    for (const k of new Set([g.join(" "), [...g.slice(0, -1), stem(g.at(-1))].join(" ")])) {
      if (tried.has(k)) continue; tried.add(k);
      for (const e of await titleRange(k, 6, true)) {
        const v = g.reduce((a, w) => a + (idf[stem(w)] || 0), 0) * 1.1; boost.set(e.doc, Math.max(boost.get(e.doc) || 0, v));
      }
    }
  }
  for (const [d, v] of boost) acc.set(d, (acc.get(d) || 0) + v);
  const top = [];
  for (const [d, s] of acc) { const v = s + prior[d] / 255 * sum * .5; if (top.length < n || v > top.at(-1)[1]) {
    let i = top.length; while (i && top[i - 1][1] < v) i--; top.splice(i, 0, [d, v]); if (top.length > n) top.pop(); } }
  return { top, idf, sum };
}
async function search(q, n = 20) {
  if (!await openWiki()) return [];
  const { top } = await rank(q, n), out = [];
  for (const [id, score] of top) { const a = await article(id); out.push({ id, score, title: a.title, snip: a.text.slice(0, 110).replace(/\n/g, " ") }); }
  return out;
}
// Picks the few paragraphs most likely to hold the answer.
async function context({ q, budget = 2600 }) {
  if (!await openWiki()) return { passages: [], sources: [] };
  const { top, idf, sum } = await rank(q, 6);
  if (!top.length) return { passages: [], sources: [] };
  const best = top[0][1], cand = [];
  for (const [id, score] of top) {
    if (score < best * .55) break;
    const a = await article(id); let head = "", cur = "", first = true;
    const push = () => {
      if (!cur) return;
      const have = new Set(words(a.title + " " + head + " " + cur).map(stem)); let m = 0;
      for (const w in idf) if (have.has(w)) m += idf[w];
      cand.push({ id, title: a.title, head, text: cur, first, s: (m / (sum || 1)) * (.35 + .65 * score / best) + (first ? .12 * score / best : 0) });
      cur = ""; first = false;
    };
    for (const line of a.text.split("\n")) {
      if (line.startsWith("#")) { push(); head = line.replace(/^#+ /, ""); continue; }
      if (cur && cur.length + line.length > 700) push();
      cur += (cur ? "\n" : "") + line.slice(0, 1000);
    }
    push();
  }
  cand.sort((a, b) => b.s - a.s);
  const lead = cand.find(c => c.id === top[0][0] && c.first), pick = [], per = {};
  let used = 0;
  for (const c of [lead, ...cand]) {
    if (c && c !== lead && c.id !== top[0][0] && c.s < cand[0].s * .8) continue; // skip near misses
    if (!c || pick.includes(c) || (per[c.id] || 0) >= 3 || (pick.length && used + c.text.length > budget)) continue;
    pick.push(c); used += c.text.length; per[c.id] = (per[c.id] || 0) + 1; if (pick.length >= 5) break;
  }
  const sources = [...new Map(pick.map(p => [p.id, { id: p.id, title: p.title }])).values()];
  return { passages: pick.map(({ title, head, text }) => ({ title, head, text })), sources };
}

onmessage = async ({ data: { id, op, args } }) => {
  try { postMessage({ id, ok: await ops[op](args || {}, p => postMessage({ id, progress: p })) }); }
  catch (e) { postMessage({ id, err: e?.name === "AbortError" ? "stopped" : e?.name === "QuotaExceededError" ? "Your phone is out of space for this app." : String(e?.message || e) }); }
};
