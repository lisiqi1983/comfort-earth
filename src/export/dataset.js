import {populationMin} from '../app/centres.js';
import {selectedMonthIndices,normalizeParams} from '../algo/scoring_engine.js';
import {archive,workbook,csv} from './archive.js';
import {sources,citation,notices} from './sources.js';

const field=(key,label,meaning,unit='',type='number')=>({key,label,meaning,unit,type});
const str=(key,label,meaning)=>field(key,label,meaning,'','text');
const flat=(key,label,width)=>({key,label,width});
const population=c=>Math.round(c.pop_k*1000);
const validPM=v=>v>0?v:null;

export function snapshot({state:s,I18N,GeoTaxonomy,profiles}) {
  const t=k=>I18N.t(k), lang=I18N.getLang(), p={...normalizeParams(s.params),unit:s.params.unit};
  const view=profiles?'comparison':s.rankView;
  const rows=(profiles || (view==='cities'?s.filtered:s.filteredCountries)).slice();
  const months=selectedMonthIndices(p.start,p.end).map(i=>i+1);
  const years=(!s.weeklyMode && p.mode==='thermal' && months.length===12)?p.years:'2006-2025';
  const meta={
    schema_version:1,project:'Comfort Earth',data_version:s.manifest.data_version,
    created_utc:new Date().toISOString(),view,language:lang,record_count:rows.length,
    climate_years:years,air_years:'2020-2024',population_year:2025,
    months:s.weeklyMode?[]:months,week:s.weeklyMode?s.currentWeek:null,
    temporal_basis:s.weeklyMode?'monthly_interpolation':'climatology',
    city_rule:s.cityRule,sort:s.sortDir,params:p,
    filters:{min_population:populationMin(s.scope),region:s.geoRegion,country:s.geoCountry,
      viewport_only:s.viewportOnly,search_active:Boolean(s.search.trim())},
    rank_population:view==='countries'?s.rankedCountries.length:s.scopeCount,
    grid_step_deg:s.manifest.grid.step_deg,
    attribution:sources.map(([source,terms,url,changes])=>({source,terms,url,changes})),
  };
  const city=t('csv.headers'), country=t('csv.countryHeaders');
  const id=field('city_id',city[1],'Urban centre identifier, shared by GHS-WUP and WUP where applicable.');
  const name=str('name',t('out.name'),'Display name in the interface language, with fallback.');
  const iso=str('group_iso3',city[4],'Website grouping. HKG, MAC and TWN are grouped under CHN.');
  const rank=field('rank',city[0],'Rank in the selected population and geographic scope before text search. Blank outside that scope. Ties share rank at six decimal places.');
  const score=field('score',city[7],'Score with selected settings.','points');
  const method=[str('mode',city[5],'thermal, travel or livable'),str('method',city[6],'comfort or windows, ignored for thermal')];
  const scores=[
    field('score_top30',city[8],'Mean for the best 30% by resident weight, prorating the last zone.','points'),
    field('score_all',city[9],'Resident-weighted mean of all zones.','points'),
    field('score_max',city[10],'Best occupied zone.','points')];
  const losses=['thermal','rain','air','altitude'].map((key,i)=>field('loss_'+key,city[11+i],key+' model loss. May be signed.','points'));
  const diagnostics=[
    field('pm25_ug_m3',city[15],'SatPM mean of available years in 2020–2024.','µg/m³'),
    field('days_2h',city[16],'Annualized equivalent days with a two-hour outdoor window.','days/year'),
    field('trip_pct',city[17],'Three-day windows with at least two qualifying days.','%'),
    field('hot_nights',city[18],'Annualized hot nights.','nights/year')];
  const location=[field('lat',t('out.lat'),'City reference point or selected latitude.','degrees north'),
    field('lon',t('out.lon'),'City reference point or selected longitude.','degrees east')];
  const outdoor=p.mode!=='thermal';
  const diagnosticValues=d=>[validPM(d.pm25),outdoor?d.days2:null,outdoor?d.trip2plus:null,outdoor?d.hotNights:null];
  const lossValues=d=>[d.thermal,d.rain,d.air,d.alt];
  const groups=view==='countries'?new Set(rows.map(r=>r.iso3)):null;
  const cities=view==='countries'?s.scopedCities.filter(r=>groups.has(r.city.iso3)):view==='cities'?rows:[];
  const tables=[];
  if(view==='countries') {
    tables.push({name:'countries',fields:[rank,iso,str('country',country[2],'Localized country or area label.'),
      str('continent',country[3],'Continent'),str('subregion',country[4],'Subregion'),
      field('city_count',country[5],'Number of included urban centres.'),
      field('score',country[6],'Population-weighted mean over the best 30%, including at least the best city in full.','points'),
      field('mean_all',country[7],'Population-weighted mean over all included cities.','points'),
      str('best_city',country[8],'Highest scoring city.'),
      field('best_score',country[9],'Highest city score.','points'),...method,
      field('best_city_id',t('out.bestId'),'Join to cities.city_id.'),
      field('population_2025',t('out.pop'),'Total in the included urban centres.','persons')],
      *rows(){for(const r of rows) yield [r.rank,r.iso3,I18N.countryName(r.sampleCity),
        GeoTaxonomy.labelFor('cont:'+r.continent,lang),GeoTaxonomy.labelFor('sub:'+r.subregion,lang),
        r.cityCount,r.score,r.allMean,I18N.cityName(r.bestCity.city),r.bestCity.score,p.mode,p.method,
        r.bestCity.city.id,Math.round(r.totalPopK*1000)]}});
  }
  if(cities.length) {
    tables.push({name:'cities',fields:[rank,id,name,str('source_name',t('out.orig'),'Name in the city roster before localization.'),
      iso,...method,score,...scores,...losses,...diagnostics,field('zone_count',city[19],'Occupied climate cells in this city.'),
      field('population_2025',t('out.pop'),'Urban centre population in 2025, rounded to a person.','persons'),...location,
      str('roster_source',t('out.source'),'F21 = UN WUP 2025. UC_STATS = JRC GHS-WUP supplement.')],
      *rows(){for(const r of cities) {
        const c=r.city;
        yield [r._scopedRank||r.rank,c.id,I18N.cityName(c),c.sourceName,c.iso3,p.mode,p.method,r.score,
          r.top30Score,r.all100Score,r.maxZoneScore,...lossValues(r.losses),...diagnosticValues(r.diag),
          r.scoredZones.length,population(c),c.lat,c.lon,c.source];
      }}});
    tables.push({name:'zones',fields:[id,field('row','row','Zero-based climate row. Latitude = 90 − row × 0.25.'),
      field('col','col','Zero-based climate column. Longitude = col × 0.25 − 180.'),
      field('population_pct','population_pct','Share of city population in this cell.','%'),
      field('top30_weight','top30_weight','Normalized weight in the best 30%. Sums to one per city.','fraction'),score],
      *rows(){for(const r of cities) for(const z of r.scoredZones)
        yield [r.city.id,z.row,z.col,z.popPct,z.top30Share||0,z.score]}});
  }
  if(profiles) {
    const index=field('selection_id','#','Selection number in this export.');
    const col=(key,ui,meaning,unit='points')=>field(key,t('cmp.row.'+ui),meaning,unit);
    tables.push({name:'comparison',fields:[index,str('kind',t('out.kind'),'city, point or gaz (gazetteer).'),id,name,rank,score,
      ...location,...scores,...losses,...diagnostics,
      col('comfort_pct','comfPct','Share of assessed hours inside the comfort band.','%'),
      col('cold_loss','coldLoss','Cold penalty.'),col('heat_loss','heatLoss','Heat penalty.'),
      col('elevation_m','elev','Weighted or selected elevation.','m'),
      col('dry_pct','dryness','Share with RH below 30%.','%'),
      col('best_month','bestMonth','Highest scoring month, 1–12.','month'),
      col('worst_month','worstMonth','Lowest scoring month, 1–12.','month'),
      col('season_range','swing','Monthly maximum minus minimum.'),
      col('comfort_months','comfortMonths','Months scoring at least 75.','months'),
      str('profile',t('cmp.tagHeader'),'Localized descriptive label.'),
      str('roster_source',t('out.source'),'F21 or UC_STATS for city records. Empty for other selections.')],
      *rows(){for(const [i,r] of rows.entries()) {
        const complete=r.monthlyLoadedCount===12;
        yield [i+1,r.kind,r.kind==='city'?r.city.id:null,r.shortName,r.rank,r.score,
          r.kind==='gaz'?90-r.row*.25:r.lat,r.kind==='gaz'?r.col*.25-180:r.lon,
          r.top30Score,r.all100Score,r.maxZoneScore,...lossValues(r.losses),...diagnosticValues(r),
          r.comfPct,r.coldLoss,r.heatLoss,r.elevM,outdoor?r.rhBelow30*100:null,
          complete?r.bestMonth?.m:null,complete?r.worstMonth?.m:null,complete?r.seasonRange:null,
          complete?r.comfortMonths:null,t(r.archetypeKey),r.kind==='city'?r.city.source:null];
      }}});
    tables.push({name:'monthly',fields:[index,field('month',t('lbl.months'),'Calendar month 1–12, 2006–2025.'),score],
      *rows(){for(const [i,r] of rows.entries())for(let m=0;m<12;m++)
        yield [i+1,m+1,r.monthlyLoaded[m]===1?r.monthlyScores[m]:null]}});
  }
  meta.citation=citation(meta);
  meta.tables=Object.fromEntries(tables.map(a=>[a.name,a.fields]));
  return {meta,tables};
}
const notes=[
  'Climate scores describe modeled outdoor conditions. The period in climate_years is effective. Monthly, weekly and outdoor results use 2006–2025 even if a different annual period remains selected.',
  'Weeks interpolate monthly climatology. The active temperature limits are loC and hiC in °C. The unit setting only controls display. Parameters for inactive modes are retained but ignored.',
  'City rank is within the population, region and viewport selection before text search. Comparison ranks follow the comparison panel. Row IDs record the actual selection. Neither search text nor location history is included.',
  'Point comparisons use the selected coordinates. For gazetteer-only matches (gaz), exported coordinates identify the climate grid cell. Original gazetteer coordinates and administrative boundary files are excluded.',
  'Each city score combines occupied cells by city_rule. all100 uses all resident weights, top30 uses the best 30% and max uses the best zone. Country groups weight the best 30% of included residents, with at least the entire best city. Group codes are project conventions.',
  'Air, day and night indicators summarize the full city for all100 and max, or the selected residents for top30. PM2.5 estimates use the fixed 2020–2024 reference, independent of climate_years. Unpopulated map points may use a 3 µg/m³ background.',
  'Empty cells indicate unavailable or inapplicable values. Zeros are numeric results. Display precision in spreadsheets may differ from the research CSV. Loss components alone may not reconstruct the score.'
];
const kv=obj=>Object.entries(obj).map(([k,v])=>[k,typeof v==='object'?JSON.stringify(v):String(v)]);
export function excel({meta,tables}) {
  const {tables:dictionary,attribution,params,filters,...rest}=meta;
  const settings=[...kv(rest),...kv(params).map(([k,v])=>['params.'+k,v]),...kv(filters).map(([k,v])=>['filters.'+k,v])];
  const info=(name,labels,widths,rows)=>({name,wrap:true,fields:labels.map((label,i)=>flat(label,label,widths[i])),rows});
  return workbook([...tables.filter(a=>a.name!=='zones'),
    info('Settings',['Setting','Value'],[32,90],()=>[...settings,...notes.map(v=>['Method',v])]),
    info('Fields',['Sheet','Column','Key','Unit','Description'],[17,32,25,16,66],
      ()=>tables.filter(a=>a.name!=='zones').flatMap(a=>a.fields.map(f=>[a.name,f.label,f.key,f.unit,f.meaning]))),
    info('Sources',['Source','Terms','Link','Use and changes'],[48,24,48,80],()=>sources)]);
}
export function research({meta,tables},extra=[]) {
  const readme=['# Comfort Earth',meta.citation,
    'Use the CSV files with UTF-8 (BOM), decimal points and a comma delimiter. The tables section in metadata.json describes each column. A leading apostrophe protects formula-like text when opening CSVs in spreadsheets.',
    ...(meta.gridfurl?['See GRIDFURL.md for native .gfz matrices, geographic coordinates and a reader example.']:[]),
    'The Python and SQL snippets are documentation examples under CC BY 4.0. The executable read_grid.py, when included, has its own MIT notice.',
    'Keep SOURCES.txt with any extract. Credit the contributors and relevant upstream sources, include the applicable license links and identify changes.',
    ...notes,
    '## Read in Python',
    '```python\nimport csv, json\nfrom pathlib import Path\nmeta = json.loads(Path("metadata.json").read_text(encoding="utf-8"))\nwith open(meta["view"] + ".csv", encoding="utf-8-sig", newline="") as f:\n    rows = list(csv.DictReader(f))\nassert len(rows) == meta["record_count"]\nprint(meta["citation"], float(rows[0]["score"]))\n```',
    meta.view==='comparison'?'Join monthly.csv by selection_id. Only available monthly data are populated.':
    '## Recompute a city score in SQL\n\nLoad cities.csv and zones.csv as tables. Join by city_id.\n\n```sql\nSELECT city_id, SUM(score * population_pct) / SUM(population_pct) AS score_all,\n       SUM(score * top30_weight) AS score_top30, MAX(score) AS score_max\nFROM zones GROUP BY city_id;\n```'
  ].join('\n\n')+'\n';
  return archive([
    ...extra,...tables.map(a=>[a.name+'.csv',()=>csv(a)]),
    ['metadata.json',()=>[JSON.stringify(meta,null,2)+'\n']],
    ['SOURCES.txt',()=>[notices(meta)]],['README.md',()=>[readme]]
  ],'application/zip');
}
