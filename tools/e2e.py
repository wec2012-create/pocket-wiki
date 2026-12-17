import sys, time, os
from playwright.sync_api import sync_playwright
kind = sys.argv[1]; base = os.path.abspath("data/test")
QS = ["How tall is the Eiffel Tower?", "When was it built?", "What did Marie Curie discover?", "Why is the sky blue?", "What is the capital of Australia?", "Who won the 2031 World Cup?", "hi"]
with sync_playwright() as p:
    c = p.chromium.launch_persistent_context(os.path.join(base, "profile"), channel="chrome", headless=True, viewport={"width": 440, "height": 900}, device_scale_factor=2,
        args=["--enable-unsafe-webgpu", "--enable-gpu", "--use-angle=d3d11"])
    g = c.pages[0]; g.on("console", lambda m: print("  [console]", m.type, m.text[:300]) if m.type in ("error",) else None); g.on("pageerror", lambda e: print("  [pageerror]", e))
    g.goto(os.environ.get("URL", "http://127.0.0.1:8765/")); g.wait_for_timeout(1500)
    g.click("nav button[data-v=setup]"); g.click(f".pick:has-text('{kind.title()}')"); g.screenshot(path=f"{base}/{kind}-setup.png")
    if g.locator(".go").count():
        t = time.time(); g.click(".go"); g.wait_for_timeout(5000); g.screenshot(path=f"{base}/downloading.png")
        while g.locator("progress").count():
            g.wait_for_timeout(2000)
            if time.time() - t > 540: print("slow:", g.inner_text("#v-setup")); sys.exit()
        print("install took", round(time.time() - t), "s;", g.inner_text("#v-setup .err") if g.locator("#v-setup .err").count() else "ok")
    g.evaluate("navigator.serviceWorker.ready.then(()=>1)")
    c.set_offline(True); g.reload(); g.wait_for_timeout(1500); print("offline reload title:", g.inner_text("h1"))
    g.screenshot(path=f"{base}/{kind}-home.png")
    def done(): g.wait_for_function("!document.querySelector('#send').classList.contains('stop')", timeout=240000)
    for n, q in enumerate(QS):
        if q == "hi": g.click("#clear")
        g.fill("#q", q); g.press("#q", "Enter"); g.wait_for_timeout(300); done()
        print("\nQ:", q, "\nA:", g.locator("#log > div").last.inner_text())
        if n == 0: g.screenshot(path=f"{base}/{kind}-answer.png")
    g.click("#clear")
    for f, q in (("eiffel.jpg", "What is this and when was it built?"), ("cat.jpg", "")):
        g.set_input_files("#file", f"{base}/{f}"); g.wait_for_timeout(700); g.fill("#q", q); g.click("#send"); g.wait_for_timeout(300); done()
        print("\nPHOTO:", f, q, "\nA:", g.locator("#log > div").last.inner_text())
    g.screenshot(path=f"{base}/{kind}-photo.png")
    g.click("nav button[data-v=read]"); g.fill("#find", "volc"); g.wait_for_timeout(1200); g.screenshot(path=f"{base}/{kind}-find.png"); print(g.locator("#hits b").all_inner_texts())
    g.locator("#hits button").first.click(); g.wait_for_timeout(500); g.screenshot(path=f"{base}/{kind}-article.png")
    c.close()
