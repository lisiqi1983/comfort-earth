import {countEvent} from '../metrics.js';
import {cityMatcher,findCities} from './centres.js';
const $ = id => document.getElementById(id);
const narrow = matchMedia('(max-width: 1000px), (max-height: 560px)');
const paths = {
  home:'M19 9a8 8 0 1 0 .6 5M19 3v6h-6',
  earth:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2C6 7 6 17 12 22c6-5 6-15 0-20',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  compare:'M3 18h4V7H3zM10 21h4V3h-4zM17 16h4V9h-4z',
  language:'M3 5h12M9 3v2M5 8c2 4 4 6 7 7M13 5c-1 5-5 10-10 12M12 21l5-12 5 12M14 17h6',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6m0-10v.5',
  close:'M6 6l12 12M6 18 18 6', chevron:'m9 6 6 6-6 6',
  poster:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm-1 14 5-5 3 3 5-6 5 6M8 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  thermal:'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  travel:'m2 14 8-5 1-6c1-2 3-2 3 0v6l8 5v2l-8-2-1 5 3 2v1l-4-1-4 1v-1l3-2-1-5-8 2z',
  livable:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  ranks:'M4 20v-8h5v8M9 20V4h6v16m0-11h5v11M2 20h20',
  tune:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  filter:'M3 5h18M6 12h12m-9 7h6',
  pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0m-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  tilt:'M2 19 9 6l5 9 3-5 5 9zM7 10l2 1.5 2-1.5',
  rotate:'M5 7a9 9 0 1 1-1.5 8M5 2v5h5M10 8v8l6-4z',
  plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  guides:'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z'
};
function glyph(key) {
  return '<svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
}
const labels = {
  'zh-Hans':'地球|榜单|偏好|对比|完整榜单|筛选|搜索全球城市|正在绘制地球…|正在更新…|全年|链接已复制|复制链接|查找城市|输入城市名或国家|座|数据暂时不可用，点击重试|最近查看|暂无匹配城市|全球|历史气候|城市指南',
  'zh-Hant':'地球|榜單|偏好|對比|完整榜單|篩選|搜尋全球城市|正在繪製地球…|正在更新…|全年|連結已複製|複製連結|搜尋城市|輸入城市名或國家|座|暫時無法讀取，點選重試|最近查看|無匹配城市|全球|歷史氣候|城市指南',
  en:'Globe|Rankings|Settings|Compare|View all|Filters|Search cities worldwide|Drawing Earth…|Updating…|All year|Link copied|Copy link|Find a city|Search cities or countries|cities|Could not load data. Tap to retry.|Recently viewed|No cities found|World|Climate|City guides',
  es:'Tierra|Ranking|Ajustes|Comparar|Ver todo|Filtros|Buscar ciudades|Cargando…|Actualizando…|Todo el año|Enlace copiado|Copiar enlace|Buscar|Ciudad o país|ciudades|Toca para reintentar|Recientes|Sin resultados|Mundo|Clima|Guías',
  fr:'Globe|Classement|Réglages|Comparer|Tout voir|Filtres|Rechercher une ville|Chargement…|Actualisation…|Année|Lien copié|Copier le lien|Rechercher|Ville ou pays|villes|Réessayer|Villes récentes|Aucun résultat|Monde|Climat|Guides',
  de:'Erde|Rangliste|Optionen|Vergleich|Alle|Filter|Stadt suchen|Lädt…|Lädt…|Ganzjährig|Link kopiert|Link kopieren|Suche|Stadt oder Land|Städte|Erneut versuchen|Verlauf|Keine Treffer|Welt|Klima|Guides',
  ja:'地球|順位|設定|比較|すべて|絞り込み|都市を検索|読み込み中…|更新中…|通年|リンクをコピーしました|リンクをコピー|都市検索|都市名または国名|都市|再試行|履歴|該当なし|世界|気候|都市ガイド',
  ko:'지구|순위|설정|비교|전체|필터|도시 검색|불러오는 중…|갱신 중…|연간|링크 복사됨|링크 복사|검색|도시 또는 국가|도시|다시 시도|최근|결과 없음|세계|기후|도시 가이드',
  pt:'Globo|Ranking|Ajustes|Comparar|Ver tudo|Filtros|Buscar cidades|Carregando…|Atualizando…|Ano todo|Link copiado|Copiar link|Buscar|Cidade ou país|cidades|Tente novamente|Recentes|Sem resultados|Mundo|Clima|Guias',
  ar:'الأرض|الترتيب|الإعدادات|مقارنة|عرض الكل|تصفية|ابحث عن مدينة|تحميل…|تحديث…|السنة|تم النسخ|نسخ الرابط|بحث|مدينة أو دولة|مدينة|أعد المحاولة|الأخيرة|لا نتائج|العالم|المناخ|أدلة المدن',
  ru:'Земля|Рейтинг|Опции|Сравнить|Все|Фильтры|Поиск города|Загрузка…|Обновление…|Весь год|Ссылка скопирована|Копировать|Поиск|Город или страна|городов|Повторить|Недавние|Нет результатов|Мир|Климат|Гиды'
};
const keys='map board prefs compare more filters search loading updating year copied share find placeholder cities retry recent none world climate guides'.split(' ');
export function viewportInsets(){
  if(narrow.matches) return {leftPad:6,rightPad:6};
  return {
    leftPad:!$('dnaCard').hidden ? $('dnaCard').offsetWidth+27 :
      $('leftDock').classList.contains('collapsed') ? 14 : $('leftDock').offsetWidth+27,
    rightPad:$('rightDock').classList.contains('collapsed') ? 14 : $('rightDock').offsetWidth+27,
  };
}
const els=(q)=>Array.from(document.querySelectorAll(q));
function node(tag,name='',txt=''){const e=document.createElement(tag);e.className=name;e.textContent=txt;return e;}
export function installExplorer(app,I,places,selectGaz){
  const {state:s,engine3d:g,overlay}=app;
  let ui={},timer,focusIndex=-1,priorFit,watchResize,ready=false;
  const body=document.body, finder=$('find'), suggestions=$('suggestions'), sheet=()=>body.dataset.sheet;
  const vv=window.visualViewport;
  finder.enterKeyHint='search';
  finder.setAttribute('autocapitalize','off');
  finder.setAttribute('autocorrect','off');
  finder.setAttribute('aria-autocomplete','list');
  const recentKey='comfort.recent.v1';
  let recent=[];
  try{recent=JSON.parse(localStorage.getItem(recentKey)||'[]').slice(0,4);}catch{}
  els('[data-icon]').forEach(e=>e.innerHTML=glyph(e.dataset.icon));
  for (const [id,key] of Object.entries({toolHome:'home',toolZoomIn:'plus',toolZoomOut:'minus',toolTiltUp:'tilt',toolSpin:'rotate'})) $(id).innerHTML=glyph(key);
  // Keep both comparison layouts and the annual trend connected to the same data.
  $('dnaCard').insertBefore($('zoneDrawer'),$('dnaCard').querySelector('.dna-chart-label'));
  const tag=node('span','data-years');
  document.querySelector('.brand').append(tag);
  function notify(t) {
    clearTimeout(timer); $('note').textContent=t; $('note').hidden=false;timer=setTimeout(()=>$('note').hidden=true,2200);
  }
  function language(){
    const list=(labels[I.getLang()]||labels.en).split('|');
    ui=Object.fromEntries(keys.map((k,i)=>[k,list[i]]));
    els('[data-ui]').forEach(e=>e.textContent=ui[e.dataset.ui]);
    suggestions.setAttribute('aria-label',ui.find);
    finder.placeholder=ui.search; finder.setAttribute('aria-label',ui.search);
    const label=({'zh-Hans':'海报','zh-Hant':'海報',en:'Poster',es:'Póster',pt:'Pôster',ar:'ملصق',
      fr:'Affiche',de:'Poster',ja:'ポスター',ko:'포스터',ru:'Постер'})[I.getLang()] || 'Poster';
    for(const id of ['posterCity','posterCompare']){
      $(id).innerHTML=glyph('poster');
      $(id).append(node('span','',label));
      $(id).title=ui.share+' · '+label;
      $(id).setAttribute('aria-label',$(id).title);
    }
    const [pop,area,nation,all]=({
      'zh-Hans':'人口|大洲与分区|国家与地区|全部','zh-Hant':'人口|大洲與分區|國家與地區|全部',
      en:'Population|Region|Country|All',de:'Einwohner|Region|Land|Alle',fr:'Population|Région|Pays|Tous',
      es:'Población|Región|País|Todos',pt:'População|Região|País|Todos',ru:'Население|Регион|Страна|Все',
      ko:'인구|지역|국가|전체',ja:'人口|地域|国・地域|すべて',ar:'السكان|المنطقة|الدولة|الكل'
    }[I.getLang()]||'Population|Region|Country|All').split('|');
    $('scopeLabel').textContent=pop;
    $('regionLabel').textContent=area;
    ui.countryLabel=nation;
    $('countryLabel').textContent=nation;
    ui.allCountries=all;
    $('shareBoard').title=ui.board+' · '+ui.share;
    $('shareBoard').setAttribute('aria-label',$('shareBoard').title);
    $('shareCity').title=ui.share;$('shareCity').setAttribute('aria-label',ui.share);
    $('clearFind').setAttribute('aria-label',I.t('btn.close'));
    tag.textContent=ui.climate+'  2006–2025';
    $('brandHome').title=ui.world;
    const guide=$('guideLink');
    if(guide){
      guide.href=I.getLang().startsWith('zh')?'/zh/':'/en/';
      guide.title=ui.guides;
      guide.setAttribute('aria-label',ui.guides);
    }
    if (ready) {
      refresh();
    }
  }
  language();
  document.addEventListener('earth:lang',language);
  function fit(force=false) {
    const W=$('stage').clientWidth,H=$('stage').clientHeight;
    const gap=viewportInsets();
    const wide=narrow.matches? W : W-2*Math.max(gap.leftPad,gap.rightPad);
    const diameter=Math.max(150,Math.min(wide*(narrow.matches?.94:.92),H*(narrow.matches?.89:.78)));
    const dist=Math.min(8.4,Math.sqrt(1+(H/(diameter*Math.tan(21*Math.PI/180)))**2)-1);
    Object.assign(places.globe,{pitch:0,lat:23,lon:102,dist});
    if(force||!priorFit||Math.abs(g.dist-priorFit)<.015) {
      g.dist=dist;
      if(!priorFit||force){g.pitch=0;g.lat=23;g.lon=102;}
    }
    priorFit=dist;overlay.invalidateLayout();g.requestRender();
  }
  fit(true);
  new ResizeObserver(()=>{cancelAnimationFrame(watchResize);watchResize=requestAnimationFrame(()=>fit());}).observe($('stage'));
  function fitSuggestions(){
    if (suggestions.hidden) return;
    const available = vv && narrow.matches ? vv.offsetTop + vv.height - suggestions.getBoundingClientRect().top - 10 : 0;
    suggestions.style.maxHeight = available > 0 ? 'min(59dvh,450px,'+Math.floor(available)+'px)' : '';
  }
  vv?.addEventListener('resize',fitSuggestions);
  vv?.addEventListener('scroll',fitSuggestions);
  function closeFinder(){
    suggestions.hidden=true;finder.setAttribute('aria-expanded','false');finder.removeAttribute('aria-activedescendant');focusIndex=-1;
    body.classList.remove('finding');
  }
  function panel(name='map') {
    closeFinder();
    if(name!=='detail' && !$('dnaCard').hidden) $('dnaClose').click();
    body.dataset.sheet=name;
    $('backdrop').hidden=!narrow.matches || name==='map';
    els('#mobileNav button').forEach(b=>b.setAttribute('aria-current',b.dataset.open===name?'page':'false'));
    if(name==='prefs'||name==='board'){
      const dock=$(name==='prefs'?'leftDock':'rightDock');
      dock.classList.remove('collapsed');
    }
    if(name==='detail') $('dnaCard').scrollTop=0;
    if(name==='compare'){body.dataset.sheet='map';$('backdrop').hidden=true;app.cityCompare?.openModal();}
    overlay.invalidateLayout();g.requestRender();
  }
  document.addEventListener('earth:city',({detail:id})=>{
    if(!s.restoring)countEvent('city');
    recent=[id,...recent.filter(i=>i!==id)].slice(0,4);
    try{localStorage.setItem(recentKey,JSON.stringify(recent))}catch{}
  });
  document.addEventListener('earth:detail',()=>panel('detail'));
  $('dnaClose').addEventListener('click',()=>{
    body.dataset.sheet='map';$('backdrop').hidden=true;markMap();
    overlay.invalidateLayout();g.requestRender();
  });
  function markMap(){els('#mobileNav button').forEach(b=>b.setAttribute('aria-current',b.dataset.open==='map'?'page':'false'))}
  $('compareDialog').addEventListener('close',markMap);
  $('backdrop').onclick=()=>panel('map');
  $('showBoard').onclick=()=>panel('board');
  $('mobileFilter').onclick=()=>panel('prefs');
  const home=()=>{panel('map');$('btnCloseZones').click();$('btnResetView').click()};
  $('brandHome').onclick=home;$('mobileHome').onclick=home;
  els('#mobileNav button').forEach(b=>b.onclick=()=>panel(sheet()===b.dataset.open?'map':b.dataset.open));
  for(const id of ['toggleLeft','toggleRight']){
    $(id).addEventListener('click',e=>{
      if(narrow.matches){e.stopImmediatePropagation();panel('map');}
      else requestAnimationFrame(()=>fit());
    },true);
  }
  narrow.addEventListener('change',()=>{
    $('leftDock').classList.remove('collapsed');$('rightDock').classList.remove('collapsed');
    $('toggleLeft').textContent=$('toggleRight').textContent=I.t('btn.collapse');
    panel('map');fit();
  });
  document.addEventListener('earth:board',()=>panel('board'));
  $('filterRanks').onclick=()=>{
    const open=$('rightDock').classList.toggle('filtering');
    $('filterRanks').setAttribute('aria-expanded',open);
  };
  for (const el of els('.panel-head,.dna-head,#showBoard')){
    let y;
    el.addEventListener('pointerdown',e=>{if(narrow.matches && (!e.target.closest('button') || el.id==='showBoard')){y=e.clientY;el.setPointerCapture(e.pointerId);}});
    el.addEventListener('pointerup',e=>{
      if(y==null)return;
      if(e.clientY-y>48 && el.id!=='showBoard')panel('map');
      if(y-e.clientY>35 && el.id==='showBoard')panel('board');
      y=null;
    });
  }
  $('btnPlayMonths').addEventListener('click',()=>{if(narrow.matches)panel('map')});
  $('btnResetView').addEventListener('click',()=>{if(narrow.matches)panel('map')});
  $('langSelect').addEventListener('change',()=>{const u=new URL(location.href);u.searchParams.set('lang',$('langSelect').value);history.replaceState(null,'',u);});
  function choose(item) {
    finder.value='';$('clearFind').hidden=true;closeFinder();finder.blur();
    if(!$('dnaCard').hidden)$('dnaClose').click();
    if(item.bestZone) app.selectCityEntry(item,true);
    else selectGaz(item.city||item,true);
  }
  function row(r, index, small=false) {
    const b=node('button',small?'topCity':'searchResult'), c=r.city || r;
    b.type='button';
    if(!small){b.id='result-'+index;b.tabIndex=-1;b.setAttribute('role','option');b.setAttribute('aria-selected','false');b.dataset.city=c.id;}
    if(small)b.append(node('span','placeNo',r._scopedRank || r.rank));
    else {const ic=node('span','spot');ic.innerHTML=glyph('pin');b.append(ic);}
    const label=node('span','where');
    label.append(node('strong','',I.cityDisplayName(c)),node('small','',I.countryName(c)));
    b.append(label);
    if(Number.isFinite(r.score)){
      const val=node('span','resultValue');
      if(!small && r._scopedRank)val.append(node('small','','#'+r._scopedRank));
      val.append(node('b','',r.score.toFixed(2)));b.append(val);
    }
    b.onclick=()=>choose(r);
    return b;
  }
  // Avoid a synchronous layout on every keystroke. The popup's position only
  // changes when it opens or the visual viewport changes (e.g. the keyboard).
  let scrolled=false;
  suggestions.addEventListener('scroll',()=>{scrolled=suggestions.scrollTop>0;});
  function suggest(refresh=false){
    const opening=suggestions.hidden;
    const selected=refresh && suggestions.querySelector('[aria-selected=true]')?.dataset.city;
    const q=I.searchKey(finder.value);
    $('clearFind').hidden=!finder.value;
    suggestions.replaceChildren();
    finder.removeAttribute('aria-activedescendant');
    focusIndex=-1;
    const add=(t)=>suggestions.append(node('div','suggestTitle',t));
    if(!ready) add(ui.loading);
    else if(!q){
      const history=recent.map(id=>s.rankedById.get(id)).filter(Boolean);
      if(history.length) {add(ui.recent);history.forEach((x,i)=>suggestions.append(row(x,i)));}
      const top=(s.scopedCities || s.ranked).slice(0,8)
        .filter(r=>!recent.includes(r.city.id)).slice(0,4);
      if(!history.length&&!top.length) add(I.t('rank.emptyFiltered'));
      if(top.length) add(I.t('right.title.'+s.params.mode));
      top.forEach((x,i)=>suggestions.append(row(x,i+history.length)));
    } else {
      const results = findCities(s,I,q).map(({city,rank})=>rank || city);
      if(!results.length){
        const {matches}=cityMatcher(I,q);
        for(const {city} of overlay.gazetteerEntries || []){
          if(city && !s.byAlias.has(city.id) && matches(city)) results.push(city);
          if(results.length===12) break;
        }
      }
      if(!results.length)add(ui.none);
      results.forEach((r,i)=>suggestions.append(row(r,i)));
    }
    suggestions.hidden=false;body.classList.add('finding');finder.setAttribute('aria-expanded','true');
    if(opening)fitSuggestions();
    if(selected){
      const rows=els('#suggestions button');
      const idx=rows.findIndex(r=>r.dataset.city===selected);
      if(idx>=0)return setActive(rows,idx);
    }
    if(scrolled)suggestions.scrollTop=0;
  }
  function setActive(rows,index){
    focusIndex=index;
    rows.forEach((r,i)=>r.setAttribute('aria-selected',String(i===index)));
    rows[index].scrollIntoView({block:'nearest'});
    finder.setAttribute('aria-activedescendant',rows[index].id);
  }
  finder.addEventListener('focus',()=>suggest());
  finder.addEventListener('input',e=>{if(!e.isComposing)suggest()});
  finder.addEventListener('compositionend',()=>{
    if(document.activeElement===finder) suggest();
  });
  finder.onkeydown=e=>{
    if(e.isComposing || e.keyCode===229 || suggestions.hidden)return;
    const results=els('#suggestions button');
    if(e.key==='Enter'&&!e.repeat){e.preventDefault();results[Math.max(0,focusIndex)]?.click();}
    if(['ArrowDown','ArrowUp'].includes(e.key)&&results.length) {
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setActive(results,(Math.max(delta < 0 ? 0 : -1, focusIndex) + delta + results.length) % results.length);
    }
  };
  $('clearFind').onclick=()=>{finder.value='';finder.focus();suggest()};
  for(const type of ['pointerdown','focusin']){
    document.addEventListener(type,e=>{
      if(!suggestions.hidden&&!e.target.closest('.finder'))closeFinder();
    },true);
  }
  finder.closest('.finder').addEventListener('focusout',e=>{
    if(e.relatedTarget && !e.relatedTarget.closest('.finder'))closeFinder();
  });
  document.addEventListener('keydown',e=>{
    if(e.isComposing || e.keyCode===229 || e.defaultPrevented || document.querySelector('dialog[open]'))return;
    if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.closest('input,select,textarea,[contenteditable]')){
      e.preventDefault();
      if(narrow.matches)panel('map');
      finder.focus();
    }
    if(e.key==='Escape' && !suggestions.hidden){
      e.preventDefault();closeFinder();finder.blur();
    }else if(e.key==='Escape' && sheet()!=='map'){
      e.preventDefault();panel('map');
    }
  },true);
  function updateCount(){
    const v=s.compareList.length;
    $('tabCount').hidden=!v;$('tabCount').textContent=v;
  }
  new MutationObserver(updateCount).observe($('compareCountBadge'),{childList:true,characterData:true,subtree:true});
  function refresh(){
    if (!s.ranked.length)return;
    if(!ready){ready=true;$('waiting').hidden=true;body.classList.add('loaded');countEvent('ready');}
    if(!suggestions.hidden && !s.ranksPending) suggest(true);
    const p=s.params;
    tag.textContent=ui.climate+'  '+$('selYears').value.replace('-','–');
    const countries=s.rankView==='countries';
    const entries=countries?s.filteredCountries:s.filtered;
    const number=n=>n.toLocaleString(I.getLang());
    $('rightPanelTitle').textContent=$('peekTitle').textContent=app.rankTitle();
    $('peekCount').textContent=number(entries.length)+(countries?'':' '+ui.cities);
    const top=entries.slice(0,3).map((x,i)=>{
      if(!countries)return row(x,i,true);
      const b=row({city:x.bestCity.city,rank:x.rank,score:x.score},i,true);
      b.querySelector('strong').textContent=I.countryName(x.sampleCity);
      b.querySelector('small').textContent=I.cityDisplayName(x.bestCity.city);
      b.onclick=()=>{panel('board');app.selectCountry(x)};
      return b;
    });
    const empty=s.search.trim()?(countries?'rank.noCountry':'rank.noMatch'):'rank.emptyFiltered';
    $('podium').replaceChildren(...(top.length?top:[node('span','emptyPeek',I.t(empty))]));
    const annual = $('selYears').value === '2006-2025' ? ui.year : $('selYears').value.replace('-','–');
    const period=(p.start===1&&p.end===12?annual:I.monthShort(p.start)+(p.start===p.end?'':'–'+I.monthShort(p.end)));
    const band=node('bdi','',$('bandReadout').textContent);
    band.dir='ltr';
    $('mobileParams').replaceChildren(period+'  ·  ',band);
    const country=$('selGeoCountry'), region=$('selGeoRegion');
    if(region.options.length)region.options[0].textContent=ui.world;
    if(country.options.length)country.options[0].textContent=countries?I.t('rank.pick'):ui.allCountries;
    $('countryLabel').textContent=countries?I.t('rank.drill'):ui.countryLabel;
    country.setAttribute('aria-label', countries?I.t('rank.drill')+' · '+I.t('aria.geoCountry'):I.t('aria.geoCountry'));
    const area=s.geoCountry!=='all'?country.selectedOptions[0]?.dataset.name:
      s.geoRegion!=='all'?region.selectedOptions[0]?.textContent:ui.world;
    const cityTotal=countries?entries.reduce((n,g)=>n+g.cityCount,0):entries.length;
    const stats = countries
      ? [I.t('rank.countryTotal',{n:number(entries.length)}),I.t('rank.cityTotal',{n:number(cityTotal)})]
      : [$('selScope').selectedOptions[0]?.title, s.gazetteerMatches.length
        ? I.t('rank.gazTag')+' '+number(s.gazetteerMatches.length)
        : I.t('rank.cityTotal',{n:number(cityTotal)})];
    $('listSummary').textContent=[area,...stats,s.viewportOnly&&I.t('btn.viewport'),
      s.sortDir==='asc'&&I.t('btn.sortAsc')].filter(Boolean).join(' · ');
    for(const selector of [country,region,$('selScope')]){
      selector.classList.toggle('selected',selector.value!=='all');
      selector.title=selector.selectedOptions[0]?.textContent||'';
    }
    $('filterRanks').classList.toggle('on',s.viewportOnly||!!s.search||s.sortDir==='asc');
    updateCount();
  }
  let pending=false;
  document.addEventListener('earth:ranks',()=>{
    if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;refresh()});
  });
  document.addEventListener('earth:error', e=>{
    const waiting = $('waiting');
    const retry = node('button','retryAction',ui.retry);
    retry.type = 'button';
    retry.onclick = e.detail?.retry || (()=>location.reload());
    waiting.replaceChildren(retry);
    waiting.hidden = false;
  });
  const defaults={...s.params};
  // Only the language and reproducible inputs travel with a share. Drop campaign tags.
  function shareLink(comparison,board=false) {
    const url=new URL(location.pathname,location.origin);
    url.searchParams.set('lang',I.getLang());
    const {entry,row,col,gazCity,zoneIdx,clickLatLon,demElev}=s.probe || {};
    const id=entry?.city?.id??gazCity?.id;
    // Only the explicit ranking link carries its visible filter in the URL fragment.
    const target=board ? {board:1,q:s.search.trim()||null} : comparison ? {compare:s.compareList.map(x=>x.city?.id ??
      ['p',x.row,x.col,x.lat,x.lon,x.elevOverrideM??''].join(':')).join(',')} :
      id!=null ? {id,zone:zoneIdx} : {row,col,lat:clickLatLon?.[0],lon:clickLatLon?.[1],elev:demElev};
    const fields={v:1,...target,rule:s.cityRule,scope:s.scope,sort:s.sortDir,region:s.geoRegion,country:s.geoCountry,
      view:s.rankView==='countries'?'countries':null,vp:s.viewportOnly?s.rankedFrame?.join(','):null,
      week:s.weeklyMode?s.currentWeek:null};
    const params = s.weeklyMode ? {...s.params,...s._preWeeklyRange} : s.params;
    for(const k of Object.keys(defaults))if(params[k]!==defaults[k])fields[k]=params[k];
    url.hash=new URLSearchParams(Object.entries(fields).filter(([k,v])=>v!=null)).toString().replaceAll('%2C',',').replaceAll('%3A',':');
    return url.href;
  }
  for(const id of ['shareCity','shareBoard'])$(id).onclick=async()=>{
    const href=shareLink(false,id==='shareBoard');
    try{await navigator.clipboard.writeText(href);countEvent('copy');notify(ui.copied)}catch{prompt(ui.share,href)}
  };
  let opening=false;
  for(const [id,comparison] of [['posterCity',false],['posterCompare',true]]){
    $(id).onclick=async()=>{
      if(opening)return;
      opening=true;
      $(id).setAttribute('aria-busy','true');
      try {
        if(s.animPlaying && !await app.pauseForDetails())return;
        const {openPoster}=await import('./poster.js');
        await openPoster({app,I,url:shareLink(comparison),comparison});
      }catch(error){console.warn(error);notify(ui.retry)}
      finally{opening=false;$(id).removeAttribute('aria-busy')}
    };
  }
  document.addEventListener('earth:poster',({detail:{action}})=>{
    if(action==='download')countEvent('poster');
    if(action==='copy'||action==='share')countEvent(action);
  });
  document.addEventListener('earth:compare',()=>{if(!s.restoring)countEvent('compare')});
  let adjusted=false;
  document.addEventListener('click',e=>{
    if(e.target.closest('[data-preset],[data-tpreset],[data-lpreset]'))adjusted=true;
  },true);
  for(const id of ['rangeLow','rangeHigh'])$(id).addEventListener('input',()=>{adjusted=true},true);
  document.addEventListener('earth:ranks',()=>{
    if(adjusted&&!s.ranksPending&&!s._gpuFastDragActive){adjusted=false;countEvent('adjust')}
  });
  panel('map');
}
