/**
 * Progressive GridFurl terrain store (L0 -> L1 -> Regional L2 -> Streamed L3/L4)
 * backed by dedicated ESM dem_worker.js for zero main-thread pack/tile decode stalls.
 * Pure ESM data-layer module (dependency-injected fetcher, zero window globals).
 */
import {
  TILE_N,
  ZERO_PRED,
  parsePack,
  upsampleParentCatmullRom,
  upsampleParentSmooth,
  fetchParentNeighbors,
  decodeTileWarped,
  warpedToTerrariumRgb,
  sampleTerrariumRgbM,
  applyPolarIceLayer,
} from './terrain_core.js';

export class TerrainStore {
  constructor(manifestDemPacks, verTag = '', onPackReady = null, fetcher = null) {
    this.cfg = manifestDemPacks || null;
    this.verTag = verTag || '';
    this.onPackReady = onPackReady;
    this.fetcher = fetcher;
    this.maxZ = this.cfg ? Math.min(6, this.cfg.max_z ?? 6) : -1;
    this.l2Grid = this.cfg?.l2_grid || [4, 2];
    this.l3Grid = this.cfg?.l3_grid || [8, 4];
    this.l3Sizes = null;
    this.l4Mask = null;
    this.v2IndexPromise = null;

    this.packStates = new Map();
    this.availableLowZKeys = new Set();
    this.pureOceanZ6 = new Uint8Array(4096);
    this.sampleRgbLru = new Map(); // 'z/x/y' -> Uint8Array(256*256*3) for fast hover elevation
    this.maxSampleDynamic = 96;
    this.seaAlpha = 0.20;

    // Fallback-only local state if Worker is unavailable (e.g. Node tests)
    this._fallbackMode = false;
    this._fbTileIndex = new Map();
    this._fbPacks = new Map();
    this._fbWarpedLru = new Map();
    this._fbIceMask5 = new Map();
    this._fbWPred = new Float32Array(TILE_N);

    this._worker = null;
    this._workerReqId = 1;
    this._workerPending = new Map();
    this._initWorker();

    this.stats = {
      packsLoaded: 0,
      packTotalBytes: 0,
      tilesDecoded: 0,
      totalDecodeMs: 0,
      sources: {},
    };
  }

  _initWorker() {
    if (typeof Worker === 'undefined') {
      this._fallbackMode = true;
      return;
    }
    try {
      const workerUrl = new URL('../workers/dem_worker.js', import.meta.url);
      const w = new Worker(workerUrl, { type: 'module' });
      w.onmessage = (ev) => {
        const { id, ok, error, ...rest } = ev.data || {};
        const job = this._workerPending.get(id);
        if (!job) return;
        this._workerPending.delete(id);
        if (ok) job.resolve(rest);
        else job.reject(new Error(error || 'DEM worker error'));
      };
      w.onerror = () => {
        for (const [id, job] of this._workerPending.entries()) {
          this._workerPending.delete(id);
          job.reject(new Error('DEM worker runtime error'));
        }
        this._fallbackMode = true;
        this._worker = null;
        this.packStates.clear();
        this.availableLowZKeys.clear();
      };
      this._worker = w;
    } catch {
      this._fallbackMode = true;
    }
  }

  _callWorker(payload, transfers = []) {
    if (!this._worker) return Promise.reject(new Error('DEM worker unavailable'));
    return new Promise((resolve, reject) => {
      const id = this._workerReqId++;
      this._workerPending.set(id, { resolve, reject });
      this._worker.postMessage({ id, ...payload }, transfers);
    });
  }

  _recordSampleRgb(z, x, y, rgb) {
    const key = `${z}/${x}/${y}`;
    if (this.sampleRgbLru.has(key)) this.sampleRgbLru.delete(key);
    this.sampleRgbLru.set(key, rgb);
    if (this.sampleRgbLru.size > 85 + this.maxSampleDynamic) {
      const isDyn = (k) => k.indexOf('/') > 1 || k.charCodeAt(0) >= 52;
      let dynCount = 0;
      for (const k of this.sampleRgbLru.keys()) {
        if (isDyn(k)) dynCount++;
      }
      for (const k of this.sampleRgbLru.keys()) {
        if (dynCount <= this.maxSampleDynamic) break;
        if (isDyn(k)) {
          this.sampleRgbLru.delete(k);
          dynCount--;
        }
      }
    }
  }

