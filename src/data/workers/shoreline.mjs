export function distance(samples,w,h,latitude) {
  const n=w*h, mask=new Uint8Array(n), dst=new Uint8Array(n);
  for(let i=0;i<n;i++) mask[i]=+(samples[i]===1);
  const across=Math.min(6,Math.round(3/Math.max(.5,Math.cos(latitude*Math.PI/180))));
  // Only fill thin gaps backed by broad water on both sides. Leave tapered
  // channels alone. No wrap between opposite sides of the working rectangle.
  for(let i=0;i<n;i++) dst[i]=mask[i];
  for(let y=8;y<h-8;y++) for(let i=y*w+8;i<(y+1)*w-8;i++) {
    if(mask[i]||samples[i]===2) continue;
    if(!(mask[i-1]||mask[i+1]||mask[i-w]||mask[i+w]||
         mask[i-2]||mask[i+2]||mask[i-2*w]||mask[i+2*w])) continue;
    for(let j=0;j<4;j++) {
      const step=j===0?1:j===1?w:j===2?w+1:w-1, r=j===0?across:3;
      if(mask[i-step*r]&&mask[i+step*r]&&mask[i-step*(r+1)]&&mask[i+step*(r+1)]
        &&mask[i-step*(r+2)]&&mask[i+step*(r+2)]) {dst[i]=1;break;}
    }
  }
  // Majority filter isolated classification noise, preserving narrow arms.
  for(let y=1;y<h-1;y++) for(let i=y*w+1;i<(y+1)*w-1;i++) {
    if(samples[i]===2)continue;
    const sum=dst[i-1-w]+dst[i-w]+dst[i+1-w]+dst[i-1]+dst[i]+dst[i+1]+dst[i+w-1]+dst[i+w]+dst[i+w+1];
    // Unknown neighbours cannot vote against a narrow strip of water.
    if(sum && sum<9 && (samples[i-1-w]===2||samples[i-w]===2||samples[i+1-w]===2||
       samples[i-1]===2||samples[i+1]===2||samples[i+w-1]===2||samples[i+w]===2||samples[i+w+1]===2)){
      mask[i]=dst[i];
    }else mask[i]=+(sum+dst[i]>=5);
  }
  // Chamfer distance in latitude-adjusted pixel units. Zero is unknown.
  const dx=Math.max(2,Math.round(7*Math.cos(latitude*Math.PI/180))),dy=7,diag=Math.round(Math.hypot(dx,dy));
  dst.fill(126);
  for(let y=1;y<h-1;y++) for(let i=y*w+1;i<(y+1)*w-1;i++){
    const v=mask[i];
    if(samples[i]===2)continue;
    if((v!==mask[i-1]&&samples[i-1]!==2)||(v!==mask[i+1]&&samples[i+1]!==2)||
       (v!==mask[i-w]&&samples[i-w]!==2)||(v!==mask[i+w]&&samples[i+w]!==2))dst[i]=3;
    else dst[i]=Math.min(126,dst[i-1]+dx,dst[i-w]+dy,dst[i-w-1]+diag,dst[i-w+1]+diag);
  }
  for(let y=h-2;y>0;y--) for(let i=(y+1)*w-2;i>y*w;i--)
    if(samples[i]!==2)dst[i]=Math.min(dst[i],dst[i+1]+dx,dst[i+w]+dy,dst[i+w+1]+diag,dst[i+w-1]+diag);
  for(let i=0;i<n;i++)dst[i]=samples[i]===2?0:128+(mask[i]?dst[i]:-dst[i]);
  // Smooth only valid neighbours. Keep zero as a no-data sentinel on every edge.
  for(let y=0;y<h;y++)for(let i=y*w,end=i+w;i<end;i++){
    const v=dst[i];
    mask[i]=v?((i===end-w?v:dst[i-1]||v)+2*v+(i===end-1?v:dst[i+1]||v)+2)>>2:0;
  }
  for(let i=w;i<n-w;i++){
    const v=mask[i];
    if(v)dst[i]=((mask[i-w]||v)+2*v+(mask[i+w]||v)+2)>>2;
  }
  return dst;
}

export function rect(lon,lat,spanX,spanY,maxSize){
  const width=Math.min(maxSize,2400),height=Math.min(maxSize,1920);
  const level=Math.max(spanX/.36,spanY/.28);
  let ppd=level<=1.07?6000:level<=2.15?3000:1500;
  while(ppd>1500 && (spanX*ppd>width || spanY*ppd>height))ppd/=2;
  const w=Math.min(width,Math.max(64,Math.ceil(spanX*1.20*ppd/16)*16));
  const h=Math.min(height,Math.max(64,Math.ceil(spanY*1.24*ppd/16)*16));
  return {x:Math.round((lon+180)*ppd-w/2),y:Math.round((90-lat)*ppd-h/2),w,h,ppd};
}
