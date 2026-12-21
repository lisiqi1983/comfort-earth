// A bounded GridFurl v1 writer for 2D Float32 snapshots. No external codec.
// https://github.com/lisiqi1983/GridFurl/blob/v0.1.0/docs/format.md
// Tags 0/1/3 (raw, constant, exact word planes). A single shared model,
// two passes over the field, and bounded per-tile working space.
const crcTable=Uint32Array.from({length:256},(_,x)=>{
  for(let i=0;i<8;i++) x=(x>>>1)^((x&1)?0x82f63b78:0);
  return x;
});
function crc(buffer) {
  let c=-1;
  for(let i=0;i<buffer.length;i++) c=(c>>>8)^crcTable[(c^buffer[i])&255];
  return ~c;
}
function variable(dst,n) {
  while(n>=128) {dst.push(128|(n&127));n>>>=7}
  dst.push(n);
}
const symbols=378, states=2048;
function fit(hist) {
  const model=[],offset=new Int16Array(hist.length),shift=new Uint8Array(hist.length);
  for(let ctx=0;ctx<4;ctx++) {
    const begin=ctx*symbols,end=begin+symbols;
    let total=0,distinct=0;
    for(let k=begin;k<end;k++) if(hist[k]) {total+=hist[k];distinct++}
    if(!total) { variable(model,0);variable(model,states);continue; }
    const budget=states-distinct;
    let count=0,first=0,previous=begin;
    for(let k=begin;k<end;k++) {
      if(!hist[k]) continue;
      count+=hist[k];
      const next=states-(--distinct)-Math.round((total-count)*budget/total);
      // Leave one slot for each remaining symbol, including rare events.
      const limit=Math.max(first+1,next);
      const freq=limit-first;
      variable(model,k-previous);
      variable(model,freq);
      previous=k+1;
      offset[k]=first-freq;
      shift[k]=11-(31-Math.clz32(freq));
      hist[k]=freq<<shift[k];
      first=limit;
    }
    if(first!==states) throw Error('Invalid GridFurl model');
  }
  return {model,offset,shift,cut:hist};
}

function scratch(cap) {
  const words=new Uint32Array(cap),event=new Uint16Array(2*cap);
  const extras=new Uint32Array(2*cap),width=new Uint8Array(2*cap);
  const buf=new Uint8Array(12*cap+32);
  let n,split,events,lag;
  function read(source,stride,y,x,h,w) {
    n=h*w;
    for(let j=0;j<h;j++) {
      const i=(y+j)*stride+x;
      words.set(source.subarray(i,i+w),j*w);
    }
    for(let i=1;i<n;i++) if(words[i]!==words[0]) return false;
    return true;
  }
  function collect(hist,q) {
    lag=q;
    events=0;
    for(let bit=0;bit<=16;bit+=16) {
      let ctx=0,prev=0,gap=0;
      for(let i=0;i<n;i++) {
        const value=words[i]>>>bit;
        const d=((value-(i>=lag?words[i-lag]>>>bit:0))<<16)>>16;
        if(!d) {gap++;continue}
        const sign=d<0?1:0;
        const z=2*(Math.abs(d)-1)+(prev^sign);
        const a=gap<4?0:31-Math.clz32(gap), b=z<8?0:31-Math.clz32(z);
        const code=ctx*symbols+21*(a?a+2:gap)+(b?b+5:z);
        if(hist) hist[code]++;
        else {
          event[events]=code;
          width[events]=a+b;
          extras[events]=((gap&((1<<a)-1))|((z&((1<<b)-1))<<a))>>>0;
        }
        events++;
        ctx=z>=6?3:z>=2?2:gap+z>=2?1:0;
        prev=sign;
        gap=0;
      }
      if(!bit) split=events;
    }
  }
  function encode(dst,at,constant,model) {
    const dv=new DataView(dst.buffer,dst.byteOffset,dst.byteLength);
    if(constant) {
      if(!words[0]) return 0;
      dst[at]=1;
      dv.setUint32(at+1,words[0],true);
      return 5;
    }
    if(model) {
      const prefix=[3],state=[0,0];
      for(const count of [split,events-split]) {
        const key=count===n?0:count+1;
        prefix.push(key<4?192:224,((key&3)<<6)|(count?(lag===1?16:32):0));
        if(key>=4) variable(prefix,(key>>>2)-1);
      }
      // Prepend bypass and state bits in reverse event order. Lane numbering
      // restarts on each word plane. Both states end at zero.
      let pos=buf.length,pending=0,bits=0;
      function push(v,k) {
        // Never exceed 22 pending bits in the JS bitwise accumulator.
        if(k>15) {push(v>>>15,k-15);k=15}
        bits=(bits<<k)|(v&((1<<k)-1));
        pending+=k;
        while(pending>=8) {pending-=8;buf[--pos]=bits>>>pending}
      }
      for(let i=events-1;i>=0;i--) {
        const lane=(i<split?i:i-split)&1;
        const x=state[lane]+states, sym=event[i];
        const k=model.shift[sym]-(x<model.cut[sym]?1:0);
        state[lane]=((model.offset[sym]+(x>>>k))*1283)&2047;
        push(extras[i],width[i]);
        push(x,k);
      }
      const pad=(8-pending)&7;
      if(pending)buf[--pos]=bits<<pad;
      const length=prefix.length+4+buf.length-pos;
      if(length<1+4*n) {
        dst.set(prefix,at);
        const start=at+prefix.length;
        dv.setUint16(start,state[0]|(pad<<11),true);
        dv.setUint16(start+2,state[1],true);
        dst.set(buf.subarray(pos),start+4);
        return length;
      }
    }
    dst[at]=0;
    for(let i=0;i<n;i++) dv.setUint32(at+1+4*i,words[i],true);
    return 1+4*n;
  }
  return {read,collect,encode};
}

