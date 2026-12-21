import {basis,blockShape} from './basis.mjs';
import {expandBlock,projector,reduceBlock} from './read.mjs';

// Each temperature field stays in blocks of GridFurl coefficients. Every pass
// reconstructs one 16x16 tile into the same scratch space. No global float CDF.
export class TiledCdf {
  constructor(field,kernel,cities,urbanSlots=null) {
    const {data,cols,rows,steps,unit,cells}=field;
    this.words=data;
    this.cells=cells;
    this.layout=[rows,cols,steps];
    this.unit=unit;
    this.kernel=kernel;
    this.nx=Math.ceil(cols/16);
    const n=this.nx*Math.ceil(rows/16);
    this.start=new Uint32Array(n+1);
    this.raw=new Uint32Array(n+1);
    this.start[0]=n+1;
    for (let b=0;b<n;b++) {
      this.start[b+1]=this.start[b]+(data[b+1]&65535);
      this.raw[b+1]=this.raw[b]+(data[b+1]>>>16);
    }
    this.tmp=new Float32Array(256*steps);
    this.bits=new Uint32Array(this.tmp.buffer);
    this.unpack=kernel ? projector({kernel}) : null;
    this.last=-1;
    this.scores=null;
    this.key=null;
    // Population weighting and elevation corrections need the original
    // distributions of just the distinct urban cells, even during a drag.
    if (urbanSlots) this.urban=urbanSlots;
    else {
      const ids=new Set();
      for (const city of cities) for (const [y,x] of city.zones) ids.add(y*cols+x);
      const sorted=Array.from(ids).sort((a,b)=>this.tileId(a)-this.tileId(b));
      this.urban=new Map(sorted.map((i,j)=>[i,j]));
    }
    this.profiles=new Float32Array(this.urban.size*steps);
    for (const [i,j] of this.urban) this.profiles.set(this.localProfile(i),j*steps);
  }

  tileId(i) {
    const cols=this.layout[1];
    return Math.floor(i/(cols*16))*this.nx+((i%cols)>>4);
  }

  read(b,project=this.unpack) {
    const start=this.start[b], end=this.start[b+1];
    if (start===end) return this.tmp.fill(0);
    const [h,w,steps]=blockShape(this.layout,b);
    const plan=basis(h,w,steps), words=this.words;
    const base=this.start[this.start.length-1];
    const lo=base+this.raw[b], hi=base+this.raw[b+1];
    if (project) return project(plan,this.unit,words.subarray(start,end),words.subarray(lo,hi));
    return expandBlock(plan,this.unit,words,start,end,lo,hi,this.tmp,this.bits);
  }

  profile(i) {
    const j=this.urban.get(i);
    if (j!=null) return this.profiles.subarray(j*48,j*48+48);
    return this.localProfile(i);
  }

  localProfile(i) {
    const b=this.tileId(i), cols=this.layout[1];
    if (this.last!==b) {
      this.block=this.read(b);
      this.last=b;
    }
    const start=(((Math.floor(i/cols)&15)*16)+(i%cols&15))*48;
    return this.block.subarray(start,start+48);
  }

  // Assemble the display-only byte texture directly from tiles. Ranking
  // never reads this quantized copy.
  gpuBytes() {
    const out=new Uint8Array(this.cells.count*48);
    this.last=-1;
    for (let b=0; b<this.start.length-1; b++) {
      if (this.start[b]===this.start[b+1]) continue;
      const v=this.read(b);
      const [h,w]=blockShape(this.layout,b);
      const base=(Math.floor(b/this.nx)*this.layout[1]+b%this.nx)*16;
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const slot=this.cells.index[base+y*this.layout[1]+x];
        if (!slot) continue;
        const off=(y*w+x)*48;
        for (let k=0;k<48;k++) {
          const z=v[off+k];
          out[slot*48+k]=z<=0 ? 0 : z>=1 ? 255 : (z*255+.5)|0;
        }
      }
    }
    return out;
  }

  async score(penalty,progress,current) {
    const key=penalty.join(',');
    if (this.key===key) { progress(1); return true; }
    const project=this.kernel ? projector({kernel:this.kernel,penalty}) : null;
    const scratch=new Float64Array(256), result=new Float64Array(this.cells.count);
    const n=this.start.length-1;
    let tick=performance.now();
    this.last=-1;
    for (let b=0; b<n; b++) {
      if (this.start[b]===this.start[b+1]) continue;
      const v=this.read(b,project);
      const [h,w]=blockShape(this.layout,b);
      if (!project) {
        scratch.fill(0);
        reduceBlock(scratch,v,0,h,w,w,48,{penalty});
        this.last=-1;
      }
      const values=project ? v : scratch;
      const base=(Math.floor(b/this.nx)*this.layout[1]+b%this.nx)*16;
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const slot=this.cells.index[base+y*this.layout[1]+x];
        if (slot) result[slot]=values[y*w+x];
      }
      if ((b&7)===0 && performance.now()-tick>=12) {
        progress((b+1)/n);
        await new Promise(resolve=>setTimeout(resolve,0));
        if (!current()) return false;
        tick=performance.now();
      }
    }
    this.key=key;
    this.scores=result;
    progress(1);
    return true;
  }
}
