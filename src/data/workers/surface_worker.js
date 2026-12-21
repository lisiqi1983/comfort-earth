import {readWater,readOverview} from './water_ranges.mjs';
import {distance,rect} from './shoreline.mjs';

const active=new Map();
async function render(opts,signal){
  const {id,lon,lat,spanX,spanY,maxSize,preview}=opts;
  const box=preview?opts.box:rect(lon,lat,spanX,spanY,maxSize);
  const cx=(box.x+box.w/2)/box.ppd-180,cy=90-(box.y+box.h/2)/box.ppd;
  const geo={lon:((cx+540)%360)-180,lat:cy,width:box.w/box.ppd,height:box.h/box.ppd};
  let timer,shown=false;
  function show(samples,partial){
    signal.throwIfAborted();
    if(!samples||samples.every(v=>v===2))return;
    const field=distance(samples,box.w,box.h,lat);
    postMessage({id,type:'water',preview,partial,geo,box,field},[field.buffer]);
    shown=true;
  }
  function progress(samples){
    // Coalesce neighbours that arrive together. A slow neighbour must not
    // hold up the centre, or replace an existing footprint with blank data.
    if(!timer)timer=setTimeout(()=>{
      timer=null;
      if(!signal.aborted&&samples[(box.h>>1)*box.w+(box.w>>1)]!==2)show(samples,true);
    },65);
  }
  try{
    const samples=box.ppd>1500?await readWater(box,signal):
      await readOverview(box,signal,preview?progress:null);
    show(samples,false);
    if(!shown)throw Error('No water coverage');
  }finally{clearTimeout(timer)}
}

self.onmessage=async ({data})=>{
  const {preview=false,id}=data;
  active.get(preview)?.abort();
  active.delete(preview);
  if(data.cancel)return;
  const controller=new AbortController();
  active.set(preview,controller);
  try{await render(data,controller.signal)}
  catch(err){if(!controller.signal.aborted)postMessage({id,preview,type:'unavailable',reason:err.message})}
  finally{
    if(active.get(preview)===controller){
      active.delete(preview);
      postMessage({id,preview,type:'end'});
    }
  }
};
