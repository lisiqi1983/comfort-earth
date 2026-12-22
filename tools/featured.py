"""Recompute the featured subset using the same browser scorer as the globe."""
from pathlib import Path
import json
import os
import sys
from threading import Thread
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tools.preview import Server, Preview

# Stable, explicitly curated routing and display names. Unit of population is people.
NAMES = """11738 Shanghai
11306 Guangzhou
9020 Beijing
11478 Shenzhen
12128 Taipei
11632 Suzhou
11700 Hangzhou
10474 Wuhan
9414 Tianjin
8833 Chongqing
11254 Nanjing
6602 Chengdu
8371 Xi'an
9574 Zhengzhou
9738 Harbin
10816 Qingdao
10588 Changsha
10166 Nanning
8296 Kunming
11994 Xiamen
12022 Fuzhou
11040 Sanya
5909 Lijiang
3366 Lhasa
7020 Panzhihua
9300 Guiyang
8354 New York
1725 Los Angeles
6237 Houston
7747 Chicago
1233 San Francisco
7289 Miami
6032 Denver
2295 San Diego
5386 Seattle
1 Honolulu
5938 London
3388 Manchester
2925 Toronto
3645 Montreal
341 Vancouver
5576 Berlin
5337 Munich
3440 Madrid
5068 Barcelona
2994 Paris
4068 Lyon
1848 Milan
4156 Rome
2139 Sydney
1634 Melbourne
330 Perth
6030 Tokyo
4490 Osaka
334 Sapporo
332 Seoul
3878 Busan
8364 New Delhi
7945 Mumbai
11821 Kolkata
2286 Bangkok
160 Chiang Mai
5590 Jakarta
8038 Denpasar
7303 São Paulo
7935 Rio de Janeiro
5439 Mexico City
3664 Johannesburg
413 Cape Town
1005 Auckland
1754 Amsterdam
4435 Cairo
2076 Casablanca
2033 Nairobi
4459 Buenos Aires
2626 Istanbul
865 Dubai
309 Abu Dhabi
1668 Zurich
60 Geneva
217 Lisbon
1030 Porto
2524 Quito
3883 Bogotá
2525 Medellín
1987 Lima
5435 Ho Chi Minh City
1975 Hanoi
1629 Kuala Lumpur
2369 Manila
165 Singapore
152 Malé
2485 Moscow
833 Athens
1054 Vienna
1672 Stockholm
931 Oslo
680 Copenhagen"""
PAIRS = [[11738,11040],[5068,1725],[8296,5909],[9020,11738],[11306,11478],
         [6602,8833],[11700,11632],[8296,11040],[11994,11040],[6030,4490],
         [2286,160],[5938,2994],[8354,1725],[1233,1725],[217,5068],
         [341,5386],[2925,341],[2139,1634],[3440,5068],[165,2286],[2524,1],[1987,1]]

