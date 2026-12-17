// Runs the AI model. All model files come from the phone's storage, never the network.
import { env, AutoProcessor, AutoModelForImageTextToText, RawImage, TextStreamer, InterruptableStoppingCriteria } from "./vendor/transformers.min.js";
import { MODELS } from "./models.js";
env.allowLocalModels = false; env.useBrowserCache = false; env.useWasmCache = false;
env.backends.onnx.wasm.numThreads = 1;
const V = new URL("./vendor/", import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = { mjs: V + "ort-wasm-simd-threaded.asyncify.mjs", wasm: V + "ort-wasm-simd-threaded.asyncify.wasm" };
let store = null, proc = null, model = null, kind = null;
const stopper = new InterruptableStoppingCriteria();
env.fetch = async (url, opt = {}) => {
  const u = String(url?.url || url), m = u.match(/\/resolve\/[^/]+\/(.+?)(\?|$)/);
  if (!m) return fetch(url, opt);
  let f; try { f = await (await store.getFileHandle(decodeURIComponent(m[1]).replace("/", "~"))).getFile(); } catch { return new Response("", { status: 404 }); }
  const h = new Headers(opt.headers || {}), r = /bytes=(\d+)-(\d+)/.exec(h.get("Range") || "");
  if (r) { const b = f.slice(+r[1], +r[2] + 1); return new Response(b, { status: 206, headers: { "Content-Length": b.size, "Content-Range": `bytes ${r[1]}-${+r[1] + b.size - 1}/${f.size}` } }); }
  return new Response(opt.method === "HEAD" ? null : f, { status: 200, headers: { "Content-Length": f.size } });
};

async function load(k, note) {
  if (kind === k && model) return;
  if (model) { await model.dispose(); model = null; kind = null; }
  if (!navigator.gpu) throw new Error("This browser can't run the AI (no WebGPU). Reading and search still work.");
  const ad = await navigator.gpu.requestAdapter();
  if (!ad?.features.has("shader-f16")) throw new Error("This device's graphics chip can't run the AI. Reading and search still work.");
  const m = MODELS[k];
  store = await (await navigator.storage.getDirectory()).getDirectoryHandle("model-" + k);
  note("Waking up the AI");
  proc = await AutoProcessor.from_pretrained(m.id, { revision: m.rev });
  if (k === "light" && proc.image_processor) proc.image_processor.do_image_splitting = false;
  model = await AutoModelForImageTextToText.from_pretrained(m.id, { revision: m.rev, device: "webgpu", dtype: "q4f16" });
  kind = k;
}
async function run({ messages, image, max = 400 }, onText) {
  let img = null;
  if (image) { img = new RawImage(new Uint8ClampedArray(image.data), image.width, image.height, 4).rgb(); }
  const text = proc.apply_chat_template(messages, { add_generation_prompt: true, enable_thinking: false, tokenize: false });
  const inputs = !img ? await proc.tokenizer(text, { add_special_tokens: false }) : kind === "light" ? await proc(img, text, { add_special_tokens: false }) : await proc(text, img);
  let out = "", n = 0; const t0 = performance.now(); let t1 = 0;
  const streamer = new TextStreamer(proc.tokenizer, { skip_prompt: true, skip_special_tokens: true,
    token_callback_function: () => { t1 ||= performance.now(); n++; }, callback_function: t => { out += t; onText?.(t); } });
  stopper.reset();
  const res = await model.generate({ ...inputs, max_new_tokens: max, do_sample: false, repetition_penalty: 1.05, streamer, stopping_criteria: stopper });
  res?.dispose?.();
  const t2 = performance.now();
  return { text: out.trim(), tokens: n, prompt: inputs.input_ids.dims.at(-1), first: (t1 - t0) / 1000, tps: n > 1 ? (n - 1) / ((t2 - t1) / 1000) : 0 };
}
const ops = {
  load: ({ kind }, p) => load(kind, label => p({ label })),
  run: (a, p) => run(a, t => p({ t })),
  async unload() { await model?.dispose(); model = null; kind = null; },
};
onmessage = async ({ data: { id, op, args } }) => {
  if (op === "stop") return stopper.interrupt();
  try { postMessage({ id, ok: await ops[op](args || {}, p => postMessage({ id, progress: p })) }); }
  catch (e) { postMessage({ id, err: String(e?.message || e) }); }
};
