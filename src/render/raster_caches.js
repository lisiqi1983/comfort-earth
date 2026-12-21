/**
 * Streaming WebGL2 tile layer managers backed by TilePyramidCache and ESM Web Workers
 * (dem_worker.js via TerrainStore + vector_worker.js via VectorWorkerBridge).
 * Zero DOM dependencies, zero window globals.
 */
import {
  queryAnisotropy,
  makeSolidTex,
  createRgbByteTex,
  updateRgbSubTex,
  createSourceTex,
  createTypedTex,
  TilePyramidCache,
} from './tile_pyramid.js';
import {
  parseBordersBinary,
  buildBorderBuckets,
  drawBorderTile,
  parseLandBinary,
  buildLandBuckets,
  drawLandTile,
  seedLandMask025FromParsed,
  parseHydroBinary,
  buildHydroBuckets,
  HYDRO_CANVAS,
  rasterHydroTile,
  packCanvasPixels,
} from '../data/codecs/carto_parsers.js';

function bucketHit(hasBucket, z, x, y) {
  if (!hasBucket) return true;
  if (z >= 5) {
    const shift = z - 5;
    const cx = x >> shift;
    const cy = y >> shift;
    return hasBucket[cy * 32 + cx] !== 0;
  }
  const sh = 5 - z;
  const cx0 = x << sh;
  const cx1 = ((x + 1) << sh) - 1;
  const cy0 = y << sh;
  const cy1 = ((y + 1) << sh) - 1;
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowBase = cy * 32;
    for (let cx = cx0; cx <= cx1; cx++) {
      if (hasBucket[rowBase + cx] !== 0) return true;
    }
  }
  return false;
}

export class DemTileLayer {
  constructor(gl, urlTemplate, onReady = null) {
    this.gl = gl;
    this.urlTemplate = urlTemplate;
    this.onReady = onReady;
    this.cache = new TilePyramidCache(gl, { maxTiles: 560, maxEntries: 1200, pinMaxZ: 2 });
    this.activeControllers = new Map();
    this.inflight = 0;
    this.maxInflight = 4;
    this.pendingMore = false;
    this._localProvider = null;
    this._workerQueue = new Map(); // key -> { z, x, y, key, prio }
    this._workerInflightKeys = new Set();
    this._workerBatchesInflight = 0;
    this._preseedGen = 0;
    this._padBuf = new Uint8Array(260 * 260 * 3);
    this._tmpCanvas = null;
    this._tmpCtx = null;
    this.baseReadyPromise = Promise.resolve(false);
  }

  _extractDemEdges(rgb) {
    const top = new Uint8Array(2 * 256 * 3);
    const bottom = new Uint8Array(2 * 256 * 3);
    const left = new Uint8Array(256 * 2 * 3);
    const right = new Uint8Array(256 * 2 * 3);
    const tl = new Uint8Array(2 * 2 * 3);
    const tr = new Uint8Array(2 * 2 * 3);
    const bl = new Uint8Array(2 * 2 * 3);
    const br = new Uint8Array(2 * 2 * 3);
    const ROW = 256 * 3;
    top.set(rgb.subarray(0, 2 * ROW), 0);
    bottom.set(rgb.subarray(254 * ROW, 256 * ROW), 0);
    for (let y = 0; y < 256; y++) {
      const rBase = y * ROW;
      const lrBase = y * 6;
      for (let i = 0; i < 6; i++) {
        left[lrBase + i] = rgb[rBase + i];
        right[lrBase + i] = rgb[rBase + (254 * 3) + i];
      }
    }
    for (let r = 0; r < 2; r++) {
      const rTop = r * ROW;
      const rBot = (254 + r) * ROW;
      const d = r * 6;
      for (let i = 0; i < 6; i++) {
        tl[d + i] = rgb[rTop + i];
        tr[d + i] = rgb[rTop + (254 * 3) + i];
        bl[d + i] = rgb[rBot + i];
        br[d + i] = rgb[rBot + (254 * 3) + i];
      }
    }
    return { top, bottom, left, right, tl, tr, bl, br };
  }

  _copyRectToPad(src, w, h, x0, y0) {
    const pad = this._padBuf;
    const srcStride = w * 3;
    const dstStride = 260 * 3;
    for (let r = 0; r < h; r++) {
      const sOff = r * srcStride;
      const dOff = (y0 + r) * dstStride + x0 * 3;
      pad.set(src.subarray(sOff, sOff + srcStride), dOff);
    }
  }

