"""Build the bilingual city guides in a separate, clean staging directory.

    python -m pip install "Pillow>=11" numpy
    python build_pages.py --input pages/featured.json --output site

Serve the output alongside the globe at /. Installing the v23 data first adds
coastlines to the illustrations. Use CE_FONT_ZH and CE_FONT_EN to specify
installed bold font paths for social media cards on non-Windows systems.
"""

import argparse
import json
import re
from calendar import month_abbr, month_name
from html import escape
from pathlib import Path
from shutil import copyfile

from pages.artwork import card, globe, load_land


ROOT = Path(__file__).resolve().parent
BASE = "https://comfortearth.org"
COUNT = 12_140
LOCALES = {"zh": "zh-Hans", "en": "en"}
SCOPES = {"all": 50_000, "small": 100_000, "mid": 300_000, "large": 500_000, "major": 1_000_000}
REGIONS = {"AS": ("亚洲", "Asia"), "EU": ("欧洲", "Europe"),
           "NA": ("北美洲", "North America"), "SA": ("南美洲", "South America"),
           "AF": ("非洲", "Africa"), "OC": ("大洋洲", "Oceania")}
BOARD = "#v=1&amp;board=1&amp;scope=all&amp;region=all&amp;country=all"


def read_data(path):
    doc = json.loads(path.read_text(encoding="utf-8-sig"))
    cities, pairs, paths = {}, [], set()
    for c in doc["cities"]:
        slug, cid = c["slug"], c["id"]
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug) or slug in ("compare", "earth-view"):
            raise ValueError(f"Invalid slug: {slug}")
        if slug in paths or cid in cities or type(cid) is not int or cid <= 0:
            raise ValueError(f"Invalid or duplicate city: {cid}, {slug}")
        if not all(isinstance(c[k], str) and c[k].strip() for k in ("zh", "en", "countryZh", "countryEn")):
            raise ValueError(f"Missing name: {slug}")
        if not -90 <= c["lat"] <= 90 or not -180 <= c["lon"] <= 180 or not 1 <= c["rank"] <= COUNT:
            raise ValueError(f"Invalid coordinates or rank: {slug}")
        c["region"] = c["region"].removeprefix("cont:")
        if c["region"] not in REGIONS or not re.fullmatch(r"[A-Z]{3}", c["iso3"]) or c["pop"] < SCOPES["all"]:
            raise ValueError(f"Invalid geography or population: {slug}")
        if len(c["months"]) != 12 or not all(0 <= v <= 100 for v in [c["score"], c["warm"], *c["months"]]):
            raise ValueError(f"Invalid score: {slug}")
        cities[cid] = c
        paths.add(slug)
    seen = set()
    for a, b in doc["pairs"]:
        key = frozenset((a, b))
        if len(key) < 2 or key in seen or not key.issubset(cities):
            raise ValueError(f"Unknown or duplicate pair: {a}, {b}")
        seen.add(key)
        pair = (cities[a], cities[b])
        slug = route(pair)
        if slug in paths:
            raise ValueError(f"Duplicate comparison URL: {slug}")
        paths.add(slug)
        pairs.append(pair)
    if not cities:
        raise ValueError("No cities provided")
    return sorted(cities.values(), key=lambda c: c["rank"]), pairs


def route(group):
    if not group:
        return ""
    return ("compare/" if len(group) == 2 else "") + "-".join(c["slug"] for c in group) + "/"


def peaks(city):
    return sorted(range(12), key=lambda i: -city["months"][i])


def points(value):
    return f"{value:.2f}"


