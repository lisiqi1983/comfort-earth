"""Check cold season playback, cached loops, and agreement with a paused week."""
import os
import sys
import time
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.preview import Preview, Server


class SlowMonth(Preview):
    def do_GET(self):
        if "/monthly/" in self.path:
            time.sleep(0.35)
        super().do_GET()


def exercise(browser, url, mobile, mode, method="comfort"):
    page = browser.new_page(viewport={"width": 390 if mobile else 1440, "height": 844 if mobile else 900},
                            is_mobile=mobile, has_touch=mobile, locale="zh-CN" if mobile else "en-US")
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(90000)
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_function("window.__EARTH_V2__?.state.ranked.length===12140 && document.body.classList.contains('loaded')")
    page.evaluate("""([mode,method])=>{
        window.app=__EARTH_V2__;
        window.s=app.state;
        app.switchMode(mode,method);
    }""", [mode, method])
    page.wait_for_function("!s.ranksPending")
    page.evaluate("""() => {
        window.framesSeen=[];
        window.flashes=0;
        window.months=()=>performance.getEntriesByType('resource').filter(r=>r.name.includes('/monthly/')).length;
        const box=document.getElementById('busy');
        new MutationObserver(()=>{if(!box.hidden)flashes++}).observe(box,{attributes:true,attributeFilter:['hidden']});
        document.addEventListener('earth:ranks',()=>{
            if(s.animPlaying && !s.ranksPending) framesSeen.push([s.currentWeek,months(),performance.now()]);
        });
    }""")
    if mobile:
        page.tap("#mobileNav [data-open=prefs]")
        page.tap("#btnPlayMonths")
    else:
        page.click("#btnPlayMonths")
    page.wait_for_function("framesSeen.length>0")
    assert page.evaluate("""() => {
        const clock=seasonClock.getBoundingClientRect(), modes=modeSwitch.getBoundingClientRect();
        return clock.width>0 && clock.top>=modes.bottom && clock.left>=0 && clock.right<=innerWidth;
    }"""), "Mode selector overlaps the date"
    count = 105 if mode == "thermal" else 10
    page.wait_for_function("framesSeen.length>= " + str(count))
    frames = page.evaluate("framesSeen")
    assert all(f[1] == 12 for f in frames), frames[:3]
    assert all(b[0] == a[0] % 52 + 1 for a, b in zip(frames, frames[1:])), frames
    gaps = [round(b[2]-a[2]) for a, b in zip(frames, frames[1:])]
    print(mode, method, "touch" if mobile else "desktop", len(frames), "weeks, median/max gap (ms)",
          sorted(gaps)[len(gaps)//2], max(gaps), flush=True)
    result = page.evaluate("""async () => {
        const c=app.comfort, week=s.currentWeek, pixels=c.gridScores.slice(), tex=c.texRGBA.slice();
        const scores=new Map(s.ranked.map(r=>[r.city.id,r.score]));
        const ok=await app.pauseForDetails();
        const diff=s.ranked.filter(r=>!(Math.abs(r.score-scores.get(r.city.id))<=1e-6));
        // Rebuild the static reference from the four source distributions,
        // bypassing the playback cache even on browsers that retain it.
        const br=(await import('./src/algo/scoring_engine.js')).weekToMonthBracket(week);
        for(const m of [br.mPrev,br.m0,br.m1,br.mNext]){
            const cdf=c.monthlyCdfs[m];
            if(cdf.profile)await cdf.score(c.quarterPlan(s.params).vectors.penVec,()=>{},()=>true);
        }
        c.computeWeeklyFrame(week,s.params,{skipAltitudeInTexture:app.engine3d.altitudeShader});
        return {ok, week:s.currentWeek===week, grid:c.gridScores.every((x,i)=>Object.is(x,pixels[i])),
            texture:c.texRGBA.every((v,i)=>v===tex[i]), cities:diff.length, flashes};
    }""")
    assert result == dict(ok=True, week=True, grid=True, texture=True, cities=0, flashes=0), result
    assert page.evaluate("""async () => {
        const old=s.currentWeek, n=months();
        await app.startWeeklyPlayback(old);
        return !s.ranksPending && s.animPlaying && !flashes && months()===n && s.currentWeek===old;
    }""")
    page.evaluate("""() => {
        for(const week of [42,16,52]){
            rangeWeek.value=week;
            rangeWeek.dispatchEvent(new Event('input'));
        }
    }""")
    page.wait_for_function("!s.ranksPending && !s.animPlaying && s.currentWeek===52 && !s.liteRanks")
    assert page.evaluate("flashes===0 && !btnExport.disabled && s.ranked[0].losses!=null")
    page.click("#btnWeekClose")
    page.wait_for_function("!s.ranksPending && !s.weeklyMode")
    assert page.evaluate("s.params.start===1 && s.params.end===12 && !s.animPlaying")
    assert not errors, errors
    page.close()


def interrupted(browser, url):
    page = browser.new_page()
    page.set_default_timeout(60000)
    page.goto(url)
    page.wait_for_function("window.__EARTH_V2__?.state.ranked.length===12140")
    page.evaluate("window.app=__EARTH_V2__;window.s=app.state;btnPlayMonths.click();btnWeekClose.click()")
    page.wait_for_function("!s.ranksPending && !s.weeklyMode && !s.animPlaying")
    page.route("**/monthly/*.gfz*", lambda route: route.abort(), times=1)
    page.click("#btnPlayMonths")
    page.wait_for_selector("#waiting .retryAction")
    assert page.evaluate("!s.animPlaying && busy.hidden")
    page.click("#waiting .retryAction")
    page.wait_for_function("s.animPlaying && !s.ranksPending && s.liteRanks")
    page.evaluate("app.selectCityEntry(s.rankedById.get(8296),false)")
    page.wait_for_function("!s.animPlaying && !s.ranksPending && !dnaCard.hidden && s.probe.entry.city.id===8296")
    assert page.evaluate("!s.liteRanks && waiting.hidden && busy.hidden")
    page.close()
    print("Cancellation, retry and point inspection passed.", flush=True)


if __name__ == "__main__":
    with Server(("127.0.0.1", 0), SlowMonth) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.environ.get("COMFORT_CHROMIUM"),
                                     args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        base = f"http://127.0.0.1:{server.server_port}/"
        try:
            exercise(browser, base, True, "thermal")
            exercise(browser, base, False, "travel", "windows")
            exercise(browser, base, True, "livable")
            interrupted(browser, base)
        finally:
            browser.close()
            server.shutdown()
