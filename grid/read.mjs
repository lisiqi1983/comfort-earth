// Both sites use the published, unmodified GridFurl ES module and Wasm core.
// Values from data/gridfurl/values are physical samples. The much smaller web
// arrays use the sparse basis described in GRIDFURL.md. They expand in workers.
import {compile,open} from '../vendor/gridfurl/0.1.0/gridfurl.mjs';
import {assertGrid,basis,blockShape,predict} from './basis.mjs';

import {packedField} from './packed.mjs';

export {compile};

// A quarter needs only a few channels per cell. Keep the thermal score in
// binary64 until rain has been deducted; outdoor channels are already float32.
function projectionBuffer(job, rows, cols, steps) {
  if (job.penalty) {
    assertGrid(job.penalty.length===steps,'thermal dimensions');
    return new Float64Array(rows*cols);
  }
  assertGrid(job.channels?.length && job.channels.every(k=>Number.isInteger(k) && k>=0 && k<steps),'outdoor channels');
  return new Float32Array(rows*cols*job.channels.length);
}

export function reduceBlock(data, tmp, offset, rows, cols, stride, steps, {penalty,channels}) {
  for (let y=0; y<rows; y++,offset+=stride) {
    for (let x=0; x<cols; x++) {
      const cell=offset+x;
      const start=(y*cols+x)*steps;
      if (!penalty) {
        const dest=cell*channels.length;
        for (let k=0; k<channels.length; k++) data[dest+k]=tmp[start+channels[k]];
        continue;
      }
      let prev=0, sum=0;
      for (let k=0; k<steps; k++) {
        const v=tmp[start+k];
        if (v>prev) {
          if (penalty[k]>0) sum+=(v-prev)*penalty[k];
          prev=v;
        }
      }
      if (prev>.5) data[cell]=Math.max(0,100*(1-(sum/prev)/3));
    }
  }
}

// A fixed workspace shared across the blocks of one field. GridFurl still
// decodes the archive; this only accelerates the predictor and scoring loop.
export function projector({kernel,penalty}) {
  const k=new WebAssembly.Instance(kernel).exports;
  const memory=k.memory.buffer, words=new Uint32Array(memory);
  const scores=new Float64Array(memory,k.scores.value,256);
  const block=new Float32Array(memory,k.v.value,256*48);
  const copy=(name,arr)=>new arr.constructor(memory,k[name].value,arr.length).set(arr);
  if (penalty) {
    // quarter.c reserves exactly 48 floats for the penalty vector.
    assertGrid(penalty instanceof Float32Array && penalty.length===48,'invalid penalty vector');
    copy('penalty',penalty);
  }
  let previous=null;
  return (plan,unit,codes,raw)=>{
    if (previous!==plan) {
      for (const name of ['order','a','b','c','d','weight']) copy(name,plan[name]);
      previous=plan;
    }
    assertGrid(codes.length<=plan.order.length,'projection input size');
    words.set(codes,k.events.value/4);
    words.set(raw,k.literals.value/4);
    assertGrid(k.project(plan.order.length,plan.anchors,codes.length,raw.length,unit,penalty?1:0),'projection samples');
    return penalty ? scores : block;
  };
}

export function expandBlock(plan,unit,words,pos,end,literal,lastLiteral,tmp,bits) {
  const {order}=plan;
  let next=words[pos]>>>16;
  for (let i=0; i<order.length; i++) {
    const k=order[i], v=predict(plan,tmp,i);
    if (i!==next) tmp[k]=v;
    else {
      const code=(words[pos++]<<16)>>16;
      if (code===-32768) bits[k]=words[literal++];
      else tmp[k]=Math.fround(v+Math.fround((code>0?code:code-1)*unit));
      next=pos<end ? i+1+(words[pos]>>>16) : order.length;
    }
  }
  assertGrid(pos===end && literal===lastLiteral,'invalid sparse block');
  return tmp;
}

