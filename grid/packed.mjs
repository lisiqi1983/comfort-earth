import {assertGrid} from './basis.mjs';

// Slot zero is the no-data value. The annual distribution defines the same
// coverage for each month and year, including valid cells outside the land mask.
export function packedField(job, rows, cols, steps, indexOnly=job.keepBlocks) {
  const build = job.buildIndex;
  const cells = build ? {index:new Uint32Array(rows*cols), count:1} : job.cells;
  const {index} = cells;
  const channels = job.channels;
  const width = channels?.length ?? steps;
  assertGrid(index.length===rows*cols && (!build || steps===48 && !channels), 'grid coverage');
  if (channels) assertGrid(width>0 && channels.every(k=>Number.isInteger(k) && k>=0 && k<steps),'packed channels');

  // Grow annual storage in strips as coverage becomes known. All subsequent
  // fields allocate exactly their final length, even when decoded in workers.
  const maxBytes = (rows*cols+1)*width*4;
  const grow = !indexOnly && build && typeof ArrayBuffer.prototype.resize==='function';
  const buffer = grow ? new ArrayBuffer(0,{maxByteLength:maxBytes})
    : new ArrayBuffer(indexOnly ? 0 : build ? maxBytes : cells.count*width*4);
  const data = new Float32Array(buffer);
  let valid=0;
  function append(input, base, h, w) {
    if (grow) {
      const bytes=(cells.count+h*w)*width*4;
      if (bytes>buffer.byteLength) buffer.resize(Math.min(maxBytes,bytes+2097152));
    }
    for (let y=0; y<h; y++) {
      const row=base+y*cols;
      for (let x=0; x<w; x++) {
        const src=(y*w+x)*steps;
        if (build) {
          if (!(input[src+steps-1]>.5)) continue;
          index[row+x]=cells.count++;
          if (indexOnly) continue;
        }
        const slot=index[row+x];
        if (!build && steps===48 && input[src+steps-1]>.5) {
          assertGrid(slot!==0,'inconsistent monthly coverage');
          valid++;
        }
        if (indexOnly || !slot) continue;
        const dst=slot*width;
        if (channels) {
          for (let k=0; k<width; k++) data[dst+k]=input[src+channels[k]];
        } else {
          for (let k=0; k<steps; k++) data[dst+k]=input[src+k];
        }
      }
    }
  }
  function finish() {
    if (!build) {
      if (steps===48) assertGrid(valid===cells.count-1,'missing monthly cells');
      return data;
    }
    assertGrid(cells.count>1,'empty annual field');
    job.cells=cells;
    if (indexOnly) return null;
    const size=cells.count*width;
    return buffer.transferToFixedLength
      ? new Float32Array(buffer.transferToFixedLength(size*4)) : data.slice(0,size);
  }
  return {append,finish};
}
