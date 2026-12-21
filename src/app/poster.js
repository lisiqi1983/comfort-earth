import qrcode from '../../vendor/qrcode-generator/2.0.4/qrcode.js';
import {shareLabels} from './percentages.js';
import {selectedMonthIndices} from '../algo/scoring_engine.js';

const translations = {
  en:'Climate poster|Save PNG|Share|Copy link|Link copied|Scan to explore the map|Compare climates|Map point|Worldwide|Hold the image to save it|Could not create the poster|Ranking is updating. Try again shortly.',
  'zh-Hans':'气候海报|保存 PNG|分享图片|复制链接|链接已复制|扫码看你的舒适地图|城市气候对比|地图选点|全球|长按图片也可保存|暂时无法生成海报|排名更新中，请稍后再试',
  'zh-Hant':'氣候海報|儲存 PNG|分享圖片|複製連結|已複製連結|掃碼查看你的舒適地圖|城市氣候比較|地圖選點|全球|也可長按圖片儲存|暫時無法產生海報|排名更新中，請稍後再試',
  ja:'気候ポスター|PNGを保存|画像を共有|リンクをコピー|コピーしました|スキャンして地図を見る|都市の気候比較|地図上の地点|世界|画像の長押しでも保存できます|ポスターを作成できませんでした|ランキングを更新中です。しばらくしてからお試しください。',
  ko:'기후 포스터|PNG 저장|공유|링크 복사|링크 복사 완료|스캔하여 지도 보기|도시 기후 비교|지도 지점|전 세계|이미지를 길게 눌러 저장할 수 있습니다|포스터를 만들 수 없습니다|순위 업데이트 중입니다. 잠시 후 다시 시도하세요.',
  fr:'Affiche climatique|Enregistrer le PNG|Partager|Copier le lien|Lien copié|Scannez pour voir la carte|Comparer les climats|Point sur la carte|Monde|Appui long pour enregistrer l’image|Création de l’affiche impossible|Classement en cours de mise à jour. Réessayez dans un instant.',
  de:'Klimaposter|PNG speichern|Teilen|Link kopieren|Link kopiert|Scannen und Karte öffnen|Klimavergleich|Kartenpunkt|Weltweit|Zum Speichern Bild gedrückt halten|Poster konnte nicht erstellt werden|Rangliste wird aktualisiert. Bitte gleich noch einmal versuchen.',
  es:'Póster climático|Guardar PNG|Compartir|Copiar enlace|Enlace copiado|Escanea para ver el mapa|Comparar climas|Punto del mapa|Mundo|Mantén pulsada la imagen para guardarla|No se pudo crear el póster|Clasificación en curso. Inténtalo de nuevo en un momento.',
  pt:'Pôster climático|Salvar PNG|Compartilhar|Copiar link|Link copiado|Escaneie para ver o mapa|Comparar climas|Ponto no mapa|Mundo|Mantenha a imagem pressionada para salvar|Não foi possível criar o pôster|Classificação em atualização. Tente novamente em instantes.',
  ru:'Климатический постер|Сохранить PNG|Поделиться|Копировать ссылку|Ссылка скопирована|Откройте карту по QR-коду|Сравнение климата|Точка на карте|Весь мир|Удерживайте изображение для сохранения|Не удалось создать постер|Рейтинг обновляется. Повторите попытку чуть позже.',
  ar:'ملصق المناخ|حفظ PNG|مشاركة|نسخ الرابط|تم نسخ الرابط|امسح الرمز لاستكشاف الخريطة|مقارنة المناخ|نقطة على الخريطة|العالم|اضغط مطولًا لحفظ الصورة|تعذر إنشاء الملصق|يتم تحديث الترتيب. يرجى المحاولة بعد قليل.'
};
const join = (...values) => values.filter(Boolean).join('  ·  ');
const $ = id => document.getElementById(id);
const scale = v => Math.min(100, Math.max(0, v)) / 100;
const paper = '#f8f6ef', field = '#fffef9', ink = '#212d29', muted = '#52615a';
const pine = '#175944', clay = '#a34a29', hairline = '#b0b8a9';
const fullSpan = '2006–2025';
const referenceCell = {
  en:'Reference cell', 'zh-Hans':'代表网格', 'zh-Hant':'代表網格', ja:'代表グリッド', ko:'대표 격자',
  fr:'Maille de référence', de:'Referenzzelle', es:'Celda de referencia', pt:'Célula de referência',
  ru:'Опорная ячейка', ar:'الخلية المرجعية'
};