class Guide:
    def __init__(self, lang, cities, pairs):
        self.lang, self.cities, self.pairs = lang, cities, pairs
        self.zh = lang == "zh"
        self.home = f"/{lang}/"
        self.app = f"/?lang={LOCALES[lang]}"
        self.directory = self.t("城市指南", "City guides")
        self.comparisons = self.t("城市对比", "City comparisons")

    def t(self, chinese, english):
        return chinese if self.zh else english

    def name(self, c):
        return escape(c[self.lang])

    def pair_name(self, pair):
        return self.t("和", " vs ").join(map(self.name, pair))

    def country(self, c):
        return escape(c[self.t("countryZh", "countryEn")])

    def month(self, i, short=False):
        return self.t(f"{i+1}月", (month_abbr if short else month_name)[i+1])

    def best(self, c):
        months = [self.month(i) for i in peaks(c)[:3]]
        return self.t("、".join(months), f"{months[0]}, {months[1]} and {months[2]}")

    def deep_link(self, group, month=None, warm=False):
        href = self.app
        if group:
            key = "id" if len(group) == 1 else "compare"
            href += "#v=1&" + key + "=" + ",".join(str(c["id"]) for c in group)
            if warm:
                href += "&loC=13&hiC=29.5"
            if month is not None:
                href += f"&start={month+1}&end={month+1}"
        return escape(href)

    def summary(self, group):
        """HTML title, meta description, social headline, caption and figures."""
        if not group:
            size = len(self.cities)
            return (
                self.t("全球城市户外体感指南 · 几月出游更舒服？", "When to visit • Outdoor comfort by city"),
                self.t(f"查看{size}座城市的全年体感分、全球排名和高分月份。根据2006–2025年逐时户外体感，比较不同城市的出游季节。",
                       f"Find the highest-scoring months for {size} destinations and compare outdoor comfort across cities using 2006–2025 climate data."),
                self.t("几月出游更舒服？", "When to visit"),
                self.t("户外体感指南", "Outdoor comfort guides"),
                self.t(f"{size} 座城市 · 12 个月", f"{size} cities • 12 months"),
            )
        a = group[0]
        name, score = self.name(a), points(a["score"])
        if len(group) == 1:
            best = self.best(a)
            return (
                self.t(f"{name}几月去最舒服？逐月户外体感与全球排名", f"Best time to visit {name} for outdoor comfort"),
                self.t(f"{name}（{self.country(a)}）户外体感得分最高的三个月是{best}。全年{score}分，在全球{COUNT:,}座城市中排第{a['rank']:,}。查看每月得分及偏暖偏好下的变化。",
                       f"{best} lead for outdoor comfort in {name}, {self.country(a)}. Its annual score is {score}/100, ranking #{a['rank']:,} of {COUNT:,} cities. See all 12 months."),
                a[self.lang], self.t("户外体感得分最高的月份", "Top months for outdoor comfort"),
                self.t("、", " • ").join(self.month(i, True) for i in peaks(a)[:3]),
            )
        b = group[1]
        title, other, score_b = self.pair_name(group), self.name(b), points(b["score"])
        return (
            self.t(f"{title}哪里更舒服？逐月户外体感对比", f"{title} • Monthly outdoor comfort compared"),
            self.t(f"{name}全年体感{score}分，{other}为{score_b}分。两地各自得分最高的月份为{self.month(peaks(a)[0])}和{self.month(peaks(b)[0])}。逐月比较，按出行时间选城市。",
                   f"{title} by month. Annual outdoor comfort scores are {score} and {score_b}. Compare the best months and see how a warmer preference affects each city."),
            self.t("和", " vs ").join(c[self.lang] for c in group),
            self.t("全年户外体感分", "Annual outdoor comfort"), f"{score}  /  {score_b}",
        )

    def hero(self, group):
        if not group:
            label = "2006–2025   /   UTCI"
            title = self.t("几月出游更舒服？", "When to visit")
            intro = self.t(
                f"看看这{len(self.cities)}座城市各自哪几个月最舒服。出行时间已定？可以逐月比较两地的户外体感。",
                f"Pick a month for your trip with outdoor comfort guides to {len(self.cities)} cities. If your dates are fixed, compare two destinations side by side.")
            start = self.t("查看完整城市榜", "View full rankings")
            metrics = ""
        elif len(group) == 1:
            c = group[0]
            label = self.country(c) + "   /   " + self.t("户外体感", "Outdoor comfort") + "   /   2006–2025"
            title = self.name(c)
            first, *_, last = peaks(c)
            high, low = self.month(first), self.month(last)
            top, bottom = points(c["months"][first]), points(c["months"][last])
            intro = self.t(
                f"想多在户外走走，优先考虑<b>{self.best(c)}</b>。{high}得分最高（{top}），{low}最低（{bottom}）。",
                f"For time outdoors, start with <b>{self.best(c)}</b>. Scores peak in {high} ({top}) and are lowest in {low} ({bottom}).")
            metrics = f"""<dl><div><dt>{self.t("全年体感", "Annual comfort")}</dt>
<dd>{points(c["score"])} <small>/ 100</small></dd></div>
<div><dt>{self.t("全球排名", "Global rank")}</dt><dd>#{c["rank"]:,} <small>/ {COUNT:,}</small></dd></div></dl>"""
            start = self.t("在地球上查看", "View on globe")
        else:
            a, b = group
            label, title = self.comparisons + "   /   2006–2025", self.pair_name(group)
            gap = [round(x, 2) - round(y, 2) for x, y in zip(a["months"], b["months"])]
            i = max(range(12), key=lambda m: abs(gap[m]))
            lead = self.name(a if gap[i] > 0 else b)
            diff = points(abs(gap[i]))
            intro = self.t(
                f"两地在<b>{self.month(i)}</b>的体感差距最大，{lead}高出 {diff} 分。",
                f"The largest gap is in <b>{self.month(i)}</b>, when {lead} leads by {diff} points.")
            if diff == "0.00":
                intro = self.t("按显示精度，两地各月得分相同。", "Both cities score equally in each month to two decimal places.")
            metrics = '<dl class="dual">' + "".join(
                f'<div><dt><a href="{self.home}{c["slug"]}/">{self.name(c)} ↗</a></dt>'
                f'<dd>{points(c["score"])} <small>{self.t("全年", "annual")}</small></dd></div>'
                for c in group) + "</dl>"
            start = self.t("在地球上对比", "Compare on globe")
        extra = (f'<a class="secondary" href="{self.deep_link(group, warm=True)}">{self.t("试试偏暖", "Try warmer")} · 13–29.5 °C</a>'
                 if group else f'<a class="secondary" href="#compare">{self.comparisons}</a>' if self.pairs else "")
        orbs = "".join(f'<img alt="" src="/pages/{c["slug"]}.webp" width="600" height="600">' for c in group or ({"slug": "earth-view"},))
        target = self.deep_link(group) if group else self.app + BOARD
        return f"""<section class="hero size{len(group)}">
<div class="orb" aria-hidden="true">{orbs}</div>
<div class="eyebrow">{label}</div><h1>{title}</h1>
<p class="intro">{intro}</p>{metrics}
<div class="actions"><a class="main" href="{target}">{start} <span aria-hidden="true">↗</span></a>{extra}</div>
</section>"""

    def chart(self, group):
        legend = "".join(f'<span>{self.name(c)}</span>' for c in group)
        entries = []
        for i in range(12):
            bars = []
            for c in group:
                value = points(c["months"][i])
                bars.append(f'<span class="bar" style="--score:{value}%"><span class="sr">{self.name(c)} </span><b>{value}</b></span>')
            entries.append(f'<li><a href="{self.deep_link(group, i)}"><strong>{self.month(i, True)}</strong>{"".join(bars)}</a></li>')
        warm = self.t("，", " and ").join(f"{self.name(c)} {points(c['warm'])}" for c in group)
        preference = self.t(f"将舒适区间改为 13–29.5 °C UTCI，全年得分为{warm}。",
                            f"With a 13–29.5 °C UTCI range, annual scores are {warm}.")
        if len(group) == 2:
            best = self.t("；", ". ").join(
                self.t(f"{self.name(c)}得分最高的三个月是 {self.best(c)}",
                       f"Top months in {self.name(c)} are {self.best(c)}") for c in group) + self.t("。", ".")
            note = f"<p>{best}</p>"
        else:
            c = group[0]
            old, new = points(c["score"]), points(c["warm"])
            preference = self.t(
                f"将舒适区间改为 13–29.5 °C UTCI，全年体感从 {old} 分变为 {new} 分。",
                f"With a 13–29.5 °C UTCI range, the annual score changes from {old} to {new}.")
            note = ""
        return f"""<section class="chart">
<div class="line"><h2>{self.t("逐月户外体感", "Monthly outdoor comfort")}</h2>
<div class="legend">{legend}</div></div>
<p>{self.t("标准区间 9–26 °C UTCI，满分 100。点选月份，在地球上查看当月得分。", "Standard range 9–26 °C UTCI, scored out of 100. Pick a month to explore it on the globe.")}</p>
<ol class="plot bars{len(group)}">{"".join(entries)}</ol>{note}
<div class="warm"><h3>{self.t("如果更喜欢温暖的天气？", "Prefer warmer weather?")}</h3>
<p>{preference}</p>
<a href="{self.deep_link(group, warm=True)}">{self.t("查看偏暖结果", "View warmer results")} ↗</a></div></section>"""

    def rows(self, cities):
        links = []
        for c in cities:
            names = escape(f"{c['zh']} {c['en']} {c['countryZh']} {c['countryEn']}")
            months = self.t("、", " · ").join(self.month(i, True) for i in peaks(c)[:3])
            links.append(f"""<li data-city="{names}" data-pop="{c['pop']}" data-country="{c['iso3']}" data-region="cont:{c['region']}"><a href="{self.home}{c["slug"]}/">
<span class="rank">#{c['rank']:,}</span><span><b>{self.name(c)}</b><small>{self.country(c)} · {c['pop']:,}{self.t(" 人", "")}</small></span>
<span><span class="months-label">{self.t("高分月", "Best")} </span>{months}</span><strong>{points(c["score"])}</strong></a></li>""")
        return f"""<div class="titles"><span>{self.t("全球排名", "Global rank")}</span>
<span>{self.t("城市 / 人口", "City / Population")}</span><span>{self.t("得分最高的月份", "Top months")}</span>
<span>{self.t("全年", "Annual")}</span></div><ul>{"".join(links)}</ul>"""

    def filters(self):
        scopes = "".join(
            f'<option value="{key}" data-min="{n}">≥ {self.t(f"{n // 10000} 万", f"{n:,}")}</option>'
            for key, n in SCOPES.items())
        regions = "".join(f'<option value="cont:{key}">{self.t(*names)}</option>' for key, names in REGIONS.items())
        countries = {c["iso3"]: (self.country(c), c["region"]) for c in self.cities}
        options = "".join(
            f'<option value="{iso}" data-region="cont:{region}">{name}</option>'
            for iso, (name, region) in sorted(countries.items(), key=lambda item: item[1][0]))
        size = len(self.cities)
        return f"""<div class="line"><h2>{self.t("精选城市", "Featured cities")}</h2>
<button hidden id="reset" type="button">{self.t("重置筛选", "Reset filters")}</button></div>
<div id="filters" hidden>
<label>{self.t("搜索", "Search")}<input type="search" placeholder="{self.t("城市或国家 / 地区", "City or country")}"></label>
<label>{self.t("人口下限", "Minimum population")}<select id="scope">{scopes}</select></label>
<label>{self.t("大洲", "Continent")}<select id="region"><option value="all">{self.t("所有大洲", "All continents")}</option>{regions}</select></label>
<label>{self.t("国家 / 地区", "Country or area")}<select id="country"><option value="all">{self.t("所有国家 / 地区", "All countries")}</option>{options}</select></label>
</div>
<div class="line results"><p role="status">{self.t(
            f'精选 {size} 城，当前显示 <b id="matches">{size}</b> 城。名次按全球 {COUNT:,} 城计算。',
            f'Showing <b id="matches">{size}</b> of {size} featured cities. Ranks are global across {COUNT:,} cities.')}</p>
<a id="board" href="{self.app}{BOARD}">{self.t("按人口和地区查看完整榜", "Full rankings by population and region")} ↗</a></div>"""

    def pair_links(self, pairs):
        if not pairs:
            return ""
        links = "".join(f'<li><a href="{self.home}{route(g)}">{self.pair_name(g)} <span>→</span></a></li>' for g in pairs)
        return f'<section id="compare"><h2>{self.comparisons}</h2><ul class="pairs">{links}</ul></section>'

    def faq_items(self):
        if self.zh:
            return [
                ("Comfort Earth 如何计算户外气候舒适度？",
                 "Comfort Earth 基于 2006–2025 年共 20 年、0.25° 全球陆地网格上当地时间 07:00–22:00 的逐时通用热气候指数（UTCI）评分。体感偏离所选舒适区间（默认 9–26 °C）越远、持续越久，满分 100 的扣分越多；全球 12,140 座城市均按人口加权汇总。"),
                ("「体感」「旅游」「宜居」三个榜单有什么区别？",
                 "「体感」衡量全城 100% 人口的基础热舒适；「旅游」叠加降雨扣分、可选连续 2–4 小时出门窗口与轻度海拔衰减；「宜居」按城市表现最好的前 30% 人口汇总，并叠加 20% PM2.5 空气质量权重、2,000 m 以上平方海拔衰减以及可选闷热夜与最难熬季度权重。全球 12,140 城中仅 35 城能同时进入三榜前 100。"),
                ("调整偏爱温度区间对城市排名影响有多大？",
                 "影响巨大：将 UTCI 舒适区间从标准 9–26 °C 改为偏暖的 20–30 °C，原有前 100 城会替换掉 89 座，仅剩 11 座同时上榜。基多从第 11 位降至第 192 位，伦敦从第 881 位降至第 5,324 位；檀香山从第 393 位升至第 65 位，波哥大则稳定留在两个前 100 榜中（第 41 至第 84 位）。"),
                ("可以免费下载或二次使用 Comfort Earth 数据吗？",
                 "可以。在交互地球上可直接导出 GridFurl、Excel（XLSX）或研究数据包（ZIP）。项目源码采用 MIT 许可，衍生统计与指南采用 CC BY 4.0 许可；上游气象与人口数据源（ERA5、NASA POWER、UN WUP、GHS-WUP、SatPM 等）遵循各自原有条款。"),
            ]
        return [
            ("How does Comfort Earth score outdoor weather comfort?",
             "Comfort Earth evaluates 20 years (2006–2025) of hourly Universal Thermal Climate Index (UTCI) data from 07:00 to 22:00 local time on a 0.25-degree global land grid. Larger and longer departures from your chosen comfort band (default 9–26 °C) reduce the 0–100 score, and city scores are weighted by population across 12,140 urban centres."),
            ("What is the difference between Comfort, Travel, and Living rankings?",
             "Comfort measures baseline thermal comfort across 100% of each city's population. Travel adds rainfall penalties, optional 2–4 hour continuous outing windows, and a mild altitude factor. Living evaluates the best 30% of residents and adds a 20% PM2.5 air-quality weight, a stronger altitude penalty above 2,000 m, and optional hot-night or harsh-quarter modifiers. Only 35 of 12,140 cities reach the top 100 in all three defaults."),
            ("How much does changing the preferred temperature range affect city rankings?",
             "Significantly: shifting the UTCI comfort band from 9–26 °C (48–79 °F) to 20–30 °C (68–86 °F) replaces 89 of the top 100 cities, leaving only 11 in both lists. Quito drops from #11 to #192 and London from #881 to #5,324, while Honolulu rises from #393 to #65 and Bogotá stays in both top 100s (#41 to #84)."),
            ("Can I download and reuse Comfort Earth data?",
             "Yes. You can export rankings and grids directly from the interactive globe as GridFurl, Excel (XLSX), or research ZIP packages. Original code is licensed under MIT and derived data and guides are licensed under CC BY 4.0, while upstream climate and population datasets (ERA5, NASA POWER, UN WUP, GHS-WUP, SatPM) retain their own terms."),
        ]

    def findings_and_faq(self):
        points = self.t(
            '<li><b>偏好决定榜单：</b>仅将舒适区间从标准 <code>9–26 °C</code> 改为偏暖的 <code>20–30 °C</code>，前 100 城会替换 <b>89 座</b>（仅 11 城同时上榜；落选城中位名次跌至 #445，新晋城由中位 #432 升入）。</li>'
            '<li><b>同分可能截然不同：</b>在 <code>9–26 °C</code> 下，撒哈拉（25°N, 13°E：冷 −1.28 / 热 −26.44）与西伯利亚（55°N, 111.75°E：冷 −27.47 / 热 −0.25）均得 <b>72.28 分</b>。</li>'
            '<li><b>三榜重合仅 35 城：</b>全球 12,140 城中，仅 <b>35 座</b>同时进入体感、旅游、宜居（前 30% 人口）三项默认榜前 100。</li>',
            '<li><b>Preferences reshape the list:</b> Shifting only the UTCI comfort band from <code>9–26 °C</code> (48–79 °F) to <code>20–30 °C</code> (68–86 °F) replaces <b>89 of the top 100 cities</b> (only 11 stay in both; dropouts fall to median #445, newcomers rise from median #432).</li>'
            '<li><b>Same score, opposite cause:</b> Under <code>9–26 °C</code>, one Sahara point (25°N, 13°E: −1.28 cold, −26.44 heat) and one Siberia point (55°N, 111.75°E: −27.47 cold, −0.25 heat) both score <b>72.28 / 100</b>.</li>'
            '<li><b>Only 35 overlap across three modes:</b> Across 12,140 urban centres, just <b>35 cities</b> reach the top 100 in Comfort, Travel, and Living (best 30% of residents) defaults simultaneously.</li>',
        )
        rows = (
            ("quito", self.t("基多", "Quito"), "#11 (99.60)", "#166", "#2,356 (82.61)",
             self.t("海拔 2,789 m；关闭海拔衰减后升至 #219 (91.51)", "2,789 m elevation; #219 (91.51) without altitude penalty")),
            ("lima", self.t("利马", "Lima"), "#56 (98.24)", "#5 (97.82)", "#26 (95.40)",
             self.t("PM2.5 18.9 µg/m³；默认旅游榜领跑三城", "PM2.5 18.9 µg/m³; leads the trio in Travel")),
            ("honolulu", self.t("檀香山", "Honolulu"), "#393 (94.16)", "#112", "#15 (96.13)",
             self.t("PM2.5 4.2 µg/m³；40% 空气权重登顶 #1，开启怕闷热夜降至 #262 (90.04)", "PM2.5 4.2 µg/m³; #1 at 40% air weight, #262 (90.04) with Low Hot Nights (~61/yr)")),
        )
        tr = "".join(
            f'<tr><th scope="row"><a href="{self.home}{slug}/">{city} ↗</a></th>'
            f'<td>{c_rank}</td><td>{t_rank}</td><td>{l_rank}</td><td>{note}</td></tr>'
            for slug, city, c_rank, t_rank, l_rank, note in rows
        )
        faq_html = "".join(
            f"<article><h3>{escape(q)}</h3><p>{escape(a)}</p></article>"
            for q, a in self.faq_items()
        )
        return (
            f'<section id="findings"><h2>{self.t("核心发现：偏好与维度如何改写榜单", "Key findings: how preferences reshape the rankings")}</h2>'
            f'<ul class="findings-points">{points}</ul>'
            f'<div class="table-wrap"><table class="findings-table"><thead><tr>'
            f'<th>{self.t("城市", "City")}</th>'
            f'<th>{self.t("体感 (全城)", "Comfort (all 100%)")}</th>'
            f'<th>{self.t("旅游 (全城)", "Travel (all 100%)")}</th>'
            f'<th>{self.t("宜居 (前30%)", "Living (top 30%)")}</th>'
            f'<th>{self.t("关键因素", "Key driver")}</th>'
            f'</tr></thead><tbody>{tr}</tbody></table></div></section>'
            f'<section id="faq"><h2>{self.t("常见问题", "Frequently asked questions")}</h2>'
            f'<div class="faq-list">{faq_html}</div></section>'
        )

    def contents(self, group):
        if not group:
            return f"""<section id="cities">{self.filters()}
{self.rows(self.cities)}
<p id="empty" hidden>{self.t("精选城市中没有匹配项。可查看完整榜，或放宽筛选条件。", "No featured cities match. Check the full rankings or try broader filters.")}</p>
<script src="/pages/find.js" defer></script></section>{self.pair_links(self.pairs)}{self.findings_and_faq()}"""
        if len(group) == 2:
            return self.chart(group) + f"<section><h2>{self.directory}</h2>{self.rows(group)}</section>"
        c = group[0]
        related = [g for g in self.pairs if c in g]
        others = sorted((d for d in self.cities if d != c), key=lambda d: abs(d["score"] - c["score"]))[:3]
        section = ""
        if others:
            section = f'<section><h2>{self.t("全年得分接近的城市", "Similar annual scores")}</h2>{self.rows(others)}</section>'
        return self.chart(group) + self.pair_links(related) + section

    def breadcrumb_ld(self, group, canonical):
        items = [
            {"@type": "ListItem", "position": 1, "name": "Comfort Earth", "item": BASE + "/"},
            {"@type": "ListItem", "position": 2, "name": self.directory, "item": BASE + self.home},
        ]
        if group:
            label = group[0][self.lang] if len(group) == 1 else self.t("和", " vs ").join(c[self.lang] for c in group)
            items.append({"@type": "ListItem", "position": 3, "name": label, "item": canonical})
        breadcrumb = {
            "@type": "BreadcrumbList",
            "itemListElement": items,
        }
        if not group:
            faq = {
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": q,
                        "acceptedAnswer": {"@type": "Answer", "text": a},
                    }
                    for q, a in self.faq_items()
                ],
            }
            data = {"@context": "https://schema.org", "@graph": [breadcrumb, faq]}
        else:
            data = {"@context": "https://schema.org", **breadcrumb}
        return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")

    def html(self, group, title, description, image):
        path = route(group)
        canonical = BASE + self.home + path
        alt = self.t("en", "zh")
        swap = f'/{alt}/{path}'
        year = '2006–2025'
        about = self.t(
            f"依据 {year} 年当地 07:00–22:00 的逐时通用热气候指数（UTCI）评分。体感偏离 9–26 °C 越远、持续越久，扣分越多。全城按人口加权，满分 100，先排序再四舍五入。体感分不计降雨和空气质量。本页仅反映历史气候，不提供实时预报或医疗建议。",
            f"Scores use the hourly Universal Thermal Climate Index (UTCI) from 07:00 to 22:00 local time, {year}. Longer and larger departures from 9–26 °C reduce the score. We weight areas by population and round after ranking. This score excludes rain and air quality. These historical data do not provide forecasts or medical advice.")
        customize = self.t(
            "打开交互地球可自定义你的偏爱温度区间，或切换至「旅游」（计入降雨与连续出门窗口）与「宜居」（按城市前 30% 人口叠加 PM2.5 空气质量、海拔与闷热夜权重）模式。",
            "Open the interactive globe to customize your preferred temperature range or switch to Travel (rainfall and outing windows) and Living (PM2.5 air quality, elevation, and hot nights across the best 30% of residents).")
        return f"""<!doctype html>
<html lang="{LOCALES[self.lang]}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} | Comfort Earth</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{canonical}">
<link rel="alternate" hreflang="zh-Hans" href="{BASE}/zh/{path}">
<link rel="alternate" hreflang="en" href="{BASE}/en/{path}">
<link rel="alternate" hreflang="x-default" href="{BASE}/en/{path}">
<meta name="theme-color" content="#f8f6ef">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Comfort Earth">
<meta property="og:locale" content="{self.t('zh_CN', 'en_US')}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{BASE}/pages/{image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{title}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{self.breadcrumb_ld(group, canonical)}</script>
<link rel="icon" href="/icon.svg">
<link rel="stylesheet" href="/pages/guide.css">
<script type="module">import {{ trackLanding }} from '/src/metrics.js'; trackLanding();</script>
</head><body>
<header><nav><a class="brand" href="{self.app}"><img src="/icon.svg" width="35" height="35" alt="">Comfort <em>Earth</em></a>
<a href="{self.home}">{self.directory}</a>
<a class="swap" href="{swap}" lang="{LOCALES[alt]}">{self.t("English", "中文")}</a></nav></header>
<main>{self.hero(group)}{self.contents(group)}
<section class="method"><h2>{self.t("分数怎么算？", "How scoring works")}</h2><p>{about}</p><p>{customize}</p>
<p>© 2026 Comfort Earth · CC BY 4.0 · v23 · ERA5 / NASA POWER · UN WUP / GHS-WUP · Natural Earth
<a href="/credits.html">{self.t("数据来源与许可", "Data credits and licences")} ↗</a></p></section>
</main><footer><a href="{self.home}">{self.directory} →</a>
<a href="{self.app}">{self.t("打开交互地球", "Open the globe")} ↗</a></footer></body></html>
"""


