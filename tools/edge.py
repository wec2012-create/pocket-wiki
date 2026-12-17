import os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(channel="chrome",headless=True); c=b.new_context(viewport={"width":440,"height":900}); g=c.new_page()
    g.on("pageerror",lambda e:print("pageerror",e))
    g.goto("http://127.0.0.1:8765/"); g.wait_for_selector(".pick:has-text('Light')"); g.click(".pick:has-text('Light')"); g.click(".go"); g.wait_for_timeout(3500)
    print("before pause:",g.inner_text("#v-setup .num")); g.click("text=Pause"); g.wait_for_selector(".go"); g.reload(); g.wait_for_timeout(1200); g.click("nav button[data-v=setup]"); g.wait_for_selector(".go")
    g.click(".go"); g.wait_for_timeout(1200); print("after resume:",g.inner_text("#v-setup .num"))
    g.click("text=Pause"); g.wait_for_selector(".go"); g.evaluate("localStorage.aiRunning='standard'"); g.reload(); g.wait_for_timeout(800); g.click("nav button[data-v=ask]"); print("notice:",g.inner_text("#notice"))
    c2=b.new_context(user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1",viewport={"width":440,"height":900}); h=c2.new_page(); h.goto("http://127.0.0.1:8765/"); h.wait_for_timeout(1000); print("iphone in Safari:",h.inner_text("#v-setup")); b.close()
