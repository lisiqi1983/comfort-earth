/**
 * Thin WebGL2 GlobeEngine3D orchestrator composing GlobeCamera, shaders, static meshes,
 * and worker-backed tile pyramids. Zero DOM ID lookups, zero window globals.
 */
import { SurfaceWindow } from './surface_window.js';
import { clamp } from './math3d.js';
import { buildTileGeometry, buildPolarCapGeometry, buildAtmosGeometry } from './geometry.js';
import { TILE_VS, TERRAIN_FS, POLAR_VS, ATMOS_VS, ATMOS_FS } from './shaders.js';
import { GlobeCamera } from './camera.js';
import { makeSolidTex } from './tile_pyramid.js';
import { DemTileLayer, SatTileLayer, VectorWorkerBridge, VectorTileLayer } from './raster_caches.js';

const localZoomLimit = dist => dist >= 0.18 ? 6 : dist >= 0.09 ? 7 : dist >= 0.04 ? 8 : 9;

export class GlobeEngine3D {
  constructor(stageEl, starsCanvas, glCanvas, callbacks = {}) {
    this.stage = stageEl;
    this.stars = starsCanvas;
    this.canvas = glCanvas;
    this.callbacks = callbacks;

    this.camera = new GlobeCamera(callbacks);

    this.basemapMode = 2; // 0=Satellite+Relief, 1=Dark Relief, 2=Blue Marble Offline
    this.climateOpacity = 0.78;
    this.smoothClimate = true;
    this.showIsolines = false;
    this.showHydro = true;
    this.showSnow = true;
    this.showAdmin0 = true;
    this.showAdmin1 = true;
    this.thresholdMin = 0.0;
    this.altitudeShader = false;
    this.altExponent = 1.0;
    this.altStartM = 2000.0;

    this.dpr = 1;
    this.frameReq = 0;
    this.renderMs = 0;
    this.ready = false;
    this.gpuClimate = null;

    this.surface = new SurfaceWindow(this);
    this.initGL();
  }

  // Camera property facades preserving public API
  get lat() { return this.camera.lat; }
  set lat(v) { this.camera.lat = v; }
  get lon() { return this.camera.lon; }
  set lon(v) { this.camera.lon = v; }
  get dist() { return this.camera.dist; }
  set dist(v) { this.camera.dist = v; }
  get pitch() { return this.camera.pitch; }
  set pitch(v) { this.camera.pitch = v; }
  get heading() { return this.camera.heading; }
  set heading(v) { this.camera.heading = v; }
  get exaggeration() { return this.camera.exaggeration; }
  set exaggeration(v) { this.camera.exaggeration = v; }
  get autoExag() { return this.camera.autoExag; }
  set autoExag(v) { this.camera.autoExag = v; }
  get lightPreset() { return this.camera.lightPreset; }
  set lightPreset(v) { this.camera.lightPreset = v; }
  get W() { return this.camera.W; }
  set W(v) { this.camera.W = v; }
  get H() { return this.camera.H; }
  set H(v) { this.camera.H = v; }
  get spin() { return this.camera.spin; }
  get dragMap() { return this.camera.dragMap; }
  get camEye() { return this.camera.camEye; }
  get camTarget() { return this.camera.camTarget; }
  get camRight() { return this.camera.camRight; }
  get camUp() { return this.camera.camUp; }
  get camFwd() { return this.camera.camFwd; }
  get viewProj() { return this.camera.viewProj; }
  get frustumPlanes() { return this.camera.frustumPlanes; }

  getContext() { return this.gl; }
  getClimateTexture() { return this.texClimate; }
  setGpuClimate(gpuClimate) { this.gpuClimate = gpuClimate || null; }