function unpack(words,planes,id,job) {
  assertGrid(words[0]===id,'incorrect field or point block');
  let blocks=0;
  for(const {layout:[h,w]} of planes) blocks+=Math.ceil(h/16)*Math.ceil(w/16);
  assertGrid(blocks<words.length,'missing counts');
  let events=0, literals=0;
  for(let i=1;i<=blocks;i++){
    const count=words[i]&65535, raw=words[i]>>>16;
    assertGrid(count<=16384 && raw<=count,'invalid column size');
    events+=count;
    literals+=raw;
  }
  let pos=1+blocks, literal=pos+events, nextBlock=1;
  const used=literal+literals;
  assertGrid(used<=words.length && words.length-used<256,'table length');
  for(let i=used;i<words.length;i++) assertGrid(words[i]===0,'nonzero padding');
  if (job) assertGrid(planes.length===1,'monthly projection');
  const stepsPerCell=planes[0].layout[2];
  const project=job?.kernel && stepsPerCell<=48 && (!job.penalty || stepsPerCell===48)
    ? projector(job) : null;
  const tmp=new Float32Array(16384), bits=new Uint32Array(tmp.buffer), arrays=[];
  for (const {layout,unit} of planes) {
    const [rows,cols,steps]=layout, nx=Math.ceil(cols/16);
    const packed=job?.buildIndex || job?.cells ? packedField(job,rows,cols,steps) : null;
    const data=packed ? null : job ? projectionBuffer(job,rows,cols,steps) : new Float32Array(rows*cols*steps);
    for(let bid=0;bid<Math.ceil(rows/16)*nx;bid++){
      const desc=words[nextBlock++], count=desc&65535;
      if(count===0) continue;
      const [sy,sx]=blockShape(layout,bid), plan=basis(sy,sx,steps);
      const end=pos+count, lastLiteral=literal+(desc>>>16);
      const base=Math.floor(bid/nx)*16*cols+(bid%nx)*16;
      if (project) {
        const scores=project(plan,unit,words.subarray(pos,end),words.subarray(literal,lastLiteral));
        if (packed) packed.append(scores,base,sy,sx);
        else if (job.penalty) {
          for (let y=0; y<sy; y++) data.set(scores.subarray(y*sx,(y+1)*sx),base+y*cols);
        } else reduceBlock(data,scores,base,sy,sx,cols,steps,job);
        pos=end;
        literal=lastLiteral;
        continue;
      }
      expandBlock(plan,unit,words,pos,end,literal,lastLiteral,tmp,bits);
      pos=end;
      literal=lastLiteral;
      if (packed) {
        packed.append(tmp,base,sy,sx);
        continue;
      }
      if (job) {
        reduceBlock(data,tmp,base,sy,sx,cols,steps,job);
        continue;
      }
      let offset=base*steps;
      for(let r=0;r<sy;r++,offset+=cols*steps) {
        data.set(tmp.subarray(r*sx*steps,(r+1)*sx*steps),offset);
      }
    }
    arrays.push(packed ? packed.finish() : data);
  }
  assertGrid(literal===used && pos===1+blocks+events,'coefficient count');
  return arrays;
}

export function decodeField(module,buffer,spec,job=null) {
  const start=performance.now();
  if(spec.encoding==='physical'){
    const a=open(module,buffer);
    const [rows,cols,steps=1]=spec.shape;
    const cells=rows*cols*steps;
    assertGrid(a.rank===spec.shape.length && a.shape.slice(-a.rank).every((v,i)=>v===spec.shape[i]) &&
      a.maxError===spec.max_error && a.fileBytes===spec.bytes && cells<=721*1440*48, 'numeric field');
    let data=a.decode(cells*4);
    if (job?.buildIndex || job?.cells) {
      const packed=packedField(job,rows,cols,steps,false);
      packed.append(data,0,rows,cols);
      data=packed.finish();
    } else if (job) {
      const reduced=projectionBuffer(job,rows,cols,steps);
      reduceBlock(reduced,data,0,rows,cols,cols,steps,job);
      data=reduced;
    }
    return {result:{data,rows,cols,steps:job?.penalty ? 1 : job?.channels?.length ?? steps,cells:job?.buildIndex ? job.cells : undefined,rawBytes:cells*4,compressedBytes:a.fileBytes,
      decodeMs:performance.now()-start,codec:'GridFurl',eb:a.maxError}};
  }
  const {id,planes}=spec;
  assertGrid(Number.isInteger(id) && id>0 && planes?.length>=1 && planes.length<=24,'field definition');
  let cells=0;
  for(const {layout,unit} of planes) {
    const [y,x,t]=layout;
    assertGrid(layout.length===3 && layout.every(n=>Number.isInteger(n) && n>0) &&
      y<=721 && x<=1440 && [8,16,24,48,64].includes(t) && unit>0 && Number.isFinite(unit),'grid geometry');
    cells+=y*x*t;
  }
  assertGrid(cells<=721*1440*48 && (!spec.bytes || buffer.byteLength===spec.bytes),'unexpected grid length');
  const grid=open(module,buffer);
  assertGrid(grid.maxError===0 && grid.rank===2 && grid.shape[2]===256, 'expected a lossless coefficient matrix');
  const coeff=grid.decode(Math.min(128*1024*1024,4*(3*cells+256)));
  const words=new Uint32Array(coeff.buffer,coeff.byteOffset,coeff.length);
  const arrays=unpack(words,planes,id,job);
  if (job?.keepBlocks) {
    const [rows,cols,steps]=spec.shape;
    assertGrid((job.buildIndex || job.cells) && steps===48 && planes.length===1, 'climate blocks');
    const data=words.byteOffset===0 && words.byteLength===words.buffer.byteLength ? words : words.slice();
    return {result:{rows,cols,steps,data,cells:job.buildIndex ? job.cells : undefined,unit:planes[0].unit,blocks:true,
      rawBytes:cells*4,compressedBytes:buffer.byteLength,decodeMs:performance.now()-start,codec:'GridFurl',eb:0}};
  }
  if(planes.length>1) return {frames:arrays};
  const [rows,cols,steps=1]=spec.shape;
  assertGrid(rows*cols*steps===cells,'logical size');
  return {result:{rows,cols,steps:job?.penalty ? 1 : job?.channels?.length ?? steps,cells:job?.buildIndex ? job.cells : undefined,data:arrays[0],compressedBytes:buffer.byteLength,
    rawBytes:cells*4,decodeMs:performance.now()-start,codec:'GridFurl',eb:0}};
}
