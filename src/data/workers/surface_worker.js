import {readWater} from './water_ranges.mjs';
import {distance,rect} from './shoreline.mjs';

let active;
async function openSurface(opts,signal){
  const {id,lon,lat,spanX,spanY,maxSize}=opts;
  const box=rect(lon,lat,spanX,spanY,maxSize);
  const samples=await readWater(box,signal);
  signal.throwIfAborted();
  if(!samples || samples.every(v=>v===2))throw Error('No water coverage');
  const field=distance(samples,box.w,box.h,lat);
  const cx=(box.x+box.w/2)/box.ppd-180,cy=90-(box.y+box.h/2)/box.ppd;
  const geo={lon:((cx+540)%360)-180,lat:cy,width:box.w/box.ppd,height:box.h/box.ppd};
  postMessage({id,type:'water',geo,box,field},[field.buffer]);
}
self.onmessage=async ({data})=>{
  active?.abort();
  if(data.cancel) return;
  active=new AbortController();
  const {signal}=active;
  try {await openSurface(data,signal);}
  catch(err) { if(!signal.aborted) postMessage({id:data.id,type:'unavailable',reason:err.message}); }
  finally {if(!signal.aborted) postMessage({id:data.id,type:'end'});}
};
