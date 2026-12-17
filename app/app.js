import { MODELS } from "./models.js";
const $ = s => document.querySelector(s), LS = localStorage;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const gb = b => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.round(b / 1e6) + " MB";
function worker(url) {
  const w = new Worker(url, { type: "module" }), wait = new Map(); let n = 0;
  w.onmessage = ({ data }) => { const p = wait.get(data.id); if (!p) return; if (data.progress) return p.on?.(data.progress);
    wait.delete(data.id); data.err !== undefined ? p.no(new Error(data.err)) : p.yes(data.ok); };
  w.onerror = e => { for (const p of wait.values()) p.no(new Error(e.message || "Something in the app stopped working")); wait.clear(); };
  const call = (op, args, on) => new Promise((yes, no) => { wait.set(++n, { yes, no, on }); w.postMessage({ id: n, op, args }); });
  call.end = () => w.terminate(); return call;
}
const store = worker("store-worker.js"); let ai = null;
let status = { models: {}, wiki: null }, chosen = LS.model || "standard", view = "ask", busy = false, installing = null, photo = null, last = null;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;

// ---------- moving around ----------
function show(v) {
  view = v;
  for (const s of ["ask", "read", "setup"]) $("#v-" + s).hidden = s !== v;
  for (const b of document.querySelectorAll("nav button")) b.dataset.v === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  $("#heading").textContent = { ask: "Ask", read: "Articles", setup: "Storage" }[v];
  $("#composer").hidden = v !== "ask"; $("#clear").hidden = v !== "ask" || !$("#log").children.length;
  if (v === "setup") drawSetup();
  if (v === "read" && !$("#hits").children.length) find();
  if (v === "ask") drawEmpty();
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => show(b.dataset.v));
const IDEAS = ["Why is the sky blue?", "How tall is the Eiffel Tower?", "What did Marie Curie discover?", "How do volcanoes form?"];
function drawEmpty() {
  $("#empty").hidden = $("#log").children.length > 0;
  $("#ideas").replaceChildren(...IDEAS.map(t => el("button", { textContent: t, onclick: () => ask(t) })));
}