  initGL() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.contextLost = false;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.surface.destroy();
      console.warn('WebGL2 context lost on globe canvas');
    }, false);
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.callbacks.onContextRestored?.();
      this.requestRender();
    }, false);

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'Shader error');
      }
      return sh;
    };
    const link = (vsSrc, fsSrc) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p) || 'Link error');
      }
      return p;
    };

    this.tileProg = link(TILE_VS, TERRAIN_FS);
    this.polarProg = link(POLAR_VS, TERRAIN_FS);
    this.atmosProg = link(ATMOS_VS, ATMOS_FS);

    const makeTileVao = (gridN) => {
      const tileGeo = buildTileGeometry(gridN);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, tileGeo.verts, gl.STATIC_DRAW);
      const loc0 = gl.getAttribLocation(this.tileProg, 'aUvSkirt');
      gl.enableVertexAttribArray(loc0);
      gl.vertexAttribPointer(loc0, 3, gl.FLOAT, false, 0, 0);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tileGeo.indices, gl.STATIC_DRAW);
      return { vao, count: tileGeo.indices.length };
    };
    this.tileVaoHi = makeTileVao(33);
    this.tileVaoLo = makeTileVao(9);
    this.tileVao = this.tileVaoHi.vao;
    this.tileIndexCount = this.tileVaoHi.count;

    const makePolarVao = (north) => {
      const geo = buildPolarCapGeometry(north);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, geo.verts, gl.STATIC_DRAW);
      const l = gl.getAttribLocation(this.polarProg, 'aLonLat');
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
      return { vao, count: geo.indices.length };
    };
    this.northCap = makePolarVao(true);
    this.southCap = makePolarVao(false);

    const atmosGeo = buildAtmosGeometry();
    this.atmosVao = gl.createVertexArray();
    gl.bindVertexArray(this.atmosVao);
    const avb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, avb);
    gl.bufferData(gl.ARRAY_BUFFER, atmosGeo.verts, gl.STATIC_DRAW);
    const al = gl.getAttribLocation(this.atmosProg, 'aPos');
    gl.enableVertexAttribArray(al);
    gl.vertexAttribPointer(al, 3, gl.FLOAT, false, 0, 0);
    const aib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, aib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, atmosGeo.indices, gl.STATIC_DRAW);
    this.atmosIndexCount = atmosGeo.indices.length;

    gl.bindVertexArray(null);

    this.texBlueMarble = makeSolidTex(gl, [20, 48, 82, 255], gl.REPEAT, gl.LINEAR);
    this.texBaseDem = makeSolidTex(gl, [128, 0, 0, 255], gl.REPEAT, gl.LINEAR);
    this.texLandMask = makeSolidTex(gl, [255, 255, 255, 255], gl.REPEAT, gl.LINEAR);
    this.texClimate = makeSolidTex(gl, [0, 0, 0, 0], gl.REPEAT, gl.LINEAR);
    this.texBorderEmpty = makeSolidTex(gl, [0, 0, 0, 255], gl.CLAMP_TO_EDGE, gl.LINEAR);

    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, this.texClimate);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1440, 720, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(1440 * 720 * 4));

    const vectorBridge = new VectorWorkerBridge();
    this.vectorBridge = vectorBridge;
    const req = () => this.requestRender();
    this.demTiles = new DemTileLayer(gl, '/tiles/dem/{z}/{x}/{y}.png', req);
    this.satTiles = new SatTileLayer(gl, '/tiles/sat/{z}/{x}/{y}.jpg', req);
    this.borderTiles = new VectorTileLayer(gl, 'border', vectorBridge, req, { maxTiles: 280, pinMaxZ: 2, rgb565: true, useMipmap: true });
    this.landTiles = new VectorTileLayer(gl, 'land', vectorBridge, req, { maxTiles: 320, pinMaxZ: 3, rgb565: false, useMipmap: false });
    this.hydroTiles = new VectorTileLayer(gl, 'hydro', vectorBridge, req, { maxTiles: 300, pinMaxZ: 2, rgb565: true, useMipmap: true });

    this.uTile = this.cacheUniforms(this.tileProg, [
      'uSurfaceBox','uSurfaceMix','uSurfaceWater',
      'uPreviewBox','uPreviewMix','uPreviewWater',
      'uViewProj', 'uTile', 'uExag', 'uBaseExag', 'uDemTex', 'uBaseDemTex', 'uHasDem', 'uDemUvXform', 'uSatUvXform', 'uBorderUvXform', 'uLandUvXform', 'uHydroUvXform',
      'uCamEye', 'uSunDir', 'uCamDist', 'uCamPitch', 'uTileZ', 'uDemTileZ', 'uSatTileZ', 'uBasemapMode', 'uHasSat', 'uHasBorder', 'uHasLandTile', 'uHasHydro', 'uShowHydro', 'uShowSnow', 'uShowAdmin0', 'uShowAdmin1', 'uClimateOpacity',
      'uSmoothClimate', 'uShowIsolines', 'uThresholdMin', 'uAltShader', 'uAltExp', 'uAltStartM',
      'uSatTex', 'uBlueMarbleTex', 'uLandMaskTex', 'uClimateTex', 'uBorderTex', 'uLandTileTex', 'uHydroTex',
    ]);
    this.uPolar = this.cacheUniforms(this.polarProg, [
      'uViewProj', 'uExag', 'uBaseExag', 'uBaseDemTex', 'uCamEye', 'uSunDir', 'uCamDist', 'uCamPitch', 'uTileZ', 'uDemTileZ', 'uSatTileZ', 'uBasemapMode', 'uHasDem', 'uHasSat',
      'uHasBorder', 'uHasLandTile', 'uHasHydro', 'uShowHydro', 'uShowSnow', 'uShowAdmin0', 'uShowAdmin1', 'uClimateOpacity', 'uSmoothClimate', 'uShowIsolines', 'uThresholdMin',
      'uAltShader', 'uAltExp', 'uAltStartM', 'uDemTex', 'uSatTex', 'uBlueMarbleTex', 'uLandMaskTex', 'uClimateTex', 'uBorderTex', 'uLandTileTex', 'uHydroTex',
    ]);
    this.uAtmos = this.cacheUniforms(this.atmosProg, ['uViewProj', 'uCamEye', 'uSunDir']);

    this.bindInputs();
  }

  cacheUniforms(prog, names) {
    const m = {};
    for (const n of names) m[n] = this.gl.getUniformLocation(prog, n);
    return m;
  }

  uploadImageTexture(tex, img, filter = this.gl.LINEAR) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const maxSz = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let src = img;
    if (img.width > maxSz || img.height > maxSz) {
      const c = document.createElement('canvas');
      c.width = Math.min(img.width, maxSz);
      c.height = Math.min(img.height, maxSz);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      src = c;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    this.requestRender();
  }

  updateClimateTexture(rgbaUint8) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, this.texClimate);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1440, 720, gl.RGBA, gl.UNSIGNED_BYTE, rgbaUint8);
    this.onClimateTextureUpdated();
  }

  onClimateTextureUpdated() {
    const gl = this.gl;
    const f = this.smoothClimate ? gl.LINEAR : gl.NEAREST;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, this.texClimate);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    this.requestRender();
  }

  computeClimateGPU(payload) {
    if (!this.gpuClimate || !this.gpuClimate.isSupported()) return { ok: false, ms: 0 };
    const res = this.gpuClimate.compute(payload);
    if (res.ok) this.onClimateTextureUpdated();
    return res;
  }

  setClimateFilter(smooth) {
    this.smoothClimate = smooth;
    this.onClimateTextureUpdated();
  }

  isLatLonInViewport(latDeg, lonDeg, marginPx = 8, insets = null, camera = this.camera) {
    const pt = camera.projectPoint(latDeg, lonDeg, 0);
    if (!pt) return false;
    insets ??= this.callbacks.getViewportInsets?.(camera.W, camera.H) || { leftPad: 12, rightPad: 12 };
    return (
      pt[0] >= insets.leftPad - marginPx &&
      pt[0] <= camera.W - insets.rightPad + marginPx &&
      pt[1] >= 44 &&
      pt[1] <= camera.H - 44
    );
  }

  setBorderData(arrayBuffer) {
    return this.borderTiles.setData(arrayBuffer);
  }

  setLandData(arrayBuffer) {
    return this.landTiles.setData(arrayBuffer);
  }

  setHydroData(arrayBuffer) {
    return this.hydroTiles.setData(arrayBuffer);
  }

  sampleElevationM(latDeg, lonDeg) {
    return this.demTiles?.localProvider?.sampleElevationM?.(latDeg, lonDeg) ?? NaN;
  }

  setDemProvider(provider) {
    this.demTiles.localProvider = provider || null;
    this.requestRender();
    return this.demTiles.baseReadyPromise;
  }

  resize() {
    this.W = Math.max(100, this.stage.clientWidth);
    this.H = Math.max(100, this.stage.clientHeight);
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const pw = Math.round(this.W * this.dpr);
    const ph = Math.round(this.H * this.dpr);
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.stars.width = pw;
    this.stars.height = ph;

    const st = this.stars.getContext('2d');
    st.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    st.clearRect(0, 0, this.W, this.H);
    let seed = 419;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const count = Math.floor((this.W * this.H) / 1100);
    for (let i = 0; i < count; i++) {
      const a = 0.08 + 0.52 * rand();
      st.fillStyle = `rgba(205, 228, 248, ${a.toFixed(2)})`;
      const s = 0.3 + rand() * 1.5;
      st.fillRect(rand() * this.W, rand() * this.H, s, s);
    }
    this.requestRender();
  }

  updateCamera() { this.camera.update(); }
  getEffectiveExag() { return this.camera.getEffectiveExag(); }
  projectUnit(nx, ny, nz, elevM = 0) { return this.camera.projectUnit(nx, ny, nz, elevM); }
  projectPoint(latDeg, lonDeg, elevM = 0) { return this.camera.projectPoint(latDeg, lonDeg, elevM); }
  screenToLatLon(sx, sy, useTerrain = false) {
    return this.camera.screenToLatLon(sx, sy, useTerrain, (la, lo) => this.sampleElevationM(la, lo));
  }
  getCenterZoom(lat = this.lat, dist = this.dist) { return this.camera.getCenterZoom(lat, dist); }
  selectVisibleTiles() { return this.camera.selectVisibleTiles(); }

  render() {
    const gl = this.gl;
    if (!gl || gl.isContextLost() || this.contextLost || !this.ready) return;
    const tRender0 = performance.now();
    this.camera.update();
    const isMoving = this.camera.isMoving(tRender0);

    // Settle the camera before requesting detailed blocks along its path.
    if (isMoving && !this.camera.spin) {
      clearTimeout(this.detailTimer);
      this.detailTimer = setTimeout(()=>this.requestRender(),200);
    }
    this.surface.plan(isMoving);
    this.demTiles.beginFrame(isMoving);
    this.satTiles.beginFrame(isMoving);
    this.borderTiles.beginFrame();
    this.landTiles.beginFrame();
    this.hydroTiles.beginFrame();

    const pw = this.canvas.width;
    const ph = this.canvas.height;
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    gl.useProgram(this.atmosProg);
    gl.uniformMatrix4fv(this.uAtmos.uViewProj, false, this.camera.viewProj);
    gl.uniform3fv(this.uAtmos.uCamEye, this.camera.camEye);
    gl.uniform3fv(this.uAtmos.uSunDir, this.camera.sunDir);
    gl.bindVertexArray(this.atmosVao);
    gl.drawElements(gl.TRIANGLES, this.atmosIndexCount, gl.UNSIGNED_SHORT, 0);

    gl.cullFace(gl.BACK);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    const effExag = this.camera.getEffectiveExag();
    const bindShared = (u) => {
      gl.uniformMatrix4fv(u.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(u.uExag, effExag);
      gl.uniform1f(u.uBaseExag, this.camera.exaggeration);
      gl.uniform3fv(u.uCamEye, this.camera.camEye);
      gl.uniform3fv(u.uSunDir, this.camera.sunDir);
      gl.uniform1f(u.uCamDist, this.camera.dist);
      gl.uniform1f(u.uCamPitch, this.camera.pitch);
      gl.uniform1i(u.uBasemapMode, this.basemapMode);
      gl.uniform1f(u.uClimateOpacity, this.climateOpacity);
      gl.uniform1f(u.uSmoothClimate, this.smoothClimate ? 1.0 : 0.0);
      gl.uniform1f(u.uShowIsolines, this.showIsolines ? 1.0 : 0.0);
      gl.uniform1f(u.uShowHydro, this.showHydro ? 1.0 : 0.0);
      gl.uniform1f(u.uShowSnow, this.showSnow ? 1.0 : 0.0);
      gl.uniform1f(u.uShowAdmin0, this.showAdmin0 ? 1.0 : 0.0);
      gl.uniform1f(u.uShowAdmin1, this.showAdmin1 ? 1.0 : 0.0);
      gl.uniform1f(u.uThresholdMin, this.thresholdMin);
      gl.uniform1f(u.uAltShader, this.altitudeShader ? 1.0 : 0.0);
      gl.uniform1f(u.uAltExp, this.altExponent);
      gl.uniform1f(u.uAltStartM, this.altStartM);

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texBaseDem);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texBaseDem); gl.uniform1i(u.uBaseDemTex, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.texBlueMarble);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.texBlueMarble); gl.uniform1i(u.uBlueMarbleTex, 3);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.texLandMask); gl.uniform1i(u.uLandMaskTex, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.texClimate); gl.uniform1i(u.uClimateTex, 5);
      gl.uniform1i(u.uDemTex, 0);
      gl.uniform1i(u.uSatTex, 2);
      gl.uniform1i(u.uBorderTex, 6);
      gl.uniform1i(u.uLandTileTex, 7);
      gl.uniform1i(u.uHydroTex, 8);
    };

    const eye = this.camera.camEye;
    const dEye = Math.hypot(eye[0], eye[1], eye[2]) || 1;
    const eyeLatDeg = Math.asin(clamp(eye[2] / dEye, -1, 1)) * (180 / Math.PI);
    const horDeg = Math.acos(clamp(1 / dEye, -1, 1)) * (180 / Math.PI);
    const drawNorthCap = eyeLatDeg + horDeg > 84.5;
    const drawSouthCap = eyeLatDeg - horDeg < -84.5;
    if (drawNorthCap || drawSouthCap) {
      gl.useProgram(this.polarProg);
      bindShared(this.uPolar);
      gl.uniform1f(this.uPolar.uTileZ, 2.0);
      gl.uniform1f(this.uPolar.uDemTileZ, 2.0);
      gl.uniform1f(this.uPolar.uHasDem, 0.0);
      gl.uniform1f(this.uPolar.uHasSat, 0.0);
      gl.uniform1f(this.uPolar.uSatTileZ, 0.0);
      gl.uniform1f(this.uPolar.uHasBorder, 0.0);
      gl.uniform1f(this.uPolar.uHasLandTile, 0.0);
      gl.uniform1f(this.uPolar.uHasHydro, 0.0);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.texBorderEmpty);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.landTiles.emptyTex);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this.hydroTiles.emptyTex);
      if (drawNorthCap) {
        gl.bindVertexArray(this.northCap.vao);
        gl.drawElements(gl.TRIANGLES, this.northCap.count, gl.UNSIGNED_SHORT, 0);
      }
      if (drawSouthCap) {
        gl.bindVertexArray(this.southCap.vao);
        gl.drawElements(gl.TRIANGLES, this.southCap.count, gl.UNSIGNED_SHORT, 0);
      }
    }

    const tiles = this.camera.selectVisibleTiles();
    const packLoading = !!this.demTiles.localProvider?.hasLoadingPack?.();
    const allowNetFetch = !isMoving && !packLoading;
    const allowSatFetch = !isMoving;
    this.demTiles.maxInflight = this.basemapMode !== 0 || this.satTiles.inflight === 0 ? 4 : 2;
    this.satTiles.maxInflight = 12;

    if (this.demTiles.activeControllers.size > 0 || this.satTiles.activeControllers.size > 0) {
      const keepKeys = new Set();
      for (let i = 0; i < tiles.length; i++) {
        let [kz, kx, ky] = tiles[i];
        while (kz >= 0) {
          keepKeys.add(`${kz}/${kx}/${ky}`);
          kz--;
          kx >>= 1;
          ky >>= 1;
        }
      }
      this.demTiles.abortStale(keepKeys);
      this.satTiles.abortStale(keepKeys);
    }

    const maxNetZ = this.camera.dist < 0.04 ? 9 : 8;
    const zCenter = this.camera.getCenterZoom(this.camera.lat, this.camera.dist);
    const localDem = this.demTiles.localProvider;
    // A city search stops at 0.22. Only request finer relief as the
    // visitor zooms past that view, even on a high-DPI display.
    const maxLocalZ = localZoomLimit(this.camera.dist);
    const demOpts = { isMoving, maxNetZ, maxLocalZ, coarseZ: 7, coarseThresholdZ: 7, skipOcean: true };
    const satOpts = { maxNetZ, coarseZ: 5, coarseThresholdZ: 4, midCoarseZ: 6, midCoarseThresholdZ: 6 };
    gl.useProgram(this.tileProg);
    bindShared(this.uTile);
    this.surface.bind(this.uTile,tRender0);
    let boundVao = null;
    let lastTex0 = this.texBaseDem;
    let lastTex2 = this.texBlueMarble;
    let lastTex6 = null;
    let lastTex7 = null;
    let lastTex8 = null;

    for (let i = 0; i < tiles.length; i++) {
      const [z, x, y] = tiles[i];
      const useLo = z <= zCenter - 2 || Boolean(localDem?.isPureOceanTile?.(z, x, y));
      const wantMesh = useLo ? this.tileVaoLo : this.tileVaoHi;
      if (boundVao !== wantMesh.vao) {
        boundVao = wantMesh.vao;
        gl.bindVertexArray(boundVao);
      }
      gl.uniform3f(this.uTile.uTile, z, x, y);
      gl.uniform1f(this.uTile.uTileZ, z);

      const demRes = z >= 1
        ? this.demTiles.findBestWithFallback(z, x, y, allowNetFetch, demOpts)
        : null;
      if (demRes) {
        if (lastTex0 !== demRes.tex) {
          lastTex0 = demRes.tex;
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, demRes.tex);
        }
        gl.uniform1f(this.uTile.uHasDem, 1.0);
        gl.uniform1f(this.uTile.uDemTileZ, demRes.z);
        gl.uniform4f(this.uTile.uDemUvXform, demRes.offX, demRes.offY, demRes.scale, 0);
      } else {
        gl.uniform1f(this.uTile.uHasDem, 0.0);
        gl.uniform1f(this.uTile.uDemTileZ, z);
        gl.uniform4f(this.uTile.uDemUvXform, 0, 0, 1, 0);
      }

      const satRes = this.basemapMode === 0 && z >= 1
        ? this.satTiles.findBestWithFallback(z, x, y, allowSatFetch, satOpts)
        : null;
      if (satRes) {
        if (lastTex2 !== satRes.tex) {
          lastTex2 = satRes.tex;
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, satRes.tex);
        }
        gl.uniform1f(this.uTile.uHasSat, 1.0);
        gl.uniform1f(this.uTile.uSatTileZ, satRes.z);
        gl.uniform4f(this.uTile.uSatUvXform, satRes.offX, satRes.offY, satRes.scale, 0);
      } else {
        gl.uniform1f(this.uTile.uHasSat, 0.0);
        gl.uniform1f(this.uTile.uSatTileZ, 0.0);
        gl.uniform4f(this.uTile.uSatUvXform, 0, 0, 1, 0);
      }

      const borderRes = this.borderTiles.hasData && (this.showAdmin0 || this.showAdmin1)
        ? this.borderTiles.findBestWithFallback(z, x, y, true, isMoving)
        : null;
      if (borderRes) {
        if (lastTex6 !== borderRes.tex) {
          lastTex6 = borderRes.tex;
          gl.activeTexture(gl.TEXTURE6);
          gl.bindTexture(gl.TEXTURE_2D, borderRes.tex);
        }
        gl.uniform1f(this.uTile.uHasBorder, 1.0);
        gl.uniform4f(this.uTile.uBorderUvXform, borderRes.offX, borderRes.offY, borderRes.scale, 0);
      } else {
        if (lastTex6 !== this.texBorderEmpty) {
          lastTex6 = this.texBorderEmpty;
          gl.activeTexture(gl.TEXTURE6);
          gl.bindTexture(gl.TEXTURE_2D, this.texBorderEmpty);
        }
        gl.uniform1f(this.uTile.uHasBorder, 0.0);
        gl.uniform4f(this.uTile.uBorderUvXform, 0, 0, 1, 0);
      }

      const landRes = z >= 3 && this.landTiles.hasData
        ? this.landTiles.findBestWithFallback(z, x, y, true, isMoving)
        : null;
      if (landRes) {
        if (lastTex7 !== landRes.tex) {
          lastTex7 = landRes.tex;
          gl.activeTexture(gl.TEXTURE7);
          gl.bindTexture(gl.TEXTURE_2D, landRes.tex);
        }
        gl.uniform1f(this.uTile.uHasLandTile, 1.0);
        gl.uniform4f(this.uTile.uLandUvXform, landRes.offX, landRes.offY, landRes.scale, 0);
      } else {
        if (lastTex7 !== this.landTiles.emptyTex) {
          lastTex7 = this.landTiles.emptyTex;
          gl.activeTexture(gl.TEXTURE7);
          gl.bindTexture(gl.TEXTURE_2D, this.landTiles.emptyTex);
        }
        gl.uniform1f(this.uTile.uHasLandTile, 0.0);
        gl.uniform4f(this.uTile.uLandUvXform, 0, 0, 1, 0);
      }

      const hydroRes = this.hydroTiles.hasData && (this.showHydro || this.showSnow)
        ? this.hydroTiles.findBestWithFallback(z, x, y, true, isMoving)
        : null;
      if (hydroRes) {
        if (lastTex8 !== hydroRes.tex) {
          lastTex8 = hydroRes.tex;
          gl.activeTexture(gl.TEXTURE8);
          gl.bindTexture(gl.TEXTURE_2D, hydroRes.tex);
        }
        gl.uniform1f(this.uTile.uHasHydro, 1.0);
        gl.uniform4f(this.uTile.uHydroUvXform, hydroRes.offX, hydroRes.offY, hydroRes.scale, 0);
      } else {
        if (lastTex8 !== this.hydroTiles.emptyTex) {
          lastTex8 = this.hydroTiles.emptyTex;
          gl.activeTexture(gl.TEXTURE8);
          gl.bindTexture(gl.TEXTURE_2D, this.hydroTiles.emptyTex);
        }
        gl.uniform1f(this.uTile.uHasHydro, 0.0);
        gl.uniform4f(this.uTile.uHydroUvXform, 0, 0, 1, 0);
      }

      gl.drawElements(gl.TRIANGLES, wantMesh.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);

    // Flush prioritized worker batches off the critical draw path
    this.demTiles.flushQueue(isMoving);
    if (this.borderTiles.hasData && (this.showAdmin0 || this.showAdmin1)) this.borderTiles.flushQueue(isMoving);
    if (this.landTiles.hasData) this.landTiles.flushQueue(isMoving);
    if (this.hydroTiles.hasData && (this.showHydro || this.showSnow)) this.hydroTiles.flushQueue(isMoving);

    this.demTiles.evict();
    this.satTiles.evict();
    this.borderTiles.evict();
    this.landTiles.evict();
    this.hydroTiles.evict();

    this.renderMs = performance.now() - tRender0;
    if (this.callbacks.onFrame) {
      this.callbacks.onFrame(tiles.length, {
        tileCount: tiles.length,
        dist: this.camera.dist,
        lat: this.camera.lat,
        lon: this.camera.lon,
        pitch: this.camera.pitch,
      });
    }
  }

  requestRender() {
    if (this.frameReq) return;
    this.frameReq = requestAnimationFrame(() => {
      this.frameReq = 0;
      this.render();
    });
  }

  stopMotion() { this.camera.stopMotion(); }
  toggleSpin() { this.camera.toggleSpin(() => this.requestRender()); }
  zoomBy(factor, cursorXY = null) { this.camera.zoomBy(factor, cursorXY); }
  flyTo(lat, lon, dist, pitch = this.camera.pitch, heading = this.camera.heading, ms = 720) {
    this.camera.flyTo(
      lat,
      lon,
      dist,
      pitch,
      heading,
      ms,
      (la, lo, destZ, destination) => {
        if(this.ready&&this.gl&&!this.contextLost){
          this.surface.plan(false,{lat:la,lon:lo,dist:Math.max(.0042,destination),pitch,heading});
        }
        this.demTiles?.localProvider?.ensureRegionForLatLon?.(la, lo, Math.min(destZ,localZoomLimit(destination)));
        this.demTiles?.abortStale?.(new Set());
        this.satTiles?.abortStale?.(new Set());
      },
      () => this.requestRender()
    );
  }

  bindInputs() {
    const targetEl = this.callbacks.inputCanvas || this.canvas;
    this.camera.bindInputs(targetEl, this.stage, () => this.requestRender(), {
      sampleElevFn: (la, lo) => this.sampleElevationM(la, lo),
      onStartFly: (la, lo, destZ, destination) => {
        this.demTiles?.localProvider?.ensureRegionForLatLon?.(la, lo, Math.min(destZ,localZoomLimit(destination)));
        this.demTiles?.abortStale?.(new Set());
        this.satTiles?.abortStale?.(new Set());
      },
    });
  }
}
