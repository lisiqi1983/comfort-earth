"""Run the sharing round trip on a preview or deployed site with Playwright Chromium.

python tests/verify_share.py [http://localhost:8782/] [--case viewport-wide ...]
Set COMFORT_CHROMIUM to use an existing Chromium executable. Every recipient
opens in a fresh browser context, without the sender's cache or local storage.
"""
import argparse
import os
from contextlib import contextmanager
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright


CASES = ('board', 'board-search', 'city', 'countries', 'viewport-wide', 'viewport-narrow', 'gazetteer', 'point',
         'comparison', 'zone', 'winter', 'week', 'travel', 'livable', 'living-default', 'travel-default')
READY = """() => {
    const s = window.__EARTH_V2__?.state;
    return document.body.classList.contains('loaded') && s?.ranked.length &&
           !s.ranksPending && !s._gpuFastDragActive && !s._settleTimer;
}"""
SNAPSHOT = """comparison => {
    const a = window.__EARTH_V2__, s = a.state, q = s.probe;
    const el = id => document.getElementById(id);
    const label = id => el(id).textContent.trim();
    const value = id => el(id).value;
    const on = id => el(id).classList.contains('on');
    const prefs = {
        lang:document.documentElement.lang, params:s.params, mode:document.querySelector('#modeSwitch .on').dataset.mode,
        filters:[s.cityRule,s.rankView,s.scope,s.geoRegion,s.geoCountry,s.sortDir,s.viewportOnly],
        controls:['selStartM','selEndM','selYears','selScope','selGeoRegion','selGeoCountry'].map(value),
        band:label('bandReadout'), week:s.weeklyMode?[s.currentWeek,s._preWeeklyRange,label('weekLabel')]:null,
        viewport:on('btnViewportOnly'), frame:s.viewportOnly?s.rankedFrame:null, count:s.scopeCount,
        board:s.scopedCities.map(r=>[r.city.id,r._scopedRank,r.score.toFixed(2)].join(':'))
    };
    if (s.rankView==='countries') {
        prefs.countries = s.rankedCountries.map(g=>[g.iso3,g.rank,g.score.toFixed(2),g.bestCity.city.id]);
    }
    if (!q && !comparison) return prefs;
    if (comparison) {
        return {...prefs, context:label('cmpContextPill'), chips:label('cmpSelectedBar'),
            points:s.compareList.filter(r=>r.kind==='point').map(r=>[r.lat,r.lon,r.elevOverrideM]),
            rows:a.cityCompare._lastProfiles.map(r=>[r.kind,r.city?.id??null,r.shortName,r.row,r.col,
                r.score.toFixed(2),r.rank,Math.round(r.elevM)])};
    }
    return {...prefs, title:label('dnaTitle'), subtitle:label('dnaSub'), metrics:label('dnaKpis'),
        distribution:label('dnaBandStat'), environment:label('dnaEnvStat'),
        id:q.cityId??q.gazCity?.id??null, zone:q.zoneIdx,
        location:[q.row,q.col,q.clickLatLon??null,q.demElev??null],
        rank:q.zoneIdx==null?s.rankedById.get(q.cityId)?._scopedRank??null:null};
}"""