// Keep the comparison's weighting rules. The single-place chart, like the
// detail card, describes the representative cell and not a citywide average.
function snapshot(app, I, ui, comparison) {
  const {state:s, comfort, cityCompare} = app, p = s.params, q = s.probe;
  const months = selectedMonthIndices(p.start, p.end);
  const years = !s.weeklyMode && p.mode === 'thermal' && months.length === 12
    ? p.years.replace('-', '–') : fullSpan;
  const date = s.weeklyMode ? I.t('week.clockBadge', {w:s.currentWeek}) :
    [p.start, ...(p.start === p.end ? [] : [p.end])].map(I.monthShort).join('–');
  const opt = id => $(id).selectedOptions[0];
  const area = s.geoCountry !== 'all' ? opt('selGeoCountry').text :
    s.geoRegion !== 'all' ? opt('selGeoRegion').text : ui.world;
  const scope = join(area, s.viewportOnly && I.t('btn.viewport'), opt('selScope').title,
    I.t(s.sortDir === 'asc' ? 'btn.sortAsc' : 'btn.sortDesc'));
  let rows;
  if (comparison) {
    rows = s.compareList.map(item => cityCompare.resolveProfile(item));
  } else {
    const entry = s.rankedById.get(q.cityId) || q.entry;
    const zone = q.zoneIdx == null ? null : entry.scoredZones.find(z => z.zi === q.zoneIdx);
    if (q.zoneIdx != null && !zone) return;
    const city = entry?.city || q.gazCity;
    const elev = zone?.elevM ?? entry?.diag?.elevM ?? q.demElev;
    const info = comfort.inspectPoint(q.row, q.col, p, s.weeklyMode ? s.currentWeek : null,
      Number.isFinite(elev) ? {elevOverrideM:elev} : null);
    rows = [{
      ...info, city, zone, row:q.row, col:q.col,
      kind:zone ? 'zone' : entry ? 'city' : q.gazCity ? 'gaz' : 'point',
      lat:zone ? info.lat : city?.lat ?? q.clickLatLon?.[0] ?? info.lat,
      lon:zone ? info.lon : city?.lon ?? q.clickLatLon?.[1] ?? info.lon,
      score:zone ? zone.score : entry ? entry.score : info.score,
      rank:zone ? null : s.rankedById.get(q.cityId)?._scopedRank
    }];
  }
  if (!rows.length || rows.length > 6 || rows.some(r => !Number.isFinite(r.score))) return;
  for (const r of rows) {
    const coord = (v,pos,neg) => Math.abs(v).toFixed(2) + '°' + (v < 0 ? neg : pos);
    const coords = coord(r.lat,'N','S') + '  ' + coord(r.lon,'E','W');
    r.coords = coords;
    r.title = r.city ? I.cityName(r.city) : coords;
    r.region = join(I.countryName(r.city), r.kind === 'gaz' && I.t('rank.gazTag'),
      r.kind === 'point' && ui.point, r.zone && I.t(r.zone.inTop30 ? 'dna.zoneCore' : 'dna.zoneNonCore'));
    r.hasSeries = r.monthlyLoadedCount === 12 && r.monthlyScores.every(Number.isFinite);
    r.place = r.rank ? '#' + r.rank + ' / ' + s.scopeCount : '—';
  }
  const mode = join(I.t('mode.' + p.mode), p.mode !== 'thermal' && I.t('method.' + p.method),
    rows.some(r => r.kind === 'city') && I.t('rule.' + s.cityRule));
  const span = value => '\u2066'+value+'\u2069';
  return {rows, scope, mode, period:join(span(years),date), band:'UTCI  ' + $('bandReadout').textContent,
    chartTitle:join(I.t(comparison && rows[0].kind === 'city' ? 'cmp.chart.monthly' : 'dna.monthlyTitle'),span(fullSpan)),
    distributionTitle:join(I.t('dna.histTitle'), !comparison && rows[0].kind==='city' && referenceCell[I.getLang()]),
    title:rows.length > 1 ? ui.compare : rows[0].title};
}

