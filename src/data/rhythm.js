import {decodePointSeries} from './shard_cache.js';
// Same 16x16 blocks, same decoder and numbers as the full maps. A selected
// city's annual chart never needs to materialize twelve global float arrays.
const cache = new Map(), loading = new Map(), needed = new Set();
const byteLimit=16*1024*1024;
let cacheBytes=0;
function readRecent(key) {
  const hit=cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  cache.set(key,hit);
  return hit.frames;
}
const tileOf = i => Math.floor(i/1440/16)*90 + Math.floor((i%1440)/16);
export function pointSeries(i, outdoor) {
  const id = tileOf(i);
  const cdf = readRecent('t/'+id);
  const out = outdoor && readRecent('o/'+id);
  if (!cdf) needed.add('t/'+id);
  if (outdoor && !out) needed.add('o/'+id);
  if (!cdf || (outdoor && !out)) return null;
  return { cdf, out, index: (Math.floor(i/1440)%16)*16 + i%16 };
}
async function load(key) {
  const [kind,id]=key.split('/');
  const frames=await decodePointSeries(kind,Number(id));
  const bytes=frames.reduce((sum,frame)=>sum+frame.byteLength,0);
  while (cacheBytes+bytes>byteLimit && cache.size) {
    const oldest=cache.keys().next().value;
    cacheBytes-=cache.get(oldest).bytes;
    cache.delete(oldest);
  }
  cache.set(key,{bytes,frames});
  cacheBytes+=bytes;
}
export async function fetchPointSeries() {
  const keys = Array.from(needed);
  needed.clear();
  await Promise.all(keys.map(key=>{
    if (!loading.has(key)) loading.set(key,load(key).finally(()=>loading.delete(key)));
    return loading.get(key);
  }));
  return keys.length;
}
