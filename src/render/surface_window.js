// Keep a wide, low-resolution footprint under a single detailed window.
// Each has an independent cancellation token, so a pinch never cancels
// the overview merely because the final zoom level just changed.
const gap=(a,b)=>Math.abs(((a-b)%360+540)%360-180);
function footprint(q){
  const ppd=Math.max(q.spanX,q.spanY)<.42?1500:750;
  const limit=Math.min(1024,q.maxSize);
  const dim=a=>Math.min(limit,Math.max(768,Math.ceil(a*ppd*1.48/16)*16));
  const w=dim(q.spanX),h=dim(q.spanY);
  return {ppd,w,h,x:Math.round((q.lon+180)*ppd-w/2),y:Math.round((90-q.lat)*ppd-h/2)};
}
function covers(p,q){
  if(!p)return false;
  const w=p.box.w/p.box.ppd,h=p.box.h/p.box.ppd;
  const fits=(a,b)=>a>=b*.88 || p.box.ppd===750 && a>=p.maxSize/750*.99;
  return fits(w,q.spanX)&&fits(h,q.spanY)&&gap(p.lon,q.lon)<w*.19&&Math.abs(p.lat-q.lat)<h*.19;
}
function close(p,q){
  return p && Math.abs(p.lat-q.lat)<Math.min(q.spanY,p.maxSize/1500)*.086 &&
    gap(p.lon,q.lon)<Math.min(q.spanX,p.maxSize/1500)*.074 && Math.abs(Math.log(p.dist/q.dist))<.16 &&
    Math.abs(p.spanX-q.spanX)<q.spanX*.20 && Math.abs(p.spanY-q.spanY)<q.spanY*.20;
}
export class SurfaceWindow {
  constructor(engine) {
    this.e=engine;
    this.serial=0;
    this.restartAt=0;
    this.worker=this.layer=this.preview=this.pending=this.loading=null;
    this.failure=this.miss=null;
  }
  destroy() {
    clearTimeout(this.timer);
    clearTimeout(this.release);
    this.release=this.timer=null;
    this.worker?.terminate();
    this.worker=this.pending=this.loading=null;
    this.failure=this.miss=null;
    this.drop('layer');
    this.drop('preview');
  }
  drop(key) {
    if(this[key])this.e.gl.deleteTexture(this[key].water);
    this[key]=null;
  }
  start(){
    if(this.worker)return true;
    if(performance.now()<this.restartAt)return false;
    try{
      const worker=new Worker(new URL('../data/workers/surface_worker.js',import.meta.url),{type:'module'});
      this.worker=worker;
      worker.onmessage=event=>this.accept(event.data);
      worker.onerror=()=>{
        if(worker!==this.worker)return;
        this.destroy();
        this.restartAt=performance.now()+15000;
      };
      return true;
    }catch{
      this.restartAt=performance.now()+15000;
      return false;
    }
  }
  plan(moving,target=null) {
    // A programmed flight already supplied its destination. Don't stream
    // water for every interpolated position on the way there.
    if(!target&&this.e.camera?.animKey)return;
    const {W,H,showHydro,spin}=this.e;
    const {lat,lon,dist,pitch,heading}=target||this.e;
    if(!showHydro || dist>=.043 || Math.abs(lat)>83 || spin) {
      if(this.worker){
        if(!this.release)this.release=setTimeout(()=>this.destroy(),3000);
        this.cancel();
        this.cancel(true);
      }
      // Overlap the worker download with the approach. No masks at this scale.
      if(!this.worker&&showHydro&&!spin&&moving&&Math.abs(lat)<=83&&dist>=.043&&dist<.085&&this.start())
        this.release=setTimeout(()=>this.destroy(),3000);
      return;
    }
    clearTimeout(this.release);
    this.release=null;
    if(!this.start())return;
    if(!this.maxSize)this.maxSize=Math.min(2400,this.e.gl.getParameter(this.e.gl.MAX_TEXTURE_SIZE));
    if(!this.maxSize)return;
    const tilt=Math.min(1.6,1+Math.abs(pitch)/75);
    const tall=44.1*dist*tilt,wide=tall*W/Math.max(H,1);
    const sin=Math.abs(Math.sin(heading*Math.PI/180)),cos=Math.abs(Math.cos(heading*Math.PI/180));
    const spanX=(wide*cos+tall*sin)/Math.max(.14,Math.cos(lat*Math.PI/180));
    const spanY=tall*cos+wide*sin;
    const save=navigator.connection?.saveData || ['slow-2g','2g'].includes(navigator.connection?.effectiveType);
    const limit=save||navigator.deviceMemory<=2?1024:navigator.deviceMemory<=4?1536:2400;
    const q={lat,lon,dist,spanX,spanY,maxSize:Math.min(limit,this.maxSize)};
    const now=performance.now();
    if(!(save&&dist>.026)){
      const tracked=this.loading||this.preview?.request;
      if(!covers(tracked,q)&&!(covers(this.miss,q)&&now<this.miss.retry)){
        // Keep a useful in-flight crop through continuous motion. Request a
        // new footprint only after the centre leaves its safe interior.
        if(!this.loading || gap(lon,this.loading.lon)>.32*this.loading.box.w/this.loading.box.ppd ||
           Math.abs(lat-this.loading.lat)>.32*this.loading.box.h/this.loading.box.ppd){
          this.loading={...q,preview:true,id:++this.serial,box:footprint(q)};
          this.worker.postMessage(this.loading);
        }
      }
    }
    if(dist>=.026){this.cancel();return}
    if(moving){
      if(this.timer || (this.pending && (Math.abs(lat-this.pending.lat)>this.pending.spanY ||
         gap(lon,this.pending.lon)>this.pending.spanX)))this.cancel();
      return;
    }
    if(close(this.layer?.request,q)){
      if(this.pending&&this.layer.request.id!==this.pending.id)this.cancel();
      return;
    }
    if(close(this.pending,q)||(close(this.failure,q)&&now<this.failure.retry))return;
    this.cancel();
    this.pending={...q,preview:false,id:++this.serial};
    this.timer=setTimeout(()=>{
      this.timer=null;
      this.worker.postMessage(this.pending);
    },90);
  }
  cancel(preview=false){
    const key=preview?'loading':'pending';
    if(!preview){clearTimeout(this.timer);this.timer=null}
    if(this[key]){this.worker?.postMessage({cancel:true,preview});this[key]=null}
  }
  allocationFailed(preview) {
    if(preview){
      this.miss={...this.loading,retry:performance.now()+30000};
      this.cancel(true);
      return;
    }
    const request=this.pending;
    this.cancel();
    this.drop('layer');
    if(request.maxSize>1024)this.maxSize=1024;
    else this.failure={...request,retry:performance.now()+60000};
    this.e.requestRender();
  }
  accept(msg) {
    const preview=!!msg.preview,slot=preview?'loading':'pending',req=this[slot];
    if(!req||msg.id!==req.id)return;
    const failed=preview?'miss':'failure',key=preview?'preview':'layer';
    if(msg.type==='end'){this[slot]=null;return}
    if(msg.type==='unavailable'){
      this[failed]={...req,retry:performance.now()+15000};
      return;
    }
    const e=this.e,gl=e.gl;
    if(gl.isContextLost()){this.destroy();return}
    if(msg.type!=='water')return;
    const previous=gl.getParameter(gl.ACTIVE_TEXTURE);
    const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),align=gl.getParameter(gl.UNPACK_ALIGNMENT);
    const tex=gl.createTexture();
    if(!tex){this.allocationFailed(preview);return}
    gl.activeTexture(preview?gl.TEXTURE10:gl.TEXTURE9);
    try {
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,msg.box.w,msg.box.h,0,gl.RED,gl.UNSIGNED_BYTE,msg.field);
      if(gl.getError()!==gl.NO_ERROR){
        gl.deleteTexture(tex);
        this.allocationFailed(preview);
        return;
      }
      const last=this[key]?.geo;
      const overlaps=last && gap(last.lon,msg.geo.lon)<last.width*.5 &&
          Math.abs(last.lat-msg.geo.lat)<last.height*.5;
      const since=overlaps?this[key].since:performance.now();
      this.drop(key);
      this[key]={request:req,water:tex,geo:msg.geo,ppd:msg.box.ppd,since};
      this[failed]=null;
    }finally{
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,align);
      gl.activeTexture(previous);
    }
    e.requestRender();
  }
  bind(u,now) {
    const e=this.e,gl=e.gl;
    function bindLayer(layer,unit,texture,box,mix,limit,duration){
      let a=0;
      if(layer&&e.showHydro&&e.dist<limit){
        const {lon,lat,width,height}=layer.geo;
        a=Math.max(0,Math.min(1,(now-layer.since)/duration));
        if(a<1)e.requestRender();
        gl.uniform4f(box,.5+lon/360,.5-lat/180,360/width,180/height);
      }
      gl.uniform2f(mix,a,(layer?.ppd||6000)/6000);
      gl.uniform1i(texture,unit);
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,layer?.water||e.texBlueMarble);
    }
    bindLayer(this.preview,10,u.uPreviewWater,u.uPreviewBox,u.uPreviewMix,.043,115);
    bindLayer(this.layer,9,u.uSurfaceWater,u.uSurfaceBox,u.uSurfaceMix,.026,190);
    gl.activeTexture(gl.TEXTURE0);
  }
}
