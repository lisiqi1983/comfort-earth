/**
 * Off-main-thread ESM Worker using CPU-backed OffscreenCanvas (`willReadFrequently: true`)
 * + zero-copy packed TypedArray (RGB565 / R8) transfer for BDR1/LND1/HYD1 vector tiles,
 * keeping Chromium Skia GPU SharedContextState completely off worker rasterization.
 */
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
} from '../codecs/carto_parsers.js';

const canvases = {
  border: new OffscreenCanvas(512, 512),
  land: new OffscreenCanvas(512, 512),
  hydro: new OffscreenCanvas(HYDRO_CANVAS, HYDRO_CANVAS),
};
const ctxOpts = { alpha: false, willReadFrequently: true };
const ctxs = {
  border: canvases.border.getContext('2d', ctxOpts) || canvases.border.getContext('2d'),
  land: canvases.land.getContext('2d', ctxOpts) || canvases.land.getContext('2d'),
  hydro: canvases.hydro.getContext('2d', ctxOpts) || canvases.hydro.getContext('2d'),
};

let borderData = null, borderIdx = null;
let landData = null, landIdx = null;
let hydroData = null, hydroIdx = null;
const stampRef = { val: 0 };

function rasterOne(layer, z, x, y) {
  if (layer === 'border') {
    if (!borderData || !borderIdx) return { kind: 'empty', z, x, y };
    const drawn = drawBorderTile(ctxs.border, borderData, borderIdx, ++stampRef.val, z, x, y, 512);
    if (!drawn) return { kind: 'empty', z, x, y };
    return { kind: 'rgb565', z, x, y, size: 512, pixels: packCanvasPixels(ctxs.border, 512, 'rgb565') };
  }
  if (layer === 'land') {
    if (!landData || !landIdx) return { kind: 'empty', z, x, y };
    const res = drawLandTile(ctxs.land, landData, landIdx, ++stampRef.val, z, x, y, 512);
    if (res === 'empty' || res === 'full') return { kind: res, z, x, y };
    return { kind: 'r8', z, x, y, size: 512, pixels: packCanvasPixels(ctxs.land, 512, 'r8') };
  }
  if (layer === 'hydro') {
    if (!hydroData || !hydroIdx) return { kind: 'empty', z, x, y };
    const pixels = rasterHydroTile(ctxs.hydro, hydroData, hydroIdx, stampRef, z, x, y);
    if (!pixels) return { kind: 'empty', z, x, y };
    return { kind: 'rgb565', z, x, y, size: Math.sqrt(pixels.length), pixels };
  }
  throw new Error(`Unknown vector layer: ${layer}`);
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  const { id, type } = msg;
  try {
    if (type === 'setBorder') {
      borderData = parseBordersBinary(msg.buffer);
      borderIdx = buildBorderBuckets(borderData);
      const hasData = !!(borderData && borderData.numFeatures > 0);
      const hasBucket = new Uint8Array(1024);
      if (hasData) {
        for (let k = 0; k < 1024; k++) {
          if (borderIdx.bucketsLod0[k] || borderIdx.bucketsLod1[k]) hasBucket[k] = 1;
        }
      }
      self.postMessage({ id, ok: true, hasData, hasBucket }, [hasBucket.buffer]);
      return;
    }
    if (type === 'setLand') {
      landData = parseLandBinary(msg.buffer);
      landIdx = buildLandBuckets(landData);
      const hasData = !!(landData && landData.numPolys > 0);
      const fullZ5Copy = new Uint8Array(landIdx.fullZ5);
      const hasBucketCopy = new Uint8Array(landIdx.hasBucket);
      const land025Stamp = new Uint8Array(1440 * 721);
      if (hasData) seedLandMask025FromParsed(landData, landIdx.fullZ5, land025Stamp);
      self.postMessage(
        { id, ok: true, hasData, fullZ5: fullZ5Copy, hasBucket: hasBucketCopy, land025Stamp },
        [fullZ5Copy.buffer, hasBucketCopy.buffer, land025Stamp.buffer]
      );
      return;
    }
    if (type === 'setHydro') {
      hydroData = parseHydroBinary(msg.buffer);
      hydroIdx = buildHydroBuckets(hydroData);
      const hasData = !!(hydroData && (hydroData.numRivers > 0 || hydroData.lakes.nPolys > 0 || hydroData.glaciers.nPolys > 0));
      const hasBucket = new Uint8Array(1024);
      if (hasData) {
        for (let k = 0; k < 1024; k++) {
          if (hydroIdx.rBuckets[k] || hydroIdx.lBuckets[k] || hydroIdx.gBuckets[k]) hasBucket[k] = 1;
        }
      }
      self.postMessage({ id, ok: true, hasData, hasBucket }, [hasBucket.buffer]);
      return;
    }
    if (type === 'raster') {
      const res = rasterOne(msg.layer, msg.z, msg.x, msg.y);
      const xfer = res.pixels ? [res.pixels.buffer] : [];
      self.postMessage({ id, ok: true, layer: msg.layer, ...res }, xfer);
      return;
    }
    if (type === 'rasterBatch') {
      const items = [];
      const xfer = [];
      for (const [z, x, y] of msg.tiles || []) {
        const res = rasterOne(msg.layer, z, x, y);
        if (res.pixels) xfer.push(res.pixels.buffer);
        items.push(res);
      }
      self.postMessage({ id, ok: true, layer: msg.layer, items }, xfer);
      return;
    }
    self.postMessage({ id, ok: false, error: `Unknown vector_worker task: ${type}` });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
