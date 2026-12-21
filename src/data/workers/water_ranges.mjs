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
function adler(bytes){
  let a=1,b=0;
  for(let i=0;i<bytes.length;i++){a+=bytes[i];b+=a}
  return ((b%65521)*65536+a%65521)>>>0;
}
async function load(url,start,end,signal,total){
  signal?.throwIfAborted();
  const range='bytes='+start+'-'+(end-1);
  const r=await fetch(url,{headers:{Range:range},signal});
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
      for(const tile of job.tiles){
        const {v,key}=tile;
        const data=unpack(v,bytes.subarray(v.start-job.start,v.end-job.start));
        copy(tile,data);save(key,data)
      }
    }catch(error){
      if(!signal.aborted)headers.delete(job.url);
      throw error;
    }
  });
  return out;
}
