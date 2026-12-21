// Read just the needed blocks of ESA WorldCover v200 GeoTIFFs, in a worker.
// Pixels are aligned on the global plate carrée grid. X wraps at the dateline.
const headers = new Map(), blocks = new Map(), absent = new Set();
let bytes = 0;
const cacheLimit = 12 * 1024 * 1024;
async function range(path, offset, length, signal) {
  if (absent.has(path)) return null;
  const end = offset + length - 1;
  const timeout=AbortSignal.timeout?.(30000);
  const r = await fetch(path, {headers:{Range:'bytes='+offset+'-'+end},
    signal:timeout && AbortSignal.any ? AbortSignal.any([signal,timeout]) : signal});
  if (r.status === 404 || r.status === 403) {
    absent.add(path);
    return null;
  }
  if (r.status !== 206 || !r.headers.get('Content-Range')?.startsWith('bytes '+offset+'-'+end+'/')) {
    await r.body?.cancel();
    throw Error('Invalid COG range');
  }
  const a = await r.arrayBuffer();
  if (a.byteLength !== length) throw Error('Incomplete COG range');
  return a;
}

async function directory(path, size, rgb, signal) {
  const key = path+'#'+size;
  if (headers.has(key)) return headers.get(key);
  const buf = await range(path,0,32768,signal);
  if (!buf) return null;
  const v = new DataView(buf), u16 = p=>v.getUint16(p,true), u32 = p=>v.getUint32(p,true);
  if (u32(0)!==0x002a4949) throw Error('Unsupported TIFF');
  for (let p=u32(4), i=0; p && i<8; i++) {
    const count=u16(p), tags={};
    for (let t=p+2;t<p+2+12*count;t+=12) tags[u16(t)]=u32(t+8);
    if (tags[256]===size && tags[257]===size && tags[322]===1024 && tags[323]===1024 &&
        tags[259]===8 && tags[317]===(rgb?2:1) && tags[277]===(rgb?4:1)) {
      const n=Math.ceil(size/1024), table=[];
      for (let j=0;j<n*n;j++) {
        // A single TIFF LONG is stored inline, not via a table offset.
        const start=n===1?tags[324]:u32(tags[324]+4*j), len=n===1?tags[325]:u32(tags[325]+4*j);
        if (len>9*1024*1024) throw Error('Unexpected COG block');
        table.push([start,len]);
      }
      if (headers.size>=48) headers.delete(headers.keys().next().value);
      headers.set(key,table);
      return table;
    }
    p=u32(p+2+12*count);
  }
  throw Error('Unexpected WorldCover layout');
}

async function decode(path, entry, rgb, signal, row) {
  const [offset,length]=entry, key=path+'#'+offset;
  let out=blocks.get(key);
  if (out) {blocks.delete(key);blocks.set(key,out);return out;}
  if (!length) return null;
  const buf=row ? row.bytes.slice(offset-row.from,offset-row.from+length)
                : await range(path,offset,length,signal);
  if (!buf) return null;
  const data=await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  if (data.byteLength!==1024*1024*(rgb?8:1)) throw Error('Unexpected WorldCover sample count');
  if (!rgb) out=new Uint8Array(data);
  else {
    // Reverse the horizontal TIFF predictor independently on each scanline.
    const src=new Uint16Array(data);
    out=new Uint8ClampedArray(1024*1024*3);
    for(let i=0,j=0;i<src.length;i+=4) {
      if (i%4096) {src[i]+=src[i-4];src[i+1]+=src[i-3];src[i+2]+=src[i-2];}
      for(let c=0;c<3;c++) out[j++]=src[i+c]*(255/4000);
    }
  }
  while(bytes+out.length>cacheLimit && blocks.size) {
    const oldest=blocks.keys().next().value;
    bytes-=blocks.get(oldest).length;
    blocks.delete(oldest);
  }
  blocks.set(key,out); bytes+=out.length;
  return out;
}

const mod=(x,n)=>(x%n+n)%n;
function objects(box,rgb) {
  const {x,y,w,h,ppd}=box, span=rgb?1:3, size=span*ppd;
  const list=[];
  for(let j=Math.floor(y/size);j*size<y+h;j++) {
    for(let i=Math.floor(x/size);i*size<x+w;i++) {
      const west=mod(i*span,360)-180,south=90-(j+1)*span;
      const name=(south<0?'S':'N')+String(Math.abs(south)).padStart(2,'0')+
                 (west<0?'W':'E')+String(Math.abs(west)).padStart(3,'0');
      const path='/data/earth/'+(rgb?'visual':'cover')+'/'+name+'.tif';
      const l=i*size,t=j*size;
      const ids=[];
      for(let b=Math.max(0,Math.floor((y-t)/1024));b*1024<Math.min(size,y+h-t);b++) {
        for(let a=Math.max(0,Math.floor((x-l)/1024));a*1024<Math.min(size,x+w-l);a++) {
          const ox=l+a*1024, oy=t+b*1024;
          ids.push({id:b*Math.ceil(size/1024)+a, ox,oy, left:Math.max(ox,x), top:Math.max(oy,y),
            right:Math.min(l+size,ox+1024,x+w), bottom:Math.min(t+size,oy+1024,y+h)});
        }
      }
      list.push({path,ids,size});
    }
  }
  return list;
}

export async function windowData(box, rgb, signal) {
  const {x,y,w,h}=box, channels=rgb?3:1;
  const out=new Uint8Array(w*h*channels);
  const tasks=[];
  const sources=objects(box,rgb);
  let used=0;
  await Promise.all(sources.map(async ({path,ids,size})=>{
    const table=await directory(path,size,rgb,signal);
    if(table) for(const tile of ids) tasks.push({...tile,path,entry:table[tile.id]});
  }));
  if (!tasks.length) return null;
  // Adjacent TIFF blocks in one scanline are usually only 8 bytes apart.
  // Fetch them together, excluding cache hits and large RGB blocks.
  const runs=[];
  for(const t of tasks) {
    const [start,length]=t.entry;
    const hit=blocks.has(t.path+'#'+start);
    const prev=runs[runs.length-1];
    if(!rgb && !hit && length && prev?.merge && t.path===prev.path &&
       start>=prev.end && start-prev.end<=16 && start+length-prev.from<=1048576) {
      prev.tiles.push(t);prev.end=start+length;
    } else runs.push({path:t.path,from:start,end:start+length,tiles:[t],merge:!hit&&!!length});
  }
  async function lane() {
    while(runs.length) {
      signal.throwIfAborted();
      const run=runs.pop();
      let row=null;
      if(run.tiles.length>1) {
        const buffer=await range(run.path,run.from,run.end-run.from,signal);
        if(!buffer)continue;
        row={from:run.from,bytes:buffer};
      }
      for(const t of run.tiles) {
        const a=await decode(t.path,t.entry,rgb,signal,row);
        if(!a) continue;
        used++;
        for(let row=t.top;row<t.bottom;row++){
          const start=((row-t.oy)*1024+t.left-t.ox)*channels;
          out.set(a.subarray(start,start+(t.right-t.left)*channels),((row-y)*w+t.left-x)*channels);
        }
      }
    }
  }
  await Promise.all(Array.from({length:rgb?1:4},lane));
  return used ? out : null;
}
export function blockCount(box) {
  return objects(box,true).reduce((n,t)=>n+t.ids.length,0);
}
