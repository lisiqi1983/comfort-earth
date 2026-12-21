// Convert WorldCover 2021 v200 Map COGs using only their native overview blocks.
// Node.js 18+. Processing is offline. Each task reads one 3-degree source file.
import fs from 'node:fs';
import path from 'node:path';
import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import https from 'node:https';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {encode,decode,check} from '../src/data/workers/shore.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const origin='https://esa-worldcover.s3.eu-central-1.amazonaws.com/';
const agent=new https.Agent({keepAlive:true,maxSockets:2});
function range(key,from,to,size){
  return new Promise((resolve,reject)=>{
    const req=https.get(origin+key,{agent,headers:{Range:'bytes='+from+'-'+(to-1)}},r=>{
      if(r.statusCode!==206 || r.headers['content-range']!=='bytes '+from+'-'+(to-1)+'/'+size){
        r.destroy();reject(Error('unexpected source response '+r.statusCode));return;
      }
      const result=Buffer.allocUnsafe(to-from);
      let p=0;
      r.on('data',b=>{p+=b.copy(result,p)});
      r.on('error',reject);
      r.on('end',()=>p===result.length?resolve(result):reject(Error('short read')));
    });
    req.on('error',reject);
    req.setTimeout(40000,()=>req.destroy(Error('timeout')));
  });
}
function adler(buf){
  let a=1,b=0;
  for(let i=0;i<buf.length;i++){a+=buf[i];b+=a}
  return ((b%65521)*65536+a%65521)>>>0;
}
const side=750;
function parse(buf,size){
  const u16=i=>buf.readUInt16LE(i),u32=i=>buf.readUInt32LE(i);
  check(u32(0)===0x002a4949,'TIFF');
  let pos=u32(4),lo=size,hi=0;
  const layers=[];
  for(let z=0;z<10 && pos;z++){
    const end=pos+2+12*u16(pos),tags={};
    for(let i=pos+2;i<end;i+=12)tags[u16(i)]=u32(i+8);
    pos=u32(end);
    const w=tags[256];
    if(![18000,9000,4500].includes(w))continue;
    check(w===tags[257]&&tags[322]===1024&&tags[323]===1024&&tags[259]===8&&tags[277]===1&&tags[317]===1,'unexpected overview');
    const nx=Math.ceil(w/1024),blocks=[];
    for(let i=0;i<nx*nx;i++){
      const off=u32(tags[324]+4*i),n=u32(tags[325]+4*i);
      check(off+n<=size&&n<2**21,'source bounds');
      if(n){lo=Math.min(lo,off);hi=Math.max(hi,off+n)}
      blocks.push({off,n});
    }
    layers.push({ppd:w/3,blocks,nx});
  }
  check(new Set(layers.map(v=>v.ppd)).size===3&&hi>lo&&hi-lo<100000000,'missing levels');
  return {layers,lo,hi};
}
function pack(ppd,readTile,stats){
  const nx=ppd/side,head=Buffer.alloc(24+nx*nx*4);
  head.write('CEW1');head.writeUInt16LE(ppd,4);head.writeUInt16LE(ppd,6);head.writeUInt16LE(side,8);head.writeUInt16LE(ppd,10);
  const parts=[head];let len=0;
  for(let i=0;i<nx*nx;i++){
    const raw=readTile(i%nx*side,Math.floor(i/nx)*side);
    const coded=encode(raw,side,side);
    const tag=coded.length===1?coded[0]+1:0;
    head.writeUInt32LE((len|(tag<<30))>>>0,20+i*4);
    stats.tiles++;
    if(tag){stats.uniform++;continue}
    check(Buffer.compare(raw,decode(coded,side,side))===0,'round trip');
    check(coded.length+4<=side*side+64 && len+coded.length+4<2**30,'block size');
    const checksum=Buffer.allocUnsafe(4);
    checksum.writeUInt32LE(adler(coded));
    parts.push(coded,checksum);
    len+=coded.length+4;
  }
  head.writeUInt32LE(len,head.length-4);head.writeUInt32LE(len,12);
  head.writeUInt32LE(adler(head.subarray(20)),16);
  return Buffer.concat(parts);
}
function label(lat,lon){
  return (lat<0?'S':'N')+String(Math.abs(lat)).padStart(2,'0')+(lon<0?'W':'E')+String(Math.abs(lon)).padStart(3,'0');
}
const lut=new Uint8Array(256); lut[0]=2;lut[80]=1;
function level(layer,read,west,south,root,stats){
  const {ppd,nx,blocks}=layer;
  let prev=new Map();
  const blank=Buffer.alloc(1048576),raw=Buffer.allocUnsafe(side*side);
  for(let dy=0;dy<3;dy++)for(let dx=0;dx<3;dx++){
    const x0=dx*ppd,y0=dy*ppd;
    const cache=new Map();
    function block(i){
      if(cache.has(i))return cache.get(i);
      const {off,n}=blocks[i];
      const v=prev.get(i)||(n?inflateSync(read(off,n),{chunkSize:1048576,maxOutputLength:1048576}):blank);
      check(v.length===1048576,'bad source tile');
      cache.set(i,v);return v;
    }
    function readTile(x,y){
      const left=x0+x,top=y0+y;
      for(let row=top;row<top+side;){
        const h=Math.min(1024-row%1024,top+side-row);
        for(let col=left;col<left+side;){
          const w=Math.min(1024-col%1024,left+side-col);
          const buf=block((row>>>10)*nx+(col>>>10));
          for(let j=0;j<h;j++){
            const src=(row%1024+j)*1024+col%1024;
            let dst=(row-top+j)*side+col-left;
            for(let i=src;i<src+w;i++)raw[dst++]=lut[buf[i]];
          }
          col+=w;
        }
        row+=h;
      }
      return raw;
    }
    const buf=pack(ppd,readTile,stats);
    const key=ppd+'/'+label(south+2-dy,west+dx)+'.cew';
    fs.writeFileSync(path.join(root,key),buf);
    stats.items.push([key,buf.length,hash(buf)]);
    prev=cache;
  }
}
async function task([key,size],root){
  const m=key.match(/^v200\/2021\/map\/ESA_WorldCover_10m_2021_v200_([NS])(\d\d)([EW])(\d\d\d)_Map\.tif$/);
  check(m&&Number.isSafeInteger(size),'bad key');
  const south=(m[1]==='S'?-1:1)*Number(m[2]),west=(m[3]==='W'?-1:1)*Number(m[4]);
  const id=label(south,west),file=path.join(root,'done',id+'.json');
  if(fs.existsSync(file)){
    const prev=JSON.parse(fs.readFileSync(file,'utf8'));
    if(prev.key===key && prev.items.length===27 && prev.items.every(([f,n,h])=>{const p=path.join(root,f);return fs.existsSync(p)&&fs.statSync(p).size===n&&hash(fs.readFileSync(p))===h}))return;
  }
  const {layers,lo,hi}=parse(await range(key,0,32768,size),size);
  const payload=await range(key,lo,hi,size);
  const s={key,bytes:payload.length+32768,tiles:0,uniform:0,items:[]};
  for(const layer of layers)level(layer,(off,n)=>payload.subarray(off-lo,off-lo+n),west,south,root,s);
  fs.writeFileSync(file+'.part',JSON.stringify(s));fs.renameSync(file+'.part',file);
}
if(!isMainThread){
  parentPort.on('message',async job=>{
    let error;
    for(let i=0;i<4;i++){
      try{await task(job,workerData);parentPort.postMessage(null);return}
      catch(e){error=e.message;await pause(1000*(i+1))}
    }
    parentPort.postMessage([job[0],error]);
  });
}else{
  const [catalog,root,threads='4',filter='']=process.argv.slice(2);
  if(!catalog||!root||Number(threads)<1||Number(threads)>64||!Number.isInteger(+threads))throw Error('node water-build.mjs cover.json output threads [substring]');
  for(const part of ['6000','3000','1500','done'])fs.mkdirSync(path.join(root,part),{recursive:true});
  const jobs=Object.entries(JSON.parse(fs.readFileSync(catalog))).filter(v=>v[0].includes(filter)).sort((a,b)=>b[1]-a[1]);
  check(jobs.length,'no files');
  const count=jobs.length,t0=Date.now();let idx=0,done=0,failed=0;
  console.log(new Date().toISOString(),count,'sources');
  for(let i=0;i<Math.min(+threads,count);i++){
    const w=new Worker(new URL(import.meta.url),{workerData:root});
    const next=()=>{if(idx<count)w.postMessage(jobs[idx++]);else w.terminate()};
    w.on('message',err=>{
      if(err){console.error(err);failed++;process.exitCode=1}
      done++;
      if(done%25===0||done===count) console.log(new Date().toISOString(),done,count,failed,Math.round((Date.now()-t0)/1000));
      next();
    });
    next()
  }
}