def build(source, output):
    cities, pairs = read_data(source)
    if output.resolve() == ROOT or output.resolve().is_relative_to(ROOT / "pages"):
        raise ValueError("Choose a staging directory separate from the source files")
    assets = output / "pages"
    assets.mkdir(parents=True, exist_ok=True)
    for name in ["guide.css", "find.js"]:
        copyfile(ROOT / "pages" / name, assets / name)
    land = load_land(ROOT)
    for c in [None, *cities]:
        slug = c["slug"] if c else "earth-view"
        globe(land, c).save(assets / f"{slug}.webp", quality=81)
    urls = [BASE + "/", BASE + "/credits.html"]
    for lang in LOCALES:
        guide = Guide(lang, cities, pairs)
        for group in [(), *((c,) for c in cities), *pairs]:
            key = "-".join(str(c["id"]) for c in group) or "index"
            image = f"{lang}-{key}.jpg"
            title, description, *details = guide.summary(group)
            globes = [assets / f"{c['slug']}.webp" for c in group] or [assets / "earth-view.webp"]
            card(assets / image, guide.zh, *details, globes)
            page = output / lang / route(group) / "index.html"
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(guide.html(group, title, description, image), encoding="utf-8", newline="\n")
            urls.append(BASE + guide.home + route(group))
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
           + "".join(f"  <url><loc>{url}</loc></url>\n" for url in urls) + "</urlset>\n")
    (output / "sitemap.xml").write_text(xml, encoding="utf-8", newline="\n")
    (output / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {BASE}/sitemap.xml\n",
                                       encoding="utf-8", newline="\n")
    llms = ROOT / "llms.txt"
    if llms.is_file():
        copyfile(llms, output / "llms.txt")
    print(f"{len(cities)} cities, {len(pairs)} comparisons, {len(urls)-1} pages in {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    build(args.input, args.output)