function disc(ctx, x, y, r, color) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, 2*Math.PI);
  ctx.fillStyle = color; ctx.fill();
}

function rect(ctx, x, y, w, h, r, color) {
  ctx.beginPath(); ctx.roundRect(x,y,w,h,r);
  ctx.fillStyle = color; ctx.fill();
}

// Orthographic projection of the application's 0.25° land mask, centred on
// the first place. No map screenshots, location APIs or external image loads.
function planet(ctx, mask, first, multi) {
  const rad = Math.PI/180, tilt = first.lat * rad, lon = first.lon * rad;
  const c = Math.cos(tilt), s = Math.sin(tilt), radius = multi ? 112 : 208;
  ctx.save();
  ctx.translate(multi ? 1002 : 901, multi ? 282 : 393);
  // A graduated rim and fine geographic graticule, like an atlas inset.
  for (let degree=0; degree<360; degree+=5) {
    ctx.fillStyle = degree%30 ? muted : pine;
    ctx.fillRect(-1,radius+5,2,degree%30 ? 5 : 13);
    ctx.rotate(5*rad);
  }
  disc(ctx,0,0,radius+2,pine);
  disc(ctx,0,0,radius,'#e1e9db');
  ctx.clip();
  // Inverse-project each scanline to preserve coastlines even near the limb.
  ctx.fillStyle = '#326850';
  for (let y=-radius; y<radius; y++) {
    const v = -(y+.5)/radius;
    let start = null;
    for (let x=-radius; x<=radius; x++) {
      const u = (x+.5)/radius, z2 = 1-u*u-v*v;
      let land = false;
      if (z2>=0) {
        const z = Math.sqrt(z2);
        const row = Math.round((90-Math.asin(v*c+z*s)/rad)*4);
        const col = (Math.round(((lon+Math.atan2(u,z*c-v*s))/rad+180)*4)+1440)%1440;
        land = mask[row*1440+col];
      }
      if (land && start===null) start=x;
      if (!land && start!==null) {
        ctx.fillRect(start,y,x-start,1);
        start=null;
      }
    }
  }
  const project = (lat,delta) => {
    const a = Math.cos(lat), b = Math.sin(lat), d = Math.cos(delta) * a;
    return [radius * Math.sin(delta)*a, radius * (s*d - c*b), c*d+s*b];
  };
  ctx.lineWidth = 1.3; ctx.strokeStyle = '#97ab93af';
  function arc(meridian, fixed, n) {
    ctx.beginPath();
    let visible = false;
    for (let i = -n; i <= n; i++) {
      const [x,y,z] = meridian ? project(i*rad,fixed*rad) : project(fixed*rad,i*rad);
      if (z > 0) visible ? ctx.lineTo(x,y) : ctx.moveTo(x,y);
      visible = z > 0;
    }
    ctx.stroke();
  }
  for (let i = -75; i <= 75; i += 15) arc(false,i,180);
  for (let i = -180; i < 180; i += 15) arc(true,i,90);
  if (!multi) {
    for (const [r,color] of [[22,field],[18,clay],[14,field],[10,clay]]) disc(ctx,0,0,r,color);
  }
  ctx.restore();
}

function drawQR(ctx, url) {
  const qr = qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  const n = qr.getModuleCount(), unit = Math.floor(364/(n+8));
  const width = Math.max(310,unit*(n+8));
  if (!unit) throw Error('Link too long');
  const edge = Math.floor((width - unit*n)/2);
  const x = 1136-width, y = 1400-Math.floor(width/2);
  rect(ctx,x,y,width,width,0,'#ffffff');
  ctx.fillStyle = '#11201a';
  for (let row=0; row<n; row++) {
    for (let col=0; col<n; col++) {
      if (qr.isDark(row,col)) ctx.fillRect(x+edge+unit*col,y+edge+unit*row,unit,unit);
    }
  }
}

