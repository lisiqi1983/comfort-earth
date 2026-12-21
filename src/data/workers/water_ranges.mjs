import {decode,check} from './shore.mjs';
import {covered} from './coverage.mjs';
const side=750, mask=0x3fffffff;
const headers=new Map(),cache=new Map();
const root=new URL('../../../data/water_v1/',import.meta.url);
let held=0;
const budget=(globalThis.navigator?.deviceMemory<=4?4:8)*1024*1024;
function save(k,v){
  if(cache.has(k))held-=cache.get(k).byteLength;
  cache.delete(k);cache.set(k,v);held+=v.byteLength;
  while(held>budget){const old=cache.keys().next().value;held-=cache.get(old).byteLength;cache.delete(old)}
}
// A short zoom out can evict several large decoded blocks. Retain small
// validated bitstreams so returning to them needs CPU only, not another RTT.
const packed=new Map();
let packedBytes=0;
function remember(key,bytes){
  if(bytes.length>131072)return;
  if(packed.has(key))packedBytes-=packed.get(key).byteLength;
  packed.delete(key);
  packed.set(key,bytes.slice());
  packedBytes+=bytes.byteLength;
  while(packedBytes>393216||packed.size>192){
    const k=packed.keys().next().value;
    packedBytes-=packed.get(k).byteLength;packed.delete(k);
  }
}
function adler(bytes){
  let a=1,b=0;
  for(let i=0;i<bytes.length;i++){a+=bytes[i];b+=a}
  return ((b%65521)*65536+a%65521)>>>0;
}
async function load(url,start,end,signal,total){
  signal?.throwIfAborted();
  const range='bytes='+start+'-'+(end-1);
  // Distinct byte ranges of one URL otherwise queue behind the HTTP cache lock.
  const r=await fetch(url,{headers:{Range:range},signal,cache:start===0?"default":"no-store"});
  const cr=r.headers.get('content-range')||'';
  const length=end-start;
  const size=Number(cr.split('/')[1]);
  if(r.status!==206 || !Number.isSafeInteger(size) || size<end || size>=2**30 ||
     cr!=='bytes '+start+'-'+(end-1)+'/'+size || (total!==undefined && size!==total) ||
     (r.headers.has('content-length') && Number(r.headers.get('content-length'))!==length)){
    await r.body?.cancel();throw Error('Invalid water range');
  }
  const bytes=new Uint8Array(await r.arrayBuffer());
  check(bytes.length===length,'short water range');
  return {bytes,size};
}
function table(buf,ppd){
  const w=ppd,h=ppd;
  const d=new DataView(buf.buffer,buf.byteOffset,buf.length);
  const cols=Math.ceil(w/side),n=cols*Math.ceil(h/side),head=24+n*4;
  const sh=i=>d.getUint16(i,true),word=i=>d.getUint32(i,true);
  check(word(0)===0x31574543 && sh(4)===w&&sh(6)===h&&sh(8)===side&&sh(10)===ppd,'water header');
  check(buf.length>=head && adler(buf.subarray(20,head))===word(16),'index checksum');
  const last=word(12);
  check(last<0x40000000&&(word(20)&mask)===0&&word(head-4)===last,'index length');
  const list=[];
  for(let id=0;id<n;id++){
    const value=word(20+id*4),tag=value>>>30,start=value&mask,end=word(24+id*4)&mask;
    const width=Math.min(side,w-id%cols*side),height=Math.min(side,h-Math.floor(id/cols)*side);
    check(tag?start===end:end>=start+9&&end-start<=side*side+64,'index offset');
    list.push({start:head+start,end:head+end,tag,width,height});
  }
  return {list,total:head+last,cols}
}
function unpack(block,bytes){
  const n=bytes.length-4;
  const code=bytes.subarray(0,n);
  check(adler(code)===new DataView(bytes.buffer,bytes.byteOffset+n,4).getUint32(0,true),'block checksum');
  return decode(code,block.width,block.height);
}
const mod=(v,n)=>((v%n)+n)%n;
function name(lon,lat){return (lat<0?'S':'N')+String(Math.abs(lat)).padStart(2,'0')+(lon<0?'W':'E')+String(Math.abs(lon)).padStart(3,'0')}
async function head(url,ppd,signal){
  if(headers.has(url))return headers.get(url);
  const n=Math.ceil(ppd/side)**2;
  const {bytes,size}=await load(url,0,24+4*n,signal);
  const result=table(bytes,ppd);
  check(result.total===size,'invalid file length');
  if(headers.size>=64)headers.delete(headers.keys().next().value);
  headers.set(url,result);
  return result;
}
// Cancel all outstanding lanes on the first bad block or a superseded view.
export async function readWater(box,parent){
  parent?.throwIfAborted();
  const controller=new AbortController();
  const stop=()=>controller.abort();
  parent?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,15000);
  try{return await assemble(box,controller.signal)}
  finally{clearTimeout(timer);parent?.removeEventListener('abort',stop);stop()}
}
async function assemble(box,signal){
  const {x,y,w,h,ppd}=box;
  check([x,y,w,h].every(Number.isSafeInteger)&&w>0&&h>0&&w<=2400&&h<=1920&&[1500,3000,6000].includes(ppd),'window');
  const out=new Uint8Array(w*h).fill(2),jobs=[],sources=[];
  for(let j=Math.floor(y/ppd);j*ppd<y+h;j++)for(let i=Math.floor(x/ppd);i*ppd<x+w;i++){
    const col=mod(i,360);
    if(j<0||j>=180||!covered(col,j))continue;
    const url=new URL(ppd+'/'+name(col-180,89-j)+'.cew',root).href;
    sources.push({url,ox:i*ppd,oy:j*ppd})
  }
  async function pool(rows,fn){
    let cursor=0;
    const lane=async()=>{while(cursor<rows.length){signal?.throwIfAborted();await fn(rows[cursor++])}};
    await Promise.all(Array.from({length:Math.min(4,rows.length)},lane));
  }
  function copy(tile,data){
    const {ox,oy,v}=tile;
    const a=Math.max(x,ox),b=Math.min(x+w,ox+v.width);
    for(let j=Math.max(y,oy);j<Math.min(y+h,oy+v.height);j++){
      const dst=(j-y)*w+a-x,src=(j-oy)*v.width+a-ox;
      if(v.tag)out.fill(v.tag-1,dst,dst+b-a);
      else out.set(data.subarray(src,src+b-a),dst)
    }
  }
  await pool(sources,async s=>{
    const meta=await head(s.url,ppd,signal);
    let last=null;
    for(let j=Math.max(0,Math.floor((y-s.oy)/side));s.oy+j*side<y+h&&j<meta.cols;j++)
    for(let i=Math.max(0,Math.floor((x-s.ox)/side));s.ox+i*side<x+w&&i<meta.cols;i++){
      const id=j*meta.cols+i,v=meta.list[id],key=s.url+'#'+id;
      const tile={v,key,ox:s.ox+i*side,oy:s.oy+j*side};
      const cached=cache.get(key);
      if(v.tag||cached){copy(tile,cached);if(cached)save(key,cached);continue}
      if(packed.has(key)){
        const data=unpack(v,packed.get(key));
        copy(tile,data);save(key,data);continue;
      }
      if(!last||last.end!==v.start||v.end-last.start>262144){
        last={url:s.url,total:meta.total,start:v.start,tiles:[]};jobs.push(last)
      }
      last.end=v.end;last.tiles.push(tile);
    }
  });
  if(!sources.length)return null;
  await pool(jobs,async job=>{
    try{
      const {bytes}=await load(job.url,job.start,job.end,signal,job.total);
      signal.throwIfAborted();
      for(const tile of job.tiles){
        const {v,key}=tile;
        const raw=bytes.subarray(v.start-job.start,v.end-job.start);
        const data=unpack(v,raw);
        remember(key,raw);
        copy(tile,data);save(key,data)
      }
    }catch(error){
      if(!signal.aborted)headers.delete(job.url);
      throw error;
    }
  });
  return out;
}

