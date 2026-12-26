"""Optional end-to-end checks with an isolated Playwright Chromium profile."""
import argparse
import csv
import io
import os
import sys
import zipfile
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tools.preview import Preview, Server


def exercise(browser, base, mobile, *, ui_only=False):
    page = browser.new_page(viewport={"width": 360 if mobile else 1440, "height": 680 if mobile else 900},
                            locale="zh-CN", is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(60000)
    errors = []
    page.on("request", lambda req: errors.append(req.url) if any(
        p in req.url for p in ("/data/earth/", "/data/surface_v1/")) else None)
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Inspect the generated link without modifying the host clipboard.
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
        value: {writeText: async value => { window.shared = value; }}
    })""")
    page.goto(base + "?lang=zh-Hans", wait_until="domcontentloaded")
    page.wait_for_function("window.__EARTH_V2__?.state.ranked.length===12140 && document.body.classList.contains('loaded')")
    page.evaluate("window.app = __EARTH_V2__")
    assert page.evaluate("!app.engine3d.surface.worker && !app.engine3d.surface.preview"), "Close-up water at startup"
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
        # Exercise the closed-drawer state independently of the responsive
        # layout, which nests the drawer inside the detail card.
        page.eval_on_selector("#btnCloseZones", "e=>e.click()")
        hit("#modeSwitch [data-mode=livable]")
        page.wait_for_function("!app.state.ranksPending && app.state.params.mode==='livable'")
        assert state("!s.selectedCity && s.probe.entry===s.rankedById.get(8296) && s.cityRule==='top30'")
        hit("#modeSwitch [data-mode=thermal]")
        page.wait_for_function("!app.state.ranksPending && app.state.params.mode==='thermal'")
    panel("board")
    # A country selection is a drill-down, even when starting on the country table.
    hit("#rankViewSwitch [data-view=countries]")
    page.select_option("#selGeoRegion", "cont:AS")
    assert state("[s.filteredCountries.length, s.scopeCount]") == [48, 6980]
    page.select_option("#selGeoCountry", "CHN")
    page.wait_for_function("document.getElementById('listSummary').textContent.includes('2,109 座城市')")
    assert state("[s.rankView, s.geoCountry, s.filtered.length]") == ["cities", "CHN", 2109]
    assert page.locator("#rankViewSwitch [aria-pressed=true]").get_attribute("data-view") == "cities"
    assert page.locator("#rankRows [data-cid]").count() == 60
    assert state("s.filtered.slice(0,3).map(r=>r.city.zh)") == ["泸水", "丽江", "昆明"]
    hit("#btnMore")
    assert page.locator("#rankRows [data-cid]").count() == 120
    hit("#btnExport")
    assert "2,109" in page.inner_text("#exportScope")
    hit("#exportClose")
    hit("#rankViewSwitch [data-view=countries]")
    assert state("[s.geoRegion,s.geoCountry,s.filteredCountries.length]") == ["cont:AS","all",48]
    assert page.input_value("#selGeoCountry") == "all"
    hit("#filterRanks")
    page.fill("#citySearch", "泸水")
    assert state("s.filteredCountries.length") == 0
    assert page.is_disabled("#btnExport")
    page.fill("#citySearch", "CHN")
    assert state("s.filteredCountries.map(c=>c.iso3)") == ["CHN"]
    hit("#filterRanks")
    assert page.is_visible("#citySearch")
    hit("#rankRows [data-iso3=CHN]")
    assert state("[s.rankView,s.geoCountry,s.search,s.filtered.length]") == ["cities","CHN","",2109]
    hit("#filterRanks")
    hit("#btnSortDir")
    hit("#resetFilters")
    assert state("[s.sortDir,s.geoCountry,s.geoRegion,s.filtered.length]") == ["desc","all","all",12140]
    page.evaluate("window.beforeSearch = app.overlay.quadtree")
    for query, expected in [("Ｋｕｎｍｉｎｇ", "昆明"), ("Xi An", "西安"), ("Xun Dian", "寻甸"), ("尋甸", "寻甸"), ("Kūn míng", "昆明")]:
        page.fill("#citySearch", query)
        assert state("s.filtered[0]?.city.zh") == expected, query
    # A city name that matches no country rows must not activate a hidden city.
    page.fill("#citySearch", "寻甸")
    prior = state("s.selectedCity?.city.id")
    hit("#rankViewSwitch [data-view=countries]")
    assert state("s.filteredCountries.length") == 0
    page.press("#citySearch", "Enter")
    assert state("s.rankView") == "countries" and state("s.selectedCity?.city.id") == prior
    hit("#rankViewSwitch [data-view=cities]")
    page.fill("#citySearch", "")
    assert page.evaluate("app.overlay.quadtree === beforeSearch && !app.overlay.searchActive")
    # A fallback place must obey the same filters as ranked cities.
    page.fill("#citySearch", "玉门")
    assert state("s.gazetteerMatches[0]?.city.iso3") == "CHN"
    page.select_option("#selGeoCountry", "FRA")
    assert state("s.gazetteerMatches.length") == 0
    page.select_option("#selGeoCountry", "CHN")
    assert state("s.gazetteerMatches.length") == 1
    page.fill("#citySearch", "")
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
    # Hold the pending state during removal so this test does not depend on network speed.
    page.evaluate("app.state.ranksPending=true; app.cityCompare.renderModal()")
    hit("#cmpSelectedBar .cmp-sel-chip:first-child .cmp-sel-rm")
    assert state("s.compareList.length") == page.locator("#cmpSelectedBar .cmp-sel-chip").count() == 2
    assert not page.is_visible("#cmpContent") and page.is_disabled("#btnCmpExport")
    page.evaluate("app.state.ranksPending=false; app.cityCompare.renderModal()")
    assert page.is_visible("#cmpContent")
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
    # Check actual localized labels after switching from Chinese, including
    # an inherited gazetteer alias and an unrelated homonym in another province.
    assert page.evaluate("""async () => {
        const app = window.__EARTH_V2__;
        const I = app.I18N;
        const {findCities} = await import('./src/app/centres.js');
        await app.applyLanguage('en');
        const s = app.state, city = id => s.catalogById.get(id);
        return I.mapCityName(city(9940))==='Huaihua' && I.mapCityName(city(9300))==='Guiyang'
          && I.cityName(city(9300))==='Guiyang (Guizhou)' && I.cityName(city(10944))==='Guiyang (Hunan)'
          && findCities(s,I,'Guiyang Hunan')[0]?.city.id===10944
          && findCities(s,I,'Yingkou').every(r=>r.city.id!==9940)
          && findCities(s,I,'Yingkou')[0]?.city.id===10170;
    }""")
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
    if not ui_only:
        check_water(page)
    assert not errors, errors
    page.context.close()
    print("Mobile" if mobile else "Desktop", "search, ranking, comparison, CSV, shared links and RTL passed.")


def check_water(page):
    # Nam Co crosses the join between two hydro tiles. The joint should
    # remain open water. The shallows must follow the actual shore.
    page.evaluate("__EARTH_V2__.engine3d.flyTo(30.73,90.65,0.04,22,0,50)")
    page.wait_for_function("__EARTH_V2__.engine3d.hydroTiles.hasData")
    assert page.evaluate("""async () => {
        const layer = __EARTH_V2__.engine3d.hydroTiles;
        const [west, east, river] = await layer.bridge.rasterBatch('hydro', [[9,384,210],[9,385,210],[9,418,210]]);
        const green = p => (p >> 5) & 63;
        const lake = p => (p >> 11) === 31;
        const scale = west.size/256;
        const y = 19 * scale * west.size;
        const line = west.pixels.subarray(y,y+west.size);
        const shore = line.findIndex((p,i)=>i>=75*scale && lake(p));
        const a = line[west.size-1], b = east.pixels[19 * east.size * east.size/256];
        const riverInk = river.pixels.filter(p => (p>>11)===0 && green(p)>31);
        return river.size===768 && river.pixels.length===river.size**2 && riverInk.length>500
          && shore > 75*scale && shore < 190*scale && green(line[shore]) < green(line[shore+15*scale])
          && lake(a) && lake(b) && green(a) === 63 && green(b) === 63;
    }"""), "Lake tint or tile seam"
    page.evaluate("window.app=__EARTH_V2__")
    page.evaluate("app.engine3d.flyTo(30.55,114.30,.0042,0,0,80)")
    page.wait_for_function("!!app.engine3d.surface.preview?.water && !!app.engine3d.surface.layer?.water")
    assert page.evaluate("""() => {
        const e=app.engine3d, {water,ppd,request}=e.surface.layer;
        const maxSpan = Math.max(request.spanX,request.spanY);
        const expected = maxSpan*6000 <= request.maxSize ? 6000 : maxSpan*3000 <= request.maxSize ? 3000 : 1500;
        return ppd===expected && e.gl.isTexture(water) &&
            e.gl.isTexture(e.surface.preview.water) &&
            !e.surface.failure && e.gl.getError()===0;
    }"""), "Near-field water"
    page.evaluate("window.footprint=app.engine3d.surface.preview.water")
    page.evaluate("app.engine3d.flyTo(30.55,114.30,.0052,0,0,90)")
    page.wait_for_function("app.engine3d.surface.layer?.request.dist>.005")
    assert page.evaluate("app.engine3d.surface.preview.water===footprint"), "Footprint dropped during zoom"
    page.evaluate("app.engine3d.flyTo(30.55,114.30,.23,0,0,80)")
    page.wait_for_function("!app.engine3d.surface.worker && !app.engine3d.surface.layer && !app.engine3d.surface.preview")
    print("Lake, river, close-up water and zoom checks passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ui-only", action="store_true", help="Skip water rendering tests that require the full water archive")
    args = parser.parse_args()
    with Server(("127.0.0.1", 0), Preview) as server, sync_playwright() as pw:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(headless=True, executable_path=os.environ.get("COMFORT_CHROMIUM"),
                                         args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            for mobile in (False, True):
                exercise(browser, f"http://127.0.0.1:{server.server_port}/", mobile, ui_only=args.ui_only)
            browser.close()
        finally:
            server.shutdown()
            thread.join()
