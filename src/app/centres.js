// Population thresholds are applied to the same year and geography for every city.
const scales = {major:1000, large:500, mid:300, small:100, all:50};
export const populationMin=scope=>1000*(scales[scope]||50);
export function subset(cities, scope) {
  const limit=populationMin(scope)/1000;
  return scope==='all' ? cities : cities.filter(c=>c.pop_k>=limit);
}
const population={ar:'السكان',de:'Einwohner',en:'Population',es:'Población',fr:'Population',
  ja:'人口',ko:'인구',pt:'População',ru:'Население','zh-Hans':'人口','zh-Hant':'人口'};
export function scopeOptions(select,lang,scope) {
  const n=new Intl.NumberFormat(lang,{notation:'compact',maximumFractionDigits:1});
  const prefix = population[lang] || population.en;
  select.setAttribute('aria-label',prefix);
  const opts=Object.entries(scales).map(([key,k])=>{
    const amount = n.format(1000*k);
    const threshold = lang==='ar' ? amount+' فأكثر' : '≥ '+amount;
    const option = new Option(threshold,key,false,key===scope);
    option.title = prefix+' '+threshold;
    return option;
  });
  select.replaceChildren(...opts);
}
export function centres(doc,geo,gaz,mask,index) {
  if(doc.year!==2025||doc.centres.length!==12140)throw Error('Missing city coverage');
  const supplements=new Set(doc.uc_stats);
  const local=new Map(gaz.places.map(p=>[p[0],p]));
  const used=new Set();
  const latin=doc.latin_names || {};
  const cities=doc.centres.map(([id,lat,lon,pop_k,iso3,en,zh,alias,cap,points])=>{
    if(used.has(id)||!points.length) throw Error('Invalid city centre');
    used.add(id);
    const meta=geo.getCountryGeo(iso3), p=local.get(alias);
    const tier=pop_k>=8000?0:pop_k>=1800||cap===2?1:pop_k>=300?2:3;
    let share=0,elevation=0;
    const zones=points.map(([r,c,w,area,cells,h])=>{
      const idx=r*1440+c;
      if(!(index[idx] && w>0 && Number.isFinite(h)))
        throw Error('Missing city grid '+id);
      // Include populated coastal and island cells before any display-only sea fill.
      mask[idx]=1;
      share+=w;elevation+=w*h;
      return [r,c,w,area,cells,0,'',h];
    });
    if(Math.abs(share-100)>1e-5) throw Error('Invalid city population');
    const nameZh=zh || p?.[6] || '';
    const displayEn=latin[id] || en;
    const city={id,lat,lon,pop_k,iso3,cap,tier,aliases:doc.search_aliases?.[id],source:supplements.has(id)?'UC_STATS':'F21',
      sourceName:en,zh:nameZh,szh:nameZh,en:displayEn,sen:displayEn,es:p?.[8]||displayEn,
      ses:p?.[8]||displayEn,aliasId:alias,aliasName:p?.[7]||'',elev_m:Math.round(elevation/share),
      continent:meta.continent,subregion:meta.subregion,hasZones:true,zones};
    return city;
  });
  return cities;
}

// Keep a single identity for a city even if a map label uses a different ID.
export function cityIndex(cities) {
  const byId = new Map(), byAlias = new Map();
  for (const city of cities) {
    byId.set(city.id,city);
    if (city.aliasId == null) continue;
    const current = byAlias.get(city.aliasId);
    if (!current || current.pop_k < city.pop_k) byAlias.set(city.aliasId,city);
  }
  return {catalogById:byId, byAlias};
}

export const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Normalize once per query. A match must stay inside a single name or alias.
export function cityMatcher(i18n,text, catalogue=[]) {
  const q=i18n.searchKey(String(text ?? '').normalize('NFKC')).replace(/\s+/g,' ');
  const pinyin=/^[a-z\s-]+$/.test(q) ? q.replace(/[\s-]+/g,'') : '';
  const short=/^[\u3400-\u9fff]{2,}[市县区]$/.test(q) ? q.slice(0,-1) : '';
  const shortJp=short || (/^[\u3400-\u9fff]{2,}都$/.test(q) ? q.slice(0,-1) : '');
  const spaced=pinyin && pinyin!==q;
  const roman = c => i18n.searchKey(c.sen || c.en || '').replace(/[\s-]/g,'');
  // Allow partial syllables until a complete name is available.
  const exactOnly=spaced && !/[\s-][a-z]$/.test(q) && catalogue.some(c=>c.iso3==='CHN' && roman(c)===pinyin);
  const matches = city => {
    const blob=i18n.citySearchBlob(city);
    if (blob.includes(q)) return true;
    if (shortJp && city.iso3==='JPN') return [city.zh,i18n.mapCityName(city)].some(v=>v && i18n.searchKey(v)===shortJp);
    if (city.iso3 !== 'CHN') return false;
    if (short) return i18n.searchKey(city.zh || city.szh || '') === short;
    if (!spaced || !blob.includes(pinyin)) return false;
    if (!exactOnly && roman(city).startsWith(pinyin)) return true;
    // A spaced syllable query like “Xi An” must not match the prefix of Xiangyun.
    return [city.sen,city.en,city.aliasName].some(name =>
      name && i18n.searchKey(name).replace(/[\s-]/g,'')===pinyin);
  };
  return {q,pinyin,short,shortJp,matches};
}

// Search the entire catalogue, retaining ranking and scope only for display.
export function findCities(state, i18n, text, limit=12) {
  const {q,pinyin,short,shortJp,matches}=cityMatcher(i18n,text,state.catalogCities);
  if (!q) return [];
  const results = [];
  for (const city of state.catalogCities) {
    if (!matches(city)) continue;
    const rank = state.rankedById.get(city.id);
    const primary = [i18n.mapCityName(city),city.zh,city.sen].filter(Boolean).map(i18n.searchKey);
    const names = primary.concat([city.en,city.es,city.aliasName].filter(Boolean).map(i18n.searchKey));
    const exact = names.includes(q) || (city.iso3==='CHN' && (
      (short && names.includes(short)) || (pinyin && names.some(n=>n.replace(/[\s-]/g,'')===pinyin))));
    const syllable = pinyin && pinyin!==q && fold(city.sen || '').replace(/['’-]/g,' ').startsWith(q);
    // A localized primary name takes priority over a coincidental raw source name.
    const direct = primary.some(n=>n===q || n===short || (city.iso3==='JPN' && n===shortJp) || (pinyin && n.replace(/[\s-]/g,'')===pinyin));
    const match = direct ? 4 : syllable ? 3 : exact ? 2 : names.some(n=>n.startsWith(q)) ? 1 : 0;
    results.push({city, rank, match});
  }
  results.sort((a,b)=>b.match-a.match || Number(!!b.rank)-Number(!!a.rank)
    || b.city.pop_k-a.city.pop_k || a.city.id-b.city.id);
  return results.slice(0,limit);
}
