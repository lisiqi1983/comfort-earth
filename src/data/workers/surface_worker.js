// Near-field water processing stays in this worker, including bridge cleanup.
// One viewport, a small decoded block cache and no ring of GPU tiles.
import {windowData,blockCount} from './worldcover.js';

const directory='/data/surface_v1/';
const clamp=(v,l,h)=>Math.min(h,Math.max(l,v));
let index,active;
function distance(samples,w,h,local,latitude) {
  const n=w*h, mask=new Uint8Array(n), dst=new Uint8Array(n);
  for(let i=0;i<n;i++) mask[i]=local ? +(samples[i]>=2) : +(samples[i]===80);
  const across=Math.min(6,Math.round(3/Math.max(.5,Math.cos(latitude*Math.PI/180))));
  // Only fill thin gaps backed by broad water on both sides. Leave tapered
  // channels alone. No wrap between opposite sides of the working rectangle.
  for(let i=0;i<n;i++) dst[i]=mask[i];
  for(let y=8;y<h-8;y++) for(let i=y*w+8;i<(y+1)*w-8;i++) {
    if(mask[i]) continue;
    if(!(mask[i-1]||mask[i+1]||mask[i-w]||mask[i+w]||
         mask[i-2]||mask[i+2]||mask[i-2*w]||mask[i+2*w])) continue;
    for(let j=0;j<4;j++) {
      const step=j===0?1:j===1?w:j===2?w+1:w-1, r=j===0?across:3;
      if(mask[i-step*r]&&mask[i+step*r]&&mask[i-step*(r+1)]&&mask[i+step*(r+1)]
        &&mask[i-step*(r+2)]&&mask[i+step*(r+2)]) {dst[i]=1;break;}
    }
  }
  // Majority filter isolated classification noise, preserving narrow arms.
  for(let y=1;y<h-1;y++) for(let i=y*w+1;i<(y+1)*w-1;i++) {
    const sum=dst[i-1-w]+dst[i-w]+dst[i+1-w]+dst[i-1]+dst[i]+dst[i+1]+dst[i+w-1]+dst[i+w]+dst[i+w+1];
    mask[i]=+(sum+dst[i]>=5);
  }
  // Chamfer distance in latitude-adjusted pixel units. Zero is unknown.
  const dx=Math.max(2,Math.round(7*Math.cos(latitude*Math.PI/180))),dy=7,diag=Math.round(Math.hypot(dx,dy));
  dst.fill(126);
  for(let y=1;y<h-1;y++) for(let i=y*w+1;i<(y+1)*w-1;i++){
    const v=mask[i];
    if(v!==mask[i-1]||v!==mask[i+1]||v!==mask[i-w]||v!==mask[i+w]) dst[i]=3;
    else dst[i]=Math.min(126,dst[i-1]+dx,dst[i-w]+dy,dst[i-w-1]+diag,dst[i-w+1]+diag);
  }
  for(let y=h-2;y>0;y--) for(let i=(y+1)*w-2;i>y*w;i--)
    dst[i]=Math.min(dst[i],dst[i+1]+dx,dst[i+w]+dy,dst[i+w+1]+diag,dst[i+w-1]+diag);
  for(let i=0;i<n;i++) dst[i]=128+(mask[i]?dst[i]:-dst[i]);
  // Smooth the signed field, not the projected colour. Preserve subpixel coverage.
  for(let i=1;i<n-1;i++) mask[i]=(dst[i-1]+2*dst[i]+dst[i+1]+2)>>2;
  for(let i=w;i<n-w;i++) dst[i]=(!local&&!samples[i])?0:(mask[i-w]+2*mask[i]+mask[i+w]+2)>>2;
  return dst;
}

