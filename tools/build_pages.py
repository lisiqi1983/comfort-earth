"""Build the bilingual city guides in a separate, clean staging directory.

    python -m pip install "Pillow>=11" numpy
    python tools/build_pages.py --input pages/featured.json --output site

Serve the output alongside the globe at /. Installing the v23 data first adds
coastlines to the illustrations. Use CE_FONT_ZH and CE_FONT_EN to specify
installed bold font paths for social media cards on non-Windows systems.
"""

import argparse
import json
import re
import sys
from calendar import month_abbr, month_name
from html import escape
from pathlib import Path
from shutil import copyfile

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pages.artwork import card, globe, load_land


BASE = "https://comfortearth.org"
COUNT = 12_140
LOCALES = {"zh": "zh-Hans", "en": "en"}
SCOPES = {"all": 50_000, "small": 100_000, "mid": 300_000, "large": 500_000, "major": 1_000_000}
REGIONS = {"AS": ("亚洲", "Asia"), "EU": ("欧洲", "Europe"),
           "NA": ("北美洲", "North America"), "SA": ("南美洲", "South America"),
           "AF": ("非洲", "Africa"), "OC": ("大洋洲", "Oceania")}
BOARD = "#v=1&amp;board=1&amp;scope=all&amp;region=all&amp;country=all"
HUBS = [
    {
        "slug": "best-weather-cities",
        "key": "best-weather",
        "hash": "#v=1&amp;board=1&amp;scope=major&amp;region=all&amp;country=all",
        "zh": ("全球全年气候最好的大城市 Top 25", "全年户外体感榜", "100 万人口以上都市区 · 标准 9–26 °C UTCI · 2006–2025",
               "按2006–2025年逐时UTCI热舒适评分（全城人口加权，9–26°C），查看全球100万人口以上气候最舒服的25座大城市。",
               "基于 2006–2025 年当地时间 07:00–22:00 的逐时通用热气候指数（UTCI），对全球 100 万人口以上都市区按全城人口加权排序。该榜单衡量纯热舒适，不计降雨和空气质量。"),
        "en": ("Best weather cities in the world (Top 25)", "Best weather cities", "Major metros (1M+ pop) • 9–26 °C UTCI • 2006–2025",
               "Top 25 major cities (1M+ residents) worldwide for year-round outdoor thermal comfort using 20 years of 9–26 °C UTCI climate data (2006–2025).",
               "Global major urban centres (1M+ residents) ranked by population-weighted hourly Universal Thermal Climate Index (UTCI, 07:00–22:00 local time, 2006–2025) under the standard 9–26 °C band. Excludes rain and air quality."),
        "card_zh": ("全年气候最佳大城", "9–26 °C UTCI · 全球 Top 25", "1M+ 都市区"),
        "card_en": ("Best weather cities", "9–26 °C UTCI • Global Top 25", "1M+ metros"),
    },
    {
        "slug": "winter-sun-cities",
        "key": "winter-sun",
        "hash": "#v=1&amp;board=1&amp;scope=major&amp;start=12&amp;end=2&amp;loC=15&amp;hiC=28",
        "zh": ("冬季避寒城市排名 Top 25（12–2月）", "冬季避寒榜", "12–2 月偏暖舒适窗 15–28 °C UTCI · 100 万+大城",
               "按12月至2月偏暖区间（15–28°C UTCI）计算，查看全球100万人口以上最适合冬季避寒的25座大城市。",
               "对应交互地球官方「避寒 12–2 月」预设（15–28 °C UTCI，全城人口加权），帮你在北半球冬季找出最温和舒适的全球百万人口以上大城市。"),
        "en": ("Best winter sun cities (Dec–Feb Top 25)", "Winter sun cities", "Dec–Feb • 15–28 °C UTCI • Major metros (1M+)",
               "Top 25 major cities (1M+ residents) for mild winter weather from December to February using a warmer 15–28 °C UTCI comfort band (2006–2025).",
               "Built with the official Winter Dec–Feb preset (15–28 °C UTCI, population-weighted city average across 1M+ urban centres) to highlight the most comfortable warm escapes."),
        "card_zh": ("冬季避寒 Top 25", "12–2 月 · 15–28 °C UTCI", "1M+ 都市区"),
        "card_en": ("Winter sun Top 25", "Dec–Feb • 15–28 °C UTCI", "1M+ metros"),
    },
    {
        "slug": "summer-escape-cities",
        "key": "summer-escape",
        "hash": "#v=1&amp;board=1&amp;scope=major&amp;start=6&amp;end=8",
        "zh": ("夏季避暑城市排名 Top 25（6–8月）", "夏季避暑榜", "6–8 月标准 9–26 °C UTCI · 100 万+大城",
               "按6月至8月逐时UTCI热舒适（9–26°C）计算，查看全球100万人口以上最适合夏季避暑的25座大城市。",
               "对应交互地球官方「避暑 6–8 月」预设（9–26 °C UTCI，全城人口加权），筛出北半球盛夏依然清凉舒爽的百万人口以上都市区。"),
        "en": ("Best summer escape cities (Jun–Aug Top 25)", "Summer escape cities", "Jun–Aug • 9–26 °C UTCI • Major metros (1M+)",
               "Top 25 major cities (1M+ residents) with the most comfortable June–August outdoor weather using 20 years of UTCI climate data (2006–2025).",
               "Built with the official Summer Jun–Aug preset (9–26 °C UTCI, population-weighted city average across 1M+ urban centres) to highlight cool, pleasant summer cities."),
        "card_zh": ("夏季避暑 Top 25", "6–8 月 · 9–26 °C UTCI", "1M+ 都市区"),
        "card_en": ("Summer escape Top 25", "Jun–Aug • 9–26 °C UTCI", "1M+ metros"),
    },
    {
        "slug": "most-livable-climate-cities",
        "key": "most-livable-climate",
        "hash": "#v=1&amp;board=1&amp;scope=major&amp;mode=livable&amp;rule=top30&amp;loC=13&amp;hiC=26&amp;slope=steep&amp;timing=routine&amp;airWeight=0.2&amp;altExp=2",
        "zh": ("全球气候最宜居大城市 Top 25（含空气与海拔）", "宜居气候榜", "前 30% 人口 · 20% PM2.5 · F² 海拔衰减",
               "综合热舒适、降雨、20% PM2.5空气质量与高海拔衰减，查看全球100万人口以上最宜居的25座大城市。",
               "对应交互地球默认「宜居（Living）」模式：按每座城市表现最好的前 30% 人口汇总，在 13–26 °C 体感与降雨基础上叠加 20% PM2.5 空气质量权重及 2,000 m 以上平方海拔衰减。"),
        "en": ("Most livable climate cities (Top 25)", "Most livable climates", "Top 30% residents • 20% PM2.5 • F² altitude",
               "Top 25 major cities (1M+ residents) ranked by the Living climate default: best 30% of residents, rain, 20% PM2.5 air quality, and altitude penalty.",
               "Matches the interactive globe's default Living ranking: evaluates the best 30% of residents per city across 13–26 °C UTCI, cold-amplified rain, 20% PM2.5 air-quality weight, and an F² altitude penalty above 2,000 m."),
        "card_zh": ("宜居气候 Top 25", "前 30% 人口 · 20% PM2.5", "1M+ 都市区"),
        "card_en": ("Livable climates Top 25", "Top 30% • 20% PM2.5", "1M+ metros"),
    },
]
HUB_SLUGS = {h["slug"] for h in HUBS}