  _bmpToRgb256(bmp) {
    if (!this._tmpCanvas) {
      this._tmpCanvas = document.createElement('canvas');
      this._tmpCanvas.width = 256;
      this._tmpCanvas.height = 256;
      this._tmpCtx = this._tmpCanvas.getContext('2d', { willReadFrequently: true });
    }
    this._tmpCtx.clearRect(0, 0, 256, 256);
    this._tmpCtx.drawImage(bmp, 0, 0, 256, 256);
    const rgba = this._tmpCtx.getImageData(0, 0, 256, 256).data;
    const rgb = new Uint8Array(256 * 256 * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i];
      rgb[j + 1] = rgba[i + 1];
      rgb[j + 2] = rgba[i + 2];
    }
    return rgb;
  }

  _uploadPaddedDem(z, x, y, rgb) {
    const pad = this._padBuf;
    const SRC_ROW = 256 * 3;
    const PAD_ROW = 260 * 3;

    // Interior 256x256 + clamp left/right 2px gutters
    for (let r = 0; r < 256; r++) {
      const sOff = r * SRC_ROW;
      const dRow = (r + 2) * PAD_ROW;
      pad.set(rgb.subarray(sOff, sOff + SRC_ROW), dRow + 6);
      const r0 = rgb[sOff], g0 = rgb[sOff + 1], b0 = rgb[sOff + 2];
      pad[dRow] = r0; pad[dRow + 1] = g0; pad[dRow + 2] = b0;
      pad[dRow + 3] = r0; pad[dRow + 4] = g0; pad[dRow + 5] = b0;
      const eOff = sOff + 255 * 3;
      const r1 = rgb[eOff], g1 = rgb[eOff + 1], b1 = rgb[eOff + 2];
      const pEnd = dRow + 258 * 3;
      pad[pEnd] = r1; pad[pEnd + 1] = g1; pad[pEnd + 2] = b1;
      pad[pEnd + 3] = r1; pad[pEnd + 4] = g1; pad[pEnd + 5] = b1;
    }
    // Clamp top/bottom 2px rows (including corners)
    pad.set(pad.subarray(2 * PAD_ROW, 3 * PAD_ROW), 0);
    pad.set(pad.subarray(2 * PAD_ROW, 3 * PAD_ROW), PAD_ROW);
    pad.set(pad.subarray(257 * PAD_ROW, 258 * PAD_ROW), 258 * PAD_ROW);
    pad.set(pad.subarray(257 * PAD_ROW, 258 * PAD_ROW), 259 * PAD_ROW);

    const edges = this._extractDemEdges(rgb);
    const n = 1 << z;
    if (n === 1) {
      // z=0 wraps east-west around the antimeridian
      this._copyRectToPad(edges.right, 2, 256, 0, 2);
      this._copyRectToPad(edges.left, 2, 256, 258, 2);
    } else {
      const xW = (x - 1 + n) & (n - 1);
      const xE = (x + 1) & (n - 1);
      const gl = this.gl;
      const stitchSide = (nx, ny, padX, padY, w, h, getNbrSrc, subX, subY, selfSrc) => {
        const nbr = this.cache.entries.get(`${z}/${nx}/${ny}`);
        if (nbr && nbr.state === 'ready' && nbr.tex && nbr.edges) {
          this._copyRectToPad(getNbrSrc(nbr.edges), w, h, padX, padY);
          updateRgbSubTex(gl, nbr.tex, subX, subY, w, h, selfSrc);
        }
      };

      stitchSide(xW, y, 0, 2, 2, 256, (e) => e.right, 258, 2, edges.left);
      stitchSide(xE, y, 258, 2, 2, 256, (e) => e.left, 0, 2, edges.right);
      if (y > 0) {
        const yN = y - 1;
        stitchSide(x, yN, 2, 0, 256, 2, (e) => e.bottom, 2, 258, edges.top);
        stitchSide(xW, yN, 0, 0, 2, 2, (e) => e.br, 258, 258, edges.tl);
        stitchSide(xE, yN, 258, 0, 2, 2, (e) => e.bl, 0, 258, edges.tr);
      }
      if (y + 1 < n) {
        const yS = y + 1;
        stitchSide(x, yS, 2, 258, 256, 2, (e) => e.top, 2, 0, edges.bottom);
        stitchSide(xW, yS, 0, 258, 2, 2, (e) => e.tr, 258, 0, edges.bl);
        stitchSide(xE, yS, 258, 258, 2, 2, (e) => e.tl, 0, 0, edges.br);
      }
    }

    const tex = createRgbByteTex(this.gl, 260, 260, pad, this.gl.NEAREST);
    const entry = this.cache.setReady(`${z}/${x}/${y}`, z, tex);
    entry.edges = edges;
  }

  get entries() { return this.cache.entries; }
  get realCount() { return this.cache.realCount; }
  get maxTiles() { return this.cache.maxTiles; }
  get workerActive() { return !!this._localProvider?.getStats?.().workerOffloaded; }
  get localProvider() { return this._localProvider; }

  set localProvider(provider) {
    this._localProvider = provider || null;
    this._workerQueue.clear();
    if (this._localProvider && this._localProvider.getTileStatus?.(0, 0, 0) === 'ready') {
      this.baseReadyPromise = this.preseedBase();
    }
  }

  async preseedBase() {
    if (!this._localProvider) return false;
    const gen = ++this._preseedGen;
    const tiles = [];
    for (let z = 0; z <= 2; z++) {
      const n = 1 << z;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const k = `${z}/${x}/${y}`;
          if (!this.cache.entries.has(k) && this._localProvider.getTileStatus(z, x, y) === 'ready') {
            tiles.push([z, x, y]);
          }
        }
      }
    }
    if (tiles.length === 0) return true;
    const resList = await this._localProvider.decodeBatchAsync(tiles);
    if (gen !== this._preseedGen || !this.gl || this.gl.isContextLost()) return false;
    let uploaded = 0;
    for (const item of resList) {
      if (item?.status === 'ready' && item.rgb) {
        this._uploadPaddedDem(item.z, item.x, item.y, item.rgb);
        uploaded++;
      }
    }
    if (uploaded > 0 && this.onReady) this.onReady();
    return true;
  }

  beginFrame(isMoving = false) {
    this.cache.beginFrame();
    this._moving = isMoving;
    this.pendingMore = false;
    this._workerQueue.clear();
  }

  abortStale(keepKeys) {
    if (this.activeControllers.size === 0) return;
    for (const [k, ctrl] of this.activeControllers) {
      if (keepKeys.has(k)) continue;
      const ent = this.cache.entries.get(k);
      if (ent && ent.z !== undefined && ent.z <= this.cache.pinMaxZ) continue;
      ctrl.abort();
    }
  }

  _enqueueWorkerTile(z, x, y, prio) {
    const key = `${z}/${x}/${y}`;
    if (this.cache.entries.has(key) || this._workerInflightKeys.has(key)) return;
    const cur = this._workerQueue.get(key);
    if (!cur || prio > cur.prio) {
      this._workerQueue.set(key, { z, x, y, key, prio });
    }
  }

  _fetchNetTile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this.inflight >= this.maxInflight) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const entry = { tex: null, state: 'loading', isSingleton: false, isEmpty: false, lastUsed: this.cache.frameId, z };
    this.cache.entries.set(key, entry);
    this.inflight++;
    if (controller) this.activeControllers.set(key, controller);
    const url = this.urlTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    (async () => {
      let bmp = null;
      try {
        const resp = url.startsWith('/tiles/') ? {status:204} : await fetch(url, controller ? {signal:controller.signal} : undefined);
        if (resp.status === 204 || !resp.ok) {
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
          return;
        }
        const blob = await resp.blob();
        if (controller?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        bmp = await createImageBitmap(blob);
        if (controller?.signal.aborted || !this.gl || this.gl.isContextLost() || this.cache.entries.get(key) !== entry || bmp.width === 0) {
          if (controller?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
          return;
        }
        const rgb = this._bmpToRgb256(bmp);
        this._uploadPaddedDem(z, x, y, rgb);
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (this.cache.entries.get(key) === entry) this.cache.entries.delete(key);
        } else {
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
        }
      } finally {
        if (bmp && typeof bmp.close === 'function') {
          try { bmp.close(); } catch {}
        }
        if (controller && this.activeControllers.get(key) === controller) {
          this.activeControllers.delete(key);
        }
        this.inflight = Math.max(0, this.inflight - 1);
        if (this.onReady) this.onReady();
      }
    })();
    return entry;
  }

  findBestWithFallback(z, x, y, allowNetFetch, opts = null) {
    const key = `${z}/${x}/${y}`;
    const exact = this.cache.touch(key);
    if (exact && exact.state === 'ready') {
      return { tex: exact.tex, offX: 0, offY: 0, scale: 1, z };
    }

    let best = this.cache.findAncestor(z, x, y);
    const lp = this._localProvider;
    if (lp?.cfg?.blocks && z>3) {
      if (opts?.isMoving) return best;
      // Even for a finer mesh request the best locally available parent.
      const limit=Math.min(lp.maxZ,opts?.maxLocalZ ?? lp.maxZ);
      if (z>limit) {
        const shift=z-limit;
        const parent=this.findBestWithFallback(limit,x>>shift,y>>shift,false,opts);
        if (!parent) return best;
        const scale=1/(1<<(z-parent.z));
        return {tex:parent.tex,z:parent.z,scale,offX:(x*scale)%1,offY:(y*scale)%1};
      }
    }

    if (lp && lp.coversZoom(z)) {
      const st = lp.getTileStatus(z, x, y);
      if (st === 'pending') {
        lp.ensureTilePack(z, x, y);
      } else if (st === 'ready' && !exact) {
        this._enqueueWorkerTile(z, x, y, z <= 5 ? 600 - z : 200 - z);
      }
      if (!best || best.z < 5) {
        const cz = Math.min(5, z - 1);
        if (cz >= 1) {
          const shift = z - cz;
          const cx = x >> shift;
          const cy = y >> shift;
          const cst = lp.getTileStatus(cz, cx, cy);
          if (cst === 'pending') lp.ensureTilePack(cz, cx, cy);
          else if (cst === 'ready') this._enqueueWorkerTile(cz, cx, cy, 1000 - cz);
        }
      }
    } else if (allowNetFetch && !exact) {
      if (!(opts?.skipOcean && lp?.isPureOceanTile?.(z, x, y))) {
        let reqZ = opts?.maxNetZ ? Math.min(z, opts.maxNetZ) : z;
        if (opts?.coarseZ && reqZ > opts.coarseZ && (!best || best.z < opts.coarseThresholdZ)) {
          reqZ = opts.coarseZ;
        }
        const shift = z - reqZ;
        const rx = x >> shift;
        const ry = y >> shift;
        const rKey = `${reqZ}/${rx}/${ry}`;
        const existing = this.cache.touch(rKey);
        if (!existing || (existing.state === 'error' && performance.now() >= (existing.retryAfter || Infinity))) {
          if (existing?.state === 'error') this.cache.entries.delete(rKey);
          this._fetchNetTile(reqZ, rx, ry);
        }
      }
    }

    return best;
  }

  flushQueue(isMoving = false) {
    const lp = this._localProvider;
    if (!lp || this._workerQueue.size === 0) return;
    if (this._workerBatchesInflight >= 2) return;

    const batchCap = isMoving ? 2 : 10;
    const sorted = [...this._workerQueue.values()].sort((a, b) => b.prio - a.prio);
    const batch = sorted.slice(0, batchCap);
    for (const item of batch) {
      this._workerQueue.delete(item.key);
      this._workerInflightKeys.add(item.key);
    }

    this._workerBatchesInflight++;
    lp.decodeBatchAsync(batch.map((b) => [b.z, b.x, b.y]))
      .then((resList) => {
        if (!this.gl || this.gl.isContextLost()) return;
        let uploaded = 0;
        for (const res of resList) {
          const k = `${res.z}/${res.x}/${res.y}`;
          this._workerInflightKeys.delete(k);
          if (res.status === 'ready' && res.rgb) {
            this._uploadPaddedDem(res.z, res.x, res.y, res.rgb);
            uploaded++;
          }
        }
        if (uploaded > 0 && this.onReady) this.onReady();
      })
      .catch(() => {
        for (const item of batch) this._workerInflightKeys.delete(item.key);
      })
      .finally(() => {
        this._workerBatchesInflight = Math.max(0, this._workerBatchesInflight - 1);
        if (this._workerQueue.size > 0 && this.onReady) this.onReady();
      });
  }

  evict() {
    this.cache.evict();
  }
}

