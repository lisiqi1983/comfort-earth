import {fold} from './centres.js';
/**
 * Modern 3-Layer 11-Language Localization Engine for Global 3D Climate Comfort Earth v2:
 *   Layer 1: Lazy-loaded modular UI JSONs (`locales/<lang>.json`) with `en.json` fallback
 *   Layer 2: Browser-native `Intl.DisplayNames` / `Intl.DateTimeFormat` / `Intl.NumberFormat`
 *   Layer 3: Language-specific display names for the city inventory and gazetteer (`data/locales_places/<lang>.json.gz`)
 */
import { fetchGunzipJson } from '../data/shard_cache.js';

  const STORAGE_KEY = 'earthv2.lang';
  const LANGUAGES = [
    { code: 'zh-Hans', label: '简体中文', dir: 'ltr' },
    { code: 'zh-Hant', label: '繁體中文', dir: 'ltr' },
    { code: 'en', label: 'English', dir: 'ltr' },
    { code: 'es', label: 'Español', dir: 'ltr' },
    { code: 'fr', label: 'Français', dir: 'ltr' },
    { code: 'de', label: 'Deutsch', dir: 'ltr' },
    { code: 'ja', label: '日本語', dir: 'ltr' },
    { code: 'ko', label: '한국어', dir: 'ltr' },
    { code: 'ar', label: 'العربية', dir: 'rtl' },
    { code: 'pt', label: 'Português', dir: 'ltr' },
    { code: 'ru', label: 'Русский', dir: 'ltr' },
  ];
  const SUPPORTED = LANGUAGES.map((l) => l.code);
  const LANG_META = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));

  // Minimal boot fallback before JSON completes loading
  const BOOT_FALLBACK = {
    'page.title': 'Global 3D Terrain Comfort Earth',
    'badge.loading': 'Loading…',
  };

  // Exact ISO3 -> ISO2 mapping for Intl.DisplayNames across 239 ISO territories
  const ISO3_TO_ISO2 = {
    ABW:'AW',AFG:'AF',AGO:'AO',AIA:'AI',ALB:'AL',ALD:'AX',AND:'AD',ARE:'AE',ARG:'AR',ARM:'AM',ASM:'AS',ATA:'AQ',ATF:'TF',
    ATG:'AG',AUS:'AU',AUT:'AT',AZE:'AZ',BDI:'BI',BEL:'BE',BEN:'BJ',BFA:'BF',BGD:'BD',BGR:'BG',BHR:'BH',BHS:'BS',BIH:'BA',
    BLM:'BL',BLR:'BY',BLZ:'BZ',BMU:'BM',BOL:'BO',BRA:'BR',BRB:'BB',BRN:'BN',BTN:'BT',BWA:'BW',CAF:'CF',CAN:'CA',CCK:'CC',
    CHE:'CH',CHL:'CL',CHN:'CN',CIV:'CI',CMR:'CM',COD:'CD',COG:'CG',COK:'CK',COL:'CO',COM:'KM',CPV:'CV',CRI:'CR',CUB:'CU',
    CUW:'CW',CXR:'CX',CYM:'KY',CYP:'CY',CZE:'CZ',DEU:'DE',DJI:'DJ',DMA:'DM',DNK:'DK',DOM:'DO',DZA:'DZ',ECU:'EC',EGY:'EG',
    ERI:'ER',ESP:'ES',EST:'EE',ETH:'ET',FIN:'FI',FJI:'FJ',FLK:'FK',FRA:'FR',FRO:'FO',FSM:'FM',GAB:'GA',GBR:'GB',GEO:'GE',
    GGY:'GG',GHA:'GH',GIB:'GI',GIN:'GN',GMB:'GM',GNB:'GW',GNQ:'GQ',GRC:'GR',GRD:'GD',GRL:'GL',GTM:'GT',GUM:'GU',GUY:'GY',
    HKG:'HK',HND:'HN',HRV:'HR',HTI:'HT',HUN:'HU',IDN:'ID',IMN:'IM',IND:'IN',IRL:'IE',IRN:'IR',IRQ:'IQ',ISL:'IS',ISR:'IL',
    ITA:'IT',JAM:'JM',JEY:'JE',JOR:'JO',JPN:'JP',KAZ:'KZ',KEN:'KE',KGZ:'KG',KHM:'KH',KIR:'KI',KNA:'KN',KOR:'KR',KOS:'XK',XKX:'XK',PSE:'PS',ESH:'EH',GUF:'GF',REU:'RE',MTQ:'MQ',MYT:'YT',
    KWT:'KW',LAO:'LA',LBN:'LB',LBR:'LR',LBY:'LY',LCA:'LC',LIE:'LI',LKA:'LK',LSO:'LS',LTU:'LT',LUX:'LU',LVA:'LV',MAC:'MO',
    MAF:'MF',MAR:'MA',MCO:'MC',MDA:'MD',MDG:'MG',MDV:'MV',MEX:'MX',MHL:'MH',MKD:'MK',MLI:'ML',MLT:'MT',MMR:'MM',MNE:'ME',
    MNG:'MN',MNP:'MP',MOZ:'MZ',MRT:'MR',MSR:'MS',MUS:'MU',MWI:'MW',MYS:'MY',NAM:'NA',NCL:'NC',NER:'NE',NFK:'NF',NGA:'NG',
    NIC:'NI',NIU:'NU',NLD:'NL',NOR:'NO',NPL:'NP',NRU:'NR',NZL:'NZ',OMN:'OM',PAK:'PK',PAN:'PA',PCN:'PN',PER:'PE',PHL:'PH',
    PLW:'PW',PNG:'PG',POL:'PL',PRI:'PR',PRK:'KP',PRT:'PT',PRY:'PY',PSX:'PS',PYF:'PF',QAT:'QA',ROU:'RO',RUS:'RU',RWA:'RW',
    SAH:'EH',SAU:'SA',SDN:'SD',SDS:'SS',SEN:'SN',SGP:'SG',SGS:'GS',SHN:'SH',SLB:'SB',SLE:'SL',SLV:'SV',SMR:'SM',SOM:'SO',
    SPM:'PM',SRB:'RS',SSD:'SS',STP:'ST',SUR:'SR',SVK:'SK',SVN:'SI',SWE:'SE',SWZ:'SZ',SYC:'SC',SYR:'SY',TCA:'TC',TCD:'TD',
    TGO:'TG',THA:'TH',TJK:'TJ',TKL:'TK',TKM:'TM',TLS:'TL',TON:'TO',TTO:'TT',TUN:'TN',TUR:'TR',TUV:'TV',TWN:'TW',TZA:'TZ',
    UGA:'UG',UKR:'UA',URY:'UY',USA:'US',UZB:'UZ',VAT:'VA',VCT:'VC',VEN:'VE',VGB:'VG',VIR:'VI',VNM:'VN',VUT:'VU',WLF:'WF',
    WSM:'WS',YEM:'YE',ZAF:'ZA',ZMB:'ZM',ZWE:'ZW',
  };

  // Canonical sovereignty & non-ISO territory overrides across all 11 languages
  const CANONICAL_REGIONS = {
    CHN: { 'zh-Hans':'中国','zh-Hant':'中國',en:'China',es:'China',fr:'Chine',de:'China',ja:'中国',ko:'중국',ar:'الصين',pt:'China',ru:'Китай' },
    TWN: { 'zh-Hans':'中国台湾','zh-Hant':'中國台灣',en:'Taiwan, China',es:'Taiwán, China',fr:'Taïwan, Chine',de:'Taiwan, China',ja:'中国台湾',ko:'중국 대만',ar:'تايوان، الصين',pt:'Taiwan, China',ru:'Тайвань, Китай' },
    HKG: { 'zh-Hans':'中国香港','zh-Hant':'中國香港',en:'Hong Kong, China',es:'Hong Kong, China',fr:'Hong Kong, Chine',de:'Hongkong, China',ja:'中国香港',ko:'중국 홍콩',ar:'هونغ كونغ، الصين',pt:'Hong Kong, China',ru:'Гонконг, Китай' },
    MAC: { 'zh-Hans':'中国澳门','zh-Hant':'中國澳門',en:'Macao, China',es:'Macao, China',fr:'Macao, Chine',de:'Macau, China',ja:'中国マカオ',ko:'중국 마카오',ar:'ماكاو، الصين',pt:'Macau, China',ru:'Макао, Китай' },
    CYN: { 'zh-Hans':'北塞浦路斯','zh-Hant':'北賽普勒斯',en:'Northern Cyprus',es:'Chipre del Norte',fr:'Chypre du Nord',de:'Nordzypern',ja:'北キプロス',ko:'북키프로스',ar:'قبرص الشمالية',pt:'Chipre do Norte',ru:'Северный Кипр' },
    SOL: { 'zh-Hans':'索马里兰','zh-Hant':'索馬利蘭',en:'Somaliland',es:'Somalilandia',fr:'Somaliland',de:'Somaliland',ja:'ソマリランド',ko:'소말릴란드',ar:'أرض الصومال',pt:'Somalilândia',ru:'Сомалиленд' },
  };

  let curLang = 'en';
  let langSeq = 0;
  let placesVersion = '';
  let requestedLang = '';
  let hanSearch = new Map();
  let duplicateNames = new Set();
  let regionsEn = {}, regionsZh = {}, regions = {};
  let catalogue = [];
  let searchBlobCache = new WeakMap();
  const uiDicts = new Map();       // lang -> parsed JSON object
  const uiLoads = new Map();       // lang -> Promise
  const placePatches = new Map();  // lang -> { cities, provinces }
  const placeLoads = new Map();    // lang -> Promise
  const intlRegionCache = new Map();
  const intlMonthCache = new Map();
  const intlNumCache = new Map();
  let localesPlacesDir = 'data/locales_places';
  const countries = Object.create(null);

  function normalizeLang(raw) {
    if (!raw) return null;
    const s = String(raw).trim().toLowerCase().replaceAll('_', '-');
    if (/^zh(?:-|$)/.test(s)) {
      const tags = s.split('-');
      if (tags.includes('hans')) return 'zh-Hans';
      return tags.some(tag => ['hant','tw','hk','mo'].includes(tag)) ? 'zh-Hant' : 'zh-Hans';
    }
    for (const code of SUPPORTED) {
      if (s === code.toLowerCase() || s.startsWith(code.toLowerCase() + '-')) return code;
    }
    return null;
  }

  function _resolveSavedLang() {
    let pick = null;
    try {
      const qs = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
      pick = normalizeLang(qs) || normalizeLang(globalThis.localStorage?.getItem(STORAGE_KEY));
    } catch {}
    if (!pick && typeof navigator !== 'undefined') {
      const langs = Array.isArray(navigator.languages) && navigator.languages.length
        ? navigator.languages
        : [navigator.language];
      for (const raw of langs) {
        pick = normalizeLang(raw);
        if (pick) break;
      }
    }
    return pick || 'en';
  }

  async function loadLocaleJson(lang) {
    const norm = normalizeLang(lang) || 'en';
    if (uiDicts.has(norm)) return uiDicts.get(norm);
    if (uiLoads.has(norm)) return uiLoads.get(norm);
    const p = (async () => {
      try {
        const resp = await fetch(`locales/${norm}.json`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const doc = await resp.json();
        uiDicts.set(norm, doc);
        return doc;
      } catch (err) {
        uiLoads.delete(norm);
        console.warn(`Locale load fallback for ${norm}:`, err);
        return null;
      }
    })();
    uiLoads.set(norm, p);
    return p;
  }

  async function loadPlacePatch(lang) {
    const norm = normalizeLang(lang);
    requestedLang = norm;
    // Simplified Chinese and the Latin fallback are embedded for bilingual search.
    if (!norm || norm === 'zh-Hans' || norm === 'en') return null;
    if (placePatches.has(norm)) return placePatches.get(norm);
    if (placeLoads.has(norm)) return placeLoads.get(norm);
    const vTag = placesVersion ? `?v=${placesVersion}&names=4` : '';
    const url = `${localesPlacesDir}/${norm}.json.gz${vTag}`;
    const p = (async () => {
      try {
        let data = null;
        const res = await fetchGunzipJson(url);
        data = res?.data || null;
        if (data) {
          if (norm !== requestedLang && norm !== curLang) return data;
          placePatches.set(norm, data);
          // Retain the current and most recently requested dictionaries on phones.
          for (const key of placePatches.keys()) {
            if (key !== requestedLang && key !== curLang) placePatches.delete(key);
          }
          searchBlobCache = new WeakMap();
        }
        return data;
      } catch (err) {
        console.warn(`Place patch load skipped for ${norm}:`, err);
        return null;
      } finally {
        placeLoads.delete(norm);
      }
    })();
    placeLoads.set(norm, p);
    return p;
  }

  function setLocalesPlacesDir(dir) {
    if (dir && typeof dir === 'string') {
      localesPlacesDir = dir.replace(/\/+$/, '');
      placePatches.clear();
      placeLoads.clear();
      searchBlobCache = new WeakMap();
    }
  }

  function setPlacesVersion(v) {
    if (v != null && String(v) !== placesVersion) {
      placesVersion = String(v);
      placePatches.clear();
      placeLoads.clear();
    }
  }

  function _applyHtmlLangAttrs(lang, updateTitle = true) {
    if (typeof document === 'undefined') return;
    const meta = LANG_META[lang] || { dir: 'ltr' };
    document.documentElement.lang = lang;
    document.documentElement.dir = meta.dir;
    if (updateTitle && (uiDicts.has(lang) || uiDicts.has('en'))) {
      document.title = t('page.title');
    }
  }

  function initLang() {
    curLang = _resolveSavedLang();
    _applyHtmlLangAttrs(curLang, false);
    return curLang;
  }

  async function initLangAsync(rawLang = null, opts = null) {
    const mySeq = ++langSeq;
    const norm = normalizeLang(rawLang) || _resolveSavedLang();
    const skipPlacePatch = Boolean(opts && opts.deferPlacePatch);
    await Promise.all([
      loadLocaleJson('en'),
      loadLocaleJson(norm),
      skipPlacePatch ? Promise.resolve(null) : loadPlacePatch(norm),
    ]);
    if (mySeq !== langSeq) return curLang;
    curLang = norm;
    searchBlobCache = new WeakMap();
    _applyHtmlLangAttrs(curLang, true);
    return curLang;
  }

  async function setLang(raw) {
    const mySeq = ++langSeq;
    const norm = normalizeLang(raw) || 'en';
    await Promise.all([
      loadLocaleJson('en'),
      loadLocaleJson(norm),
      loadPlacePatch(norm),
    ]);
    if (mySeq !== langSeq) return curLang;
    curLang = norm;
    searchBlobCache = new WeakMap();
    try { globalThis.localStorage?.setItem(STORAGE_KEY, curLang); } catch {}
    _applyHtmlLangAttrs(curLang, true);
    return curLang;
  }

  function setLangSync(raw) {
    langSeq++;
    const norm = normalizeLang(raw) || 'en';
    curLang = norm;
    searchBlobCache = new WeakMap();
    try { globalThis.localStorage?.setItem(STORAGE_KEY, curLang); } catch {}
    _applyHtmlLangAttrs(curLang, true);
    return curLang;
  }

  function getLang() { return curLang; }

  function enforceChinaOverrides() {
    countries.CHN = { ...CANONICAL_REGIONS.CHN };
    countries.TWN = { ...CANONICAL_REGIONS.TWN };
    countries.HKG = { ...CANONICAL_REGIONS.HKG };
    countries.MAC = { ...CANONICAL_REGIONS.MAC };
  }

  function mergeCountries(countryRows) {
    if (!Array.isArray(countryRows)) return;
    for (let i = 0; i < countryRows.length; i++) {
      const r = countryRows[i];
      let iso3 = '', zh = '', en = '', es = '';
      if (Array.isArray(r)) {
        zh = r[4] || '';
        en = r[5] || '';
        es = r[6] || '';
        iso3 = r[7] || '';
      } else if (r && typeof r === 'object') {
        iso3 = r.iso3 || r.ISO3 || '';
        zh = r['zh-Hans'] || r.zh || '';
        en = r.en || '';
        es = r.es || '';
      }
      iso3 = String(iso3).trim().toUpperCase();
      if (!iso3 || CANONICAL_REGIONS[iso3]) continue;
      const cur = countries[iso3] || {};
      countries[iso3] = {
        'zh-Hans': cur['zh-Hans'] || zh || cur.en || en || iso3,
        en: cur.en || en || cur.es || es || iso3,
        es: cur.es || es || cur.en || en || iso3,
      };
    }
    enforceChinaOverrides();
    searchBlobCache = new WeakMap();
  }

  function t(key, vars) {
    const d = uiDicts.get(curLang);
    const enD = uiDicts.get('en');
    let out = d && d[key] !== undefined ? d[key] : (enD && enD[key] !== undefined ? enD[key] : BOOT_FALLBACK[key]);
    if (out === undefined) return key;
    if (vars && typeof out === 'string') {
      out = out.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
    }
    return out;
  }

  function monthShort(m) {
    const idx = ((Number(m) - 1) % 12 + 12) % 12;
    let arr = intlMonthCache.get(curLang);
    if (!arr) {
      arr = new Array(12);
      try {
        const fmt = new Intl.DateTimeFormat(curLang, { month: 'short', timeZone: 'UTC' });
        for (let i = 0; i < 12; i++) arr[i] = fmt.format(new Date(Date.UTC(2024, i, 15)));
      } catch {
        for (let i = 0; i < 12; i++) arr[i] = String(i + 1);
      }
      intlMonthCache.set(curLang, arr);
    }
    return arr[idx] || String(m);
  }

  function formatPopCompact(popK) {
    if (!Number.isFinite(popK) || popK <= 0) return '';
    let fmt = intlNumCache.get(curLang);
    if (!fmt) {
      try {
        fmt = new Intl.NumberFormat(curLang, { notation: 'compact', maximumFractionDigits: 1 });
      } catch {
        fmt = null;
      }
      intlNumCache.set(curLang, fmt);
    }
    const pop = Math.round(popK * 1000);
    if (fmt) return fmt.format(pop);
    return pop >= 1e6 ? `${(pop / 1e6).toFixed(1)}M` : `${Math.round(popK)}K`;
  }

  function cleanCityDisplay(raw, lang) {
    if (!raw) return '';
    let s = String(raw).trim().replace(/\s+#\d+$/, '');
    if (lang === 'zh-Hans') {
      s = s.replace(/都会区$/, '').trim();
    } else if (lang === 'zh-Hant') {
      s = s.replace(/都會區$/, '').trim();
    } else {
      s = s
        .replace(/\s+(?:Autonomous\s+)?Prefecture$/i, '')
        .replace(/\s+Municipality$/i, '')
        .trim();
    }
    return s;
  }

  function _getRegionDisplayNames(lang) {
    if (intlRegionCache.has(lang)) return intlRegionCache.get(lang);
    let dn = null;
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
        dn = new Intl.DisplayNames([lang], { type: 'region' });
      }
    } catch { dn = null; }
    intlRegionCache.set(lang, dn);
    return dn;
  }

  const COUNTRY_SHORT = {
    'Bolivia (Plurinational State of)': 'Bolivia',
    'Iran (Islamic Republic of)': 'Iran',
    'Venezuela (Bolivarian Republic of)': 'Venezuela',
    'Russian Federation': 'Russia',
    'United States of America': 'United States',
    'Korea, Republic of': 'South Korea',
    'Republic of Korea': 'South Korea',
    'Viet Nam': 'Vietnam',
    'United Republic of Tanzania': 'Tanzania',
    'Syrian Arab Republic': 'Syria',
  };

  function cleanCountryDisplay(raw, iso3, lang) {
    const code = iso3 ? String(iso3).trim().toUpperCase() : '';
    const canon = CANONICAL_REGIONS[code];
    if (canon) return canon[lang] || canon.en;
    const s = raw ? String(raw).trim() : '';
    if (/taiwan/i.test(s) || s === '台湾' || s === '台灣') {
      return CANONICAL_REGIONS.TWN[lang] || CANONICAL_REGIONS.TWN.en;
    }
    return COUNTRY_SHORT[s] || s;
  }

  function countryName(c) {
    if (!c) return '';
    const code = c.iso3 ? String(c.iso3).trim().toUpperCase() : '';
    const canon = CANONICAL_REGIONS[code];
    if (canon) return canon[curLang] || canon.en;

    const iso2 = ISO3_TO_ISO2[code];
    if (iso2) {
      const dn = _getRegionDisplayNames(curLang);
      if (dn) {
        try {
          const out = dn.of(iso2);
          if (out && out !== iso2) return out;
        } catch {}
      }
    }

    const co = code ? countries[code] : null;
    const raw = (curLang === 'zh-Hans' || curLang === 'zh-Hant')
      ? (co?.['zh-Hans'] || c.country_zh || c.country_en || co?.en || code)
      : curLang === 'es'
      ? (co?.es || c.country_en || co?.en || code)
      : (co?.en || c.country_en || code);
    return cleanCountryDisplay(raw, code, curLang);
  }

  function localCityName(c) {
    const patch = placePatches.get(curLang)?.cities;
    return patch?.[c.id] || patch?.[c.aliasId] || '';
  }

  function mapCityName(c) {
    if (!c) return '';
    const latin = c.sen || c.en || '';
    const zh = c.szh || c.zh || '';
    const raw = localCityName(c) ||
      (curLang.startsWith('zh') ? zh : curLang === 'es' ? (c.ses || c.es) : '') ||
      latin || zh;
    return cleanCityDisplay(raw, curLang);
  }

  // Keep the globe compact. Only ambiguous list entries get a subdivision.
  function cityName(c) {
    const base = mapCityName(c);
    const region = c && regions[c.id];
    return region ? `${base} (${region})` : base;
  }

  function provinceName(lbl) {
    if (!lbl) return '';
    const key = `${String(lbl.iso3 || '').toUpperCase()}|${lbl.en || ''}`;
    const patch = placePatches.get(curLang)?.provinces;
    if (patch && patch[key]) return patch[key];
    if (curLang === 'zh-Hans' || curLang === 'zh-Hant') return lbl.zh || lbl.en || '';
    if (curLang === 'es') return lbl.es || lbl.en || lbl.zh || '';
    return lbl.en || lbl.zh || '';
  }

  function cityDisplayName(c, forceCountry = false) {
    const base = cityName(c);
    if (!c) return base;
    const isDup = forceCountry || (c.id > 0 && duplicateNames.has(base));
    if (!isDup) return base;
    const co = countryName(c);
    if (!co || base.includes(co)) return base;
    return `${base} (${co})`;
  }

  // Keep indexing separate from presentation. Searching by pinyin, either
  // Chinese script or the original source name never changes the label.
  function searchKey(text) {
    // Normalize only the lookup key. Keep the original spelling for display.
    const key = fold(String(text).trim()).replace(/[’']/g, '')
      .replace(/[\u0640\u064b-\u065f\u0670]/g,'').replace(/ة/g,'ه').replace(/ى/g,'ي');
    return key.replace(/[\u3400-\u9fff]/g, ch => hanSearch.get(ch) || ch);
  }

  function indexNames(cities, pairs = '', doc = {}) {
    if (cities) {
      catalogue = cities;
      regionsEn = doc.regions || {};
      regionsZh = doc.regions_zh || {};
      hanSearch = new Map();
      for (let i=0; i+1<pairs.length; i+=2) hanSearch.set(pairs[i], pairs[i+1]);
    }
    duplicateNames = new Set();
    regions = curLang === 'en' ? regionsEn : curLang === 'zh-Hans' ? regionsZh :
      (placePatches.get(curLang)?.regions || {});
    const seen = new Set();
    for (const city of catalogue) {
      const label = cityName(city);
      if (seen.has(label)) duplicateNames.add(label);
      seen.add(label);
    }
    searchBlobCache = new WeakMap();
  }

  function citySearchBlob(c) {
    if (!c) return '';
    let blob = searchBlobCache.get(c);
    if (blob !== undefined) return blob;
    const co = c.iso3 ? countries[c.iso3] : null;
    const curPatch = localCityName(c);
    blob = [
      curPatch, ...(c.aliases || []), c.aliasName, c.szh, c.sen, c.ses, c.zh, c.en, c.es,
      c.iso3, c.country_zh, c.country_en, co?.['zh-Hans'], co?.en, co?.es,
      countryName(c),
    ].filter(Boolean).join('\0').toLowerCase();
    if (c.iso3 === 'CHN' && c.sen) blob += '\0' + fold(c.sen).replace(/[\s'’-]/g, '');
    if (curPatch && /[\u0600-\u06ff]/.test(curPatch)) blob += '\0' + curPatch.replace(/\s+/g,'');
    const area = regions[c.id];
    const enArea = regionsEn[c.id];
    if (area) {
      const name = mapCityName(c);
      blob += '\0' + [cityName(c), name+' '+area, area+' '+name, area+name].join('\0').toLowerCase();
    }
    if (enArea && c.sen) {
      blob += '\0' + [c.sen+' '+enArea, enArea+' '+c.sen].join('\0').toLowerCase();
    }
    const normalized = searchKey(blob);
    if (normalized !== blob) blob += '\0' + normalized;
    searchBlobCache.set(c, blob);
    return blob;
  }

  function applyDom(rootEl) {
    const elRoot = rootEl || (typeof document !== 'undefined' ? document : null);
    if (!elRoot) return;
    elRoot.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    elRoot.querySelectorAll('[data-i18n-html]').forEach((el) => {
      el.innerHTML = t(el.dataset.i18nHtml);
    });
    elRoot.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = t(el.dataset.i18nTitle);
    });
    elRoot.querySelectorAll('[data-i18n-tip]').forEach((el) => {
      const tip = t(el.dataset.i18nTip);
      el.dataset.tip = tip;
      el.setAttribute('aria-description', String(tip).replace(/\n+/g, ' '));
      el.removeAttribute('title');
    });
    elRoot.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    elRoot.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      el.setAttribute('aria-label', t(el.dataset.i18nAria));
    });
  }

  export {
    LANGUAGES,
    SUPPORTED,
    initLang,
    initLangAsync,
    setLang,
    setLangSync,
    getLang,
    mergeCountries,
    setLocalesPlacesDir,
    setPlacesVersion,
    loadPlacePatch,
    t,
    monthShort,
    formatPopCompact,
    cityName,
    mapCityName,
    provinceName,
    cityDisplayName,
    countryName,
    cleanCountryDisplay,
    citySearchBlob,
    searchKey,
    indexNames,
    applyDom,
  };

  export const EarthI18N = {
    LANGUAGES,
    SUPPORTED,
    initLang,
    initLangAsync,
    setLang,
    setLangSync,
    getLang,
    mergeCountries,
    setLocalesPlacesDir,
    setPlacesVersion,
    loadPlacePatch,
    t,
    monthShort,
    formatPopCompact,
    cityName,
    mapCityName,
    provinceName,
    cityDisplayName,
    countryName,
    cleanCountryDisplay,
    citySearchBlob,
    searchKey,
    indexNames,
    applyDom,
  };

  export default EarthI18N;
