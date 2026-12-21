/**
 * Off-main-thread ESM Worker for GridFurl terrain records, Catmull-Rom parent->child
 * hierarchical decoding, and Terrarium RGB8 tile generation.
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
  applyPolarIceLayer,
} from '../codecs/terrain_core.js';

const sWPred = new Float32Array(TILE_N);
const MAX_LRU_DYNAMIC = 420;
const MAX_DYNAMIC_PACKS = 72;

const packStates = new Map();
const tileIndex = new Map();
const warpedLru = new Map();
const iceMask5Map = new Map();
let seaAlphaGlobal = 0.20;

function evictDynamicPacks() {
  const dynKeys = [];
  const evicted = [];
  for (const [k, st] of packStates.entries()) {
    if ((k.startsWith('l3_') || k.startsWith('l4_') || k.startsWith('block_7_')) && st && st.state === 'ready') {
      dynKeys.push(k);
    }
  }
  while (dynKeys.length > MAX_DYNAMIC_PACKS) {
    const dropKey = dynKeys.shift();
    evicted.push(dropKey);
    packStates.delete(dropKey);
    for (const [tk, info] of tileIndex.entries()) {
      if (info.tierKey === dropKey) tileIndex.delete(tk);
    }
  }
  return evicted;
}

function loadPack(tierKey, buffer, module) {
  const parsed = parsePack(module, buffer);
  seaAlphaGlobal = parsed.header.seaAlpha;
  packStates.set(tierKey, {
    state: 'ready',
    payloadBytes: parsed.payloadBytes,
    byteLength: parsed.byteLength,
  });
  const lowZKeys = [];
  const pureOceanZ6 = [];
  for (const [k, entry] of parsed.entries) {
    tileIndex.set(k, { entry, tierKey });
    if (entry.z <= 6) lowZKeys.push(k);
    if (entry.z === 6 && (entry.flags & 1) !== 0) {
      pureOceanZ6.push((entry.y << 6) | entry.x);
    }
  }
  const evictedKeys = evictDynamicPacks();
  return {
    tierKey,
    seaAlpha: seaAlphaGlobal,
    byteLength: parsed.byteLength,
    lowZKeys,
    pureOceanZ6,
    evictedKeys,
  };
}

function getOrDecodeWarped(z, x, y) {
  const key = `${z}/${x}/${y}`;
  const cached = warpedLru.get(key);
  if (cached) {
    if (z >= 4) {
      warpedLru.delete(key);
      warpedLru.set(key, cached);
    }
    return cached;
  }

  const item = tileIndex.get(key);
  if (!item && z < 7) return null;
  let pk = null;
  if (item) {
    pk = packStates.get(item.tierKey);
    if (!pk || pk.state !== 'ready') return null;
    if (item.tierKey.startsWith('l3_') || item.tierKey.startsWith('l4_') || item.tierKey.startsWith('block_7_')) {
      packStates.delete(item.tierKey);
      packStates.set(item.tierKey, pk);
    }
  }

  const outWarped = new Float32Array(TILE_N);
  if (z === 0) {
    decodeTileWarped(item.entry, pk.payloadBytes, ZERO_PRED, outWarped);
  } else {
    const parentWarped = getOrDecodeWarped(z - 1, x >> 1, y >> 1);
    if (!parentWarped) return null;
    if (!item) {
      const nbrs = fetchParentNeighbors(z, x, y, getOrDecodeWarped);
      upsampleParentSmooth(parentWarped, x & 1, y & 1, outWarped, nbrs.pH, nbrs.pV, nbrs.pD);
    } else {
      upsampleParentCatmullRom(parentWarped, x & 1, y & 1, sWPred);
      decodeTileWarped(item.entry, pk.payloadBytes, sWPred, outWarped);
      applyPolarIceLayer(z, x, y, parentWarped, outWarped, iceMask5Map, getOrDecodeWarped);
    }
  }

  warpedLru.set(key, outWarped);
  if (warpedLru.size > 85 + MAX_LRU_DYNAMIC) {
    const isDyn = (k) => k.indexOf('/') > 1 || k.charCodeAt(0) >= 52;
    let dynCount = 0;
    for (const k of warpedLru.keys()) {
      if (isDyn(k)) dynCount++;
    }
    for (const k of warpedLru.keys()) {
      if (dynCount <= MAX_LRU_DYNAMIC) break;
      if (isDyn(k)) {
        warpedLru.delete(k);
        if (k.startsWith('5/')) iceMask5Map.delete(k);
        dynCount--;
      }
    }
  }
  return outWarped;
}

function decodeOneRgb(z, x, y) {
  const t0 = performance.now();
  const warped = getOrDecodeWarped(z, x, y);
  if (!warped) return { status: 'pending', z, x, y };
  const item = tileIndex.get(`${z}/${x}/${y}`);
  const seaAlpha = item?.entry?.header?.seaAlpha ?? seaAlphaGlobal;
  const rgb = warpedToTerrariumRgb(warped, null, seaAlpha);
  return {
    status: 'ready',
    z,
    x,
    y,
    rgb,
    decodeMs: performance.now() - t0,
  };
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  const { id, type } = msg;
  try {
    if (type === 'loadPack') {
      const res = loadPack(msg.tierKey, msg.buffer, msg.module);
      self.postMessage({ id, ok: true, ...res });
      return;
    }
    if (type === 'decodeTile') {
      const res = decodeOneRgb(msg.z, msg.x, msg.y);
      const xfer = res.rgb ? [res.rgb.buffer] : [];
      self.postMessage({ id, ok: true, ...res }, xfer);
      return;
    }
    if (type === 'decodeBatch') {
      const items = [];
      const xfer = [];
      for (const [z, x, y] of msg.tiles || []) {
        const res = decodeOneRgb(z, x, y);
        if (res.status === 'ready' && res.rgb) {
          xfer.push(res.rgb.buffer);
        }
        items.push(res);
      }
      self.postMessage({ id, ok: true, items }, xfer);
      return;
    }
    self.postMessage({ id, ok: false, error: `Unknown dem_worker task: ${type}` });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