function rect(lon,lat,width,height,ppd) {
  // Leave an overlap for motion and a soft edge. Keep the worker under a
  // fixed budget even for a wide monitor near the Arctic.
  const w=clamp(Math.ceil(width*ppd/16)*16,64,2400);
  const h=clamp(Math.ceil(height*ppd/16)*16,64,1920);
  return {x:Math.round((lon+180)*ppd-w/2),y:Math.round((90-lat)*ppd-h/2),w,h,ppd};
}
async function get(path,signal) {
  const r=await fetch(directory+path,{signal});
  if(!r.ok) throw Error('Optional local extract not found');
  return r;
}
// Extract low-contrast land detail from the same classification window.
// It is ready with the water, even if no additional imagery can be fetched.
function landDetail(a,w,h) {
  const lut=new Uint8Array(256).fill(52);
  for(const [code,luma] of [[10,35],[20,44],[30,53],[40,62],[50,78],[60,73],[70,80],[80,52],[90,47],[95,40],[100,51]])lut[code]=luma;
  const out=new Uint8Array(w*h/4);
  for(let y=0,k=0;y<h;y+=2) for(let i=y*w;i<(y+1)*w;i+=2)
    out[k++]=(lut[a[i]]+lut[a[i+1]]+lut[a[i+w]]+lut[a[i+w+1]])>>2;
  return out;
}

async function openSurface(opts,signal){
  const {id,lon,lat,spanX,spanY,save}=opts;
  if(!index) {
    try { index=await (await get('index.json',signal)).json(); }
    catch {signal.throwIfAborted();index=[];}
  }
  let region=index.find(p=>p.w<=opts.maxSize && p.h<=opts.maxSize && 2*Math.abs(p.lon-lon)+spanX<=p.w/6000 &&
                           2*Math.abs(p.lat-lat)+spanY<=p.h/6000);
  let box,samples;
  if(region) {
    try {
      const r=await get(region.key+'.bin.gz',signal);
      const raw=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      if(raw.byteLength!==region.w*region.h) throw Error('Incomplete texture');
      samples=new Uint8Array(raw);
      box=rect(region.lon,region.lat,region.w/6000,region.h/6000,6000);
    } catch {signal.throwIfAborted();region=null;}
  }
  if(!region) {
    const level=Math.max(spanX/.36,spanY/.28);
    let ppd=level<=1.07?6000:level<=2.15?3000:1500;
    while(ppd>1500 && spanX*1.2*ppd>opts.maxSize) ppd/=2;
    box=rect(lon,lat,spanX*1.2,spanY*1.24,ppd);
    if(box.w>opts.maxSize) {box.x+=(box.w-opts.maxSize)/2;box.w=opts.maxSize;}
    samples=await windowData(box,false,signal);
    if(!samples) throw Error('No land cover here');
  }
  signal.throwIfAborted();
  const field=distance(samples,box.w,box.h,!!region,lat);
  const cx=(box.x+box.w/2)/box.ppd-180,cy=90-(box.y+box.h/2)/box.ppd;
  const geo={lon:cx,lat:cy,width:box.w/box.ppd,height:box.h/box.ppd};
  postMessage({id,type:'water',geo,box,field},[field.buffer]);
  if(!region) {
    const pixels=landDetail(samples,box.w,box.h);
    postMessage({id,type:'detail',pixels,w:box.w/2,h:box.h/2},[pixels.buffer]);
  }
  if(save || opts.dist>.0085) return;
  if(region) {
    const blob=await (await get(region.key+'.webp',signal)).blob();
    const pixels=await createImageBitmap(blob,{colorSpaceConversion:'none'});
    signal.throwIfAborted();
    postMessage({id,type:'texture',pixels},[pixels]);
  } else {
    const ppd=box.ppd;
    let chosen;
    // At most one full-size block, or two small overview blocks.
    // Prioritise the water geometry on a metered or low-bandwidth link.
    if (opts.reduced) return;
    for (const step of [3000,750]) {
      const ratio=ppd/step;
      if(ratio<1) continue;
      const candidate={x:Math.round(box.x/ratio),y:Math.round(box.y/ratio),
                       w:Math.round(box.w/ratio),h:Math.round(box.h/ratio),ppd:step};
      if(blockCount(candidate)<= (step===3000?1:2)) {chosen=candidate;break;}
    }
    if(!chosen) return;
    const pixels=await windowData(chosen,true,signal);
    signal.throwIfAborted();
    if(pixels) postMessage({id,type:'texture',pixels,w:chosen.w,h:chosen.h},[pixels.buffer]);
  }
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
