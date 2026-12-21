// Offline format, coverage, window and Range tests. No data installation required.
import assert from 'node:assert/strict';
import {encode,decode} from '../src/data/workers/shore.mjs';
import {rect,distance} from '../src/data/workers/shoreline.mjs';
import {covered} from '../src/data/workers/coverage.mjs';
import {readWater} from '../src/data/workers/water_ranges.mjs';

let seed=49;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>16}
for(const [w,h] of [[1,1],[7,31],[16,17],[97,73],[750,750]]){
  for(const build of [()=>0,()=>1,()=>2,()=>rand()%3,i=>+(i%w<Math.floor(w/2))]){
    const raw=Uint8Array.from({length:w*h},(_,i)=>build(i));
    const code=encode(raw,w,h);
    assert.deepEqual(decode(code,w,h),raw);
    if(code.length>1)assert.throws(()=>decode(code.subarray(0,-1),w,h));
  }
}
assert.throws(()=>encode(Uint8Array.of(3),1,1));
assert.throws(()=>decode(Uint8Array.of(3),1,1));
assert.throws(()=>decode(Uint8Array.of(1),750,1500));

const w=128,h=120;
const strip=Uint8Array.from({length:w*h},(_,i)=>i%w<w/2?1:2);
const field=distance(strip,w,h,40);
for(let i=0;i<field.length;i++)assert.equal(field[i],strip[i]===1?254:0);
const shore=distance(strip.map(x=>x===2?0:x),w,h,31);
assert.ok(shore[30*w+63]>128 && shore[30*w+64]<128);
for(const limit of [1023,1024,1536,2400]){
  for(const [x,y] of [[.1,.5],[1.8,.7],[.1,.12],[.28,.16],[.1,1.8]]){
    const box=rect(179.999,30.5,x,y,limit);
    assert.ok(box.w<=limit&&box.h<=limit&&Number.isInteger(box.x)&&Number.isInteger(box.y));
  }
}
assert.equal(rect(114,30,.373,.185,2400).ppd,6000);
assert.equal(rect(114,30,.18,.22,1024).ppd,3000);
let regions=0;
for(let y=0;y<180;y++)for(let x=0;x<360;x++)regions+=+covered(x,y);
assert.equal(regions,23859);

// One synthetic 1-degree file. Four blocks, three of which are uniform.
function adler(b){
  let a=1,c=0;
  for(const x of b){a=(a+x)%65521;c=(c+a)%65521}
  return (c*65536+a)>>>0;
}
function fixture(){
  const code=encode(Uint8Array.from({length:750*750},(_,i)=>+(i%750>100)),750,750);
  const n=code.length+4;
  const b=Buffer.alloc(40+n);
  b.write('CEW1');
  [1500,1500,750,1500].forEach((x,i)=>b.writeUInt16LE(x,4+i*2));
  b.writeUInt32LE(n,12);
  [0,n+2**30,n+2*2**30,n+3*2**30,n].forEach((x,i)=>b.writeUInt32LE(x,20+4*i));
  b.writeUInt32LE(adler(b.subarray(20,40)),16);
  b.set(code,40);
  b.writeUInt32LE(adler(code),40+code.length);
  return b;
}
const b=fixture(),paths=[];
const orig=globalThis.fetch;
let mode='ok';
globalThis.fetch=async (url,{headers,signal})=>{
  signal.throwIfAborted();
  const [a,z]=headers.Range.slice(6).split('-').map(Number);
  paths.push([url,a,z]);
  if(mode==='bad')return new Response('bad',{status:200});
  const chunk=Uint8Array.from(b.subarray(a,z+1));
  if(a && mode==='corrupt')chunk[0]^=1;
  return new Response(chunk,{status:206,headers:{'Content-Range':'bytes '+a+'-'+z+'/'+b.length}});
};
try{
  const box={x:294*1500+95,y:59*1500+100,w:10,h:10,ppd:1500};
  const samples=await readWater(box);
  assert.deepEqual([...samples.slice(0,10)],[0,0,0,0,0,0,1,1,1,1]);
  assert.equal(paths.length,2);
  assert.deepEqual(await readWater(box),samples);
  assert.equal(paths.length,2);
  const across={...box,x:360*1500-5,y:22*1500+20};
  await readWater(across);
  assert.ok(paths.some(([url])=>url.endsWith('/N67E179.cew')));
  assert.ok(paths.some(([url])=>url.endsWith('/N67W180.cew')));
  const before=paths.length;
  assert.equal(await readWater({...box,x:145*1500,y:58*1500}),null);
  assert.equal(paths.length,before);
  mode='bad';
  const adjacent={...box,x:box.x+1500};
  await assert.rejects(readWater(adjacent),/Invalid water range/);
  mode='corrupt';
  await assert.rejects(readWater(adjacent),/checksum/);
  mode='ok';
  assert.deepEqual(await readWater(adjacent),samples);
  const parent=new AbortController();
  parent.abort();
  await assert.rejects(readWater(box,parent.signal),{name:'AbortError'});
  let aborted=false;
  globalThis.fetch=async (url,{signal})=>{
    if(url.endsWith('E116.cew'))return new Response('down',{status:500});
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason)}));
  };
  await assert.rejects(readWater({...box,x:297*1500-2}),/Invalid water range/);
  assert.ok(aborted);
}finally{globalThis.fetch=orig}
console.log('Water codec, masks, viewport, date line, cache, byte ranges and cancellation passed.');

// Preview and detail can share a single compressed overview. Hold one
// neighbour and check that the centre is visible before the slow file arrives.
const {readOverview}=await import('../src/data/workers/water_ranges.mjs');
const boundary={x:295*1500-10,y:59*1500+100,w:16,h:10,ppd:1500};
const lowPaths=[];
const stop=new AbortController();
let releaseEast;
const east=new Promise(resolve=>releaseEast=resolve);
globalThis.fetch=async(url,{signal})=>{
  lowPaths.push(url);
  if(url.endsWith('E115.cew'))await east;
  signal.throwIfAborted();
  return new Response(b);
};
try{
  let frame;
  const first=readOverview(boundary,stop.signal,data=>{frame=data.slice()});
  const second=readOverview(boundary,new AbortController().signal);
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(lowPaths.length,2);
  assert.deepEqual([...frame.slice(0,16)],[0,0,0,0,0,0,0,0,0,0,2,2,2,2,2,2]);
  stop.abort();
  releaseEast();
  await assert.rejects(first,{name:'AbortError'});
  assert.ok((await second).every(v=>v===0));
  const half=await readOverview({x:295*750-5,y:59*750+50,w:8,h:5,ppd:750},new AbortController().signal);
  assert.equal(lowPaths.length,2);
  assert.ok(half.every(v=>v===0));
  globalThis.fetch=async()=>new Response('down',{status:503});
  const missing={...boundary,x:boundary.x+1500};
  const partial=await readOverview(missing,new AbortController().signal,()=>{});
  assert.deepEqual([...partial.slice(0,16)],[0,0,0,0,0,0,0,0,0,0,2,2,2,2,2,2]);
  await assert.rejects(readOverview(missing,new AbortController().signal),/Invalid water overview/);
}finally{globalThis.fetch=orig}
console.log('Shared overview, partial coverage, cached zoom, abort isolation and missing neighbours passed.');
