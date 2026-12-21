// A single moving water window and an optional colour window. The worker owns
// all source blocks and is unloaded after leaving close view.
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
    gl.deleteTexture(this.layer.texture);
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
         Math.abs(lon-this.pending.lon)>this.pending.spanX)))this.cancel();
      return;
    }
    const tilt=Math.min(1.6,1+Math.abs(pitch)/75);
    const tall=44.1*dist*tilt,wide=tall*W/Math.max(H,1);
    const sin=Math.abs(Math.sin(heading*Math.PI/180)),cos=Math.abs(Math.cos(heading*Math.PI/180));
    const spanX=(wide*cos+tall*sin)/Math.max(.14,Math.cos(lat*Math.PI/180));
    const spanY=tall*cos+wide*sin;
    const close=p=>p && Math.abs(p.lat-lat)<spanY*.086 &&
      Math.abs(p.lon-lon)<spanX*.074 && Math.abs(Math.log(p.dist/dist))<.16 &&
      Math.abs(p.spanX-spanX)<spanX*.20 && Math.abs(p.spanY-spanY)<spanY*.20;
    if(close(this.layer?.request)&&this.pending&&this.layer.request.id!==this.pending.id)this.cancel();
    if(close(this.pending)||close(this.layer?.request)||(close(this.failure)&&performance.now()<this.failure.retry)) return;
    this.cancel();
    if(!this.maxSize)this.maxSize=Math.min(2400,this.e.gl.getParameter(this.e.gl.MAX_TEXTURE_SIZE));
    const req={id:++this.serial,lat,lon,dist,spanX,spanY,
      maxSize:this.maxSize,
      reduced:navigator.connection?.effectiveType==='3g' || navigator.connection?.downlink<1.3,
      save:!!navigator.connection?.saveData ||
      ['slow-2g','2g'].includes(navigator.connection?.effectiveType)};
    this.pending=req;
    this.timer=setTimeout(()=>{
      this.timer=null;
      try{
        if(!this.worker) {
          this.worker=new Worker(new URL('../data/workers/surface_worker.js',import.meta.url),{type:'module'});
          this.worker.onmessage=event=>this.accept(event.data);
          this.worker.onerror=()=>{this.destroy();this.failure={...req,retry:performance.now()+60000};};
        }
        this.worker.postMessage(req);
      }catch {this.pending=null;this.failure={...req,retry:performance.now()+60000};}
    },390);
  }
  cancel() {
    clearTimeout(this.timer);this.timer=null;
    if(this.pending){this.serial++;this.worker?.postMessage({cancel:true});this.pending=null;}
  }
  accept(msg) {
    if(msg.id!==this.serial||!this.pending){msg.pixels?.close?.();return;}
    if(msg.type==='end'){this.pending=null;return;}
    if(msg.type==='unavailable'){
      this.failure={...this.pending,retry:performance.now()+30000};
      return;
    }
    const e=this.e,gl=e.gl;
    if(gl.isContextLost()){msg.pixels?.close?.();this.destroy();return;}
    const water=msg.type==='water';
    const previous=gl.getParameter(gl.ACTIVE_TEXTURE);
    const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),align=gl.getParameter(gl.UNPACK_ALIGNMENT);
    gl.activeTexture(gl.TEXTURE10);
    const tex=gl.createTexture();
    try {
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,water?gl.LINEAR:gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      if(water){
        gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,msg.box.w,msg.box.h,0,gl.RED,gl.UNSIGNED_BYTE,msg.field);
        this.drop();
        this.layer={request:this.pending,water:tex,texture:null,geo:msg.geo,ppd:msg.box.ppd,since:performance.now()};
      }else {
        if(msg.type==='detail')gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,msg.w,msg.h,0,gl.RED,gl.UNSIGNED_BYTE,msg.pixels);
        else if(msg.w)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB8,msg.w,msg.h,0,gl.RGB,gl.UNSIGNED_BYTE,msg.pixels);
        else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB8,gl.RGB,gl.UNSIGNED_BYTE,msg.pixels);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.deleteTexture(this.layer.texture);
        this.layer.mono=msg.type==='detail';
        this.layer.texture=tex;
        this.layer.colourSince=performance.now();
      }
    }finally{
      msg.pixels?.close?.();
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,align);
      gl.activeTexture(previous);
    }
    e.requestRender();
  }
  bind(u,now) {
    const e=this.e,gl=e.gl,l=this.layer;
    let a=0,b=0;
    if(l&&e.showHydro&&e.dist<.023) {
      const {lon,lat,width,height}=l.geo;
      a=Math.min(1,(now-l.since)/300);
      b=l.texture?Math.min(1,(now-l.colourSince)/320):0;
      if(a<1||(l.texture&&b<1)) e.requestRender();
      gl.uniform4f(u.uSurfaceBox,.5+lon/360,.5-lat/180,360/width,180/height);
    }
    gl.uniform3f(u.uSurfaceMix,a,l?.mono?-b:b,(l?.ppd||6000)/6000);
    gl.uniform1i(u.uSurfaceWater,9);
    gl.uniform1i(u.uSurfaceRGB,10);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,l?.water||e.texBlueMarble);
    gl.activeTexture(gl.TEXTURE10);
    gl.bindTexture(gl.TEXTURE_2D,l?.texture||e.texBlueMarble);
    gl.activeTexture(gl.TEXTURE0);
  }
}
