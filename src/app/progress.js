// Percentages are weighted milestones; a timer only controls visibility.
// While a stage is running, progress comes from finished months and map tiles.
const stages = {
  'zh-Hans':['读取气候数据','计算每月舒适度','计算全球舒适度','汇总城市排名','排名已更新'],
  'zh-Hant':['讀取氣候資料','計算每月舒適度','計算全球舒適度','彙整城市排名','排名已更新'],
  en:['Loading climate data','Scoring months','Scoring the map','Ranking cities','Rankings updated'],
  es:['Cargando datos','Calculando los meses','Calculando el mapa','Clasificando ciudades','Ranking actualizado'],
  fr:['Chargement des données','Calcul des mois','Calcul de la carte','Classement des villes','Classement à jour'],
  de:['Klimadaten laden','Monate bewerten','Karte berechnen','Städte einordnen','Rangliste aktualisiert'],
  ja:['気候データを読込中','月別の快適度を計算中','世界の快適度を計算中','都市の順位を集計中','ランキング更新完了'],
  ko:['기후 자료 불러오는 중','월별 쾌적도 계산 중','세계 쾌적도 계산 중','도시 순위 집계 중','순위 업데이트 완료'],
  pt:['Lendo dados climáticos','Calculando os meses','Calculando o mapa','Classificando cidades','Ranking atualizado'],
  ar:['تحميل بيانات المناخ','حساب الراحة الشهرية','حساب الراحة حول العالم','ترتيب المدن','تم تحديث الترتيب'],
  ru:['Загрузка данных','Оценка по месяцам','Расчёт карты','Рейтинг городов','Рейтинг обновлён'],
};

export function rankingProgress(box,lang) {
  const caption=box.querySelector('.progress-label');
  const meter=box.querySelector('[role=progressbar]');
  const amount=box.querySelector('output');
  let show, hide, owner, value, phase;
  function draw() {
    caption.textContent=(stages[lang()]||stages.en)[phase];
    amount.textContent=value+'%';
    meter.setAttribute('aria-valuenow',String(value));
    meter.firstElementChild.style.transform='scaleX('+(value/100)+')';
    box.classList.toggle('finished',value===100);
  }
  function cancel() {
    clearTimeout(show);
    clearTimeout(hide);
    box.hidden=true;
    owner=null;
  }
  function start(id,delay) {
    cancel();
    owner=id;
    value=0;
    phase=0;
    draw();
    show=setTimeout(()=>{
      if (owner===id) box.hidden=false;
    },delay);
  }
  function update(id,fraction,stage=2) {
    if (owner!==id) return;
    const next=Math.min(99,Math.round(100*fraction));
    if (next<value || (next===value && phase===stage)) return;
    value=next;
    phase=stage;
    draw();
  }
  function finish(id) {
    if (owner!==id) return;
    clearTimeout(show);
    if (box.hidden) return cancel();
    value=100;
    phase=4;
    draw();
    hide=setTimeout(cancel,320);
  }
  document.addEventListener('earth:lang',()=>{if (owner!=null) draw()});
  return {start,update,finish,cancel};
}