def generate(browser, url):
    import unicodedata
    names = {int(row.split(' ',1)[0]):row.split(' ',1)[1] for row in NAMES.splitlines()}
    page = browser.new_page(locale='zh-CN',viewport={'width':480,'height':760})
    page.goto(url+'?lang=zh-Hans',wait_until='domcontentloaded')
    page.wait_for_function("window.__EARTH_V2__?.state.ranked.length===12140 && document.body.classList.contains('loaded')", timeout=90000)
    rows, lists = page.evaluate("""async ids => {
      const a = __EARTH_V2__, s = a.state, I = (await import('./src/app/i18n.js')).EarthI18N;
      const get = id => s.rankedById.get(id);
      const waitSettled = async (pred) => {
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          if (!s.ranksPending && s.ranked.length === 12140 && (!pred || pred())) return;
          await new Promise(r => setTimeout(r, 40));
        }
        throw Error('Timed out waiting for rankings');
      };
      const zhNames = new Map();
      for (const e of s.ranked) {
        zhNames.set(e.city.id, { zh: I.cityName(e.city), countryZh: I.countryName(e.city) });
      }
      const meta = ids.map(id => {
        const {city, rank, score} = get(id);
        const zn = zhNames.get(id);
        return {
          id, iso3: city.iso3, region: city.continent, zh: zn.zh, countryZh: zn.countryZh,
          rank, score, lat: city.lat, lon: city.lon, pop: Math.round(city.pop_k * 1000), months: []
        };
      });
      await a.applyLanguage('en');
      const enNames = new Map();
      for (const e of s.ranked) {
        enNames.set(e.city.id, { en: I.cityName(e.city), countryEn: I.countryName(e.city) });
      }
      for (const item of meta) item.countryEn = enNames.get(item.id).countryEn;

      const change = async params => {
        Object.assign(s.params, params);
        await a.recomputeAll();
        if (s.ranksPending || s.ranked.length !== 12140) throw Error('Incomplete scores');
      };
      const snapshotTop25 = () => s.ranked
        .filter(e => e.city.pop_k >= 1000)
        .sort((x, y) => x.rank - y.rank || y.city.pop_k - x.city.pop_k || x.city.id - y.city.id)
        .slice(0, 25)
        .map((e, idx) => {
          const zn = zhNames.get(e.city.id);
          const en = enNames.get(e.city.id);
          return {
            id: e.city.id,
            rank: e.rank,
            majorRank: idx + 1,
            score: e.score,
            en: en.en,
            zh: zn.zh,
            countryEn: en.countryEn,
            countryZh: zn.countryZh,
            pop: Math.round(e.city.pop_k * 1000),
          };
        });

      // 1. Thermal default Top 25 (major >= 1M)
      const listDefs = {
        'best-weather': snapshotTop25(),
      };

      // 2. Thermal warm band & 12 monthly scores (kept identical to previous schema)
      await change({loC: 13, hiC: 29.5});
      for (const x of meta) x.warm = get(x.id).score;
      for (let m = 1; m <= 12; m++) {
        await change({start: m, end: m, loC: 9, hiC: 26});
        for (const x of meta) x.months.push(get(x.id).score);
      }

      // 3. Official Winter preset (Dec-Feb, 15-28°C)
      document.querySelector('[data-preset="winter"]').click();
      await waitSettled(() => s.params.mode === 'thermal' && s.params.start === 12 && s.params.end === 2);
      listDefs['winter-sun'] = snapshotTop25();

      // 4. Official Summer preset (Jun-Aug)
      document.querySelector('[data-preset="summer"]').click();
      await waitSettled(() => s.params.mode === 'thermal' && s.params.start === 6 && s.params.end === 8);
      listDefs['summer-escape'] = snapshotTop25();

      // 5. Travel default (all100, Jan-Dec full year!)
      a.switchMode('travel');
      await waitSettled(() => s.params.mode === 'travel');
      document.querySelector('[data-tpreset="official"]').click();
      await waitSettled(() => s.params.mode === 'travel' && s.cityRule === 'all100' && s.params.start === 1 && s.params.end === 12);
      for (const x of meta) {
        const e = get(x.id);
        x.travelRank = e.rank;
        x.travelScore = e.score;
      }

      // 6. Living default (top30) + env drivers for featured cities & all Top-25 entries
      a.switchMode('livable');
      await waitSettled(() => s.params.mode === 'livable' && s.cityRule === 'top30');
      const envOf = id => {
        const e = get(id);
        return {
          pm25: Number.isFinite(e.diag.pm25) ? Math.round(e.diag.pm25 * 10) / 10 : null,
          elev: Math.round(e.diag.elevM || 0),
          hotNights: Math.round((e.diag.hotNights || 0) * 10) / 10,
        };
      };
      for (const x of meta) {
        const e = get(x.id);
        const env = envOf(x.id);
        x.livingRank = e.rank;
        x.livingScore = e.score;
        x.pm25 = env.pm25;
        x.elev = env.elev;
        x.hotNights = env.hotNights;
        x.losses = {
          thermal: Math.round(e.losses.thermal * 10) / 10,
          rain: Math.round(e.losses.rain * 10) / 10,
          air: Math.round(e.losses.air * 10) / 10,
          alt: Math.round(e.losses.alt * 10) / 10,
        };
      }
      listDefs['most-livable-climate'] = snapshotTop25();
      for (const items of Object.values(listDefs)) {
        for (const item of items) {
          Object.assign(item, envOf(item.id));
        }
      }
      return [meta, listDefs];
    }""", list(names))
    page.close()
    for x in rows:
        x['en']=names[x['id']]
        x['slug']=unicodedata.normalize('NFKD',x['en']).encode('ascii','ignore').decode().lower().replace("'",'').replace(' ','-')
        x['months']=[round(v,5) for v in x['months']]
        for k in ('score','warm','travelScore','livingScore'):x[k]=round(x[k],5)
        assert all(0<=v<=100 for v in x['months']+[x['score'],x['warm'],x['travelScore'],x['livingScore']])
    for key, items in lists.items():
        assert len(items) == 25, (key, len(items))
        for item in items:
            if item['id'] in names:
                item['en'] = names[item['id']]
            item['score'] = round(item['score'], 5)
            assert 0 <= item['score'] <= 100
    return {'cities':rows,'pairs':PAIRS,'lists':lists}

if __name__=='__main__':
    with Server(('127.0.0.1',0),Preview) as server, sync_playwright() as pw:
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            browser=pw.chromium.launch(executable_path=os.environ.get('COMFORT_CHROMIUM'),headless=True,
                args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
            data=generate(browser,f'http://127.0.0.1:{server.server_port}/')
            browser.close()
            out = ROOT / 'pages/featured.json'
            out.parent.mkdir(exist_ok=True)
            out.write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n',encoding='utf-8',newline='\n')
            print(len(data['cities']),len(data['pairs']))
        finally:
            server.shutdown()
            thread.join()
