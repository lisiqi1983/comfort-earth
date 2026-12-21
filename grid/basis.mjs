// Invertible basis for physical fields with sparse detail coefficients.
// The archive itself is a lossless GFZ v1 array of packed 32-bit words.
// No entropy decoder, quantization or source-format parser is implemented here.
const f = Math.fround;
const plans = new Map();
export const assertGrid = (yes, reason) => { if (!yes) throw Error('Climate grid: ' + reason); };
export function basis(h, w, channels) {
  const key = (h*32+w)*128+channels;
  if (plans.has(key)) return plans.get(key);
  assertGrid(h>0 && h<=16 && w>0 && w<=16 && [8,16,24,48,64].includes(channels), 'block shape');
  const n=h*w*channels, order=new Uint16Array(n), a=new Uint16Array(n), b=new Uint16Array(n);
  const c=new Uint16Array(n), d=new Uint16Array(n), weight=new Float32Array(n);
  const dims=[h,w,channels], stride=[w*channels,channels,1];
  const first=dims.map(length=>length===64?16:length===24||length<=8?4:8);
  const seen=dims.map((length,k)=>{
    const mask=new Uint8Array(length);
    for(let x=0;x<length;x+=first[k]*2) mask[x]=1;
    mask[length-1]=1;
    return mask;
  });
  let count=0;
  // The first sample predicts the other coarse endpoints. Insert the
  // missing midpoints of each interval from coarse to fine, fastest axis first.
  const visit=(axis,s)=>{
    for(let y=0;y<h;y++) {
      if (axis===0 ? (y%(2*s)!==s || y===h-1) : !seen[0][y]) continue;
      for(let x=0;x<w;x++) {
        if (axis===1 ? (x%(2*s)!==s || x===w-1) : !seen[1][x]) continue;
        for(let t=0;t<channels;t++) {
          if (axis===2 ? (t%(2*s)!==s || t===channels-1) : !seen[2][t]) continue;
          const i=count++, p=(y*w+x)*channels+t;
          order[i]=p;
          if(axis<0) continue;
          const j=axis===0?y:axis===1?x:t, n=dims[axis], step=stride[axis];
          const r=Math.min(n-1-j,s);
          a[i]=p-s*step;
          b[i]=p+r*step;
          if(r!==s) weight[i]=f(s/(s+r));
          else if(j>=3*s && j+3*s<n && seen[axis][j+3*s]) {
            weight[i]=-1;
            c[i]=p-3*s*step;
            d[i]=p+3*s*step;
          }
        }
      }
    }
    if(axis>=0) for(let j=s;j<dims[axis]-1;j+=s*2) seen[axis][j]=1;
  };
  visit(-1,1);
  const anchors=count;
  for(let s=Math.max(...first);s>=1;s>>=1)
    for(let k=2;k>=0;k--) if(s<=first[k]) visit(k,s);
  assertGrid(count===n,'basis cardinality');
  const plan={order,a,b,c,d,weight,anchors};
  plans.set(key,plan);
  return plan;
}

// Use binary32 arithmetic at every stage. Identical on both encoder and reader.
export function predict(p, v, i) {
  if(i<p.anchors) return i ? v[0] : 0;
  const x=v[p.a[i]], y=v[p.b[i]], t=p.weight[i];
  if(t<0) return f(f(f(9*f(x+y))-f(v[p.c[i]]+v[p.d[i]]))*0.0625);
  return t ? f(x+f(t*f(y-x))) : f(0.5*f(x+y));
}

export function blockShape([height,width,channels], id) {
  const nx=Math.ceil(width/16), y=Math.floor(id/nx)*16, x=(id%nx)*16;
  return [Math.min(16,height-y), Math.min(16,width-x), channels];
}
