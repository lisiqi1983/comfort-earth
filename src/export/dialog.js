import {countEvent} from '../metrics.js';
export function installExport({state,I18N,GeoTaxonomy,comfort,prepare}) {
  const $=id=>document.getElementById(id);
  const t=(key,args)=>I18N.t(key,args);
  const dialog=$('exportDialog'),status=$('exportStatus');
  const buttons=dialog.querySelectorAll('.ex-options button');
  let comparison,request,session=0;
  const modules=()=>Promise.all([import('./dataset.js'),import('./sources.js')]);
  function busy(flag,fail=false) {
    for(const b of buttons) b.disabled=flag;
    status.classList.toggle('error',fail);
    status.textContent=fail?t('out.error'):flag?t('out.waiting'):'';
  }
  function showSources({sources}) {
    const list=$('exportSources');
    if(list.childElementCount) return;
    for(const [name,terms,url] of sources) {
      const item=document.createElement('div'),a=document.createElement('a');
      a.href=url;
      a.rel='noopener noreferrer';
      a.target='_blank';
      a.textContent=terms;
      item.append(name+' · ',a);
      list.append(item);
    }
  }
  async function open(controller=null) {
    if(state.ranksPending||dialog.open) return;
    if(!await prepare() || state.ranksPending || dialog.open) return;
    const view=controller?'comparison':state.rankView;
    const n=controller?state.compareList.length:(view==='cities'?state.filtered:state.filteredCountries).length;
    if(!n) return;
    comparison=controller;
    const title=controller?t('cmp.title'):t('view.'+view);
    $('exportScope').textContent=title+' · '+n.toLocaleString(I18N.getLang())+' '+t('out.rows');
    const p=state.params;
    const years=$('selYears').value;
    const period=state.weeklyMode?t('week.clockBadge',{w:state.currentWeek}):
      [I18N.monthShort(p.start),...(p.start===p.end?[]:[I18N.monthShort(p.end)])].join(' – ');
    $('exportContext').textContent=[years,period,t('mode.'+p.mode),t('rule.'+state.cityRule),
      $('bandReadout').textContent].join(' · ');
    $('exportZipHint').textContent=t('out.zipHint')+' · '+t(controller?'out.monthly':'out.zones');
    $('exportTerms').open=false;
    const id=++session;
    busy(false);
    dialog.showModal();
    dialog.scrollTop=0;
    modules().then(([,m])=>{if(session===id) showSources(m)}).catch(()=>{if(session===id)busy(false,true)});
  }
  async function save(kind) {
    const id=session,controller=comparison;
    const book=kind==='book',gfz=kind==='grid';
    const task=request=new AbortController();
    busy(true);
    try {
      const [data]=await modules();
      if(controller) await controller.ensureMonthlyReady();
      if(id!==session || !dialog.open) return;
      if(state.ranksPending) throw Error('Ranking in progress');
      const profiles=controller?state.compareList.map(it=>controller.resolveProfile(it)):null;
      const snap=data.snapshot({state,I18N,GeoTaxonomy,profiles});
      const m=snap.meta,p=m.params;
      if(!m.record_count) throw Error('Empty export');
      const blob=gfz ? await (await import('./grid.js')).gridPackage(snap,comfort,state.manifest.grid,task.signal,$('downloadViewer'))
        : await (book?data.excel(snap):data.research(snap));
      if(id!==session||!dialog.open) return;
      const link=document.createElement('a');
      const period=m.week?'w'+m.week:'m'+p.start+'-'+p.end;
      const file=['comfort-earth','v'+m.data_version,m.view,p.mode,p.method,m.climate_years,period,
        Number(p.loC.toFixed(2))+'_'+Number(p.hiC.toFixed(2))+'C',m.city_rule,m.record_count].join('-');
      link.href=URL.createObjectURL(blob);
      link.download=file+(book?'.xlsx':gfz?'-GridFurl.zip':'.zip');
      dialog.append(link);
      link.click();
      countEvent(gfz?'grid':book?'xlsx':'research');
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      dialog.close();
    } catch(err) {
      if(id===session) {console.warn('Export failed',err);busy(false,true)}
    }
  }
  $('exportGfz').onclick=()=>save('grid');
  $('exportBook').onclick=()=>save('book');
  $('exportZip').onclick=()=>save('research');
  $('btnExport').onclick=()=>open();
  $('exportClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{session++; request?.abort(); comparison=null});
  dialog.addEventListener('click',e=>{
    const r=dialog.getBoundingClientRect();
    if(e.target===dialog && (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)) dialog.close();
  });
  return open;
}