function draw(app, I, ui, data, url) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 1600;
  const ctx = canvas.getContext('2d',{alpha:false});
  const {rows,title,mode,scope,period,band} = data, first = rows[0];
  const multi = rows.length > 1;
  const fonts = '"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
  const serif = 'Georgia,"Times New Roman","Songti SC","Noto Serif CJK SC","Yu Mincho",SimSun,serif';
  function text(line,x,y,size,weight,color,max,align='left',family=fonts) {
    ctx.direction = /[\u0600-\u06ff]/.test(line) ? 'rtl' : 'ltr';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.font = weight+' '+size+'px '+family;
    const width = ctx.measureText(line).width;
    if (width > max) ctx.font = weight+' '+Math.max(27,Math.floor(size*max/width))+'px '+family;
    ctx.fillText(line,x,y,max);
    return Math.min(max,ctx.measureText(line).width);
  }
  function rule(y,weight=2,color=hairline,x=72,width=1056) {
    ctx.fillStyle=color;
    ctx.fillRect(x,y,width,weight);
  }
  ctx.fillStyle=paper; ctx.fillRect(0,0,1200,1600);
  planet(ctx,app.comfort.landMask025,first,multi);
  ctx.save();
  ctx.translate(108,93); ctx.rotate(.4); ctx.strokeStyle=pine; ctx.lineWidth=4;
  for (const w of [33,17]) {
    ctx.beginPath(); ctx.ellipse(0,0,w,33,0,0,Math.PI*2); ctx.stroke();
  }
  for (const y of [-20,0,20]) {
    const w=y?25:31;
    ctx.beginPath(); ctx.moveTo(-w,y); ctx.quadraticCurveTo(0,y+12,w,y); ctx.stroke();
  }
  ctx.restore(); disc(ctx,133,72,13,paper); disc(ctx,133,72,9,clay);
  text('Comfort Earth',160,91,56,700,pine,505,'left',serif);
  const locator = first.title.includes('°') ? 'UTCI  ·  0.25° × 0.25°' : first.coords;
  text(multi ? period : locator,1126,91,35,500,muted,462,'right');
  rule(143,4,pine); rule(152,1,pine);

  if (multi) {
    text(title,72,236,85,700,ink,776,'left',serif);
    text(mode,75,334,41,600,pine,765);
    text(band,75,404,38,500,muted,749);
    rect(ctx,72,472,1056,735,0,field);
    rule(472,3,pine); rule(561);
    text(I.t('cmp.row.rank'),748,534,30,500,muted,275,'center');
    text(I.t('cmp.row.score'),1098,534,30,500,muted,194,'right');
    text(I.t('cmp.title'),99,534,30,500,muted,480);
    const dh = 565/rows.length;
    for (const [i,r] of rows.entries()) {
      const y = 576+dh*i, mid = y+dh*.44;
      const isBest = rows.every(other => other.score <= r.score);
      const color = isBest ? clay : pine;
      const width = scale(r.score)*1000;
      text(r.title,99,mid-Math.min(36,dh*.17),Math.min(62,dh*.4),700,ink,486,'left',serif);
      text(r.region,100,mid+Math.min(37,dh*.185),Math.min(35,dh*.287),450,muted,488);
      text(r.place,750,mid,38,600,ink,271,'center');
      text(r.score.toFixed(2),1100,mid,Math.min(67,dh*.55),700,color,193,'right');
      rect(ctx,100,y+dh*.89,1000,5,0,'#d6dbcd');
      if (width > 0) rect(ctx,100,y+dh*.89,width,5,0,color);
    }
    text(scope,599,1168,31,500,muted,1020,'center');
  } else {
    const breaks = Array.from(title.matchAll(/\s+/g), m => m.index);
    if (title.length > 18 && first.city && breaks.length) {
      const split = breaks.reduce((a,b) => Math.abs(2*a-title.length) < Math.abs(2*b-title.length) ? a : b);
      text(title.slice(0,split),71,216,62,700,ink,585,'left',serif);
      text(title.slice(split).trim(),71,285,62,700,ink,585,'left',serif);
    } else {
      text(title,70,251,122,700,ink,592,'left',serif);
    }
    text(first.region,76,358,43,500,muted,576);
    const width = text(first.score.toFixed(2),68,498,145,700,pine,418,'left',serif);
    text('/ 100',94+width,524,42,500,muted,118);
    text(mode,75,611,39,600,ink,640);
    rule(658);
    if (first.rank) {
      const labelWidth = text(I.t('cmp.row.rank'),76,715,38,500,muted,430);
      text(first.place,102+labelWidth,715,52,700,clay,538);
      text(scope,76,778,31,500,muted,1020);
    } else if (first.kind === 'city') {
      text(I.t('dna.outsideRank',{country:I.countryName(first.city)}),76,715,38,500,muted,1020);
      text(scope,76,778,31,500,muted,1020);
    } else {
      text(first.zone ? I.t('dna.labelZone',{city:first.title,pct:first.zone.popPct.toFixed(1)}) :
        I.t('dna.subGrid',{elev:Math.round(first.elevM),row:first.row,col:first.col}),76,729,35,500,muted,1020);
    }
    rect(ctx,72,831,1056,376,0,field);
    rule(831,3,pine);
    text(period,95,891,38,650,ink,580);
    text(band,1105,891,38,650,ink,405,'right');
    rule(939,2,hairline,94,1010);
    if (first.hasSeries) {
      text(data.chartTitle,95,979,30,500,muted,1000);
      const values = Array.from(first.monthlyScores);
      const x = i => 125 + i*86.25, y = v => 1127 - scale(v)*71;
      values.forEach((v,i) => {
        ctx.fillStyle = hairline;
        ctx.fillRect(x(i),y(v),2,1129-y(v));
      });
      rule(1129,1,hairline,101,998);
      ctx.beginPath();
      values.forEach((v,i) => ctx.lineTo(x(i),y(v)));
      ctx.lineWidth=5; ctx.strokeStyle=pine; ctx.stroke();
      values.forEach((v,i) => {
        const color = v === Math.max(...values) ? clay : pine;
        disc(ctx,x(i),y(v),12,field);
        disc(ctx,x(i),y(v),8,color);
        text(String(Math.round(v)),x(i),y(v)-29,29,650,color,72,'center');
        text(I.monthShort(i+1),x(i),1161,28,500,muted,76,'center');
      });
    } else {
      const vals = shareLabels(first.coldPct,first.comfPct,first.hotPct);
      if (vals.includes('—')) {
        text(I.t('dna.monthlyFailed'),600,1072,40,500,muted,965,'center');
      } else {
        text(data.distributionTitle,95,992,32,500,muted,986);
        let x = 97;
        vals.forEach((v,i)=>{
          const width = 10*Number(v), color = ['#42616a',pine,clay][i];
          if (width) rect(ctx,x,1050,width,24,2,color);
          text(join(I.t(['cmp.cold','cmp.comf','cmp.hot'][i]),v+'%'),255+i*343,1131,34,600,color,319,'center');
          x += width;
        });
      }
    }
  }
  rule(1207,3,pine);
  text(ui.scan,74,1313,48,700,ink,666,'left',serif);
  text('comfortearth.org',72,1391,62,700,pine,665,'left',serif);
  rule(1452,2,hairline,74,643);
  const sources = ['C3S ERA5 → UTCI'];
  if (rows.some(r=>r.kind==='city' || r.zone)) sources.push('UN WUP / GHS-WUP');
  if (rows.some(r=>r.kind==='gaz')) sources.push('GeoNames');
  text(join(...sources),75,1494,29,500,muted,663);
  text('Comfort Earth  ·  comfortearth.org/credits.html',75,1538,28,450,muted,663);
  drawQR(ctx,url);
  return canvas;
}