def read_data(path):
    doc = json.loads(path.read_text(encoding="utf-8-sig"))
    cities, pairs, paths = {}, [], set()
    for c in doc["cities"]:
        slug, cid = c["slug"], c["id"]
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug) or slug in ({"compare", "earth-view"} | HUB_SLUGS):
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
    return sorted(cities.values(), key=lambda c: c["rank"]), pairs, doc.get("lists", {})


def route(group):
    if not group:
        return ""
    return ("compare/" if len(group) == 2 else "") + "-".join(c["slug"] for c in group) + "/"


def peaks(city):
    return sorted(range(12), key=lambda i: -city["months"][i])


def points(value):
    return f"{value:.2f}"


class Guide:
    def __init__(self, lang, cities, pairs, lists=None):
        self.lang, self.cities, self.pairs = lang, cities, pairs
        self.lists = lists or {}
        self.city_by_id = {c["id"]: c for c in cities}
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
                self.t(f"{name}几月去最舒服？逐月户外体感与全球排名", f"Best time to visit {name}: Outdoor comfort"),
                self.t(f"{name}（{self.country(a)}）户外体感得分最高的三个月是{best}。全年{score}分，在全球{COUNT:,}座城市中排第{a['rank']:,}。查看每月得分及偏暖偏好下的变化。",
                       f"{best} lead for outdoor comfort in {name}, {self.country(a)}. Its annual score is {score}/100, ranking #{a['rank']:,} of {COUNT:,} cities. See all 12 months."),
                a[self.lang], self.t("户外体感得分最高的月份", "Top months for outdoor comfort"),
                self.t("、", " • ").join(self.month(i, True) for i in peaks(a)[:3]),
            )
        b = group[1]
        title, other, score_b = self.pair_name(group), self.name(b), points(b["score"])
        return (
            self.t(f"{title}哪里更舒服？逐月户外体感对比", f"{title} • Weather compared"),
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
        orbs = "".join(
            f'<img alt="{escape(self.t(f"{self.name(c)}户外气候舒适度地球图", f"{self.name(c)} outdoor climate comfort globe"))}" src="/pages/{c["slug"]}.webp" width="600" height="600">'
            for c in group
        ) if group else (
            f'<img alt="{escape(self.t("Comfort Earth 全球户外气候舒适度地球图", "Comfort Earth global outdoor climate comfort globe"))}" src="/pages/earth-view.webp" width="600" height="600">'
        )
        target = self.deep_link(group) if group else self.app + BOARD
        return f"""<section class="hero size{len(group)}">
<div class="orb">{orbs}</div>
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

    def city_profile(self, c):
        if "livingScore" not in c or "travelScore" not in c:
            return ""
        pm = f"{c['pm25']:.1f} µg/m³" if c.get("pm25") is not None else self.t("暂无", "N/A")
        elev = f"{c.get('elev', 0):,} m"
        hot_n = f"{c.get('hotNights', 0):.1f}"
        losses = c.get("losses") or {}
        notes = []
        if c.get("elev", 0) >= 1800 and losses.get("alt", 0) >= 0.5:
            notes.append(self.t(
                f"海拔达 <b>{elev}</b>，默认宜居模式施加 F² 高原衰减（约 −{losses['alt']:.1f} 分），若关闭海拔惩罚名次会大幅上升。",
                f"At <b>{elev}</b> elevation, the default Living mode applies an F² altitude penalty (−{losses['alt']:.1f} pts); turning it off raises the rank substantially."))
        if c.get("pm25") is not None:
            if c["pm25"] >= 20 and losses.get("air", 0) >= 1:
                notes.append(self.t(
                    f"年均 PM2.5 为 <b>{pm}</b>，在 20% 空气权重下使宜居分减少约 {losses['air']:.1f} 分。",
                    f"Annual mean PM2.5 is <b>{pm}</b>, reducing the Living score by roughly {losses['air']:.1f} pts at the default 20% air-quality weight."))
            elif c["pm25"] <= 8:
                notes.append(self.t(
                    f"年均 PM2.5 仅 <b>{pm}</b>，洁净空气是拉升其宜居排名的重要优势。",
                    f"Very clean air (PM2.5 <b>{pm}</b>) is a major boost to its Living ranking relative to baseline thermal comfort."))
        if c.get("hotNights", 0) >= 30:
            notes.append(self.t(
                f"年均约有 <b>{hot_n}</b> 个闷热夜（≥25 °C），可在交互地球开启「怕闷热夜」查看名次变化。",
                f"With roughly <b>{hot_n}</b> hot nights (≥25 °C) per year, enabling the Low Hot Nights preset shifts the ranking noticeably."))
        if losses.get("rain", 0) >= 6:
            notes.append(self.t(
                f"降雨因素在默认旅游与宜居口径下约造成 <b>−{losses['rain']:.1f}</b> 分扣减。",
                f"Rainfall reduces the default Travel and Living comfort score by roughly <b>−{losses['rain']:.1f}</b> pts."))
        delta_warm = c["warm"] - c["score"]
        if delta_warm >= 2.0:
            notes.append(self.t(
                f"将舒适区间调暖至 13–29.5 °C 后得分提升 <b>+{delta_warm:.2f}</b> 分，更适合怕冷人群。",
                f"Shifting to a warmer 13–29.5 °C band lifts the score by <b>+{delta_warm:.2f}</b> pts, favoring those who prefer warmth."))
        elif delta_warm <= -2.0:
            notes.append(self.t(
                f"将舒适区间调暖至 13–29.5 °C 后得分下降 <b>{delta_warm:.2f}</b> 分，说明其优势在于凉爽气温。",
                f"Shifting to a warmer 13–29.5 °C band lowers the score by <b>{delta_warm:.2f}</b> pts, reflecting its cooler climate profile."))
        if not notes:
            notes.append(self.t(
                f"各项指标较均衡：海拔 {elev}、年均 PM2.5 {pm}、年均闷热夜约 {hot_n} 晚。",
                f"Balanced profile across modes: elevation {elev}, PM2.5 {pm}, and roughly {hot_n} hot nights per year."))
        living_href = escape(
            f"{self.app}#v=1&id={c['id']}&mode=livable&rule=top30&loC=13&hiC=26&slope=steep&timing=routine&airWeight=0.2&altExp=2"
        )
        return (
            f'<section class="city-profile"><h2>{self.t("三模式评分与关键气候特征", "Comfort, Travel & Living profile")}</h2>'
            f'<div class="profile-grid">'
            f'<div class="pcard"><span>{self.t("体感 (全城)", "Comfort (all 100%)")}</span><strong>#{c["rank"]:,}</strong><small>{points(c["score"])} / 100</small></div>'
            f'<div class="pcard"><span>{self.t("旅游 (全城)", "Travel (all 100%)")}</span><strong>#{c["travelRank"]:,}</strong><small>{points(c["travelScore"])} / 100</small></div>'
            f'<div class="pcard highlight"><span>{self.t("宜居 (前30%人口)", "Living (top 30%)")}</span><strong>#{c["livingRank"]:,}</strong><small>{points(c["livingScore"])} / 100</small></div>'
            f'</div>'
            f'<div class="profile-drivers">'
            f'<span>{self.t("海拔", "Elevation")}: <b>{elev}</b></span>'
            f'<span>PM2.5: <b>{pm}</b></span>'
            f'<span>{self.t("闷热夜 ≥25°C", "Hot nights ≥25°C")}: <b>{hot_n}/{self.t("年", "yr")}</b></span>'
            f'</div>'
            f'<p class="profile-insight">{" ".join(notes)} <a href="{living_href}">{self.t("在地球打开宜居视图", "Open Living view on globe")} ↗</a></p></section>'
        )

    def rankings_hub_cards(self):
        if not self.lists:
            return ""
        cards = []
        for h in HUBS:
            if h["key"] not in self.lists:
                continue
            _, short_t, sub_t, *_ = h[self.lang]
            cards.append(
                f'<li><a href="{self.home}{h["slug"]}/">'
                f'<strong>{escape(short_t)}</strong><span>{escape(sub_t)}</span>'
                f'<em>{self.t("查看 Top 25 →", "View Top 25 →")}</em></a></li>'
            )
        if not cards:
            return ""
        return f'<section id="rankings"><h2>{self.t("热门场景榜单（百万人口以上大城）", "Featured global rankings (1M+ metros)")}</h2><ul class="hub-grid">{"".join(cards)}</ul></section>'

    def contents(self, group):
        if not group:
            return f"""{self.rankings_hub_cards()}<section id="cities">{self.filters()}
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
        return self.city_profile(c) + self.chart(group) + self.pair_links(related) + section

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
<header><nav><a class="brand" href="{self.app}"><img src="/icon.svg" width="35" height="35" alt="Comfort Earth">Comfort <em>Earth</em></a>
<a href="{self.home}">{self.directory}</a>
<a class="swap" href="{swap}" lang="{LOCALES[alt]}">{self.t("English", "中文")}</a></nav></header>
<main>{self.hero(group)}{self.contents(group)}
<section class="method"><h2>{self.t("分数怎么算？", "How scoring works")}</h2><p>{about}</p><p>{customize}</p>
<p>© 2026 Comfort Earth · CC BY 4.0 · v23 · ERA5 / NASA POWER · UN WUP / GHS-WUP · Natural Earth
<a href="/credits.html?lang={LOCALES[self.lang]}">{self.t("数据来源与许可", "Data credits and licences")} ↗</a></p></section>
</main><footer><a href="{self.home}">{self.directory} →</a>
<a href="{self.app}">{self.t("打开交互地球", "Open the globe")} ↗</a></footer></body></html>
"""


    def hub_html(self, hub, image):
        items = self.lists[hub["key"]]
        title, short_t, eyebrow, description, intro = hub[self.lang]
        slug = hub["slug"]
        path = f"{slug}/"
        canonical = BASE + self.home + path
        alt = self.t("en", "zh")
        swap = f"/{alt}/{path}"
        globe_url = f"{self.app}{hub['hash']}"

        ld_items = []
        rows = []
        for item in items:
            cid = item["id"]
            city_name = item[self.lang]
            country = item[self.t("countryZh", "countryEn")]
            if cid in self.city_by_id:
                href = f"{self.home}{self.city_by_id[cid]['slug']}/"
                abs_url = BASE + href
            else:
                href = f"{self.app}#v=1&amp;id={cid}"
                abs_url = f"{BASE}{self.app}#v=1&id={cid}"
            ld_items.append({
                "@type": "ListItem",
                "position": item["majorRank"],
                "name": f"{city_name}, {country}",
                "url": abs_url,
            })
            pm = f"{item['pm25']:.1f}" if item.get("pm25") is not None else "—"
            pop_txt = f"{item['pop'] / 1_000_000:.2f}M" if not self.zh else f"{item['pop'] / 10_000:.0f}万"
            rows.append(
                f'<tr><td>#{item["majorRank"]}</td>'
                f'<th scope="row"><a href="{href}">{escape(city_name)} ↗</a><small>{escape(country)} · {pop_txt}</small></th>'
                f'<td><b>{points(item["score"])}</b><small>#{item["rank"]:,} {self.t("全城榜", "global")}</small></td>'
                f'<td>{item["elev"]:,} m</td><td>{pm}</td><td>{item["hotNights"]:.1f}</td></tr>'
            )

        breadcrumb = {
            "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "Comfort Earth", "item": BASE + "/"},
                {"@type": "ListItem", "position": 2, "name": self.directory, "item": BASE + self.home},
                {"@type": "ListItem", "position": 3, "name": short_t, "item": canonical},
            ],
        }
        item_list = {
            "@type": "ItemList",
            "name": title,
            "numberOfItems": len(items),
            "itemListElement": ld_items,
        }
        ld_json = json.dumps({"@context": "https://schema.org", "@graph": [breadcrumb, item_list]},
                             ensure_ascii=False).replace("</", "<\\/")

        other_links = "".join(
            f'<li><a href="{self.home}{h["slug"]}/">{escape(h[self.lang][1])} <span>→</span></a></li>'
            for h in HUBS if h["slug"] != slug and h["key"] in self.lists
        )
        return f"""<!doctype html>
<html lang="{LOCALES[self.lang]}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} | Comfort Earth</title>
<meta name="description" content="{escape(description)}">
<link rel="canonical" href="{canonical}">
<link rel="alternate" hreflang="zh-Hans" href="{BASE}/zh/{path}">
<link rel="alternate" hreflang="en" href="{BASE}/en/{path}">
<link rel="alternate" hreflang="x-default" href="{BASE}/en/{path}">
<meta name="theme-color" content="#f8f6ef">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Comfort Earth">
<meta property="og:locale" content="{self.t('zh_CN', 'en_US')}">
<meta property="og:title" content="{escape(title)}">
<meta property="og:description" content="{escape(description)}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{BASE}/pages/{image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{escape(title)}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{ld_json}</script>
<link rel="icon" href="/icon.svg">
<link rel="stylesheet" href="/pages/guide.css">
<script type="module">import {{ trackLanding }} from '/src/metrics.js'; trackLanding();</script>
</head><body>
<header><nav><a class="brand" href="{self.app}"><img src="/icon.svg" width="35" height="35" alt="Comfort Earth">Comfort <em>Earth</em></a>
<a href="{self.home}">{self.directory}</a>
<a class="swap" href="{swap}" lang="{LOCALES[alt]}">{self.t("English", "中文")}</a></nav></header>
<main>
<section class="hero size0">
<div class="orb"><img alt="{escape(self.t(f'{short_t} 全球气候舒适度地球图', f'{short_t} global climate comfort globe'))}" src="/pages/earth-view.webp" width="600" height="600"></div>
<div class="eyebrow">{escape(eyebrow)}</div><h1>{escape(short_t)}</h1>
<p class="intro">{escape(intro)}</p>
<div class="actions"><a class="main" href="{globe_url}">{self.t("在交互地球查看完整榜", "Explore full ranking on globe")} <span aria-hidden="true">↗</span></a>
<a class="secondary" href="{self.home}">{self.directory}</a></div>
</section>
<section id="ranking-table">
<h2>{self.t("全球百万人口以上大城市 Top 25", "Global Top 25 major cities (1M+ residents)")}</h2>
<p>{self.t("点击城市名查看逐月体感指南或打开交互地球定位；全局名次按 12,140 座城市统一计算。", "Click any city to open its monthly guide or locate it on the globe. Global ranks are computed across all 12,140 urban centres.")}</p>
<div class="table-wrap"><table class="findings-table rank-table"><thead><tr>
<th>#</th><th>{self.t("城市 / 人口", "City / Pop")}</th><th>{self.t("得分 / 全球排名", "Score / Global rank")}</th>
<th>{self.t("海拔", "Elevation")}</th><th>PM2.5 (µg/m³)</th><th>{self.t("闷热夜/年", "Hot nights/yr")}</th>
</tr></thead><tbody>{"".join(rows)}</tbody></table></div>
</section>
<section><h2>{self.t("更多场景榜单", "More global rankings")}</h2><ul class="pairs">{other_links}</ul></section>
<section class="method"><h2>{self.t("数据与许可", "Data & licences")}</h2>
<p>© 2026 Comfort Earth · CC BY 4.0 · v23 · {self.t("更新日期 2026-12-22", "Updated 2026-12-22")} · ERA5 / NASA POWER · UN WUP / GHS-WUP · SatPM · Natural Earth
<a href="/credits.html?lang={LOCALES[self.lang]}">{self.t("数据来源与许可", "Data credits and licences")} ↗</a></p></section>
</main><footer><a href="{self.home}">{self.directory} →</a>
<a href="{self.app}">{self.t("打开交互地球", "Open the globe")} ↗</a></footer></body></html>
"""


def build(source, output):
    cities, pairs, lists = read_data(source)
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
    hub_count = 0
    for lang in LOCALES:
        guide = Guide(lang, cities, pairs, lists)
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
        for hub in HUBS:
            if hub["key"] not in lists:
                continue
            image = f"{lang}-hub-{hub['key']}.jpg"
            headline, caption, badge = hub[f"card_{lang}"]
            card(assets / image, guide.zh, headline, caption, badge, [assets / "earth-view.webp"])
            page = output / lang / hub["slug"] / "index.html"
            page.parent.mkdir(parents=True, exist_ok=True)
            page.write_text(guide.hub_html(hub, image), encoding="utf-8", newline="\n")
            urls.append(f"{BASE}{guide.home}{hub['slug']}/")
            hub_count += 1
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
           + "".join(f"  <url><loc>{url}</loc></url>\n" for url in urls) + "</urlset>\n")
    (output / "sitemap.xml").write_text(xml, encoding="utf-8", newline="\n")
    (output / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {BASE}/sitemap.xml\n",
                                       encoding="utf-8", newline="\n")
    llms = ROOT / "pages" / "llms.txt"
    if llms.is_file():
        copyfile(llms, output / "llms.txt")
    print(f"{len(cities)} cities, {len(pairs)} comparisons, {hub_count} hub pages, {len(urls)-1} pages in {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    build(args.input, args.output)
