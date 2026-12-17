from playwright.sync_api import sync_playwright
import re
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome",headless=True); g=b.new_context(viewport={"width":440,"height":900}).new_page()
    g.goto("http://127.0.0.1:8765/"); g.click(".pick:has-text('Light')"); g.click(".go")
    g.wait_for_function("/: (3[0-9][0-9]) MB of/.test(document.querySelector('#v-setup .num')?.textContent)",timeout=120000)
    print("paused at:",g.inner_text("#v-setup .num")); g.click("text=Pause"); g.wait_for_selector(".go")
    g.reload(); g.wait_for_timeout(1200); g.click("nav button[data-v=setup]"); g.click(".go")
    g.wait_for_function("/: [1-9]\\d* MB of/.test(document.querySelector('#v-setup .num')?.textContent)",timeout=60000); print("resumed at:",g.inner_text("#v-setup .num"))
    g.wait_for_function("!document.querySelector('progress')",timeout=200000); g.click("nav button[data-v=setup]"); print(g.inner_text("#v-setup")); b.close()
