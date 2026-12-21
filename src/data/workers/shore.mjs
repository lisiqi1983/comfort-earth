// Lossless categorical tiles. 0 = land, 1 = water, 2 = uncovered.
// Counts fit exactly in JS doubles, even before division by the total.
export function check(ok,why){if(!ok)throw Error(why)}
function run(input,raw,w,h,flags,output){
  const encoding=!input;
  let p=1,lo=0,hi=0xffffffff,value=0;
  if(!encoding){
    check(input.length>=5,'short tile');
    value=new DataView(input.buffer,input.byteOffset,5).getUint32(1);
    p=5;
  }
  const counts=new Uint16Array(2*1088);
  function bit(context,symbol){
    const k=context*2,n0=counts[k]+1,n1=counts[k+1]+1;
    const cut=lo+Math.floor((hi-lo)*n0/(n0+n1));
    const b=encoding?symbol:+(value>cut);
    if(b)lo=cut+1;else hi=cut;
    counts[k+b]++;
    if(n0+n1>=32768){counts[k]>>=1;counts[k+1]>>=1}
    while(((lo^hi)>>>24)===0){
      if(encoding) output.push(lo>>>24);
      else{
        check(p<input.length,'truncated tile');
        value=((value<<8)|input[p++])>>>0;
      }
      lo=(lo<<8)>>>0;
      hi=((hi<<8)|255)>>>0;
    }
    return b;
  }
  const stride=w+6, pad=2*stride+3;
  const pixels=new Uint8Array(stride*(h+2));
  const cols=Math.ceil(w/16),rows=Math.ceil(h/16);
  const tags=new Uint8Array((cols+1)*(rows+1));
  for(const plane of [1,2]){
    if(!(flags & plane))continue;
    counts.fill(0);pixels.fill(0);tags.fill(0);
    if(encoding){
      for(let y=0,i=0;y<h;y++)for(let x=0,j=pad+y*stride;x<w;x++,i++,j++)
        pixels[j]=+(raw[i]===plane);
    }
    for(let by=0;by<h;by+=16)for(let bx=0;bx<w;bx+=16){
      const bh=Math.min(16,h-by),bw=Math.min(16,w-bx), first=pad+by*stride+bx;
      const t=(1+(by>>4))*(cols+1)+(bx>>4)+1;
      const ctx=tags[t-1]+4*tags[t-1-cols];
      let mixed=0;
      if(encoding){
        const v=pixels[first];
        scan:for(let y=0;y<bh;y++)for(let i=first+y*stride,end=i+bw;i<end;i++)
          if(pixels[i]!==v){mixed=1;break scan}
      }
      if(!bit(1024+ctx,mixed)){
        const v=bit(1040+ctx,pixels[first]);
        tags[t]=v+1;
        if(!encoding&&v)for(let y=0;y<bh;y++)pixels.fill(v,first+y*stride,first+y*stride+bw);
        continue;
      }
      tags[t]=3;
      for(let y=0;y<bh;y++){
        for(let i=first+y*stride,end=i+bw;i<end;i++){
          const j=i-stride,k=j-stride;
          const c=pixels[i-1]|(pixels[i-2]<<1)|(pixels[j-2]<<2)|(pixels[j-1]<<3)|
            (pixels[j]<<4)|((i+1<end?pixels[j+1]:0)<<5)|(pixels[k-1]<<6)|(pixels[k]<<7)|
            ((i+1<end?pixels[k+1]:0)<<8)|(pixels[i-3]<<9);
          pixels[i]=bit(c,pixels[i]);
        }
      }
    }
    if(!encoding)for(let y=0,i=0;y<h;y++)for(let x=0,j=pad+y*stride;x<w;x++,j++,i++){
      if(pixels[j]){check(raw[i]===0,'overlapping classes');raw[i]=plane}
    }
  }
  if(encoding){
    output.push(lo>>>24,(lo>>>16)&255,(lo>>>8)&255,lo&255);
    return Uint8Array.from(output);
  }
  check(p===input.length && value===lo,'bad termination');
  return raw;
}
export function encode(raw,w,h){
  check(raw.length===w*h&&w>0&&h>0,'size');
  let flags=0;
  for(let i=0;i<raw.length;i++){check(raw[i]<3,'class');flags|=1<<raw[i]}
  if(flags===1||flags===2||flags===4)return Uint8Array.of(flags>>1);
  const tag=4|(flags>>1);
  return run(null,raw,w,h,tag,[tag]);
}
export function decode(input,w,h){
  check(Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w*h<=1048576,'dimensions');
  const tag=input[0],out=new Uint8Array(w*h);
  if(tag<3){check(input.length===1,'uniform tile');return out.fill(tag)}
  check(tag>=5&&tag<=7,'bad flags');
  return run(input,out,w,h,tag,null);
}
