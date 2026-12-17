# Pocket Wiki
An installable web app: Wikipedia plus a small AI that also reads photos, all working offline.

- `app/` is the whole site. `app/wiki/` is the prepared Wikipedia pack.
- Rebuild the pack: `.venv/Scripts/python tools/build.py data/raw/simplewiki.xml.bz2 app/wiki "Simple English Wikipedia"`
- Test locally: `python tools/serve.py 8765`, then `python tools/e2e.py standard` (or `light`)
- After changing anything in `app/` other than `wiki/`, raise the version in `app/sw.js`.

Article text: Wikipedia contributors, CC BY-SA 4.0, shortened and reformatted. The pack in `app/wiki/` is shared under the same license.
AI models (downloaded from Hugging Face by the app): Qwen3.5-0.8B (Apache 2.0) and LFM2.5-VL-450M (Liquid AI's LFM license).