export class SatTileLayer {
  constructor(gl, urlTemplate, onReady = null) {
    this.gl = gl;
    this.urlTemplate = urlTemplate;
    this.onReady = onReady;
    this.cache = new TilePyramidCache(gl, { maxTiles: 440, maxEntries: 900, pinMaxZ: 1 });
    this.activeControllers = new Map();
    this.inflight = 0;
    this.maxInflight = 12;
    const { extAniso, maxAniso } = queryAnisotropy(gl);
    this.extAniso = extAniso;
    this.maxAniso = maxAniso;

    this.baseReadyPromise = Promise.resolve(false);
  }

  get entries() { return this.cache.entries; }
  get realCount() { return this.cache.realCount; }
  get maxTiles() { return this.cache.maxTiles; }

  beginFrame() {
    this.cache.beginFrame();
  }

  abortStale(keepKeys) {
    if (this.activeControllers.size === 0) return;
    for (const [k, ctrl] of this.activeControllers) {
      if (keepKeys.has(k)) continue;
      const ent = this.cache.entries.get(k);
      if (ent && ent.z !== undefined && ent.z <= this.cache.pinMaxZ) continue;
      ctrl.abort();
    }
  }

  _fetchBase(z, x, y) {
    return new Promise((resolve) => {
      this._request(z, x, y, true, resolve);
    });
  }