// ---------- storage screen ----------
async function refresh() { status = await store("status"); if (!status.models[chosen]) { const have = Object.keys(status.models).find(k => status.models[k]); if (have) chosen = have; } }
function drawSetup() {
  const s = $("#v-setup"); s.replaceChildren();
  if (installing) {
    const p = installing;
    s.append(el("h2", { textContent: "Downloading" }), el("p", { className: "dim", textContent: "Keep the app open and on Wi-Fi. If it's interrupted, it picks up where it stopped." }),
      p.bar, p.line, el("button", { className: "del", textContent: "Pause", onclick: () => store("stop") }));
    return;
  }
  if (ios && !standalone) {
    s.append(el("h2", { textContent: "Put it on your Home Screen first" }),
      el("p", { textContent: "The download is stored with the installed app, so install before downloading." }),
      el("ol", {}, el("li", { textContent: "Tap the Share button in Safari" }), el("li", { textContent: "Choose Add to Home Screen, then Add" }), el("li", { textContent: "Open Pocket Wiki from its new icon" })));
    return;
  }
  s.append(el("h2", { textContent: "AI model" }));
  for (const k in MODELS) {
    const m = MODELS[k], b = el("button", { className: "pick", onclick: async () => { chosen = LS.model = k; if (ai) { ai.end(); ai = null; } drawSetup(); } },
      el("div", {}, el("b", { textContent: m.name }), el("small", { textContent: m.note + ". " + m.maker })), el("i", { textContent: status.models[k] ? "On phone" : gb(m.bytes) }));
    b.setAttribute("aria-pressed", k === chosen); s.append(b);
  }
  if (status.models[chosen]) s.append(el("button", { className: "del", textContent: `Delete the ${MODELS[chosen].name} model`, onclick: () => drop("model-" + chosen, `the ${MODELS[chosen].name} model`) }));
  s.append(el("h2", { textContent: "Wikipedia" }));
  if (status.wiki) s.append(el("p", { className: "dim", textContent: `${status.wiki.name}: ${status.wiki.articles.toLocaleString()} articles, ${gb(status.wiki.bytes)}, prepared ${status.wiki.built}.` }),
    el("button", { className: "del", textContent: "Delete Wikipedia", onclick: () => drop("wiki", "Wikipedia") }));
  else s.append(el("p", { className: "dim", textContent: "Simple English Wikipedia, about 190 MB. The full version comes after this test." }));
  const need = (status.models[chosen] ? 0 : MODELS[chosen].bytes) + (status.wiki ? 0 : 188e6);
  if (need) s.append(el("button", { className: "go", textContent: `Download ${gb(need)}`, onclick: install }));
  else s.append(el("p", { textContent: "Everything is on your phone. You can switch to airplane mode." }));
  if (status.quota) s.append(el("p", { className: "dim", textContent: `Using ${gb(status.used || 0)} of up to ${gb(status.quota)} this phone allows the app.` }));
  s.append(el("p", { className: "dim", textContent: "Article text is from Wikipedia contributors, shared under CC BY-SA 4.0, and has been shortened and reformatted." }));
}
async function drop(what, name) { if (!confirm(`Delete ${name} from this phone? You'd need internet to get it back.`)) return; if (ai) { ai.end(); ai = null; } await store("remove", { what }); await refresh(); drawSetup(); }
async function install() {
  const bar = el("progress", { max: 1, value: 0 }), line = el("p", { className: "dim num", textContent: "Starting" });
  bar.setAttribute("aria-label", "Download progress"); installing = { bar, line }; drawSetup();
  navigator.storage.persist?.().catch(() => {});
  let lock = null; const hold = async () => { try { if (installing && document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen"); } catch {} };
  hold(); document.addEventListener("visibilitychange", hold);
  let err = "", t0 = 0, d0 = 0;
  try {
    await store("install", { model: status.models[chosen] ? null : chosen, wiki: !status.wiki }, p => {
      bar.value = p.done / p.total; t0 ||= (d0 = p.done, Date.now());
      const rate = (p.done - d0) / (Date.now() - t0 + 1) * 1000, left = rate > 0 ? (p.total - p.done) / rate : 0;
      line.textContent = `${p.label}: ${gb(p.done)} of ${gb(p.total)}` + (Date.now() - t0 > 4000 && left > 5 ? `, about ${left > 90 ? Math.round(left / 60) + " min" : Math.round(left) + " sec"} left` : "");
    });
  } catch (e) { err = e.message; }
  document.removeEventListener("visibilitychange", hold); lock?.release?.();
  installing = null; await refresh(); if (view === "setup") drawSetup();
  if (err && err !== "stopped") $("#v-setup").prepend(el("p", { className: "err", textContent: `The download stopped: ${err} Tap Download to continue.` }));
  if (!err && view === "setup") show("ask");
}

// ---------- reading ----------
let findN = 0;
async function find() {
  const q = $("#find").value.trim(), n = ++findN, box = $("#hits");
  if (!status.wiki) return box.replaceChildren(el("p", { className: "none", textContent: "Download Wikipedia from the Storage tab to read articles." }));
  if (!q) return box.replaceChildren(el("button", { onclick: async () => openArticle(await store("random")) }, el("b", { textContent: "Open a random article" })));
  const r = await store("suggest", { q }); if (n !== findN) return;
  box.replaceChildren(...r.map(a => el("button", { onclick: () => openArticle(a.id) }, el("b", { textContent: a.title }), el("span", { textContent: a.snip }))));
  if (!r.length) box.append(el("p", { className: "none", textContent: `No articles match “${q}”.` }));
}
let deb; $("#find").oninput = () => { clearTimeout(deb); deb = setTimeout(find, 120); };
$("#find").onkeydown = e => { if (e.key === "Enter") e.target.blur(); };
async function openArticle(a) {
  if (typeof a === "number") a = await store("article", { id: a }); if (!a) return;
  const box = $("#page article"), kids = [el("h1", { textContent: a.title })]; let ul = null;
  for (const l of a.text.split("\n")) {
    if (l.startsWith("- ")) { if (!ul) kids.push(ul = el("ul")); ul.append(el("li", { textContent: l.slice(2) })); continue; }
    ul = null; const h = l.match(/^(#+) (.*)/);
    kids.push(h ? el(h[1].length > 2 ? "h3" : "h2", { textContent: h[2] }) : el("p", { textContent: l }));
  }
  kids.push(el("footer", { textContent: `From the Wikipedia article “${a.title}” by Wikipedia contributors, CC BY-SA 4.0. Pictures, tables and references are left out.` }));
  box.replaceChildren(...kids); if (!$("#page").open) $("#page").showModal(); $("#page").scrollTop = 0;
}
$("#back").onclick = () => $("#page").close();

// ---------- asking ----------
function rich(box, text) { // paragraphs, bullets and bold only; never HTML
  const out = []; let ul = null;
  const inline = (e, t) => { t.split(/\*\*(.+?)\*\*/g).forEach((p, i) => e.append(i % 2 ? el("b", { textContent: p }) : p)); return e; };
  for (let l of text.split("\n")) { l = l.trim(); if (!l) { ul = null; continue; }
    const b = l.match(/^([-*•]|\d+[.)]) +(.*)/);
    if (b) { if (!ul) out.push(ul = el("ul")); ul.append(inline(el("li"), b[2])); } else { ul = null; out.push(inline(el("p"), l.replace(/^#+ /, ""))); } }
  box.replaceChildren(...out);
}
const scroller = $("main"); const nearEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
const toEnd = () => scroller.scrollTop = scroller.scrollHeight;
const SYS = "You are Pocket Wiki, a helpful assistant that works offline. Keep answers short, clear and factual.";
async function ask(text, useModel = true) {
  text = text.trim(); const pic = photo;
  if (busy || (!text && !pic)) return;
  if (!status.wiki && !status.models[chosen]) return show("setup");
  show("ask"); busy = true; setPhoto(null); $("#q").value = ""; grow(); $("#q").blur();
  const me = el("div", { className: "me" }); if (pic) me.append(el("img", { src: pic.url, alt: "Your photo" })); if (text) me.append(text);
  const state = el("p", { className: "state", textContent: "Looking in Wikipedia" }), body = el("div", { className: "ai" }), src = el("div", { className: "src" }), box = el("div", {}, state, body, src);
  $("#log").append(me, box); $("#empty").hidden = true; $("#clear").hidden = false; $("#send").classList.add("stop"); $("#send").ariaLabel = "Stop"; $("#send").disabled = false; toEnd();
  let answer = "", stopped = false; stopNow = () => { stopped = true; ai?.("stop"); };
  const sources = list => { src.replaceChildren(...list.map(s => el("button", { textContent: s.title, onclick: () => openArticle(s.id) }))); };
  try {
    const hasAI = status.models[chosen];
    let ctx = { passages: [], sources: [] };
    if (!pic && status.wiki) ctx = await store("context", { q: followUp(text) });
    if (!hasAI) { sources(ctx.sources); rich(body, ctx.passages[0]?.text || "Nothing matched in Wikipedia."); body.append(el("p", { className: "meta", textContent: "Download an AI model in Storage to get written answers." })); return; }
    LS.aiRunning = chosen; // still set after a restart means the phone closed the app mid-answer
    ai ||= worker("ai-worker.js");
    await ai("load", { kind: chosen }, p => state.textContent = p.label);
    const stream = async (messages, image, max) => { answer = ""; return ai("run", { messages, image, max }, p => { const stick = nearEnd(); state.hidden = true; answer += p.t; rich(body, answer); if (stick) toEnd(); }); };
    let res;
    if (pic) {
      state.textContent = "Looking at your photo";
      const look = await ai("run", { image: pic.pixels, max: 24, messages: [{ role: "user", content: [{ type: "image" }, { type: "text", text: "What is the main subject of this photo? Reply with only its name, as specific as you can, in 1 to 4 words." }] }] });
      const label = look.text.split("\n")[0].replace(/[."*]/g, "").replace(/^(a|an|the) /i, "").trim();
      if (stopped) return;
      if (status.wiki && label) {
        const id = await store("find", { title: label });
        const hit = id !== null ? await store("article", { id }) : null;
        if (hit) ctx = { passages: [{ title: hit.title, head: "", text: hit.text.slice(0, 1100) }], sources: [{ id, title: hit.title }] };
        else ctx.sources = (await store("search", { q: label, n: 3 })).map(({ id, title }) => ({ id, title }));
      }
      state.textContent = "Writing";
      const bg = ctx.passages.length ? `Background that may help, from the Wikipedia article "${ctx.passages[0].title}":\n${ctx.passages[0].text}\n\n` : "";
      res = await stream([{ role: "user", content: [{ type: "image" }, { type: "text", text: bg + (text ? `Look at the photo and answer in 1 to 4 plain sentences, without mentioning the background text: ${text}` : "Describe what is in this photo in 2 to 4 sentences, without mentioning the background text.") }] }], pic.pixels, 300);
      if (ctx.sources.length) src.before(el("p", { className: "meta", textContent: "Possibly related articles" }));
    } else {
      state.textContent = "Reading";
      const T = t => [{ type: "text", text: t }], msgs = [{ role: "system", content: T(SYS) }];
      if (last) msgs.push({ role: "user", content: T(last.q.slice(0, 300)) }, { role: "assistant", content: T(last.a.slice(0, 500)) });
      msgs.push({ role: "user", content: T(ctx.passages.length
        ? "Wikipedia passages:\n\n" + ctx.passages.map(p => `[${p.title}${p.head ? " – " + p.head : ""}]\n${p.text}`).join("\n\n") +
          `\n\nUsing the passages above, answer this question. If the passages don't contain the answer, say that you couldn't find it in Wikipedia.\n\nQuestion: ${text}` : text) });
      res = await stream(msgs, null, 400);
    }
    answer = res.text; rich(body, answer || "I didn't come up with an answer. Try asking another way.");
    last = { q: text || "(photo)", a: answer, title: ctx.sources[0]?.title };
    sources(ctx.sources);
    if (res.tokens) src.after(el("p", { className: "meta num", textContent: `${MODELS[chosen].name} AI, ${res.first.toFixed(1)} s to start, ${res.tps.toFixed(0)} words or word-parts per second. ${pic ? "It can misidentify things, so don't use it to judge what's safe to eat or touch." : "It can be wrong, so check the article."}` }));
  } catch (e) { body.append(el("p", { className: "err", textContent: e.message })); if (ai) { ai.end(); ai = null; } }
  finally { delete LS.aiRunning; state.remove(); busy = false; stopNow = null; $("#send").classList.remove("stop"); $("#send").ariaLabel = "Send"; grow(); toEnd(); }
}
let stopNow = null;
// "How old is it?" needs the subject of the previous answer to be searchable
function followUp(t) { return last?.title && /\b(it|its|he|him|his|she|her|they|them|their|that|this|there|those)\b/i.test(t) && t.split(/\s+/).length < 14 ? `${t} ${last.title}` : t; }
const q = $("#q");
function grow() { q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight + 2, 140) + "px"; if (!busy) $("#send").disabled = !q.value.trim() && !photo; }
q.oninput = grow;
q.onfocus = () => document.body.classList.toggle("typing", ios); q.onblur = () => document.body.classList.remove("typing");
q.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) ask(q.value); } };
$("#composer").onsubmit = e => { e.preventDefault(); busy ? stopNow?.() : ask(q.value); };
$("#clear").onclick = () => { if (busy) return; $("#log").replaceChildren(); last = null; show("ask"); };
function setPhoto(p) { photo = p; $("#thumb").hidden = !p; if (p) $("#thumb img").src = p.url; grow(); }
$("#pic").onclick = () => $("#file").click(); $("#unpic").onclick = () => setPhoto(null);
$("#file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { // shrink right away: full-size photos would use too much memory
    const img = el("img"), u = URL.createObjectURL(f); img.src = u; await img.decode();
    const k = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight)), c = el("canvas", { width: Math.max(32, Math.round(img.naturalWidth * k)), height: Math.max(32, Math.round(img.naturalHeight * k)) });
    const x = c.getContext("2d"); x.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
    const d = x.getImageData(0, 0, c.width, c.height);
    setPhoto({ url: c.toDataURL("image/jpeg", .85), pixels: { data: d.data, width: d.width, height: d.height } }); q.focus();
  } catch { alert("That photo couldn't be opened."); }
};

// ---------- start ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
await refresh();
if (LS.aiRunning) {
  const k = LS.aiRunning; delete LS.aiRunning;
  const n = $("#notice"); n.hidden = false;
  n.append(`The app closed while the ${MODELS[k]?.name || ""} AI was working, probably because it ran out of memory. `, el("br"),
    ...(k === "standard" ? [el("button", { textContent: "Switch to Light", onclick: () => { n.hidden = true; chosen = LS.model = "light"; show("setup"); } })] : []), el("button", { textContent: "Dismiss", onclick: () => n.hidden = true }));
}
show(status.wiki || Object.values(status.models).some(Boolean) ? "ask" : "setup"); grow();
