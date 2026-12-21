/**
 * Complete 240+ ISO3 Continent & Subregion Taxonomy (11 Languages)
 * for Global City & Country Ranking in Earth v2.
 */
  export const CONTINENTS = [
    { id: 'AS', 'zh-Hans': '亚洲', 'zh-Hant': '亞洲', en: 'Asia', es: 'Asia', fr: 'Asie', de: 'Asien', ja: 'アジア', ko: '아시아', ar: 'آسيا', pt: 'Ásia', ru: 'Азия' },
    { id: 'EU', 'zh-Hans': '欧洲', 'zh-Hant': '歐洲', en: 'Europe', es: 'Europa', fr: 'Europe', de: 'Europa', ja: 'ヨーロッパ', ko: '유럽', ar: 'أوروبا', pt: 'Europa', ru: 'Европа' },
    { id: 'NA', 'zh-Hans': '北美洲', 'zh-Hant': '北美洲', en: 'North America', es: 'América del Norte', fr: 'Amérique du Nord', de: 'Nordamerika', ja: '北アメリカ', ko: '북아메리카', ar: 'أمريكا الشمالية', pt: 'América do Norte', ru: 'Северная Америка' },
    { id: 'SA', 'zh-Hans': '南美洲', 'zh-Hant': '南美洲', en: 'South America', es: 'América del Sur', fr: 'Amérique du Sud', de: 'Südamerika', ja: '南アメリカ', ko: '남아메리카', ar: 'أمريكا الجنوبية', pt: 'América do Sul', ru: 'Южная Америка' },
    { id: 'AF', 'zh-Hans': '非洲', 'zh-Hant': '非洲', en: 'Africa', es: 'África', fr: 'Afrique', de: 'Afrika', ja: 'アフリカ', ko: '아프리카', ar: 'أفريقيا', pt: 'África', ru: 'Африка' },
    { id: 'OC', 'zh-Hans': '大洋洲', 'zh-Hant': '大洋洲', en: 'Oceania', es: 'Oceanía', fr: 'Océanie', de: 'Ozeanien', ja: 'オセアニア', ko: '오세아니아', ar: 'أوقيانوسيا', pt: 'Oceania', ru: 'Океания' },
  ];

  const SUBREGIONS = [
    { id: 'east_asia', continent: 'AS', 'zh-Hans': '东亚', 'zh-Hant': '東亞', en: 'East Asia', es: 'Asia Oriental', fr: 'Asie de l’Est', de: 'Ostasien', ja: '東アジア', ko: '동아시아', ar: 'شرق آسيا', pt: 'Ásia Oriental', ru: 'Восточная Азия' },
    { id: 'se_asia', continent: 'AS', 'zh-Hans': '东南亚', 'zh-Hant': '東南亞', en: 'Southeast Asia', es: 'Sudeste Asiático', fr: 'Asie du Sud-Est', de: 'Südostasien', ja: '東南アジア', ko: '동남아시아', ar: 'جنوب شرق آسيا', pt: 'Sudeste Asiático', ru: 'Юго-Восточная Азия' },
    { id: 'south_asia', continent: 'AS', 'zh-Hans': '南亚', 'zh-Hant': '南亞', en: 'South Asia', es: 'Asia del Sur', fr: 'Asie du Sud', de: 'Südasien', ja: '南アジア', ko: '남아시아', ar: 'جنوب آسيا', pt: 'Ásia Meridional', ru: 'Южная Азия' },
    { id: 'west_asia', continent: 'AS', 'zh-Hans': '西亚 / 中东', 'zh-Hant': '西亞 / 中東', en: 'West Asia / Middle East', es: 'Asia Occidental', fr: 'Asie de l’Ouest', de: 'Westasien / Nahost', ja: '西アジア・中東', ko: '서아시아 / 중동', ar: 'غرب آسيا / الشرق الأوسط', pt: 'Ásia Ocidental', ru: 'Западная Азия' },
    { id: 'central_asia', continent: 'AS', 'zh-Hans': '中亚', 'zh-Hant': '中亞', en: 'Central Asia', es: 'Asia Central', fr: 'Asie centrale', de: 'Zentralasien', ja: '中央アジア', ko: '중앙아시아', ar: 'آسيا الوسطى', pt: 'Ásia Central', ru: 'Центральная Азия' },
    { id: 'west_europe', continent: 'EU', 'zh-Hans': '西欧', 'zh-Hant': '西歐', en: 'Western Europe', es: 'Europa Occidental', fr: 'Europe de l’Ouest', de: 'Westeuropa', ja: '西ヨーロッパ', ko: '서유럽', ar: 'أوروبا الغربية', pt: 'Europa Ocidental', ru: 'Западная Европа' },
    { id: 'north_europe', continent: 'EU', 'zh-Hans': '北欧', 'zh-Hant': '北歐', en: 'Northern Europe', es: 'Europa del Norte', fr: 'Europe du Nord', de: 'Nordeuropa', ja: '北ヨーロッパ', ko: '북유럽', ar: 'أوروبا الشمالية', pt: 'Europa do Norte', ru: 'Северная Европа' },
    { id: 'south_europe', continent: 'EU', 'zh-Hans': '南欧 / 地中海', 'zh-Hant': '南歐 / 地中海', en: 'Southern Europe', es: 'Europa del Sur', fr: 'Europe du Sud', de: 'Südeuropa', ja: '南ヨーロッパ', ko: '남유럽', ar: 'جنوب أوروبا', pt: 'Europa Meridional', ru: 'Южная Европа' },
    { id: 'east_europe', continent: 'EU', 'zh-Hans': '东欧', 'zh-Hant': '東歐', en: 'Eastern Europe', es: 'Europa Oriental', fr: 'Europe de l’Est', de: 'Osteuropa', ja: '東ヨーロッパ', ko: '동유럽', ar: 'أوروبا الشرقية', pt: 'Europa Oriental', ru: 'Восточная Европа' },
    { id: 'north_america', continent: 'NA', 'zh-Hans': '北美', 'zh-Hant': '北美', en: 'Northern America', es: 'Norteamérica', fr: 'Amérique septentrionale', de: 'Nördliches Amerika', ja: '北米', ko: '북미', ar: 'أمريكا الشمالية', pt: 'América Setentrional', ru: 'Северная Америка (регион)' },
    { id: 'central_carib', continent: 'NA', 'zh-Hans': '中美与加勒比', 'zh-Hant': '中美與加勒比', en: 'Central America & Caribbean', es: 'Centroamérica y Caribe', fr: 'Amérique centrale & Caraïbes', de: 'Mittelamerika & Karibik', ja: '中米・カリブ海', ko: '중앙아메리카·카리브', ar: 'أمريكا الوسطى والكاريبي', pt: 'América Central e Caribe', ru: 'Центральная Америка и Карибы' },
    { id: 'south_america', continent: 'SA', 'zh-Hans': '南美洲', 'zh-Hant': '南美洲', en: 'South America', es: 'Sudamérica', fr: 'Amérique du Sud', de: 'Südamerika', ja: '南米', ko: '남아메리카', ar: 'أمريكا الجنوبية', pt: 'América do Sul', ru: 'Южная Америка' },
    { id: 'north_africa', continent: 'AF', 'zh-Hans': '北非', 'zh-Hant': '北非', en: 'North Africa', es: 'Norte de África', fr: 'Afrique du Nord', de: 'Nordafrika', ja: '北アフリカ', ko: '북아프리카', ar: 'شمال أفريقيا', pt: 'Norte da África', ru: 'Северная Африка' },
    { id: 'sub_africa', continent: 'AF', 'zh-Hans': '撒哈拉以南非洲', 'zh-Hant': '撒哈拉以南非洲', en: 'Sub-Saharan Africa', es: 'África Subsahariana', fr: 'Afrique subsaharienne', de: 'Subsahara-Afrika', ja: 'サブサハラアフリカ', ko: '사하라 이남 아프리카', ar: 'أفريقيا جنوب الصحراء', pt: 'África Subsaariana', ru: 'Чёрная Африка' },
    { id: 'oceania', continent: 'OC', 'zh-Hans': '大洋洲与太平洋', 'zh-Hant': '大洋洲與太平洋', en: 'Oceania & Pacific', es: 'Oceanía y Pacífico', fr: 'Océanie & Pacifique', de: 'Ozeanien & Pazifik', ja: 'オセアニア・太平洋', ko: '오세아니아·태평양', ar: 'أوقيانوسيا والمحيط الهادئ', pt: 'Oceania e Pacífico', ru: 'Океания и Тихий океан' },
  ];

  // City and map region codes -> [continent, subregion]
  const ISO3_META = {
    PSE: ['AS', 'west_asia'], XKX: ['EU', 'south_europe'], ESH: ['AF', 'north_africa'],
    REU: ['AF', 'sub_africa'], MYT: ['AF', 'sub_africa'],
    GUF: ['SA', 'south_america'], MTQ: ['NA', 'central_carib'],
    // East Asia
    CHN: ['AS', 'east_asia'], HKG: ['AS', 'east_asia'], MAC: ['AS', 'east_asia'], TWN: ['AS', 'east_asia'],
    JPN: ['AS', 'east_asia'], KOR: ['AS', 'east_asia'], PRK: ['AS', 'east_asia'], MNG: ['AS', 'east_asia'],

    // Southeast Asia
    BRN: ['AS', 'se_asia'], IDN: ['AS', 'se_asia'], KHM: ['AS', 'se_asia'], LAO: ['AS', 'se_asia'],
    MMR: ['AS', 'se_asia'], MYS: ['AS', 'se_asia'], PHL: ['AS', 'se_asia'], SGP: ['AS', 'se_asia'],
    THA: ['AS', 'se_asia'], TLS: ['AS', 'se_asia'], VNM: ['AS', 'se_asia'], CXR: ['AS', 'se_asia'],
    CCK: ['AS', 'se_asia'],

    // South Asia
    AFG: ['AS', 'south_asia'], BGD: ['AS', 'south_asia'], BTN: ['AS', 'south_asia'], IND: ['AS', 'south_asia'],
    LKA: ['AS', 'south_asia'], MDV: ['AS', 'south_asia'], NPL: ['AS', 'south_asia'], PAK: ['AS', 'south_asia'],

    // West Asia / Middle East
    ARE: ['AS', 'west_asia'], ARM: ['AS', 'west_asia'], AZE: ['AS', 'west_asia'], BHR: ['AS', 'west_asia'],
    CYP: ['AS', 'west_asia'], CYN: ['AS', 'west_asia'], GEO: ['AS', 'west_asia'], IRN: ['AS', 'west_asia'],
    IRQ: ['AS', 'west_asia'], ISR: ['AS', 'west_asia'], JOR: ['AS', 'west_asia'], KWT: ['AS', 'west_asia'],
    LBN: ['AS', 'west_asia'], OMN: ['AS', 'west_asia'], PSX: ['AS', 'west_asia'], QAT: ['AS', 'west_asia'],
    SAU: ['AS', 'west_asia'], SYR: ['AS', 'west_asia'], TUR: ['AS', 'west_asia'], YEM: ['AS', 'west_asia'],

    // Central Asia
    KAZ: ['AS', 'central_asia'], KGZ: ['AS', 'central_asia'], TJK: ['AS', 'central_asia'],
    TKM: ['AS', 'central_asia'], UZB: ['AS', 'central_asia'],

    // Western Europe
    AUT: ['EU', 'west_europe'], BEL: ['EU', 'west_europe'], CHE: ['EU', 'west_europe'],
    DEU: ['EU', 'west_europe'], FRA: ['EU', 'west_europe'], LIE: ['EU', 'west_europe'],
    LUX: ['EU', 'west_europe'], MCO: ['EU', 'west_europe'], NLD: ['EU', 'west_europe'],

    // Northern Europe
    ALD: ['EU', 'north_europe'], DNK: ['EU', 'north_europe'], EST: ['EU', 'north_europe'],
    FIN: ['EU', 'north_europe'], FRO: ['EU', 'north_europe'], GBR: ['EU', 'north_europe'],
    GGY: ['EU', 'north_europe'], IMN: ['EU', 'north_europe'], IRL: ['EU', 'north_europe'],
    ISL: ['EU', 'north_europe'], JEY: ['EU', 'north_europe'], LTU: ['EU', 'north_europe'],
    LVA: ['EU', 'north_europe'], NOR: ['EU', 'north_europe'], SWE: ['EU', 'north_europe'],

    // Southern Europe
    ALB: ['EU', 'south_europe'], AND: ['EU', 'south_europe'], BIH: ['EU', 'south_europe'],
    ESP: ['EU', 'south_europe'], GIB: ['EU', 'south_europe'], GRC: ['EU', 'south_europe'],
    HRV: ['EU', 'south_europe'], ITA: ['EU', 'south_europe'], KOS: ['EU', 'south_europe'],
    MKD: ['EU', 'south_europe'], MLT: ['EU', 'south_europe'], MNE: ['EU', 'south_europe'],
    PRT: ['EU', 'south_europe'], SMR: ['EU', 'south_europe'], SRB: ['EU', 'south_europe'],
    SVN: ['EU', 'south_europe'], VAT: ['EU', 'south_europe'],

    // Eastern Europe
    BGR: ['EU', 'east_europe'], BLR: ['EU', 'east_europe'], CZE: ['EU', 'east_europe'],
    HUN: ['EU', 'east_europe'], MDA: ['EU', 'east_europe'], POL: ['EU', 'east_europe'],
    ROU: ['EU', 'east_europe'], RUS: ['EU', 'east_europe'], SVK: ['EU', 'east_europe'],
    UKR: ['EU', 'east_europe'],

    // Northern America
    BMU: ['NA', 'north_america'], CAN: ['NA', 'north_america'], GRL: ['NA', 'north_america'],
    MEX: ['NA', 'north_america'], SPM: ['NA', 'north_america'], USA: ['NA', 'north_america'],

    // Central America & Caribbean
    ABW: ['NA', 'central_carib'], AIA: ['NA', 'central_carib'], ATG: ['NA', 'central_carib'],
    BHS: ['NA', 'central_carib'], BLM: ['NA', 'central_carib'], BLZ: ['NA', 'central_carib'],
    BRB: ['NA', 'central_carib'], CRI: ['NA', 'central_carib'], CUB: ['NA', 'central_carib'],
    CUW: ['NA', 'central_carib'], CYM: ['NA', 'central_carib'], DMA: ['NA', 'central_carib'],
    DOM: ['NA', 'central_carib'], GRD: ['NA', 'central_carib'], GTM: ['NA', 'central_carib'],
    HND: ['NA', 'central_carib'], HTI: ['NA', 'central_carib'], JAM: ['NA', 'central_carib'],
    KNA: ['NA', 'central_carib'], LCA: ['NA', 'central_carib'], MAF: ['NA', 'central_carib'],
    MSR: ['NA', 'central_carib'], NIC: ['NA', 'central_carib'], PAN: ['NA', 'central_carib'],
    PRI: ['NA', 'central_carib'], SLV: ['NA', 'central_carib'], TCA: ['NA', 'central_carib'],
    TTO: ['NA', 'central_carib'], VCT: ['NA', 'central_carib'], VGB: ['NA', 'central_carib'],
    VIR: ['NA', 'central_carib'],

    // South America
    ARG: ['SA', 'south_america'], BOL: ['SA', 'south_america'], BRA: ['SA', 'south_america'],
    CHL: ['SA', 'south_america'], COL: ['SA', 'south_america'], ECU: ['SA', 'south_america'],
    FLK: ['SA', 'south_america'], GUY: ['SA', 'south_america'], PER: ['SA', 'south_america'],
    PRY: ['SA', 'south_america'], SGS: ['SA', 'south_america'], SUR: ['SA', 'south_america'],
    URY: ['SA', 'south_america'], VEN: ['SA', 'south_america'],

    // North Africa
    DZA: ['AF', 'north_africa'], EGY: ['AF', 'north_africa'], LBY: ['AF', 'north_africa'],
    MAR: ['AF', 'north_africa'], SAH: ['AF', 'north_africa'], SDN: ['AF', 'north_africa'],
    TUN: ['AF', 'north_africa'],

    // Sub-Saharan Africa
    AGO: ['AF', 'sub_africa'], BDI: ['AF', 'sub_africa'], BEN: ['AF', 'sub_africa'],
    BFA: ['AF', 'sub_africa'], BWA: ['AF', 'sub_africa'], CAF: ['AF', 'sub_africa'],
    CIV: ['AF', 'sub_africa'], CMR: ['AF', 'sub_africa'], COD: ['AF', 'sub_africa'],
    COG: ['AF', 'sub_africa'], COM: ['AF', 'sub_africa'], CPV: ['AF', 'sub_africa'],
    DJI: ['AF', 'sub_africa'], ERI: ['AF', 'sub_africa'], ETH: ['AF', 'sub_africa'],
    GAB: ['AF', 'sub_africa'], GHA: ['AF', 'sub_africa'], GIN: ['AF', 'sub_africa'],
    GMB: ['AF', 'sub_africa'], GNB: ['AF', 'sub_africa'], GNQ: ['AF', 'sub_africa'],
    KEN: ['AF', 'sub_africa'], LBR: ['AF', 'sub_africa'], LSO: ['AF', 'sub_africa'],
    MDG: ['AF', 'sub_africa'], MLI: ['AF', 'sub_africa'], MOZ: ['AF', 'sub_africa'],
    MRT: ['AF', 'sub_africa'], MUS: ['AF', 'sub_africa'], MWI: ['AF', 'sub_africa'],
    NAM: ['AF', 'sub_africa'], NER: ['AF', 'sub_africa'], NGA: ['AF', 'sub_africa'],
    RWA: ['AF', 'sub_africa'], SDS: ['AF', 'sub_africa'], SEN: ['AF', 'sub_africa'],
    SHN: ['AF', 'sub_africa'], SLE: ['AF', 'sub_africa'], SOL: ['AF', 'sub_africa'],
    SOM: ['AF', 'sub_africa'], SSD: ['AF', 'sub_africa'], STP: ['AF', 'sub_africa'],
    SWZ: ['AF', 'sub_africa'], SYC: ['AF', 'sub_africa'], TCD: ['AF', 'sub_africa'],
    TGO: ['AF', 'sub_africa'], TZA: ['AF', 'sub_africa'], UGA: ['AF', 'sub_africa'],
    ZAF: ['AF', 'sub_africa'], ZMB: ['AF', 'sub_africa'], ZWE: ['AF', 'sub_africa'],
    ATF: ['AF', 'sub_africa'],

    // Oceania & Pacific (+ Antarctic research stations bucketed gracefully)
    ASM: ['OC', 'oceania'], AUS: ['OC', 'oceania'], COK: ['OC', 'oceania'],
    FJI: ['OC', 'oceania'], FSM: ['OC', 'oceania'], GUM: ['OC', 'oceania'],
    KIR: ['OC', 'oceania'], MHL: ['OC', 'oceania'], MNP: ['OC', 'oceania'],
    NCL: ['OC', 'oceania'], NFK: ['OC', 'oceania'], NIU: ['OC', 'oceania'],
    NRU: ['OC', 'oceania'], NZL: ['OC', 'oceania'], PCN: ['OC', 'oceania'],
    PLW: ['OC', 'oceania'], PNG: ['OC', 'oceania'], PYF: ['OC', 'oceania'],
    SLB: ['OC', 'oceania'], TKL: ['OC', 'oceania'], TON: ['OC', 'oceania'],
    TUV: ['OC', 'oceania'], VUT: ['OC', 'oceania'], WLF: ['OC', 'oceania'],
    WSM: ['OC', 'oceania'], ATA: ['OC', 'oceania'],
  };

  const CONT_MAP = Object.create(null);
  for (const c of CONTINENTS) CONT_MAP[c.id] = c;
  const SUB_MAP = Object.create(null);
  for (const s of SUBREGIONS) SUB_MAP[s.id] = s;

  function getCountryGeo(iso3) {
    const code = String(iso3 || '').trim().toUpperCase();
    const pair = ISO3_META[code];
    if (!pair) return { continent: 'OTHER', subregion: 'other' };
    return { continent: pair[0], subregion: pair[1] };
  }

  function matchesGeoFilter(iso3, geoKey) {
    if (!geoKey || geoKey === 'all') return true;
    const { continent, subregion } = getCountryGeo(iso3);
    if (geoKey.startsWith('cont:')) return continent === geoKey.slice(5);
    if (geoKey.startsWith('sub:')) return subregion === geoKey.slice(4);
    return true;
  }

  function pickName(item, lang) {
    if (!item) return '';
    return item[lang] || item.en || item['zh-Hans'] || '';
  }

  function labelFor(geoKey, lang = 'zh-Hans') {
    if (!geoKey || geoKey === 'all') {
      return lang === 'zh-Hans' ? '全球' : lang === 'zh-Hant' ? '全球' : 'Global';
    }
    if (geoKey.startsWith('cont:')) {
      const c = CONT_MAP[geoKey.slice(5)];
      return c ? pickName(c, lang) : geoKey;
    }
    if (geoKey.startsWith('sub:')) {
      const s = SUB_MAP[geoKey.slice(4)];
      return s ? pickName(s, lang) : geoKey;
    }
    return geoKey;
  }

  function continentList(lang = 'zh-Hans') {
    return CONTINENTS.map((c) => ({ id: c.id, key: `cont:${c.id}`, label: pickName(c, lang) }));
  }

  function subregionList(lang = 'zh-Hans') {
    return SUBREGIONS.map((s) => ({ id: s.id, continent: s.continent, key: `sub:${s.id}`, label: pickName(s, lang) }));
  }

  export {
    SUBREGIONS,
    ISO3_META,
    getCountryGeo,
    matchesGeoFilter,
    labelFor,
    continentList,
    subregionList,
  };

  export const GeoTaxonomy = {
    CONTINENTS,
    SUBREGIONS,
    ISO3_META,
    getCountryGeo,
    matchesGeoFilter,
    labelFor,
    continentList,
    subregionList,
  };

  export default GeoTaxonomy;