  _request(z, x, y, force = false, onDone = null) {
    const key = `${z}/${x}/${y}`;
    const existing = this.cache.touch(key);
    if (existing) {
      if (existing.state === 'error' && performance.now() >= (existing.retryAfter || Infinity)) {
        this.cache.entries.delete(key);
      } else {
        if (onDone) onDone();
        return existing;
      }
    }
    if (!force && this.inflight >= this.maxInflight) {
      if (onDone) onDone();
      return null;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const entry = { tex: null, state: 'loading', isSingleton: false, isEmpty: false, lastUsed: this.cache.frameId, z };
    this.cache.entries.set(key, entry);
    this.inflight++;
    if (controller) this.activeControllers.set(key, controller);
    const url = this.urlTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    (async () => {
      let bmp = null;
      try {
        const resp = url.startsWith('/tiles/') ? {status:204} : await fetch(url, controller ? {signal:controller.signal} : undefined);
        if (resp.status === 204 || !resp.ok) {
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
          return;
        }
        const blob = await resp.blob();
        if (controller?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        bmp = await createImageBitmap(blob);
        if (controller?.signal.aborted || !this.gl || this.gl.isContextLost() || this.cache.entries.get(key) !== entry || bmp.width === 0) {
          if (controller?.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
          return;
        }
        const tex = createSourceTex(this.gl, bmp, {
          isRgb: true,
          filter: this.gl.LINEAR_MIPMAP_LINEAR,
          useMipmap: true,
          extAniso: this.extAniso,
          maxAniso: this.maxAniso,
        });
        this.cache.setReady(key, z, tex);
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (this.cache.entries.get(key) === entry) this.cache.entries.delete(key);
        } else {
          entry.state = 'error';
          entry.retryAfter = performance.now() + 15000;
        }
      } finally {
        if (bmp && typeof bmp.close === 'function') {
          try { bmp.close(); } catch {}
        }
        if (controller && this.activeControllers.get(key) === controller) {
          this.activeControllers.delete(key);
        }
        this.inflight = Math.max(0, this.inflight - 1);
        if (this.onReady) this.onReady();
        if (onDone) onDone();
      }
    })();
    return entry;
  }

  findBestWithFallback(z, x, y, allowFetch, opts = null) {
    const key = `${z}/${x}/${y}`;
    const exact = this.cache.touch(key);
    if (exact && exact.state === 'ready') {
      return { tex: exact.tex, offX: 0, offY: 0, scale: 1, z };
    }
    const best = this.cache.findAncestor(z, x, y);
    if (allowFetch && !exact) {
      let reqZ = opts?.maxNetZ ? Math.min(z, opts.maxNetZ) : z;
      if (opts?.coarseZ && reqZ > opts.coarseZ && (!best || best.z < opts.coarseThresholdZ)) {
        reqZ = opts.coarseZ;
      } else if (opts?.midCoarseZ && reqZ > opts.midCoarseZ && (!best || best.z < opts.midCoarseThresholdZ)) {
        reqZ = opts.midCoarseZ;
      }
      const shift = z - reqZ;
      const rx = x >> shift;
      const ry = y >> shift;
      const rKey = `${reqZ}/${rx}/${ry}`;
      const existing = this.cache.touch(rKey);
      if (!existing || (existing.state === 'error' && performance.now() >= (existing.retryAfter || Infinity))) {
        this._request(reqZ, rx, ry, false);
      }
    }
    return best;
  }

  evict() {
    this.cache.evict();
  }
}

export class VectorWorkerBridge {
  constructor() {
    this.worker = null;
    this.workerActive = false;
    this._nextId = 1;
    this._pending = new Map();

    // Main-thread fallback state if OffscreenCanvas or Module Worker is unavailable
    this._fb = {
      borderData: null, borderIdx: null,
      landData: null, landIdx: null,
      hydroData: null, hydroIdx: null,
      stampRef: { val: 0 },
      canvases: {},
      ctxs: {},
      rawBuffers: {},
    };

    const hasOffscreen = typeof OffscreenCanvas !== 'undefined';
    if (typeof Worker !== 'undefined' && hasOffscreen) {
      try {
        this.worker = new Worker(new URL('../data/workers/vector_worker.js', import.meta.url), { type: 'module' });
        this.worker.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || !msg.id) return;
          const req = this._pending.get(msg.id);
          if (!req) return;
          this._pending.delete(msg.id);
          if (msg.ok) req.resolve(msg);
          else req.reject(new Error(msg.error || 'VectorWorker error'));
        };
        this.worker.onerror = () => {
          this.workerActive = false;
          for (const req of this._pending.values()) req.reject(new Error('VectorWorker error'));
          this._pending.clear();
        };
        this.workerActive = true;
      } catch {
        this.worker = null;
        this.workerActive = false;
      }
    }
  }

