"""Optional end-to-end checks with an isolated Playwright Chromium profile."""
import csv
import io
import os
import zipfile
from threading import Thread

from playwright.sync_api import sync_playwright

from preview import Preview, Server


def exercise(browser, base, mobile):
    page = browser.new_page(viewport={"width": 360 if mobile else 1440, "height": 680 if mobile else 900},
                            locale="zh-CN", is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(60000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Inspect the generated link without modifying the host clipboard.
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
        value: {writeText: async value => { window.shared = value; }}
    })""")
    page.goto(base + "?lang=zh-Hans", wait_until="domcontentloaded")
    page.wait_for_function("window.__EARTH_V2__?.state.ranked.length===12140 && document.body.classList.contains('loaded')")
    page.evaluate("window.app = __EARTH_V2__")
    def state(expr):
        return page.evaluate("() => {const s=app.state;return " + expr + "}")

    hit = page.tap if mobile else page.click

    def panel(name):
        if mobile:
            hit(f"#mobileNav [data-open={name}]")

    def find(query):
        page.fill("#find", query)
        hit("#suggestions button:first-of-type")
        page.wait_for_selector("#dnaCard")

    # Both cold and heat can cause low scores. Keep the legend in sync with
    # the globe and check contrast on the two different label backgrounds.
    assert page.evaluate("""async () => {
        const spec=await import('./src/algo/scoring_spec.js');
        const actual=getComputedStyle(document.querySelector('.ramp')).backgroundImage;
        const swatch=document.createElement('i');
        swatch.style.backgroundImage=spec.SCORE_GRADIENT;
        document.body.appendChild(swatch);
        const expected=getComputedStyle(swatch).backgroundImage;
        swatch.remove();
        if (actual==='none' || actual!==expected) return false;
        const light=rgb=>rgb.reduce((y,v,k)=>{
            const c=v/255;
            return y+[.2126,.7152,.0722][k]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
        },0);
        const rgb=css=>css.match(/[0-9]+/g).map(Number);
        for(let i=0;i<=1000;i++){
            const s=i/10;
            if((light(rgb(spec.scoreToMapTextCss(s)))+.05)/(light([36,48,58])+.05)<4.5 ||
               (light([248,246,239])+.05)/(light(rgb(spec.scoreToTextCss(s)))+.05)<4.5)return false;
        }
        return spec.scoreToCss(0)==='rgb(38,46,108)' && spec.scoreToCss(100)==='rgb(78,242,250)'
            && spec.COLOR_STOPS.every(([n,...rgb])=>spec.scoreToRGB(n).join()===rgb.join())
            && document.querySelector('.hud-leg-note').innerText.trim()
            && app.engine3d.climateOpacity === +document.querySelector('#rangeOpacity').value/100;
    }""")

    if not mobile:
        # Switch units without silently changing the untouched endpoint or score.
        previous = state("s.computeSeq")
        hit('[data-unit="F"]')
        page.eval_on_selector("#rangeLow", """slider => {
            slider.value = 55;
            slider.dispatchEvent(new Event('input', {bubbles:true}));
            slider.dispatchEvent(new Event('change', {bubbles:true}));
        }""")
        page.wait_for_function("""seq => app.state.computeSeq > seq && !app.state.ranksPending
            && !app.state._gpuFastDragActive && !app.state._settleTimer""", arg=previous)
        assert abs(state("s.params.loC") - 115 / 9) < 1e-6
        score = state("s.rankedById.get(8296).score")
        hit('[data-unit="C"]')
        assert state("s.params.hiC") == 26
        assert state("s.rankedById.get(8296).score") == score
        assert page.inner_text("#bandReadout") == "12.8–26 °C"
        hit("#btnResetParams")
        page.wait_for_function("!app.state.ranksPending && app.state.params.loC===9")
        find("昆明市")
        assert "#161" in page.inner_text("#dnaSub")
        page.focus("#find")
        page.press("#find", "Escape")
        assert page.is_visible("#dnaCard")
    panel("board")
    hit("#filterRanks")
    for query, expected in [("Xi An", "西安"), ("Xun Dian", "寻甸"), ("尋甸", "寻甸"), ("Kūn míng", "昆明")]:
        page.fill("#citySearch", query)
        assert state("s.filtered[0]?.city.zh") == expected, query
    page.fill("#citySearch", "")
    page.select_option("#selGeoCountry", "CHN")
    assert state("s.scopeCount") == 2109
    if not mobile:
        assert "#3" in page.inner_text("#dnaSub")
        hit("#btnSortDir")
        assert "#2107" in page.inner_text("#dnaSub")
        hit("#btnSortDir")
        hit("#dnaClose")
    panel("map")
    for name in ["昆明", "东京"]:
        find(name)
        hit("#btnPinCompare")
        hit("#dnaClose")
    if mobile:
        panel("compare")
    else:
        hit("#btnCompareOpen")
    assert state("app.cityCompare._lastProfiles.map(c => c.rank)") == [3, None]
    hit("#btnCmpExport")
    with page.expect_download() as download:
        hit("#exportZip")
    with zipfile.ZipFile(download.value.path()) as archive:
        rows = list(csv.DictReader(io.StringIO(archive.read("comparison.csv").decode("utf-8-sig"))))
        assert [(r["city_id"], r["rank"]) for r in rows] == [("8296", "3"), ("6030", "")]
        assert all(float(r["score"]) > 0 for r in rows)
    download.value.delete()
    page.fill("#cmpSearchInput", "马累")
    hit("#cmpSearchDrop .cmp-drop-row:first-child")
    page.press("#cmpSearchInput", "Enter")
    assert state("s.compareList.map(c=>c.city.id)") == [8296, 6030, 152]
    hit("#btnCmpClose")
    find("玉门")
    original = [page.inner_text(sel) for sel in ("#dnaTitle", "#dnaSub")]
    assert original[0] == "玉门" and "2245" in original[1]
    hit("#shareCity")
    link = page.evaluate("window.shared")
    assert link.startswith(base) and "id=-2148" in link
    page.goto("about:blank")
    page.goto(link, wait_until="domcontentloaded")
    page.wait_for_selector("#dnaCard")
    assert original == [page.inner_text(sel) for sel in ("#dnaTitle", "#dnaSub")]
    hit("#dnaClose")
    if not mobile:
        # Reproduce the hand-off from the drag preview before its timer fires.
        ready = page.evaluate("""async () => {
            const a = window.__EARTH_V2__;
            const drag = a.recomputeAll({fastDrag:true});
            a.startWeeklyPlayback(1);
            a.stopSeasonPlayback(true);
            await drag;
            await a.applyWeeklyFrame(2);
            return !a.state.ranksPending && !document.getElementById('btnExport').disabled;
        }""")
        assert ready, "Weekly export stayed disabled after a drag"
        hit("#btnWeekClose")
        page.wait_for_function("!__EARTH_V2__.state.ranksPending")
    page.select_option("#langSelect", "ar")
    page.wait_for_function("document.documentElement.dir==='rtl'")
    panel("prefs")
    page.wait_for_selector("#bandFill")
    assert page.evaluate("""() => {
        const slider = document.querySelector('#rangeLow'), bar = document.querySelector('#bandFill');
        const r = slider.getBoundingClientRect();
        const fraction = (+slider.value - +slider.min) / (+slider.max - +slider.min);
        return getComputedStyle(slider).direction === 'rtl' &&
          Math.abs((r.right - bar.getBoundingClientRect().right) - (7.5 + (r.width-15)*fraction)) < 2;
    }""")
    # Nam Co crosses the join between two hydro tiles. The joint should
    # remain open water. The shallows must follow the actual shore.
    page.evaluate("__EARTH_V2__.engine3d.flyTo(30.73,90.65,0.04,22,0,50)")
    page.wait_for_function("__EARTH_V2__.engine3d.hydroTiles.hasData")
    assert page.evaluate("""async () => {
        const layer = __EARTH_V2__.engine3d.hydroTiles;
        const [west, east] = await layer.bridge.rasterBatch('hydro', [[9,384,210],[9,385,210]]);
        const green = p => (p >> 5) & 63;
        const lake = p => (p >> 11) === 31;
        const y = 19 * 256;
        const line = west.pixels.subarray(y, y + 256);
        const shore = line.findIndex(lake, 75);
        const a = line[255], b = east.pixels[y];
        return shore > 75 && shore < 190 && green(line[shore]) < green(line[shore+15])
          && lake(a) && lake(b) && green(a) === 63 && green(b) === 63;
    }"""), "Lake tint or tile seam"
    assert not errors, errors
    page.context.close()
    print("Mobile" if mobile else "Desktop", "search, ranking, comparison, CSV, shared links and RTL passed.")


if __name__ == "__main__":
    with Server(("127.0.0.1", 0), Preview) as server, sync_playwright() as pw:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(headless=True, executable_path=os.environ.get("COMFORT_CHROMIUM"),
                                         args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            for mobile in (False, True):
                exercise(browser, f"http://127.0.0.1:{server.server_port}/", mobile)
            browser.close()
        finally:
            server.shutdown()
            thread.join()
