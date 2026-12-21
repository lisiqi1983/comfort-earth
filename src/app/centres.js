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
    const option = new Option('≥ '+amount,key,false,key===scope);
    option.title = prefix+' ≥ '+amount;
    return option;
  });
  select.replaceChildren(...opts);
}
export function centres(doc,geo,gaz,mask,index) {
  if(doc.year!==2025||doc.centres.length!==12140)throw Error('Missing city coverage');
  const supplements=new Set(doc.uc_stats);
  const local=new Map(gaz.places.map(p=>[p[0],p]));
  const used=new Set(), counts=new Map();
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
    const nameZh=zh||en;
    const city={id,lat,lon,pop_k,iso3,cap,tier,source:supplements.has(id)?'UC_STATS':'F21',zh:nameZh,szh:nameZh,en,sen:en,es:p?.[8]||en,
      ses:p?.[8]||en,aliasId:alias,aliasName:p?.[7]||'',elev_m:Math.round(elevation/share),
      continent:meta.continent,subregion:meta.subregion,hasZones:true,zones};
    for(const k of ['zh','en','es']) {
      const key=k+'|'+city[k];
      counts.set(key,1+(counts.get(key)||0));
    }
    return city;
  });
  for(const c of cities)for(const [name,prop] of [['zh','dupZh'],['en','dupEn'],['es','dupEs']])
    c[prop]=counts.get(name+'|'+c[name])>1;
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

// Search the entire catalogue, retaining ranking and scope only for display.
export function findCities(state, i18n, text, limit=12) {
  const q=fold(text.trim());
  if (!q) return [];
  const results = [];
  for (const city of state.catalogCities) {
    if (!i18n.citySearchBlob(city).includes(q)) continue;
    const rank = state.rankedById.get(city.id);
    const names = [i18n.cityName(city),city.zh,city.en,city.es,city.aliasName].filter(Boolean).map(fold);
    const match = names.includes(q) ? 2 : names.some(s=>s.startsWith(q)) ? 1 : 0;
    results.push({city, rank, match});
  }
  results.sort((a,b)=>b.match-a.match || Number(!!b.rank)-Number(!!a.rank)
    || b.city.pop_k-a.city.pop_k || a.city.id-b.city.id);
  return results.slice(0,limit);
}