  _call(type, payload = {}, transfer = []) {
    if (!this.worker) return null;
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, ...payload }, transfer);
    });
  }

  async setData(layer, arrayBuffer) {
    this._fb.rawBuffers[layer] = arrayBuffer;
    if (this.worker && this.workerActive) {
      try {
        const type = layer === 'border' ? 'setBorder' : layer === 'land' ? 'setLand' : 'setHydro';
        return await this._call(type, { buffer: arrayBuffer });
      } catch {
        this.workerActive = false;
      }
    }
    const buf = this._fb.rawBuffers[layer] || arrayBuffer;
    const fb = this._fb;
    if (layer === 'border') {
      fb.borderData = parseBordersBinary(buf);
      fb.borderIdx = buildBorderBuckets(fb.borderData);
      const hasData = !!(fb.borderData && fb.borderData.numFeatures > 0);
      const hasBucket = new Uint8Array(1024);
      if (hasData) {
        for (let k = 0; k < 1024; k++) {
          if (fb.borderIdx.bucketsLod0[k] || fb.borderIdx.bucketsLod1[k]) hasBucket[k] = 1;
        }
      }
      return { ok: true, hasData, hasBucket };
    }
    if (layer === 'land') {
      fb.landData = parseLandBinary(buf);
      fb.landIdx = buildLandBuckets(fb.landData);
      const hasData = !!(fb.landData && fb.landData.numPolys > 0);
      const land025Stamp = new Uint8Array(1440 * 721);
      if (hasData) seedLandMask025FromParsed(fb.landData, fb.landIdx.fullZ5, land025Stamp);
      return { ok: true, hasData, fullZ5: fb.landIdx.fullZ5, hasBucket: fb.landIdx.hasBucket, land025Stamp };
    }
    fb.hydroData = parseHydroBinary(buf);
    fb.hydroIdx = buildHydroBuckets(fb.hydroData);
    const hasData = !!(fb.hydroData && (fb.hydroData.numRivers > 0 || fb.hydroData.lakes.nPolys > 0 || fb.hydroData.glaciers.nPolys > 0));
    const hasBucket = new Uint8Array(1024);
    if (hasData) {
      for (let k = 0; k < 1024; k++) {
        if (fb.hydroIdx.rBuckets[k] || fb.hydroIdx.lBuckets[k] || fb.hydroIdx.gBuckets[k]) hasBucket[k] = 1;
      }
    }
    return { ok: true, hasData, hasBucket };
  }

  _getFbCtx(layer, size) {
    const fb = this._fb;
    if (!fb.canvases[layer]) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      fb.canvases[layer] = c;
      const opts = { alpha: false, willReadFrequently: true };
      fb.ctxs[layer] = c.getContext('2d', opts) || c.getContext('2d');
    }
    return { canvas: fb.canvases[layer], ctx: fb.ctxs[layer] };
  }

  async rasterBatch(layer, tiles) {
    if (this.worker && this.workerActive) {
      try {
        const res = await this._call('rasterBatch', { layer, tiles });
        return res.items || [];
      } catch {
        this.workerActive = false;
      }
    }
    const fb = this._fb;
    if (layer === 'border' && (!fb.borderData || !fb.borderIdx) && fb.rawBuffers.border) {
      fb.borderData = parseBordersBinary(fb.rawBuffers.border);
      fb.borderIdx = buildBorderBuckets(fb.borderData);
    } else if (layer === 'land' && (!fb.landData || !fb.landIdx) && fb.rawBuffers.land) {
      fb.landData = parseLandBinary(fb.rawBuffers.land);
      fb.landIdx = buildLandBuckets(fb.landData);
    } else if (layer === 'hydro' && (!fb.hydroData || !fb.hydroIdx) && fb.rawBuffers.hydro) {
      fb.hydroData = parseHydroBinary(fb.rawBuffers.hydro);
      fb.hydroIdx = buildHydroBuckets(fb.hydroData);
    }
    const size = layer === 'hydro' ? HYDRO_CANVAS : 512;
    const { ctx } = this._getFbCtx(layer, size);
    const out = [];
    for (const [z, x, y] of tiles) {
      if (layer === 'border') {
        if (!fb.borderData || !fb.borderIdx) { out.push({ kind: 'empty', z, x, y }); continue; }
        const drawn = drawBorderTile(ctx, fb.borderData, fb.borderIdx, ++fb.stampRef.val, z, x, y, 512);
        if (!drawn) { out.push({ kind: 'empty', z, x, y }); continue; }
        out.push({ kind: 'rgb565', z, x, y, size: 512, pixels: packCanvasPixels(ctx, 512, 'rgb565') });
      } else if (layer === 'land') {
        if (!fb.landData || !fb.landIdx) { out.push({ kind: 'empty', z, x, y }); continue; }
        const r = drawLandTile(ctx, fb.landData, fb.landIdx, ++fb.stampRef.val, z, x, y, 512);
        if (r === 'empty' || r === 'full') { out.push({ kind: r, z, x, y }); continue; }
        out.push({ kind: 'r8', z, x, y, size: 512, pixels: packCanvasPixels(ctx, 512, 'r8') });
      } else {
        if (!fb.hydroData || !fb.hydroIdx) { out.push({ kind: 'empty', z, x, y }); continue; }
        const pixels = rasterHydroTile(ctx, fb.hydroData, fb.hydroIdx, fb.stampRef, z, x, y);
        if (!pixels) { out.push({ kind: 'empty', z, x, y }); continue; }
        out.push({ kind: 'rgb565', z, x, y, size: Math.sqrt(pixels.length), pixels });
      }
    }
    return out;
  }
}