// At 1500 samples/degree an entire one-degree file is small (under 95 kB
// in v1). Keep the compressed bytes across pans and share in-flight reads
// between the first visible footprint and the final 1500-level window.
const overviewCache=new Map(),pending=new Map();
let overviewBytes=0;
async function overview(url,signal){
  signal.throwIfAborted();
  const hit=overviewCache.get(url);
  if(hit){
    overviewCache.delete(url);overviewCache.set(url,hit);
    return hit;
  }
  let job=pending.get(url);
  if(!job){
    const ctl=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),12000);
    job={ctl,readers:0};
    pending.set(url,job);
    job.ready=(async()=>{
      try{
        const r=await fetch(url,{signal:ctl.signal,priority:'high'});
        if(r.status!==200||Number(r.headers.get('content-length'))>131072){
          await r.body?.cancel();throw Error('Invalid water overview');
        }
        const raw=new Uint8Array(await r.arrayBuffer());
        ctl.signal.throwIfAborted();
        check(raw.length>=40&&raw.length<=131072,'overview size');
        const meta=table(raw,1500);
        check(raw.length===meta.total,'overview length');
        const result={raw,meta};
        overviewCache.set(url,result);overviewBytes+=raw.length;
        while(overviewBytes>524288||overviewCache.size>32){
          const k=overviewCache.keys().next().value;
          overviewBytes-=overviewCache.get(k).raw.length;overviewCache.delete(k);
        }
        return result;
      }finally{
        clearTimeout(timer);
        if(pending.get(url)===job)pending.delete(url);
      }
    })();
  }
  job.readers++;
  let released=false;
  const release=()=>{
    if(released)return;
    released=true;
    if(--job.readers===0 && pending.get(url)===job){
      pending.delete(url);
      job.ctl.abort();
    }
  };
  signal.addEventListener('abort',release,{once:true});
  try{return await job.ready}
  finally{signal.removeEventListener('abort',release);release()}
}
function quarter(data,i){
  const a=data[i],b=data[i+1],c=data[i+side],d=data[i+side+1];
  const water=(a===1)+(b===1)+(c===1)+(d===1);
  const land=(a===0)+(b===0)+(c===0)+(d===0);
  return water+land===0?2:+(water>=land);
}
function copyOverview(src,pack,box,out){
  const {x,y,w,h,ppd}=box,{raw,meta}=pack;
  const scale=1500/ppd,n=side/scale;
  for(let id=0;id<4;id++){
    const v=meta.list[id],ox=src.i*ppd+(id%2)*n,oy=src.j*ppd+(id>>1)*n;
    const a=Math.max(x,ox),b=Math.min(x+w,ox+n),top=Math.max(y,oy),end=Math.min(y+h,oy+n);
    if(a>=b||top>=end||v.tag===3)continue;
    const key=src.url+'#'+id;
    let data;
    if(!v.tag){
      data=cache.get(key)||unpack(v,raw.subarray(v.start,v.end));
      save(key,data);
    }
    for(let row=top;row<end;row++){
      const dst=(row-y)*w+a-x,start=((row-oy)*side+a-ox)*scale;
      if(v.tag)out.fill(v.tag-1,dst,dst+b-a);
      else if(scale===1)out.set(data.subarray(start,start+b-a),dst);
      else for(let k=0;k<b-a;k++)out[dst+k]=quarter(data,start+k*2);
    }
  }
}
// Only the first pass may present partial data. Failed/absent neighbours stay
// unknown, so they never blank the successfully rendered portion of a river.
export async function readOverview(box,signal,progress){
  const {x,y,w,h,ppd}=box;
  check([x,y,w,h].every(Number.isSafeInteger)&&w>0&&w<=2400&&h>0&&h<=1920&&
    (ppd===750||ppd===1500),'overview window');
  const out=new Uint8Array(w*h).fill(2),sources=[];
  for(let j=Math.floor(y/ppd);j*ppd<y+h;j++)for(let i=Math.floor(x/ppd);i*ppd<x+w;i++){
    const col=mod(i,360);
    if(j<0||j>=180||!covered(col,j))continue;
    const url=new URL('1500/'+name(col-180,89-j)+'.cew',root).href;
    const dx=(i+.5)*ppd-x-w/2,dy=(j+.5)*ppd-y-h/2;
    sources.push({url,i,j,dist:dx*dx+dy*dy});
  }
  sources.sort((a,b)=>a.dist-b.dist);
  let cursor=0,loaded=0,failure;
  async function lane(){
    while(cursor<sources.length){
      signal.throwIfAborted();
      const src=sources[cursor++];
      try{
        const pack=await overview(src.url,signal);
        signal.throwIfAborted();
        copyOverview(src,pack,box,out);
      }catch(error){
        signal.throwIfAborted();
        const old=overviewCache.get(src.url);
        if(old){overviewBytes-=old.raw.length;overviewCache.delete(src.url)}
        failure=error;continue;
      }
      loaded++;
      if(loaded<sources.length)progress?.(out);
    }
  }
  await Promise.all(Array.from({length:Math.min(3,sources.length)},lane));
  if(failure && (!progress||!loaded))throw failure;
  return loaded?out:null;
}