  coversZoom(z) {
    return !!(this.cfg && z >= 0 && z <= this.maxZ);
  }

  hasLoadingPack() {
    for (const st of this.packStates.values()) {
      if (st && st.state === 'loading') return true;
    }
    return false;
  }

  _latLonToTile(latDeg, lonDeg, z=6) {
    const side=1<<z;
    const clampedLat = Math.max(-85.0, Math.min(85.0, latDeg));
    const wrappedLon = ((((lonDeg + 180.0) % 360.0) + 360.0) % 360.0) - 180.0;
    const latRad = clampedLat * (Math.PI / 180.0);
    const tx = Math.max(0, Math.min(side-1, Math.floor(((wrappedLon + 180.0) / 360.0) * side)));
    const tyRaw = (1.0 - Math.log(Math.tan(latRad * 0.5 + Math.PI * 0.25)) / Math.PI) * 0.5 * side;
    const ty = Math.max(0, Math.min(side-1, Math.floor(tyRaw)));
    return [tx, ty];
  }

  regionForLatLon(latDeg, lonDeg) {
    const [tx, ty] = this._latLonToTile(latDeg, lonDeg);
    return this.regionForTile(tx, ty);
  }

  ensureRegionForLatLon(latDeg, lonDeg, targetZ = 6) {
    if (!this.cfg) return Promise.resolve([]);
    const [tx, ty] = this._latLonToTile(latDeg, lonDeg);
    if (this.cfg.blocks) {
      const z = Math.max(0, Math.min(Math.floor(targetZ), this.maxZ));
      const [x,y] = this._latLonToTile(latDeg,lonDeg,z);
      return this.ensureTilePack(z,x,y);
    }
    const cols = this.l2Grid[0] || 4;
    const rows = this.l2Grid[1] || 2;
    const cellW = 64 / cols;
    const cellH = 64 / rows;
    const regs = new Set([this.regionForTile(tx, ty)]);
    const xInCell = tx % cellW;
    const yInCell = ty % cellH;
    if (xInCell <= 1) regs.add(this.regionForTile((tx + 62) & 63, ty));
    if (xInCell >= cellW - 2) regs.add(this.regionForTile((tx + 2) & 63, ty));
    if (yInCell <= 1 && ty >= 2) regs.add(this.regionForTile(tx, ty - 2));
    if (yInCell >= cellH - 2 && ty <= 61) regs.add(this.regionForTile(tx, ty + 2));
    const tasks = [];
    for (const r of regs) tasks.push(this.ensureL2Region(r));

    if (targetZ >= 7 && this.maxZ >= 7) {
      const l3Regs = new Set([(ty >> 4) * 8 + (tx >> 3)]);
      if ((tx & 7) === 0) l3Regs.add((ty >> 4) * 8 + (((tx + 63) & 63) >> 3));
      if ((tx & 7) === 7) l3Regs.add((ty >> 4) * 8 + (((tx + 1) & 63) >> 3));
      if ((ty & 15) === 0 && ty > 0) l3Regs.add(((ty - 1) >> 4) * 8 + (tx >> 3));
      if ((ty & 15) === 15 && ty < 63) l3Regs.add(((ty + 1) >> 4) * 8 + (tx >> 3));
      for (const r3 of l3Regs) {
        if (this.hasL3(r3)) tasks.push(this._fetchTier(`l3_${r3}`));
      }
    }

    if (targetZ >= 8 && this.maxZ >= 8) {
      for (let dy = -1; dy <= 1; dy++) {
        const cy = ty + dy;
        if (cy < 0 || cy > 63) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const cx = (tx + dx + 64) & 63;
          if (this.hasL4(cx, cy)) tasks.push(this._fetchTier(`l4_${cx}_${cy}`));
        }
      }
    }
    return Promise.all(tasks);
  }

  isPureOceanTile(z, x, y) {
    if (!this.cfg || z <= 6) return false;
    const shift = z - 6;
    const ax = x >> shift;
    const ay = y >> shift;
    return this.pureOceanZ6[(ay << 6) | ax] === 1;
  }

  setV2Index(indexObj) {
    if (!indexObj) return null;
    this.l3Sizes = Array.isArray(indexObj.l3_sizes) ? indexObj.l3_sizes : null;
    if (typeof indexObj.l4_mask_b64 === 'string' && indexObj.l4_mask_b64.length > 0) {
      let bytes;
      if (typeof atob === 'function') {
        const bin = atob(indexObj.l4_mask_b64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } else {
        bytes = new Uint8Array(Buffer.from(indexObj.l4_mask_b64, 'base64'));
      }
      this.l4Mask = bytes;
    }
    this.maxZ = indexObj.max_z ?? this.cfg?.max_z ?? 9;
    return indexObj;
  }

  loadV2Index() {
    if (this.v2IndexPromise) return this.v2IndexPromise;
    const url = this.cfg?.v2_index;
    if (!url) return Promise.resolve(null);
    this.v2IndexPromise = (async () => {
      try {
        const resp = await fetch(`${url}?v=${this.cfg.v2_ver || 1}`, { cache: 'no-cache' });
        if (!resp.ok) return null;
        const doc = await resp.json();
        this.setV2Index(doc);
        if (this.onPackReady) this.onPackReady('v2_index');
        return doc;
      } catch (err) {
        console.warn('Terrain index load skipped:', err);
        return null;
      }
    })();
    return this.v2IndexPromise;
  }

  prefetchAllL2(preferredRegionId = 3) {
    if (!this.cfg) return Promise.resolve();
    if (this._prefetchPromise) return this._prefetchPromise;
    const rawOrder = [preferredRegionId, 3, 2, 0, 1, 7, 6, 5, 4];
    const order = [];
    for (const r of rawOrder) {
      if (Number.isInteger(r) && r >= 0 && r < (this.cfg.l2_regions?.length || 8) && !order.includes(r)) {
        order.push(r);
      }
    }
    this._prefetchPromise = (async () => {
      await this.loadL1();
      for (const rid of order) {
        while (this.hasLoadingPack()) {
          await new Promise((res) => setTimeout(res, 150));
        }
        const tk = `l2_${rid}`;
        if (!this.packStates.has(tk)) {
          await this._fetchTier(tk);
          await new Promise((res) => setTimeout(res, 120));
        }
      }
    })();
    return this._prefetchPromise;
  }

  regionForTile(x, y) {
    const cols = this.l2Grid[0] || 4;
    const shiftX = 6 - Math.round(Math.log2(cols));
    const rows = this.l2Grid[1] || 2;
    const shiftY = 6 - Math.round(Math.log2(rows));
    return (y >> shiftY) * cols + (x >> shiftX);
  }

  regionL3ForTile(x7, y7) {
    return (y7 >> 5) * 8 + (x7 >> 4);
  }

  hasL3(r) {
    return Boolean(this.l3Sizes && this.l3Sizes[r] > 0);
  }

  hasL4(x6, y6) {
    if (!this.l4Mask || x6 < 0 || x6 > 63 || y6 < 0 || y6 > 63) return false;
    const bit = (y6 << 6) + x6;
    return (this.l4Mask[bit >> 3] & (1 << (bit & 7))) !== 0;
  }

  requiredTiersForTile(z, x, y) {
    if (z <= 3) return ['l0'];
    if (this.cfg?.blocks) {
      // The finer levels share one small region per z6 cell. For ocean cells
      // absent from that directory the renderer uses adjacent parent samples.
      this.blockDeps ??= new Map();
      const id=(z<<18)|(x<<9)|y;
      if (!this.blockDeps.has(id)) {
        const keys=new Set(['l0']),visited=new Set();
        const visit=(level,col,row)=>{
          if (level<4) return;
          const key=(level<<18)|(col<<9)|row;
          if(visited.has(key)) return;
          visited.add(key);
          const n=1<<(level-1),px=col>>1,py=row>>1;
          if(level>=8) {
            const bx=col>>(level-6),by=row>>(level-6);
            if(this.hasL4(bx,by)){
              keys.add(`l4_${bx}_${by}`);
              visit(level-1,px,py);
              return;
            }
          } else {
            keys.add(`block_${level}_${col>>2}_${row>>2}`);
          }
          const nx=(px+((col&1)?1:-1)+n)%n,ny=py+((row&1)?1:-1);
          visit(level-1,px,py);
          visit(level-1,nx,py);
          if(ny>=0 && ny<n) { visit(level-1,px,ny); visit(level-1,nx,ny); }
        };
        visit(z,x,y);
        if(this.blockDeps.size>=4096) this.blockDeps.delete(this.blockDeps.keys().next().value);
        this.blockDeps.set(id,Array.from(keys));
      }
      return this.blockDeps.get(id);
    }
    if (z <= 5) return ['l0', 'l1'];
    if (z === 6) return ['l0', 'l1', `l2_${this.regionForTile(x, y)}`];
    if (z === 7) {
      const x6 = x >> 1, y6 = y >> 1;
      const tiers = ['l0', 'l1', `l2_${this.regionForTile(x6, y6)}`];
      const r3 = this.regionL3ForTile(x, y);
      if (this.hasL3(r3)) tiers.push(`l3_${r3}`);
      return tiers;
    }
    const x6 = x >> (z - 6), y6 = y >> (z - 6);
    const x7 = x >> (z - 7), y7 = y >> (z - 7);
    const tiers = ['l0', 'l1', `l2_${this.regionForTile(x6, y6)}`];
    const r3 = this.regionL3ForTile(x7, y7);
    if (this.hasL3(r3)) tiers.push(`l3_${r3}`);
    if (this.hasL4(x6, y6)) tiers.push(`l4_${x6}_${y6}`);
    return tiers;
  }

  urlForTier(tierKey) {
    if (!this.cfg) return null;
    if (tierKey.startsWith('block_') && this.cfg.blocks) {
      const [,z,x,y] = tierKey.split('_');
      return `${this.cfg.blocks}/${z}/${x}-${y}.gfz`;
    }
    if (tierKey === 'l0') return this.cfg.l0;
    if (tierKey === 'l1') return this.cfg.l1;
    if (tierKey.startsWith('l2_')) {
      const idx = Number(tierKey.slice(3));
      return this.cfg.l2_regions?.[idx] || null;
    }
    if (tierKey.startsWith('l3_') && this.cfg.l3_template) {
      return this.cfg.l3_template.replace('{r}', tierKey.slice(3));
    }
    if (tierKey.startsWith('l4_') && this.cfg.l4_template) {
      const parts = tierKey.split('_');
      return this.cfg.l4_template.replace('{x6}', parts[1]).replace('{y6}', parts[2]);
    }
    return null;
  }

  async loadPackFromArrayBuffer(tierKey, arrayBuffer, sourceLabel = 'Buffer', module) {
    const rawLen = arrayBuffer.byteLength;
    if (this._worker && !this._fallbackMode) {
      const rep = await this._callWorker({ type: 'loadPack', tierKey, module, buffer: arrayBuffer }, [arrayBuffer]);
      this.seaAlpha = rep.seaAlpha ?? this.seaAlpha;
      for (const k of rep.lowZKeys || []) this.availableLowZKeys.add(k);
      for (const idx of rep.pureOceanZ6 || []) this.pureOceanZ6[idx] = 1;
      for (const evk of rep.evictedKeys || []) this.packStates.delete(evk);
      this.packStates.set(tierKey, { state: 'ready', byteLength: rawLen });
    } else {
      const parsed = parsePack(module, arrayBuffer);
      this.seaAlpha = parsed.header.seaAlpha;
      this._fbPacks.set(tierKey, { state: 'ready', payloadBytes: parsed.payloadBytes, byteLength: rawLen });
      for (const [k, entry] of parsed.entries) {
        this._fbTileIndex.set(k, { entry, tierKey });
        if (entry.z <= 6) this.availableLowZKeys.add(k);
        if (entry.z === 6 && (entry.flags & 1) !== 0) {
          this.pureOceanZ6[(entry.y << 6) | entry.x] = 1;
        }
      }
      this.packStates.set(tierKey, { state: 'ready', byteLength: rawLen });
    }
    this.stats.packsLoaded++;
    this.stats.packTotalBytes += rawLen;
    this.stats.sources[tierKey] = sourceLabel;
    if (this.onPackReady) this.onPackReady(tierKey);
    return { tierKey, byteLength: rawLen };
  }

  _fetchTier(tierKey) {
    const existing = this.packStates.get(tierKey);
    if (existing) {
      if (existing.state === 'error') {
        if (performance.now() < (existing.retryAfter || 0)) {
          return Promise.resolve(existing);
        }
      } else {
        return existing.promise || Promise.resolve(existing);
      }
    }
    const prevAttempts = existing?.attempts || 0;
    const relUrl = this.urlForTier(tierKey);
    if (!relUrl) {
      const errState = { state: 'error', attempts: prevAttempts + 1, retryAfter: Infinity };
      this.packStates.set(tierKey, errState);
      return Promise.resolve(errState);
    }
    const suffix = (tierKey.startsWith('l3_') || tierKey.startsWith('l4_'))
      ? `?v=${this.cfg.v2_ver || 1}`
      : this.verTag;
    const url = relUrl + suffix;
    const p = (async () => {
      try {
        if (!this.fetcher) throw new Error('TerrainStore fetcher unavailable');
        const res = await this.fetcher(url);
        try {
          return await this.loadPackFromArrayBuffer(tierKey, res.buffer, res.source, res.module);
        } catch (error) {
          await res.invalidate?.();
          if (res.source !== 'IndexedDB') throw error;
          const fresh = await this.fetcher(url);
          try { return await this.loadPackFromArrayBuffer(tierKey, fresh.buffer, fresh.source, fresh.module); }
          catch (e) { await fresh.invalidate?.(); throw e; }
        }
      } catch (err) {
        console.warn(`GridFurl terrain load failed (${tierKey}):`, err);
        const attempts = prevAttempts + 1;
        this.packStates.set(tierKey, {
          state: 'error',
          attempts,
          retryAfter: performance.now() + Math.min(60000, 8000 * attempts),
        });
        return null;
      }
    })();
    this.packStates.set(tierKey, { state: 'loading', promise: p, attempts: prevAttempts });
    return p;
  }

  loadL0() {
    return this._fetchTier('l0');
  }

  loadL1() {
    return Promise.all([this._fetchTier('l0'), this._fetchTier('l1')]);
  }

  ensureL2Region(regionId) {
    return Promise.all([
      this._fetchTier('l0'),
      this._fetchTier('l1'),
      this._fetchTier(`l2_${regionId}`),
    ]);
  }

  ensureTilePack(z, x, y) {
    const tiers = this.requiredTiersForTile(z, x, y);
    return Promise.all(tiers.map((tk) => this._fetchTier(tk)));
  }

  getTileStatus(z, x, y) {
    if (!this.coversZoom(z)) return 'error';
    const tiers = this.requiredTiersForTile(z, x, y);
    for (let i = 0; i < tiers.length; i++) {
      const st = this.packStates.get(tiers[i]);
      if (!st) return 'pending';
      if (st.state === 'loading') return 'pending';
      if (st.state === 'error') {
        if (performance.now() >= (st.retryAfter || Infinity)) return 'pending';
        return 'error';
      }
    }
    if (z >= 7) return 'ready';
    return this.availableLowZKeys.has(`${z}/${x}/${y}`) ? 'ready' : 'error';
  }

  _fbGetOrDecodeWarped(z, x, y) {
    const key = `${z}/${x}/${y}`;
    const cached = this._fbWarpedLru.get(key);
    if (cached) return cached;
    const item = this._fbTileIndex.get(key);
    if (!item && z < 7) return null;
    const pk = item ? this._fbPacks.get(item.tierKey) : null;
    if (item && (!pk || pk.state !== 'ready')) return null;
    const outWarped = new Float32Array(TILE_N);
    if (z === 0) {
      decodeTileWarped(item.entry, pk.payloadBytes, ZERO_PRED, outWarped);
    } else {
      const parentWarped = this._fbGetOrDecodeWarped(z - 1, x >> 1, y >> 1);
      if (!parentWarped) return null;
      const getFb = (pz, px, py) => this._fbGetOrDecodeWarped(pz, px, py);
      if (!item) {
        const nbrs = fetchParentNeighbors(z, x, y, getFb);
        upsampleParentSmooth(parentWarped, x & 1, y & 1, outWarped, nbrs.pH, nbrs.pV, nbrs.pD);
      } else {
        upsampleParentCatmullRom(parentWarped, x & 1, y & 1, this._fbWPred);
        decodeTileWarped(item.entry, pk.payloadBytes, this._fbWPred, outWarped);
        applyPolarIceLayer(z, x, y, parentWarped, outWarped, this._fbIceMask5, getFb);
      }
    }
    if (this._fbWarpedLru.has(key)) {
      this._fbWarpedLru.delete(key);
    }
    this._fbWarpedLru.set(key, outWarped);
    if (this._fbWarpedLru.size > 160) {
      for (const k of this._fbWarpedLru.keys()) {
        if (this._fbWarpedLru.size <= 120) break;
        if (k.indexOf('/') > 1 || k.charCodeAt(0) >= 52) {
          this._fbWarpedLru.delete(k);
          if (k.startsWith('5/')) this._fbIceMask5.delete(k);
        }
      }
    }
    return outWarped;
  }

  async decodeTileAsync(z, x, y) {
    const status = this.getTileStatus(z, x, y);
    if (status === 'pending') {
      await this.ensureTilePack(z, x, y);
      return { status: 'pending', z, x, y };
    }
    if (status === 'error') return { status: 'error', z, x, y };

    if (this._worker && !this._fallbackMode) {
      const rep = await this._callWorker({ type: 'decodeTile', z, x, y });
      if (rep.status === 'ready' && rep.rgb) {
        this._recordSampleRgb(z, x, y, rep.rgb);
        this.stats.tilesDecoded++;
        this.stats.totalDecodeMs += rep.decodeMs || 0;
      }
      return rep;
    }

    const t0 = performance.now();
    const warped = this._fbGetOrDecodeWarped(z, x, y);
    if (!warped) return { status: 'pending', z, x, y };
    const rgb = warpedToTerrariumRgb(warped, null, this.seaAlpha);
    this._recordSampleRgb(z, x, y, rgb);
    const dt = performance.now() - t0;
    this.stats.tilesDecoded++;
    this.stats.totalDecodeMs += dt;
    return { status: 'ready', z, x, y, rgb, decodeMs: dt };
  }

  async decodeBatchAsync(tiles) {
    if (!tiles || tiles.length === 0) return [];
    if (this._worker && !this._fallbackMode) {
      const rep = await this._callWorker({ type: 'decodeBatch', tiles });
      const items = rep.items || [];
      for (const it of items) {
        if (it.status === 'ready' && it.rgb) {
          this._recordSampleRgb(it.z, it.x, it.y, it.rgb);
          this.stats.tilesDecoded++;
          this.stats.totalDecodeMs += it.decodeMs || 0;
        }
      }
      return items;
    }
    const out = [];
    for (const [z, x, y] of tiles) {
      out.push(await this.decodeTileAsync(z, x, y));
    }
    return out;
  }

  getStats() {
    return {
      packsLoaded: this.stats.packsLoaded,
      packTotalBytes: this.stats.packTotalBytes,
      tilesDecoded: this.stats.tilesDecoded,
      avgDecodeMs: this.stats.tilesDecoded > 0
        ? +(this.stats.totalDecodeMs / this.stats.tilesDecoded).toFixed(3)
        : 0,
      sampleCached: this.sampleRgbLru.size,
      workerOffloaded: Boolean(this._worker && !this._fallbackMode),
      sources: { ...this.stats.sources },
    };
  }

  sampleElevationM(latDeg, lonDeg) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg) || this.sampleRgbLru.size === 0) return NaN;
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, latDeg));
    const latRad = clampedLat * (Math.PI / 180);
    let mx = (lonDeg + 180.0) / 360.0;
    mx = mx - Math.floor(mx);
    const my = Math.max(0.0, Math.min(0.99999999, 0.5 - Math.log(Math.tan(Math.PI * 0.25 + latRad * 0.5)) / (2.0 * Math.PI)));
    const topZ = Math.max(0, this.maxZ | 0);
    for (let z = topZ; z >= 0; z--) {
      const n = 1 << z;
      const fx = mx * n;
      const fy = my * n;
      const tx = Math.floor(fx) % n;
      const ty = Math.max(0, Math.min(n - 1, Math.floor(fy)));
      const key = `${z}/${tx}/${ty}`;
      const rgb = this.sampleRgbLru.get(key);
      if (!rgb) continue;
      if (z >= 4) {
        this.sampleRgbLru.delete(key);
        this.sampleRgbLru.set(key, rgb);
      }
      return sampleTerrariumRgbM(rgb, fx - Math.floor(fx), fy - Math.floor(fy));
    }
    return NaN;
  }
}