@contextmanager
def visit(browser, url, mobile):
    platform = 'Android 13; Mobile' if mobile else 'Windows NT 10.0; Win64; x64'
    agent = (f'Mozilla/5.0 ({platform}) AppleWebKit/537.36 (KHTML, like Gecko) '
             f'Chrome/{browser.version} Safari/537.36 ComfortEarthQA/1.0')
    context = browser.new_context(
        user_agent=agent, locale='zh-CN', is_mobile=mobile, has_touch=mobile,
        viewport={'width': 360 if mobile else 1440, 'height': 680 if mobile else 900})
    try:
        page = context.new_page()
        page.set_default_timeout(90000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        # Exercise both real copy buttons without touching the operating system clipboard.
        page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
            value: {writeText: async href => { window.copiedLink = href; }}
        })""")
        page.goto(url, wait_until='domcontentloaded')
        page.wait_for_function(READY)
        yield page
        assert not errors, errors
    finally:
        context.close()


def find(page, query):
    page.fill('#find', query)
    page.click('#suggestions button:first-of-type')
    page.wait_for_selector('#dnaCard')


def choose_point(page):
    # Aim the real map at a sparsely populated area of the Tibetan Plateau.
    page.evaluate('window.__EARTH_V2__.engine3d.flyTo(33.4, 88.75, .065, 0, 0, 1)')
    page.wait_for_function('!window.__EARTH_V2__.engine3d.camera.animKey')
    page.mouse.click(720, 450)
    # Single clicks resolve after the map's double-click detection interval.
    page.wait_for_function('Boolean(window.__EARTH_V2__.state.probe?.clickLatLon)', timeout=12000)


def prepare(page, case):
    if case == 'board-search':
        page.click('#rankViewSwitch [data-view=countries]')
        page.select_option('#selGeoRegion', 'cont:AS')
        page.click('#filterRanks')
        page.fill('#citySearch', '中国')
        page.click('#filterRanks')
        return
    if case == 'board':
        page.click('#rankViewSwitch [data-view=countries]')
        page.select_option('#selScope', 'major')
        page.select_option('#selGeoRegion', 'cont:AS')
        page.select_option('#selGeoCountry', 'MDV')
        assert page.evaluate("window.__EARTH_V2__.state.scopeCount===0")
        assert page.is_disabled('#btnExport')
        assert page.evaluate("window.__EARTH_V2__.state.rankView==='cities'")
        page.click('#rankViewSwitch [data-view=countries]')
        assert page.input_value('#selGeoCountry') == 'all'
        page.select_option('#selGeoCountry', 'CHN')
        return
    if case in ('viewport-wide', 'viewport-narrow'):
        if case == 'viewport-narrow':
            page.click('#mobileNav [data-open=board]')
        page.click('#filterRanks')
        page.click('#btnViewportOnly')
        if case == 'viewport-narrow':
            page.click('#mobileNav [data-open=map]')
        find(page, '昆明')
        # The viewport filter is debounced after the camera has stopped.
        page.wait_for_function("""() => {
            const a = window.__EARTH_V2__, c = a.engine3d.camera;
            return !c.animKey && a.state.rankedFrame?.slice(0,5).every(
                (v,i)=>v===[c.lat,c.lon,c.dist,c.pitch,c.heading][i]);
        }""")
        return
    if case == 'gazetteer':
        find(page, '玉门')
        return
    if case == 'point':
        choose_point(page)
        return
    if case == 'comparison':
        page.click('#filterRanks')
        page.select_option('#selGeoCountry', 'CHN')
        choose_point(page)
        page.click('#btnPinCompare')
        page.click('#dnaClose')
        for query in ['昆明', '东京', '玉门', '马累', '北京']:
            find(page, query)
            page.click('#btnPinCompare')
            page.click('#dnaClose')
        page.click('#btnCompareOpen')
        return
    if case == 'city':
        page.click('#filterRanks')
        page.select_option('#selGeoCountry', 'CHN')
        page.click('#btnSortDir')
    elif case == 'countries':
        page.click('#filterRanks')
        page.select_option('#selScope', 'major')
        page.wait_for_function(READY)
        page.select_option('#selGeoRegion', 'cont:AS')
        page.click('#cityRuleSwitch [data-rule=max]')
        page.click('#rankViewSwitch [data-view=countries]')
    elif case in ('winter', 'week'):
        page.click('[data-preset=winter]')
        page.wait_for_function(READY)
        if case == 'week':
            assert page.evaluate('window.__EARTH_V2__.applyWeeklyFrame(31)')
    elif case == 'travel':
        page.click('#modeSwitch [data-mode=travel]')
        page.click('[data-tpreset=summer]')
        page.click('#methodSwitch [data-method=windows]')
        page.click('[data-unit=F]')
        page.eval_on_selector('#rangeLow', """slider => {
            slider.value = 55;
            slider.dispatchEvent(new Event('input', {bubbles:true}));
            slider.dispatchEvent(new Event('change', {bubbles:true}));
        }""")
        page.wait_for_function('Math.abs(window.__EARTH_V2__.state.params.loC - 115/9)<1e-6')
    elif case == 'livable':
        page.click('#modeSwitch [data-mode=livable]')
        page.click('[data-lpreset=cleanair]')
        assert page.locator('#cityRuleSwitch .on').get_attribute('data-rule') == 'top30'
    elif case == 'zone':
        page.select_option('#selYears', '2021-2025')
    page.wait_for_function(READY)
    find(page, '昆明')
    if case == 'zone':
        page.click('#zonePills button:last-child')


def capture(page, case):
    comparison = case == 'comparison'
    page.wait_for_function(READY)
    if case == 'board-search':
        page.wait_for_selector('#citySearch')
        assert page.input_value('#citySearch') == '中国'
        data = page.evaluate(SNAPSHOT, False)
        assert data['filters'][1:5] == ['countries','all','cont:AS','all']
        assert page.locator('#rankRows [data-iso3]').count() == 1
        assert page.locator('#rankRows [data-iso3=CHN]').count() == 1
        assert len(data['countries']) == 48
        return data
    if case == 'board':
        page.wait_for_selector('#selGeoCountry')
        data = page.evaluate(SNAPSHOT, False)
        assert data['filters'][1:5] == ['cities','major','cont:AS','CHN']
        assert data['count'] == 78 and data['board'][0].startswith('8296:1:')
        return data
    page.wait_for_selector('#compareDialog[open]' if comparison else '#dnaCard')
    data = page.evaluate(SNAPSHOT, comparison)
    assert data['count'] == len(data['board']) > 0
    if case == 'city':
        assert data['count'] == 2109
        assert data['id'] == 8296 and data['rank'] == 2107 and '#2107' in data['subtitle']
    elif case == 'countries':
        assert data['filters'][:4] == ['max', 'countries', 'major', 'cont:AS']
        assert len(data['countries']) > 1 and data['rank'] and data['count'] < 12140
    elif case.startswith('viewport'):
        assert data['viewport'] and data['frame'] and data['count'] < 12140 and data['rank']
    elif case == 'gazetteer':
        assert data['id'] == -2148 and data['rank'] is None and '玉门' in data['title']
    elif case == 'point':
        assert data['id'] is None and data['location'][2] and data['rank'] is None
    elif case == 'comparison':
        rows = data['rows']
        assert data['count'] == 2109 and len(rows) == 6 and rows[0][0] == 'point'
        assert [r[1] for r in rows[1:5]] == [8296, 6030, -2148, 152]
        assert [r[6] for r in rows[:5]] == [None, 3, None, None, None]
    elif case == 'zone':
        assert data['zone'] is not None and data['controls'][2] == '2021-2025'
    elif case == 'winter':
        assert data['controls'][:2] == ['12','2'] and data['band'] == '15–28 °C'
    elif case == 'week':
        assert data['week'][:2] == [31, {'start':12,'end':2}]
    elif case == 'travel':
        assert data['mode'] == 'travel' and data['params']['method'] == 'windows'
        assert data['controls'][:2] == ['7','8'] and data['band'].startswith('55–')
    elif case == 'livable':
        assert data['mode'] == 'livable' and data['filters'][0] == 'top30'
        assert data['params']['airWeight'] == .4 and data['params']['timing'] == 'routine', data['params']
    return data


def link_from(page, case):
    if case in ('comparison', 'viewport-wide', 'travel'):
        page.click('#posterCompare' if case == 'comparison' else '#posterCity')
        page.wait_for_function("document.querySelector('#posterDialog img')?.naturalWidth===1200")
        page.click('#posterDialog footer button:last-child')
    else:
        page.click('#shareBoard' if case in ('board','board-search') else '#shareCity')
    page.wait_for_function('Boolean(window.copiedLink)')
    url = page.evaluate('window.copiedLink')
    parsed = urlsplit(url)
    assert parsed.netloc == urlsplit(page.url).netloc
    assert parse_qs(parsed.query) == {'lang':['zh-Hans']} and parsed.fragment.startswith('v=1&')
    assert 'qa_private' not in url
    return url


def exercise(browser, base, case):
    print('Checking', case, flush=True)
    if case in ('living-default', 'travel-default'):
        mode = 'livable' if case == 'living-default' else 'travel'
        with visit(browser, base + '?lang=zh-Hans', False) as sender:
            sender.click(f'#modeSwitch [data-mode={mode}]')
            sender.wait_for_function(READY)
            expected = sender.evaluate(SNAPSHOT, False)
            assert expected['filters'][0] == ('top30' if mode == 'livable' else 'all100')
        url = base + '?lang=zh-Hans#v=1&board=1&mode=' + mode
        with visit(browser, url, True) as recipient:
            actual = recipient.evaluate(SNAPSHOT, False)
            assert actual == expected, (case, [k for k in expected if expected[k] != actual[k]])
        return
    with visit(browser, base + '?lang=zh-Hans&utm_source=qa_private', case == 'viewport-narrow') as sender:
        prepare(sender, case)
        expected = capture(sender, case)
        url = link_from(sender, case)
        if expected['viewport']:
            frame = parse_qs(urlsplit(url).fragment)['vp'][0]
            assert list(map(float, frame.split(','))) == expected['frame'], (case, 'encoded viewport', frame, expected['frame'])
    with visit(browser, url, case != 'viewport-narrow') as recipient:
        actual = capture(recipient, case)
        if case == 'viewport-narrow':
            # The recipient keeps the sender's extent until navigating elsewhere.
            assert recipient.evaluate("!!window.__EARTH_V2__.state.sharedFrame")
            find(recipient, '巴黎')
            recipient.wait_for_function("""() => {
                const {state:s,engine3d:g}=window.__EARTH_V2__;
                return !s.sharedFrame && !g.camera.animKey && s.viewportOnly &&
                    s.rankedFrame[0] === g.camera.lat && s.rankedFrame[1] === g.camera.lon &&
                    s.probe?.entry?.city.iso3 === 'FRA' && s.probe.entry._scopedRank > 0;
            }""", timeout=15000)
    if expected['count'] != actual['count']:
        def ids(data):
            return {row.split(':')[0] for row in data['board']}
        raise AssertionError((case, 'count', expected['count'], actual['count'], expected['frame'], actual['frame'],
                              'changed IDs', sorted(ids(expected) ^ ids(actual))[:8]))
    for key, value in expected.items():
        other = actual[key]
        if key == 'board' and value != other:
            mismatch = next((i for i, (a,b) in enumerate(zip(value,other)) if a!=b), min(len(value),len(other)))
            raise AssertionError((case, 'board', mismatch, value[mismatch:mismatch+2], other[mismatch:mismatch+2]))
        assert value == other, (case, key, value, other, expected.get('points'), actual.get('points'))
    print(f"Passed {case}: {actual['count']} ranked cities, {len(url)} URL characters", flush=True)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('base', nargs='?', default='http://localhost:8782/')
    args.add_argument('--case', nargs='+', choices=CASES, default=CASES)
    opts = args.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=os.getenv('COMFORT_CHROMIUM'),
                                     args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        try:
            for case in opts.case:
                exercise(browser, opts.base.rstrip('/')+'/', case)
        finally:
            browser.close()