export class VectorTileLayer {
  constructor(gl, layer, bridge, onReady = null, { maxTiles = 300, pinMaxZ = 2, rgb565 = false, useMipmap = true } = {}) {
    this.gl = gl;
    this.layer = layer;
    this.bridge = bridge;
    this.onReady = onReady;
    this.rgb565 = rgb565;
    this.useMipmap = useMipmap;

    this.cache = new TilePyramidCache(gl, { maxTiles, maxEntries: 2000, pinMaxZ });
    this.hasData = false;
    this.hasBucket = null;
    this.fullZ5 = null;
    this.pendingMore = false;
    this.baseReadyPromise = Promise.resolve(false);

    this._workerQueue = new Map();
    this._workerInflightKeys = new Set();
    this._workerBatchesInflight = 0;
    this._dataGen = 0;
    this._targetLand025 = null;
    this._land025Stamp = null;

    const { extAniso, maxAniso } = queryAnisotropy(gl);
    this.extAniso = extAniso;
    this.maxAniso = maxAniso;

    const emptyFilter = useMipmap ? gl.LINEAR : gl.LINEAR;
    this.emptyTex = makeSolidTex(gl, [0, 0, 0, 255], gl.CLAMP_TO_EDGE, emptyFilter);
    this.solidTex = layer === 'land' ? makeSolidTex(gl, [255, 255, 255, 255], gl.CLAMP_TO_EDGE, emptyFilter) : null;
  }