export function encodeMatrix(array,rows,cols,byColumn=false) {
  if(!(array instanceof Float32Array) || !Number.isSafeInteger(rows) || !Number.isSafeInteger(cols) ||
    rows<1 || cols<1 || array.length!==rows*cols || array.length>2**22) throw Error('Invalid grid');
  const words=new Uint32Array(array.buffer,array.byteOffset,array.length);
  const th=Math.min(rows,byColumn?128:32),tw=Math.min(cols,32),tile=scratch(th*tw);
  const count=Math.ceil(rows/th)*Math.ceil(cols/tw),pages=Math.ceil(count/256);
  const directory=64+8*(pages+count),maximum=directory+count+array.byteLength;
  const hist=new Uint32Array(symbols*4);
  function walk(fn) {
    let id=0;
    for(let y=0;y<rows;y+=th) for(let x=0;x<cols;x+=tw) {
      const h=Math.min(th,rows-y),w=Math.min(tw,cols-x);
      const fixed=tile.read(words,cols,y,x,h,w);
      fn(id++,fixed,byColumn?w:1);
    }
  }
  walk((id,fixed,lag)=>{if(!fixed) tile.collect(hist,lag)});
  function output(coding) {
    const index=directory+(coding?coding.model.length:0);
    const bytes=new Uint8Array(index+count+array.byteLength),v=new DataView(bytes.buffer);
    const u32=(i,x)=>v.setUint32(i,x,true);
    bytes.set(new TextEncoder().encode('GridFurl'));
    bytes.set([1,2,coding?1:0],8);
    u32(12,1);u32(16,rows);u32(20,cols);
    bytes[25]=th-1;bytes[26]=tw-1;
    u32(32,count);u32(36,index);
    if(coding)bytes.set(coding.model,directory);
    let at=index,base=index;
    walk((id,fixed,lag)=>{
      if(!(id&255)){base=at;u32(64+8*(id>>>8),base)}
      if(!fixed && coding) tile.collect(null,lag);
      const length=tile.encode(bytes,at,fixed,coding);
      const slot=64+8*(pages+id);
      u32(slot,at+length-base);
      u32(slot+4,crc(bytes.subarray(at,at+length)));
      at+=length;
    });
    if(at>maximum) return null;
    u32(40,at);
    u32(56,crc(bytes.subarray(64,index)));
    u32(60,crc(bytes.subarray(0,60)));
    return bytes.slice(0,at);
  }
  return (array.length>128 && output(fit(hist))) || output(null);
}
