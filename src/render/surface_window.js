// Keep one near-field texture. Release the tile cache after leaving close view.
const gap=(a,b)=>Math.abs(((a-b)%360+540)%360-180);
export class SurfaceWindow {
  constructor(engine) {
    this.e=engine;
    this.serial=0;
    this.worker=null;
    this.layer=null;
    this.pending=null;
    this.failure=null;
  }
  destroy() {
    this.serial++;
    clearTimeout(this.timer);
    clearTimeout(this.release);
    this.release=this.timer=null;
    this.worker?.terminate();
    this.worker=null;
    this.pending=null;
    this.failure=null;
    this.drop();
  }
  drop() {
    if(!this.layer) return;
    const gl=this.e.gl;
    gl.deleteTexture(this.layer.water);
    this.layer=null;
  }
  plan(moving) {
    const {lat,lon,dist,W,H,showHydro,spin,pitch,heading}=this.e;
    if(!showHydro || dist>=.023 || Math.abs(lat)>83 || spin) {
      if(this.worker || this.timer){
        if(!this.release) this.release=setTimeout(()=>this.destroy(),3000);
        this.cancel();
      }
      return;
    }
    clearTimeout(this.release);
    this.release=null;
    if(moving) {
      if(this.timer || (this.pending && (Math.abs(lat-this.pending.lat)>this.pending.spanY ||
         gap(lon,this.pending.lon)>this.pending.spanX)))this.cancel();
      return;
    }
    const tilt=Math.min(1.6,1+Math.abs(pitch)/75);
    const tall=44.1*dist*tilt,wide=tall*W/Math.max(H,1);
    const sin=Math.abs(Math.sin(heading*Math.PI/180)),cos=Math.abs(Math.cos(heading*Math.PI/180));
    const spanX=(wide*cos+tall*sin)/Math.max(.14,Math.cos(lat*Math.PI/180));
    const spanY=tall*cos+wide*sin;
    const close=p=>p && Math.abs(p.lat-lat)<Math.min(spanY,p.maxSize/1500)*.086 &&
      gap(p.lon,lon)<Math.min(spanX,p.maxSize/1500)*.074 && Math.abs(Math.log(p.dist/dist))<.16 &&
      Math.abs(p.spanX-spanX)<spanX*.20 && Math.abs(p.spanY-spanY)<spanY*.20;
    if(close(this.layer?.request)&&this.pending&&this.layer.request.id!==this.pending.id)this.cancel();
    if(close(this.pending)||close(this.layer?.request)||(close(this.failure)&&performance.now()<this.failure.retry)) return;
    this.cancel();
    if(!this.maxSize)this.maxSize=Math.min(2400,this.e.gl.getParameter(this.e.gl.MAX_TEXTURE_SIZE));
    if(!this.maxSize)return;
    const limit=navigator.connection?.saveData || navigator.deviceMemory<=2 ? 1024 :
      (navigator.deviceMemory<=4 || ['slow-2g','2g'].includes(navigator.connection?.effectiveType) ? 1536 : 2400);
    const req={id:++this.serial,lat,lon,dist,spanX,spanY,maxSize:Math.min(limit,this.maxSize)};
    this.pending=req;
    this.timer=setTimeout(()=>{
      this.timer=null;
      try{
        if(!this.worker) {
          this.worker=new Worker(new URL('../data/workers/surface_worker.js',import.meta.url),{type:'module'});
          this.worker.onmessage=event=>this.accept(event.data);
          this.worker.onerror=()=>{
            const pending=this.pending;
            this.destroy();
            if(pending)this.failure={...pending,retry:performance.now()+60000};
          };
        }
        this.worker.postMessage(req);
      }catch {this.pending=null;this.failure={...req,retry:performance.now()+60000};}
    },390);
  }
  cancel() {
    clearTimeout(this.timer);this.timer=null;
    if(this.pending){this.serial++;this.worker?.postMessage({cancel:true});this.pending=null;}
  }
  allocationFailed() {
    // Release the previous GPU texture and CPU cache before one smaller retry.
    const request=this.pending;
    this.destroy();
    if(request.maxSize>1024)this.maxSize=1024;
    else this.failure={...request,retry:performance.now()+60000};
    this.e.requestRender();
  }
  accept(msg) {
    if(msg.id!==this.serial||!this.pending)return;
    if(msg.type==='end'){this.pending=null;return;}
    if(msg.type==='unavailable'){
      this.failure={...this.pending,retry:performance.now()+30000};
      return;
    }
    const e=this.e,gl=e.gl;
    if(gl.isContextLost()){this.destroy();return;}
    if(msg.type!=='water')return;
    const previous=gl.getParameter(gl.ACTIVE_TEXTURE);
    const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),align=gl.getParameter(gl.UNPACK_ALIGNMENT);
    const tex=gl.createTexture();
    if(!tex){this.allocationFailed();return;}
    gl.activeTexture(gl.TEXTURE9);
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
        this.allocationFailed();
        return;
      }
      // Retain opacity when panning within one area. Restart only for a distant jump.
      const last=this.layer?.geo;
      const overlaps=last && gap(last.lon,msg.geo.lon)<last.width*.5 &&
          Math.abs(last.lat-msg.geo.lat)<last.height*.5;
      const since=overlaps?this.layer.since:performance.now();
      this.drop();
      this.layer={request:this.pending,water:tex,geo:msg.geo,ppd:msg.box.ppd,since};
      this.failure=null;
    }finally{
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,align);
      gl.activeTexture(previous);
    }
    e.requestRender();
  }
  bind(u,now) {
    const e=this.e,gl=e.gl,l=this.layer;
    let a=0;
    if(l&&e.showHydro&&e.dist<.023) {
      const {lon,lat,width,height}=l.geo;
      a=Math.min(1,(now-l.since)/300);
      if(a<1)e.requestRender();
      gl.uniform4f(u.uSurfaceBox,.5+lon/360,.5-lat/180,360/width,180/height);
    }
    gl.uniform2f(u.uSurfaceMix,a,(l?.ppd||6000)/6000);
    gl.uniform1i(u.uSurfaceWater,9);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,l?.water||e.texBlueMarble);
    gl.activeTexture(gl.TEXTURE0);
  }
}