  get entries() { return this.cache.entries; }
  get realCount() { return this.cache.realCount; }
  get maxTiles() { return this.cache.maxTiles; }
  get workerActive() { return !!this.bridge.workerActive; }

  seedLandMask025(land025) {
    if (!land025) return;
    this._targetLand025 = land025;
    if (this._land025Stamp) {
      for (let i = 0; i < land025.length; i++) {
        if (this._land025Stamp[i]) land025[i] = 1;
      }
    }
  }

  isTileSolidLand(z, x, y) {
    if (this.layer !== 'land' || !this.fullZ5) return false;
    if (z >= 5) {
      const shift = z - 5;
      const sx = x >> shift;
      const sy = y >> shift;
      return this.fullZ5[sy * 32 + sx] === 1;
    }
    const sh = 5 - z;
    const cx0 = x << sh;
    const cx1 = ((x + 1) << sh) - 1;
    const cy0 = y << sh;
    const cy1 = ((y + 1) << sh) - 1;
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        if (this.fullZ5[rowBase + cx] !== 1) return false;
      }
    }
    return true;
  }

  setData(arrayBuffer) {
    const gen = ++this._dataGen;
    this.cache.clearAll();
    this._workerQueue.clear();
    this._workerInflightKeys.clear();
    this.hasData = false;
    this.hasBucket = null;
    this.fullZ5 = null;

    const p = (async () => {
      const res = await this.bridge.setData(this.layer, arrayBuffer);
      if (gen !== this._dataGen || !this.gl) return false;
      this.hasData = !!res?.hasData;
      this.hasBucket = res?.hasBucket || null;
      this.fullZ5 = res?.fullZ5 || null;
      if (res?.land025Stamp && this.layer === 'land') {
        this._land025Stamp = res.land025Stamp;
        if (this._targetLand025) {
          for (let i = 0; i < this._targetLand025.length; i++) {
            if (this._land025Stamp[i]) this._targetLand025[i] = 1;
          }
        }
      }
      if (this.hasData) {
        await this._preseedBase(gen);
      }
      if (gen === this._dataGen && this.onReady) this.onReady();
      return true;
    })();
    this.baseReadyPromise = p;
    return p;
  }

  async _preseedBase(gen) {
    const tiles = [];
    const zooms = this.layer === 'land' ? [3] : [1, 2];
    for (const z of zooms) {
      const n = 1 << z;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (this.isTileSolidLand(z, x, y)) {
            this.cache.setReady(`${z}/${x}/${y}`, z, this.solidTex, { isSingleton: true, isEmpty: false });
          } else if (!bucketHit(this.hasBucket, z, x, y)) {
            this.cache.setReady(`${z}/${x}/${y}`, z, this.emptyTex, { isSingleton: true, isEmpty: true });
          } else {
            tiles.push([z, x, y]);
          }
        }
      }
    }
    if (tiles.length === 0) return;
    // Dispatch in bounded chunks so worker/GPU stays smooth
    for (let i = 0; i < tiles.length; i += 8) {
      if (gen !== this._dataGen || !this.gl || this.gl.isContextLost()) return;
      const chunk = tiles.slice(i, i + 8);
      const items = await this.bridge.rasterBatch(this.layer, chunk);
      if (gen !== this._dataGen || !this.gl || this.gl.isContextLost()) return;
      this._applyWorkerResults(items);
    }
  }

  _applyWorkerResults(items) {
    if (!this.gl || this.gl.isContextLost()) return 0;
    let uploaded = 0;
    for (const item of items) {
      const key = `${item.z}/${item.x}/${item.y}`;
      this._workerInflightKeys.delete(key);
      if (item.kind === 'empty') {
        if (item.bitmap) try { item.bitmap.close(); } catch {}
        this.cache.setReady(key, item.z, this.emptyTex, { isSingleton: true, isEmpty: true });
      } else if (item.kind === 'full') {
        if (item.bitmap) try { item.bitmap.close(); } catch {}
        this.cache.setReady(key, item.z, this.solidTex || this.emptyTex, { isSingleton: true, isEmpty: false });
      } else if ((item.kind === 'rgb565' || item.kind === 'r8') && item.pixels) {
        const tex = createTypedTex(this.gl, item.size, item.size, item.pixels, {
          format: item.kind,
          filter: this.useMipmap ? this.gl.LINEAR_MIPMAP_LINEAR : this.gl.LINEAR,
          useMipmap: this.useMipmap,
          extAniso: this.extAniso,
          maxAniso: this.maxAniso,
        });
        this.cache.setReady(key, item.z, tex, {
          cost: this.layer === 'hydro' ? (item.size / 256) ** 2 : 1,
        });
        uploaded++;
      } else if (item.kind === 'bitmap' && item.bitmap) {
        const tex = createSourceTex(this.gl, item.bitmap, {
          isRgb: true,
          filter: this.useMipmap ? this.gl.LINEAR_MIPMAP_LINEAR : this.gl.LINEAR,
          useMipmap: this.useMipmap,
          rgb565: this.rgb565,
          extAniso: this.extAniso,
          maxAniso: this.maxAniso,
        });
        try { item.bitmap.close(); } catch {}
        this.cache.setReady(key, item.z, tex, { isSingleton: false, isEmpty: false });
        uploaded++;
      }
    }
    return uploaded;
  }

  beginFrame() {
    this.cache.beginFrame();
    this.pendingMore = false;
    this._workerQueue.clear();
  }

  _enqueueWorkerTile(z, x, y, prio) {
    const key = `${z}/${x}/${y}`;
    if (this.cache.entries.has(key) || this._workerInflightKeys.has(key)) return;
    const cur = this._workerQueue.get(key);
    if (!cur || prio > cur.prio) {
      this._workerQueue.set(key, { z, x, y, key, prio });
    }
  }

  findBestWithFallback(z, x, y, allowRaster, isMoving = false) {
    if (!this.hasData) return null;
    const key = `${z}/${x}/${y}`;
    const exact = this.cache.touch(key);
    const skipEmpty = this.layer === 'border' || this.layer === 'hydro';
    if (exact && exact.state === 'ready') {
      if (skipEmpty && exact.isEmpty) return null;
      return { tex: exact.tex, offX: 0, offY: 0, scale: 1 };
    }

    if (this.isTileSolidLand(z, x, y)) {
      this.cache.setReady(key, z, this.solidTex, { isSingleton: true, isEmpty: false });
      return { tex: this.solidTex, offX: 0, offY: 0, scale: 1 };
    }
    if (!bucketHit(this.hasBucket, z, x, y)) {
      this.cache.setReady(key, z, this.emptyTex, { isSingleton: true, isEmpty: true });
      return skipEmpty ? null : { tex: this.emptyTex, offX: 0, offY: 0, scale: 1 };
    }

    const anc = this.cache.findAncestor(z, x, y);

    if (allowRaster) {
      this._enqueueWorkerTile(z, x, y, z <= 5 ? 600 - z : 200 - z);
      const ancZ = z >= 6 ? 5 : Math.max(1, z - 1);
      if (z > ancZ && (!anc || anc.z < ancZ)) {
        const shift = z - ancZ;
        const ax = x >> shift;
        const ay = y >> shift;
        this._enqueueWorkerTile(ancZ, ax, ay, 1000 - ancZ);
      }
    }

    return anc ? { tex: anc.tex, offX: anc.offX, offY: anc.offY, scale: anc.scale } : null;
  }

  flushQueue(isMoving = false) {
    if (!this.hasData || this._workerQueue.size === 0) return;
    if (this._workerBatchesInflight >= 2) return;

    const batchCap = isMoving ? 2 : this.layer === 'hydro' ? 5 : 12;
    const sorted = [...this._workerQueue.values()].sort((a, b) => b.prio - a.prio);
    const batch = sorted.slice(0, batchCap);
    for (const item of batch) {
      this._workerQueue.delete(item.key);
      this._workerInflightKeys.add(item.key);
    }

    const gen = this._dataGen;
    this._workerBatchesInflight++;
    this.bridge.rasterBatch(this.layer, batch.map((b) => [b.z, b.x, b.y]))
      .then((items) => {
        if (gen !== this._dataGen || !this.gl) return;
        this._applyWorkerResults(items);
        if (items.length > 0 && this.onReady) this.onReady();
      })
      .catch(() => {
        for (const item of batch) this._workerInflightKeys.delete(item.key);
      })
      .finally(() => {
        this._workerBatchesInflight = Math.max(0, this._workerBatchesInflight - 1);
        if (this._workerQueue.size > 0 && this.onReady) this.onReady();
      });
  }

  evict() {
    this.cache.evict();
  }
}