let style;
function stylesheet() {
  if (style) return style;
  style = new Promise((resolve,reject)=>{
    const link = document.createElement('link');
    link.rel='stylesheet';
    link.href=new URL('./poster.css',import.meta.url).href;
    link.onload=resolve;
    link.onerror=()=>{ style=null; link.remove(); reject(Error('Poster CSS unavailable')); };
    document.head.append(link);
  });
  return style;
}

export async function openPoster({app,I,url,comparison=false}) {
  if ($('posterDialog')?.open) return false;
  const [title,save,share,copy,copied,scan,compare,point,world,hold,failed,pending] =
    (translations[I.getLang()] || translations.en).split('|');
  const ui = {scan,compare,point,world};
  const signal = action => document.dispatchEvent(new CustomEvent('earth:poster',{detail:{action,comparison}}));
  const dialog = document.createElement('dialog');
  dialog.id='posterDialog'; dialog.className='ce-poster';
  dialog.setAttribute('aria-labelledby','posterHeading');
  const add = (parent,tag,value) => {
    const el = document.createElement(tag);
    if (value) el.textContent = value;
    parent.append(el);
    return el;
  };
  const header=add(dialog,'div');
  header.className='ce-poster-heading';
  add(header,'h2',title).id='posterHeading';
  const close = add(header,'button','×');
  close.setAttribute('aria-label',I.t('btn.close'));
  close.onclick=()=>dialog.close();
  dialog.onclick=e=>{
    const r=dialog.getBoundingClientRect();
    if (e.target===dialog && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) dialog.close();
  };
  const status=add(dialog,'p',I.t('badge.loading'));
  status.setAttribute('role','status');
  let src;
  dialog.onclose=()=>{
    dialog.remove();
    if (src) URL.revokeObjectURL(src);
  };
  document.body.append(dialog);
  dialog.showModal();
  const ready = stylesheet().catch(()=>{ /* The native dialog remains usable without styling. */ });
  const s=app.state;
  if (s.ranksPending || s._gpuFastDragActive || s.animPlaying) {
    status.textContent=pending;
    return false;
  }
  try {
    // Freeze the scene before any async work so the PNG and link correspond.
    const data=snapshot(app,I,ui,comparison);
    if (!data || s.loadErrorMsg) throw Error('No data');
    const link = new URL(url);
    if (!['https:','http:'].includes(link.protocol)) throw Error('Invalid link');
    const canvas=draw(app,I,ui,data,link.href);
    const [blob]=await Promise.all([new Promise(resolve=>canvas.toBlob(resolve,'image/png')),ready]);
    if (!dialog.open || !blob) throw Error('No image');
    const img = add(dialog,'img');
    dialog.classList.add('ce-poster-ready');
    img.alt = data.rows.map(r => join(r.title, r.region, r.score.toFixed(2),r.place)).join(' / ') +
      ' — ' + join(data.mode,data.period,data.band,data.scope);
    img.src=src=URL.createObjectURL(blob);
    const tools=add(dialog,'footer');
    const saveLink=add(tools,'a',save);
    saveLink.href=src;
    saveLink.download='comfort-earth'+(comparison?'-compare':'')+'.png';
    saveLink.onclick=()=>signal('download');
    let file;
    try {
      const png = new File([blob],saveLink.download,{type:'image/png'});
      if (navigator.share && navigator.canShare?.({files:[png]})) file=png;
    } catch { /* Some webviews expose File but don't accept file shares. */ }
    if (file) {
      const button=add(tools,'button',share);
      button.onclick=async()=>{
        try {
          await navigator.share({files:[file],title:join(data.title,'Comfort Earth')});
          signal('share');
        } catch (e) {
          if (e.name !== 'AbortError') status.textContent=hold;
        }
      };
    }
    let input;
    add(tools,'button',copy).onclick=async()=>{
      try {
        await navigator.clipboard.writeText(link.href);
        status.textContent=copied;
        signal('copy');
      } catch {
        if (!input) {
          input=add(dialog,'input');
          input.readOnly=true; input.dir='ltr'; input.value=link.href;
          input.setAttribute('aria-label',copy);
        }
        input.focus(); input.select();
        status.textContent=copy;
        if (document.execCommand?.('copy')) { status.textContent=copied; signal('copy'); }
      }
    };
    dialog.append(status);
    status.textContent=matchMedia('(pointer:coarse)').matches ? hold : '1200 × 1600  ·  PNG';
    signal('preview');
    return true;
  } catch {
    status.textContent=failed;
    return false;
  }
}
