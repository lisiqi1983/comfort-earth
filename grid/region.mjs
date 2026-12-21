// Read one chart neighborhood from ordinary numerical GridFurl fields.
// Import this module only when a dataset has no prebuilt city chart blocks.
import {compile,openRemote} from '../vendor/gridfurl/0.1.0/gridfurl.mjs';
import {assertGrid} from './basis.mjs';

const readers=new Map();

async function region(url,spec,block) {
  if (!readers.has(url)) {
    const task=compile().then(w=>openRemote(w,url)).catch(err=>{
      readers.delete(url);
      throw err;
    });
    readers.set(url,task);
  }
  const r=await readers.get(url);
  if (r.local) readers.delete(url);
  const [ny,nx,nt]=r.shape,[th,tw,tt]=r.tile;
  assertGrid(r.rank===3 && r.shape.every((v,i)=>v===spec.shape[i]) &&
    r.fileBytes===spec.bytes && r.maxError===spec.max_error,'point archive metadata');
  const y0=Math.floor(block/90)*16,x0=(block%90)*16;
  const y1=Math.min(y0+16,ny),x1=Math.min(x0+16,nx);
  const width=x1-x0;
  const out=new Float32Array((y1-y0)*width*nt);
  const bx=Math.ceil(nx/tw),bt=Math.ceil(nt/tt);
  for(let iy=Math.floor(y0/th);iy*th<y1;iy++) {
    for(let ix=Math.floor(x0/tw);ix*tw<x1;ix++) {
      for(let t=0;t<bt;t++) {
        const id=(iy*bx+ix)*bt+t;
        const b=r.locate(id),tile=await r.getTile(id);
        for(let y=Math.max(y0,b.y);y<Math.min(y1,b.y+b.rows);y++){
          for(let x=Math.max(x0,b.x);x<Math.min(x1,b.x+b.cols);x++) {
            const k=((y-b.y)*b.cols+x-b.x)*b.steps;
            out.set(tile.subarray(k,k+b.steps),((y-y0)*width+x-x0)*nt+b.t);
          }
        }
      }
    }
  }
  return out;
}

export async function numericSeries(manifest,kind,id,base) {
  const {gridfurl,files,data_version}=manifest;
  const series=gridfurl.series[kind];
  assertGrid(series && Number.isInteger(id) && id>=0 && id<series.count,'neighborhood');
  const frames=new Array(series.fields.length);
  let cursor=0;
  const worker=async()=>{
    while(cursor<frames.length) {
      const i=cursor++,name=series.fields[i];
      const url=new URL(files.grid_root+'/'+name+'.gfz?v='+data_version,base);
      frames[i]=await region(url.href,gridfurl.fields[name],id);
    }
  };
  await Promise.all(Array.from({length:4},worker));
  return frames;
}
