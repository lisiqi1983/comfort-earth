import {assertGrid,blockShape} from './basis.mjs';

export function fieldSpec(catalog, name) {
  const entry=catalog.fields[name];
  assertGrid(entry,'missing field '+name);
  if(catalog.encoding==='physical') return {...entry,encoding:'physical'};
  return {id:entry.id, shape:entry.shape, bytes:entry.bytes,
    planes:[{layout:entry.layout,unit:entry.unit}]};
}

export function seriesSpec(catalog, kind, tile) {
  const group=catalog.series[kind];
  assertGrid(group && Number.isInteger(tile) && tile>=0 && tile<group.count, 'point block');
  const planes=group.fields.map(name=>{
    const {layout,unit}=catalog.fields[name];
    return {layout:blockShape(layout,tile),unit};
  });
  assertGrid(planes.length===(kind==='t'?12:24),'incomplete annual chart');
  return {id:group.id+tile,planes};
}

export function validateCatalog(catalog) {
  assertGrid(catalog?.format==='GridFurl' && catalog.version===1 &&
    ['sparse-climate-v1','physical'].includes(catalog.encoding) && Object.keys(catalog.fields).length===49,
    'unsupported catalog');
  for (const [name,entry] of Object.entries(catalog.fields)) {
    const size=entry.shape.reduce((a,b)=>a*b,1);
    if(catalog.encoding==='physical'){
      assertGrid([2,3].includes(entry.shape.length) && entry.shape.every(n=>Number.isInteger(n) && n>0) &&
        size<=721*1440*48 && entry.bytes>=64 && Number.isFinite(entry.max_error) && entry.max_error>=0,
        'invalid numeric grid '+name);
      continue;
    }
    assertGrid(entry.layout.reduce((a,b)=>a*b,1)===size && entry.bytes>=64 &&
      Number.isInteger(entry.id) && entry.id>0 && Number.isFinite(entry.unit) && entry.unit>0,
      'invalid field '+name);
  }
  for(const [kind,n] of [['t',12],['o',24]]){
    const fields=catalog.series?.[kind]?.fields;
    assertGrid(fields?.length===n && new Set(fields).size===n &&
      fields.every((key,i)=>{
        const shape=catalog.fields[key]?.shape;
        return shape?.length===3 && shape[0]===721 && shape[1]===1440 &&
          shape[2]===(kind==='t'?48:i%2?16:24);
      }),'invalid chart fields');
  }
  assertGrid(catalog.series.t.count===4140 && catalog.series.o.count===4140,'chart coverage');
}
