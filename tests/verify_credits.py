"""Check the standalone credits page with an isolated Playwright profile."""
import json
import os
import re
import sys
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.preview import Preview, Server


def dictionary(path):
    return json.loads(path.read_text(encoding="utf-8"))


def ready(page, lang):
    page.locator("#langSelect").wait_for()
    assert page.locator("#langSelect").input_value() == lang, page.url
    assert page.locator("html").get_attribute("lang") == lang
    assert page.locator("html").get_attribute("dir") == ("rtl" if lang == "ar" else "ltr")


def exercise(browser, base):
    url = base + "credits.html"
    html = (ROOT / "credits.html").read_text(encoding="utf-8")
    keys = set(re.findall(r'data-msg="(\w+)"', html)) | {"language", "description"}
    locales = ROOT / "locales"
    page = browser.new_page(locale="zh-HK", viewport={"width": 320, "height": 750}, is_mobile=True)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(urlsplit(request.url).path))
    page.goto(url)
    ready(page, "zh-Hant")
    codes = page.locator("#langSelect option").evaluate_all("options => options.map(o => o.value)")
    assert set(codes) == {"en"} | {p.stem for p in (locales / "credits").glob("*.json")}
    for code in codes:
        requests.clear()
        page.goto(url + "?lang=" + code)
        ready(page, code)
        ui = dictionary(locales / (code + ".json"))
        title = ui["site.credits"]
        assert page.title() == title + " · Comfort Earth", code
        assert page.locator("h1").inner_text() == title
        assert page.locator("#langSelect").get_attribute("aria-label") == ui["aria.lang"]
        for link in ("#home", "#back"):
            assert page.locator(link).get_attribute("href") == "./?lang=" + code
        if code != "en":
            strings = dictionary(locales / "credits" / (code + ".json"))
            assert set(strings) == keys, code
            assert page.locator('[name="description"]').get_attribute("content") == strings["description"]
            assert page.evaluate("""s => [...document.querySelectorAll('[data-msg]')]
                .every(el => el.textContent === s[el.dataset.msg])""", strings), code
        assert page.locator(".original").is_hidden()
        page.locator("#notices summary").click()
        assert page.locator('.original[lang="en"][dir="ltr"]').is_visible()
        assert page.locator(".original h3").count() >= 12
        assert page.locator(".original a").count() >= 20
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), code
        assert not any(path.startswith(("/data/", "/grid/")) for path in requests), requests
        assert [p for p in requests if p.endswith(".json")] == (
            [] if code == "en" else [f"/locales/credits/{code}.json"])
    assert not errors, errors
    print(f"Checked {len(codes)} languages, mobile layout, attribution and downloads.")

    page.set_viewport_size({"width": 1366, "height": 900})
    page.goto(url + "?lang=zh_CN&src=test#privacy")
    ready(page, "zh-Hans")
    page.select_option("#langSelect", "ar")
    page.wait_for_function("document.documentElement.lang === 'ar'")
    assert page.url == url + "?lang=ar&src=test#privacy"
    page.reload()
    ready(page, "ar")
    page.goto(url + "?lang=bad")
    ready(page, "ar")
    page.route("**/locales/credits/fr.json", lambda route: route.fulfill(json={"title": "Partial"}))
    page.goto(url + "?lang=fr")
    ready(page, "en")
    assert page.locator("h1").inner_text() == "Sources and privacy"
    assert page.evaluate("localStorage.getItem('earthv2.lang')") == "ar"
    page.unroute("**/locales/credits/fr.json")
    page.goto(url)
    ready(page, "ar")
    assert not errors, errors
    page.close()

    page = browser.new_page(locale="it-IT")
    page.goto(url)
    ready(page, "en")
    page.evaluate("""() => {
        const el = document.getElementById('langSelect');
        for (const code of ['ru','de','en']) {
            el.value = code;
            el.dispatchEvent(new Event('change'));
        }
    }""")
    page.wait_for_load_state("networkidle")
    ready(page, "en")
    assert page.url == url + "?lang=en"
    page.close()
    page = browser.new_page(java_script_enabled=False)
    page.goto(url)
    assert page.locator("h1").is_visible() and page.locator("#langSelect").is_hidden()
    page.locator("#notices summary").click()
    assert page.locator(".original").is_visible()
    page.close()
    print("Checked preference order, language changes, reload, fallback and no-script access.")


if __name__ == "__main__":
    with Server(("127.0.0.1", 0), Preview) as server, sync_playwright() as pw:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(executable_path=os.environ.get("COMFORT_CHROMIUM"))
            exercise(browser, f"http://127.0.0.1:{server.server_port}/")
            browser.close()
        finally:
            server.shutdown()
            thread.join()
