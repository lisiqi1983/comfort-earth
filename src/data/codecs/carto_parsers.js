/**
 * Pure ES Module binary parsers, 32x32 spatial bucket indexers, and Canvas2D / OffscreenCanvas
 * tile rasterizers for BDR1 (Borders), LND1 (Land Polygons), and HYD1 (Rivers/Lakes/Glaciers).
 * Zero DOM / WebGL dependencies.
 */

const PI = Math.PI;
const RAD = PI / 180;
const DEG = 180 / PI;
const MAX_MERC_LAT = 85.05112877980659;
const LAND_Q_SCALE = 262144.0;
const LAND_INV_Q = 1.0 / LAND_Q_SCALE;
const HYDRO_Q_SCALE = 262144.0;
const HYDRO_INV_Q = 1.0 / HYDRO_Q_SCALE;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function indexBBoxes(count, minX, minY, maxX, maxY, buckets) {
  for (let i = 0; i < count; i++) {
    const cx0 = clamp(Math.floor(minX[i] * 32), 0, 31);
    const cy0 = clamp(Math.floor(minY[i] * 32), 0, 31);
    const cx1 = clamp(Math.floor(Math.max(minX[i], maxX[i] - 1e-7) * 32), cx0, 31);
    const cy1 = clamp(Math.floor(Math.max(minY[i], maxY[i] - 1e-7) * 32), cy0, 31);
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        const idx = rowBase + cx;
        if (!buckets[idx]) buckets[idx] = [i];
        else buckets[idx].push(i);
      }
    }
  }
}

/* ==================== BDR1 Borders ==================== */

export function parseBordersBinary(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 20) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x42 ||
    dv.getUint8(1) !== 0x44 ||
    dv.getUint8(2) !== 0x52 ||
    dv.getUint8(3) !== 0x31
  ) {
    return null;
  }
  const version = dv.getUint32(4, true);
  const numFeatures = dv.getUint32(8, true);
  const totalVerts = dv.getUint32(12, true);
  const vertsByteOffset = 20 + numFeatures * 24;
  if (version !== 1 || arrayBuffer.byteLength < vertsByteOffset + totalVerts * 8) {
    return null;
  }

  const fMinX = new Float32Array(numFeatures);
  const fMinY = new Float32Array(numFeatures);
  const fMaxX = new Float32Array(numFeatures);
  const fMaxY = new Float32Array(numFeatures);
  const fOff = new Uint32Array(numFeatures);
  const fCount = new Uint16Array(numFeatures);
  const fCls = new Uint8Array(numFeatures);
  const fLod = new Uint8Array(numFeatures);

  for (let i = 0; i < numFeatures; i++) {
    const base = 20 + i * 24;
    fMinX[i] = dv.getFloat32(base, true);
    fMinY[i] = dv.getFloat32(base + 4, true);
    fMaxX[i] = dv.getFloat32(base + 8, true);
    fMaxY[i] = dv.getFloat32(base + 12, true);
    fOff[i] = dv.getUint32(base + 16, true);
    fCount[i] = dv.getUint16(base + 20, true);
    fCls[i] = dv.getUint8(base + 22);
    fLod[i] = dv.getUint8(base + 23);
  }

  const verts = new Float32Array(arrayBuffer, vertsByteOffset, totalVerts * 2);
  return { numFeatures, fMinX, fMinY, fMaxX, fMaxY, fOff, fCount, fCls, fLod, verts };
}

export function buildBorderBuckets(parsed) {
  const bucketsLod0 = new Array(1024).fill(null);
  const bucketsLod1 = new Array(1024).fill(null);
  let hasLod0 = false;
  let hasLod1 = false;
  if (!parsed || parsed.numFeatures <= 0) {
    return { bucketsLod0, bucketsLod1, featStamp: null, hasLod0, hasLod1 };
  }
  const { numFeatures, fMinX, fMinY, fMaxX, fMaxY, fLod } = parsed;
  const featStamp = new Uint32Array(numFeatures);
  for (let i = 0; i < numFeatures; i++) {
    const lod = fLod[i];
    if (lod === 0) hasLod0 = true;
    else if (lod === 1) hasLod1 = true;
    const target = lod === 0 ? bucketsLod0 : bucketsLod1;
    const cx0 = clamp(Math.floor(fMinX[i] * 32), 0, 31);
    const cy0 = clamp(Math.floor(fMinY[i] * 32), 0, 31);
    const cx1 = clamp(Math.floor(Math.max(fMinX[i], fMaxX[i] - 1e-7) * 32), cx0, 31);
    const cy1 = clamp(Math.floor(Math.max(fMinY[i], fMaxY[i] - 1e-7) * 32), cy0, 31);
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        const idx = rowBase + cx;
        if (!target[idx]) target[idx] = [i];
        else target[idx].push(i);
      }
    }
  }
  return { bucketsLod0, bucketsLod1, featStamp, hasLod0, hasLod1 };
}

export function drawBorderTile(ctx, data, index, stampVal, z, x, y, S = 512) {
  const { fMinX, fMinY, fMaxX, fMaxY, fOff, fCount, fCls, verts } = data;
  const n = 1 << z;
  const pad = 12 / (S * n);
  const bx0 = x / n - pad;
  const by0 = y / n - pad;
  const bx1 = (x + 1) / n + pad;
  const by1 = (y + 1) / n + pad;

  let wantLod = z <= 2 ? 0 : 1;
  if (wantLod === 0 && !index.hasLod0 && index.hasLod1) wantLod = 1;
  else if (wantLod === 1 && !index.hasLod1 && index.hasLod0) wantLod = 0;

  let cx0, cx1, cy0, cy1;
  if (z >= 5) {
    cx0 = cx1 = x >> (z - 5);
    cy0 = cy1 = y >> (z - 5);
  } else {
    const sh = 5 - z;
    cx0 = x << sh; cx1 = ((x + 1) << sh) - 1;
    cy0 = y << sh; cy1 = ((y + 1) << sh) - 1;
  }

  const buckets = wantLod === 0 ? index.bucketsLod0 : index.bucketsLod1;
  const featStamp = index.featStamp;
  const admin1 = [];
  const admin0Solid = [];
  const admin0NineDash = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowBase = cy * 32;
    for (let cx = cx0; cx <= cx1; cx++) {
      const b = buckets[rowBase + cx];
      if (!b) continue;
      for (let j = 0; j < b.length; j++) {
        const i = b[j];
        if (featStamp[i] === stampVal) continue;
        featStamp[i] = stampVal;
        if (fMaxX[i] < bx0 || fMinX[i] > bx1 || fMaxY[i] < by0 || fMinY[i] > by1) continue;
        const cls = fCls[i];
        if (cls === 0 || cls === 3) admin0Solid.push(i);
        else if (cls === 1) admin0NineDash.push(i);
        else if ((cls === 2 && z >= 2) || (cls === 4 && z >= 4)) admin1.push(i);
      }
    }
  }

  if (admin1.length === 0 && admin0Solid.length === 0 && admin0NineDash.length === 0) {
    return false;
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  const traceBucket = (bucket) => {
    ctx.beginPath();
    for (let b = 0; b < bucket.length; b++) {
      const fi = bucket[b];
      const off = fOff[fi];
      const cnt = fCount[fi];
      if (cnt < 2) continue;
      let idx = off * 2;
      ctx.moveTo((verts[idx] * n - x) * S, (verts[idx + 1] * n - y) * S);
      for (let k = 1; k < cnt; k++) {
        idx += 2;
        ctx.lineTo((verts[idx] * n - x) * S, (verts[idx + 1] * n - y) * S);
      }
    }
    ctx.stroke();
  };

  if (admin1.length > 0) {
    ctx.strokeStyle = '#0000ff';
    ctx.lineWidth = z <= 2 ? 0.90 : z <= 4 ? 1.00 : 1.12;
    ctx.setLineDash(z <= 2 ? [4, 3.5] : [5, 4]);
    traceBucket(admin1);
  }
  if (admin0Solid.length > 0 || admin0NineDash.length > 0) {
    ctx.strokeStyle = '#00ff00';
    ctx.lineWidth = z <= 1 ? 1.35 : z <= 2 ? 1.45 : z <= 4 ? 1.65 : 1.85;
    if (admin0Solid.length > 0) { ctx.setLineDash([]); traceBucket(admin0Solid); }
    if (admin0NineDash.length > 0) { ctx.setLineDash(z <= 2 ? [8, 5] : [10, 6]); traceBucket(admin0NineDash); }
  }
  if (admin0Solid.length > 0 || admin0NineDash.length > 0) {
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = z <= 1 ? 0.78 : z <= 2 ? 0.85 : z <= 4 ? 0.95 : 1.05;
    if (admin0Solid.length > 0) { ctx.setLineDash([]); traceBucket(admin0Solid); }
    if (admin0NineDash.length > 0) { ctx.setLineDash(z <= 2 ? [8, 5] : [10, 6]); traceBucket(admin0NineDash); }
  }
  ctx.setLineDash([]);
  return true;
}

/* ==================== LND1 Land Polygons ==================== */

export function parseLandBinary(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 20) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x4c ||
    dv.getUint8(1) !== 0x4e ||
    dv.getUint8(2) !== 0x44 ||
    dv.getUint8(3) !== 0x31
  ) {
    return null;
  }
  const version = dv.getUint32(4, true);
  const numPolys = dv.getUint32(8, true);
  const numRings = dv.getUint32(12, true);
  const totalDeltaVerts = dv.getUint32(16, true);
  const ringsByteOffset = 20 + numPolys * 24;
  const deltasByteOffset = ringsByteOffset + numRings * 16;
  const neededBytes = deltasByteOffset + totalDeltaVerts * 4;
  if (version !== 1 || arrayBuffer.byteLength < neededBytes) {
    return null;
  }

  const pMinX = new Float32Array(numPolys);
  const pMinY = new Float32Array(numPolys);
  const pMaxX = new Float32Array(numPolys);
  const pMaxY = new Float32Array(numPolys);
  const pRingOff = new Uint32Array(numPolys);
  const pRingCnt = new Uint16Array(numPolys);
  const pFlags = new Uint8Array(numPolys);

  for (let i = 0; i < numPolys; i++) {
    const base = 20 + i * 24;
    pMinX[i] = dv.getFloat32(base, true);
    pMinY[i] = dv.getFloat32(base + 4, true);
    pMaxX[i] = dv.getFloat32(base + 8, true);
    pMaxY[i] = dv.getFloat32(base + 12, true);
    pRingOff[i] = dv.getUint32(base + 16, true);
    pRingCnt[i] = dv.getUint16(base + 20, true);
    pFlags[i] = dv.getUint8(base + 22);
  }

  const rDeltaOff = new Uint32Array(numRings);
  const rDeltaCnt = new Uint32Array(numRings);
  const rStartQx = new Uint32Array(numRings);
  const rStartQy = new Uint32Array(numRings);

  for (let i = 0; i < numRings; i++) {
    const base = ringsByteOffset + i * 16;
    rDeltaOff[i] = dv.getUint32(base, true);
    rDeltaCnt[i] = dv.getUint32(base + 4, true);
    rStartQx[i] = dv.getUint32(base + 8, true);
    rStartQy[i] = dv.getUint32(base + 12, true);
  }

  const deltas = new Int16Array(arrayBuffer, deltasByteOffset, totalDeltaVerts * 2);
  return {
    numPolys, numRings, totalDeltaVerts,
    pMinX, pMinY, pMaxX, pMaxY, pRingOff, pRingCnt, pFlags,
    rDeltaOff, rDeltaCnt, rStartQx, rStartQy, deltas,
  };
}

export function buildLandBuckets(parsed) {
  const buckets = new Array(1024).fill(null);
  const fullZ5 = new Uint8Array(1024);
  const hasBucket = new Uint8Array(1024);
  if (!parsed || parsed.numPolys <= 0) {
    return { buckets, fullZ5, hasBucket, polyStamp: null };
  }
  const { numPolys, pMinX, pMinY, pMaxX, pMaxY, pFlags } = parsed;
  const polyStamp = new Uint32Array(numPolys);

  for (let p = 0; p < numPolys; p++) {
    const minX = pMinX[p], minY = pMinY[p], maxX = pMaxX[p], maxY = pMaxY[p];
    if ((pFlags[p] & 1) !== 0) {
      const cx0 = clamp(Math.floor((minX + 1e-6) * 32), 0, 31);
      const cy0 = clamp(Math.floor((minY + 1e-6) * 32), 0, 31);
      const cx1 = clamp(Math.floor(Math.max(minX + 1e-6, maxX - 1e-6) * 32), cx0, 31);
      const cy1 = clamp(Math.floor(Math.max(minY + 1e-6, maxY - 1e-6) * 32), cy0, 31);
      for (let cy = cy0; cy <= cy1; cy++) {
        const rowBase = cy * 32;
        for (let cx = cx0; cx <= cx1; cx++) {
          const idx = rowBase + cx;
          fullZ5[idx] = 1;
          hasBucket[idx] = 1;
        }
      }
      continue;
    }
    const cx0 = clamp(Math.floor(minX * 32), 0, 31);
    const cy0 = clamp(Math.floor(minY * 32), 0, 31);
    const cx1 = clamp(Math.floor(Math.max(minX, maxX - 1e-7) * 32), cx0, 31);
    const cy1 = clamp(Math.floor(Math.max(minY, maxY - 1e-7) * 32), cy0, 31);
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        const idx = rowBase + cx;
        hasBucket[idx] = 1;
        if (!buckets[idx]) buckets[idx] = [p];
        else buckets[idx].push(p);
      }
    }
  }
  return { buckets, fullZ5, hasBucket, polyStamp };
}

export function drawLandTile(ctx, data, index, stampVal, z, x, y, S = 512) {
  const { pMinX, pMinY, pMaxX, pMaxY, pRingOff, pRingCnt, rDeltaOff, rDeltaCnt, rStartQx, rStartQy, deltas } = data;
  const { buckets, fullZ5, polyStamp } = index;
  const n = 1 << z;
  const pad = 4 / (S * n);
  const bx0 = x / n - pad;
  const by0 = y / n - pad;
  const bx1 = (x + 1) / n + pad;
  const by1 = (y + 1) / n + pad;

  const polyList = [];
  let fullCount = 0;
  let totalCells = 1;
  let cx0 = 0, cx1 = 0, cy0 = 0, cy1 = 0;

  if (z >= 5) {
    const cx = x >> (z - 5);
    const cy = y >> (z - 5);
    const cellIdx = cy * 32 + cx;
    if (fullZ5[cellIdx] === 1) return 'full';
    const bucket = buckets[cellIdx];
    if (bucket) {
      for (let i = 0; i < bucket.length; i++) {
        const p = bucket[i];
        if (pMaxX[p] < bx0 || pMinX[p] > bx1 || pMaxY[p] < by0 || pMinY[p] > by1) continue;
        polyList.push(p);
      }
    }
    if (polyList.length === 0) return 'empty';
  } else {
    const shift = 5 - z;
    cx0 = x << shift;
    cx1 = ((x + 1) << shift) - 1;
    cy0 = y << shift;
    cy1 = ((y + 1) << shift) - 1;
    totalCells = (1 << shift) * (1 << shift);
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        const cellIdx = rowBase + cx;
        if (fullZ5[cellIdx] === 1) fullCount++;
        const bucket = buckets[cellIdx];
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const p = bucket[i];
          if (polyStamp[p] === stampVal) continue;
          polyStamp[p] = stampVal;
          if (pMaxX[p] < bx0 || pMinX[p] > bx1 || pMaxY[p] < by0 || pMinY[p] > by1) continue;
          polyList.push(p);
        }
      }
    }
    if (fullCount === totalCells && polyList.length === 0) return 'full';
    if (fullCount === 0 && polyList.length === 0) return 'empty';
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#fff';

  if (z < 5 && fullCount > 0) {
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowBase = cy * 32;
      for (let cx = cx0; cx <= cx1; cx++) {
        if (fullZ5[rowBase + cx] !== 1) continue;
        const rx0 = Math.round(((cx / 32) * n - x) * S);
        const ry0 = Math.round(((cy / 32) * n - y) * S);
        const rx1 = Math.round((((cx + 1) / 32) * n - x) * S);
        const ry1 = Math.round((((cy + 1) / 32) * n - y) * S);
        ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      }
    }
  }

  for (let i = 0; i < polyList.length; i++) {
    const p = polyList[i];
    const rOff = pRingOff[p];
    const rCnt = pRingCnt[p];
    if (rCnt === 0) continue;
    ctx.beginPath();
    for (let r = 0; r < rCnt; r++) {
      const ri = rOff + r;
      const dOff = rDeltaOff[ri];
      const dCnt = rDeltaCnt[ri];
      let qx = rStartQx[ri];
      let qy = rStartQy[ri];
      ctx.moveTo(((qx * LAND_INV_Q) * n - x) * S, ((qy * LAND_INV_Q) * n - y) * S);
      let dIdx = dOff * 2;
      for (let k = 0; k < dCnt; k++) {
        qx += deltas[dIdx++];
        qy += deltas[dIdx++];
        ctx.lineTo(((qx * LAND_INV_Q) * n - x) * S, ((qy * LAND_INV_Q) * n - y) * S);
      }
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  return 'drawn';
}

export function seedLandMask025FromParsed(data, fullZ5, land025) {
  if (!data || !land025 || land025.length < 1440 * 721) return 0;
  const { numPolys, pMinX, pMinY, pMaxX, pMaxY, pRingOff, pRingCnt, pFlags, rDeltaOff, rDeltaCnt, rStartQx, rStartQy, deltas } = data;
  let stamped = 0;

  const stampMercPt = (mx, my) => {
    const lon = mx * 360.0 - 180.0;
    const lat = Math.atan(Math.sinh(PI * (1.0 - 2.0 * my))) * DEG;
    const row = clamp(Math.round((90.0 - lat) * 4.0), 0, 720);
    const col = ((Math.round((lon + 180.0) * 4.0) % 1440) + 1440) % 1440;
    const idx = row * 1440 + col;
    if (!land025[idx]) {
      land025[idx] = 1;
      stamped++;
    }
  };

  for (let cy = 0; cy < 32; cy++) {
    const latN = Math.atan(Math.sinh(PI * (1.0 - 2.0 * (cy / 32.0)))) * DEG;
    const latS = Math.atan(Math.sinh(PI * (1.0 - 2.0 * ((cy + 1) / 32.0)))) * DEG;
    const r0 = clamp(Math.ceil((90.0 - latN) * 4.0), 0, 720);
    const r1 = clamp(Math.floor((90.0 - latS) * 4.0), 0, 720);
    for (let cx = 0; cx < 32; cx++) {
      if (fullZ5[cy * 32 + cx] !== 1) continue;
      const lonW = (cx / 32.0) * 360.0 - 180.0;
      const lonE = ((cx + 1) / 32.0) * 360.0 - 180.0;
      const c0 = clamp(Math.ceil((lonW + 180.0) * 4.0), 0, 1439);
      const c1 = clamp(Math.floor((lonE + 180.0) * 4.0), 0, 1439);
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * 1440;
        for (let c = c0; c <= c1; c++) {
          if (!land025[rowOff + c]) {
            land025[rowOff + c] = 1;
            stamped++;
          }
        }
      }
    }
  }

  const rowMercY = new Float64Array(721);
  for (let r = 0; r <= 720; r++) {
    const lat = 90.0 - r * 0.25;
    if (Math.abs(lat) >= MAX_MERC_LAT) {
      rowMercY[r] = lat > 0 ? -1.0 : 2.0;
    } else {
      rowMercY[r] = 0.5 - Math.asinh(Math.tan(lat * RAD)) / (2.0 * PI);
    }
  }

  for (let p = 0; p < numPolys; p++) {
    if ((pFlags[p] & 1) !== 0) continue;
    const rOff = pRingOff[p];
    const rCnt = pRingCnt[p];
    if (rCnt === 0) continue;

    for (let r = 0; r < rCnt; r++) {
      const ri = rOff + r;
      const dOff = rDeltaOff[ri];
      const dCnt = rDeltaCnt[ri];
      let qx = rStartQx[ri];
      let qy = rStartQy[ri];
      let mx0 = qx * LAND_INV_Q;
      let my0 = qy * LAND_INV_Q;
      stampMercPt(mx0, my0);
      let dIdx = dOff * 2;
      for (let k = 0; k < dCnt; k++) {
        qx += deltas[dIdx++];
        qy += deltas[dIdx++];
        const mx1 = qx * LAND_INV_Q;
        const my1 = qy * LAND_INV_Q;
        const span = Math.max(Math.abs(mx1 - mx0), Math.abs(my1 - my0));
        if (span > 0.0005) {
          const steps = Math.min(64, Math.ceil(span / 0.0005));
          for (let s = 1; s < steps; s++) {
            const t = s / steps;
            stampMercPt(mx0 + (mx1 - mx0) * t, my0 + (my1 - my0) * t);
          }
        }
        stampMercPt(mx1, my1);
        mx0 = mx1;
        my0 = my1;
      }
    }

    const latN = Math.atan(Math.sinh(PI * (1.0 - 2.0 * pMinY[p]))) * DEG;
    const latS = Math.atan(Math.sinh(PI * (1.0 - 2.0 * pMaxY[p]))) * DEG;
    const lonW = pMinX[p] * 360.0 - 180.0;
    const lonE = pMaxX[p] * 360.0 - 180.0;
    const r0 = clamp(Math.ceil((90.0 - latN) * 4.0), 0, 720);
    const r1 = clamp(Math.floor((90.0 - latS) * 4.0), 0, 720);
    const c0 = clamp(Math.ceil((lonW + 180.0) * 4.0), 0, 1439);
    const c1 = clamp(Math.floor((lonE + 180.0) * 4.0), 0, 1439);
    if (r1 < r0 || c1 < c0) continue;

    let hasEmpty = false;
    for (let r = r0; r <= r1 && !hasEmpty; r++) {
      if (rowMercY[r] < 0.0 || rowMercY[r] > 1.0) continue;
      const rowOff = r * 1440;
      for (let c = c0; c <= c1; c++) {
        if (!land025[rowOff + c]) { hasEmpty = true; break; }
      }
    }
    if (!hasEmpty) continue;

    const rings = [];
    for (let r = 0; r < rCnt; r++) {
      const ri = rOff + r;
      const dOff = rDeltaOff[ri];
      const dCnt = rDeltaCnt[ri];
      const pts = new Float64Array((dCnt + 1) * 2);
      let qx = rStartQx[ri], qy = rStartQy[ri];
      pts[0] = qx * LAND_INV_Q;
      pts[1] = qy * LAND_INV_Q;
      let dIdx = dOff * 2;
      for (let k = 0; k < dCnt; k++) {
        qx += deltas[dIdx++];
        qy += deltas[dIdx++];
        pts[(k + 1) * 2] = qx * LAND_INV_Q;
        pts[(k + 1) * 2 + 1] = qy * LAND_INV_Q;
      }
      rings.push(pts);
    }

    for (let r = r0; r <= r1; r++) {
      const my = rowMercY[r];
      if (my < 0.0 || my > 1.0) continue;
      const rowOff = r * 1440;
      for (let c = c0; c <= c1; c++) {
        if (land025[rowOff + c]) continue;
        const mx = c / 1440.0;
        let inside = false;
        for (let ri = 0; ri < rings.length; ri++) {
          const pts = rings[ri];
          const mLen = pts.length >> 1;
          for (let a = 0, b = mLen - 1; a < mLen; b = a++) {
            const ax = pts[a * 2], ay = pts[a * 2 + 1];
            const bx = pts[b * 2], by = pts[b * 2 + 1];
            if ((ay > my) !== (by > my) && mx < ((bx - ax) * (my - ay)) / (by - ay) + ax) {
              inside = !inside;
            }
          }
        }
        if (inside) {
          land025[rowOff + c] = 1;
          stamped++;
        }
      }
    }
  }
  return stamped;
}

/* ==================== HYD1 Hydro & Glaciers ==================== */

export function parseHydroBinary(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 40) return null;
  const dv = new DataView(arrayBuffer);
  if (
    dv.getUint8(0) !== 0x48 ||
    dv.getUint8(1) !== 0x59 ||
    dv.getUint8(2) !== 0x44 ||
    dv.getUint8(3) !== 0x31
  ) {
    return null;
  }
  const version = dv.getUint32(4, true);
  if (version !== 1 && version !== 2) return null;
  const numRivers = dv.getUint32(8, true);
  const totalRiverCount = dv.getUint32(12, true);
  const numLakePolys = dv.getUint32(16, true);
  const numLakeRings = dv.getUint32(20, true);
  const totalLakeCount = dv.getUint32(24, true);
  const numGlacPolys = dv.getUint32(28, true);
  const numGlacRings = dv.getUint32(32, true);
  const totalGlacCount = dv.getUint32(36, true);

  let off = 40;
  const rMinX = new Float32Array(numRivers);
  const rMinY = new Float32Array(numRivers);
  const rMaxX = new Float32Array(numRivers);
  const rMaxY = new Float32Array(numRivers);
  const rMinZ = new Uint8Array(numRivers);
  const rWCls = new Uint8Array(numRivers);

  let rVertOff = null, rVertCnt = null, riverVerts = null;
  let rStartQx = null, rStartQy = null, rDeltaOff = null, rDeltaCnt = null, riverDeltas = null;

  if (version === 2) {
    rStartQx = new Uint32Array(numRivers);
    rStartQy = new Uint32Array(numRivers);
    rDeltaOff = new Uint32Array(numRivers);
    rDeltaCnt = new Uint16Array(numRivers);
    for (let i = 0; i < numRivers; i++) {
      rMinX[i] = dv.getFloat32(off, true);
      rMinY[i] = dv.getFloat32(off + 4, true);
      rMaxX[i] = dv.getFloat32(off + 8, true);
      rMaxY[i] = dv.getFloat32(off + 12, true);
      rStartQx[i] = dv.getUint32(off + 16, true);
      rStartQy[i] = dv.getUint32(off + 20, true);
      rDeltaOff[i] = dv.getUint32(off + 24, true);
      rDeltaCnt[i] = dv.getUint16(off + 28, true);
      rMinZ[i] = dv.getUint8(off + 30);
      rWCls[i] = dv.getUint8(off + 31);
      off += 32;
    }
    riverDeltas = new Int16Array(arrayBuffer, off, totalRiverCount * 2);
    off += totalRiverCount * 4;
  } else {
    rVertOff = new Uint32Array(numRivers);
    rVertCnt = new Uint16Array(numRivers);
    for (let i = 0; i < numRivers; i++) {
      rMinX[i] = dv.getFloat32(off, true);
      rMinY[i] = dv.getFloat32(off + 4, true);
      rMaxX[i] = dv.getFloat32(off + 8, true);
      rMaxY[i] = dv.getFloat32(off + 12, true);
      rVertOff[i] = dv.getUint32(off + 16, true);
      rVertCnt[i] = dv.getUint16(off + 20, true);
      rMinZ[i] = dv.getUint8(off + 22);
      rWCls[i] = dv.getUint8(off + 23);
      off += 24;
    }
    riverVerts = new Float32Array(arrayBuffer, off, totalRiverCount * 2);
    off += totalRiverCount * 8;
  }

  const readPolyBlock = (nPolys, nRings, nVertOrDeltas) => {
    const minX = new Float32Array(nPolys);
    const minY = new Float32Array(nPolys);
    const maxX = new Float32Array(nPolys);
    const maxY = new Float32Array(nPolys);
    const ringOff = new Uint32Array(nPolys);
    const ringCnt = new Uint16Array(nPolys);
    const minZ = new Uint8Array(nPolys);
    for (let i = 0; i < nPolys; i++) {
      minX[i] = dv.getFloat32(off, true);
      minY[i] = dv.getFloat32(off + 4, true);
      maxX[i] = dv.getFloat32(off + 8, true);
      maxY[i] = dv.getFloat32(off + 12, true);
      ringOff[i] = dv.getUint32(off + 16, true);
      ringCnt[i] = dv.getUint16(off + 20, true);
      minZ[i] = dv.getUint8(off + 22);
      off += 24;
    }
    if (version === 2) {
      const rDeltaOff = new Uint32Array(nRings);
      const rDeltaCnt = new Uint32Array(nRings);
      const rStartQx = new Uint32Array(nRings);
      const rStartQy = new Uint32Array(nRings);
      for (let i = 0; i < nRings; i++) {
        rDeltaOff[i] = dv.getUint32(off, true);
        rDeltaCnt[i] = dv.getUint32(off + 4, true);
        rStartQx[i] = dv.getUint32(off + 8, true);
        rStartQy[i] = dv.getUint32(off + 12, true);
        off += 16;
      }
      const deltas = new Int16Array(arrayBuffer, off, nVertOrDeltas * 2);
      off += nVertOrDeltas * 4;
      return { nPolys, minX, minY, maxX, maxY, ringOff, ringCnt, minZ, rDeltaOff, rDeltaCnt, rStartQx, rStartQy, deltas };
    }
    const rVOff = new Uint32Array(nRings);
    const rVCnt = new Uint32Array(nRings);
    for (let i = 0; i < nRings; i++) {
      rVOff[i] = dv.getUint32(off, true);
      rVCnt[i] = dv.getUint32(off + 4, true);
      off += 8;
    }
    const verts = new Float32Array(arrayBuffer, off, nVertOrDeltas * 2);
    off += nVertOrDeltas * 8;
    return { nPolys, minX, minY, maxX, maxY, ringOff, ringCnt, minZ, rVOff, rVCnt, verts };
  };

  const lakes = readPolyBlock(numLakePolys, numLakeRings, totalLakeCount);
  const glaciers = readPolyBlock(numGlacPolys, numGlacRings, totalGlacCount);

  return {
    version,
    numRivers, rMinX, rMinY, rMaxX, rMaxY, rMinZ, rWCls,
    rVertOff, rVertCnt, riverVerts,
    rStartQx, rStartQy, rDeltaOff, rDeltaCnt, riverDeltas,
    lakes,
    glaciers,
  };
}

export function buildHydroBuckets(parsed) {
  const rBuckets = new Array(1024).fill(null);
  const lBuckets = new Array(1024).fill(null);
  const gBuckets = new Array(1024).fill(null);
  if (!parsed) return { rBuckets, lBuckets, gBuckets, rStamp: null, lStamp: null, gStamp: null };
  const rStamp = new Uint32Array(parsed.numRivers);
  const lStamp = new Uint32Array(parsed.lakes.nPolys);
  const gStamp = new Uint32Array(parsed.glaciers.nPolys);
  indexBBoxes(parsed.numRivers, parsed.rMinX, parsed.rMinY, parsed.rMaxX, parsed.rMaxY, rBuckets);
  indexBBoxes(parsed.lakes.nPolys, parsed.lakes.minX, parsed.lakes.minY, parsed.lakes.maxX, parsed.lakes.maxY, lBuckets);
  indexBBoxes(parsed.glaciers.nPolys, parsed.glaciers.minX, parsed.glaciers.minY, parsed.glaciers.maxX, parsed.glaciers.maxY, gBuckets);
  return { rBuckets, lBuckets, gBuckets, rStamp, lStamp, gStamp };
}

function gatherHydro(buckets, stampArr, stampVal, minX, minY, maxX, maxY, minZArr, z, bx0, by0, bx1, by1, cx0, cy0, cx1, cy1, outList, sortedByMinZ = false) {
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowBase = cy * 32;
    for (let cx = cx0; cx <= cx1; cx++) {
      const b = buckets[rowBase + cx];
      if (!b) continue;
      for (let i = 0; i < b.length; i++) {
        const id = b[i];
        if (minZArr[id] > z) {
          if (sortedByMinZ) break;
          continue;
        }
        if (stampArr[id] === stampVal) continue;
        stampArr[id] = stampVal;
        if (maxX[id] < bx0 || minX[id] > bx1 || maxY[id] < by0 || minY[id] > by1) continue;
        outList.push(id);
      }
    }
  }
}

// Keep the distance calculation local to the tile worker. The apron gives
// both sides of a tile boundary the same view of nearby shores and islands.
const SHORE = 18;
// Reserve one reusable canvas for the closest river tiles. Other zooms
// still transfer 256px tiles. No separate texture or decoder is needed.
const RIVER_SCALE = 3;
export const HYDRO_CANVAS = (256 + 2 * SHORE) * RIVER_SCALE;
const shoreDist = new Uint8Array(HYDRO_CANVAS * HYDRO_CANVAS);

// Chamfer distance in thirds of a texel. R remains water coverage, B ice.
// G encodes rivers on land and distance to shore inside a lake. This keeps
// one RGB565 texture and requires no extra texture sampling.
function packLakes(ctx, size, margin) {
  const w = size + 2 * margin, limit = 3 * margin;
  const rgba = ctx.getImageData(0, 0, w, w).data;
  const d = shoreDist.subarray(0, w*w);
  for (let i = 0; i < d.length; i++) {
    const a = rgba[4 * i];
    d[i] = a < 255 ? Math.round(a * (3 / 255)) : limit;
  }
  for (let y = 1; y < w - 1; y++) {
    for (let i = y * w + 1, end = i + w - 2; i < end; i++) {
      if (d[i] > 3) d[i] = Math.min(d[i], d[i-1]+3, d[i-w]+3, d[i-w-1]+4, d[i-w+1]+4);
    }
  }
  for (let y = w - 2; y > 0; y--) {
    for (let i = y * w + w - 2, end = y * w; i > end; i--) {
      if (d[i] > 3) d[i] = Math.min(d[i], d[i+1]+3, d[i+w]+3, d[i+w-1]+4, d[i+w+1]+4);
    }
  }
  const pixels = new Uint16Array(size * size);
  for (let y = 0, p = 0; y < size; y++) {
    let i = (y + margin) * w + margin;
    for (let x = 0; x < size; x++, i++) {
      const j = 4 * i;
      const green = rgba[j] ? Math.round(d[i] * (63 / limit)) : rgba[j+1] >> 2;
      pixels[p++] = ((rgba[j] & 248) << 8) | (green << 5) | (rgba[j+2] >> 3);
    }
  }
  return pixels;
}

// Round quantized corners only locally. Bound the tangent length in map
// units as well as by each edge length, so long segments and islands stay put.
function lakePath(ctx, pts, cap) {
  const len = pts.length;
  for (let i = 0; i < len; i += 2) {
    const prev = (i + len - 2) % len, next = (i + 2) % len;
    const x = pts[i], y = pts[i+1];
    const ax = pts[prev]-x, ay = pts[prev+1]-y;
    const bx = pts[next]-x, by = pts[next+1]-y;
    const a = Math.min(0.32, cap / Math.max(0.001, Math.sqrt(ax*ax + ay*ay)));
    const b = Math.min(0.32, cap / Math.max(0.001, Math.sqrt(bx*bx + by*by)));
    if (i === 0) ctx.moveTo(x + ax*a, y + ay*a);
    else ctx.lineTo(x + ax*a, y + ay*a);
    ctx.quadraticCurveTo(x, y, x + bx*b, y + by*b);
  }
  ctx.closePath();
}

export function rasterHydroTile(ctx, d, index, stampRef, z, x, y) {
  const n = 1 << z;
  const pad = SHORE / (256 * n);
  const bx0 = x / n - pad;
  const by0 = y / n - pad;
  const bx1 = (x + 1) / n + pad;
  const by1 = (y + 1) / n + pad;

  let cx0, cx1, cy0, cy1;
  if (z >= 5) {
    cx0 = cx1 = x >> (z - 5);
    cy0 = cy1 = y >> (z - 5);
  } else {
    const sh = 5 - z;
    cx0 = x << sh; cx1 = ((x + 1) << sh) - 1;
    cy0 = y << sh; cy1 = ((y + 1) << sh) - 1;
  }

  const isV2 = (d.version || 1) >= 2;
  const rivIds = [];
  const lakeIds = [];
  const glacIds = [];
  if (z >= 5) {
    const effRivZ = z === 5 ? 2 : z === 6 ? 4 : z;
    gatherHydro(index.rBuckets, index.rStamp, ++stampRef.val, d.rMinX, d.rMinY, d.rMaxX, d.rMaxY, d.rMinZ, effRivZ, bx0, by0, bx1, by1, cx0, cy0, cx1, cy1, rivIds, isV2);
  }
  gatherHydro(index.lBuckets, index.lStamp, ++stampRef.val, d.lakes.minX, d.lakes.minY, d.lakes.maxX, d.lakes.maxY, d.lakes.minZ, z, bx0, by0, bx1, by1, cx0, cy0, cx1, cy1, lakeIds, isV2);
  gatherHydro(index.gBuckets, index.gStamp, ++stampRef.val, d.glaciers.minX, d.glaciers.minY, d.glaciers.maxX, d.glaciers.maxY, d.glaciers.minZ, z, bx0, by0, bx1, by1, cx0, cy0, cx1, cy1, glacIds, isV2);

  if (rivIds.length === 0 && lakeIds.length === 0 && glacIds.length === 0) {
    return false;
  }

  const shelf = lakeIds.length > 0 && z >= 5;
  const scale = z >= 9 && rivIds.length ? RIVER_SCALE : 1;
  const S = 256 * scale;
  const margin = shelf ? SHORE * scale : 0;
  ctx.setTransform(1, 0, 0, 1, margin, margin);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(-margin, -margin, S + 2*margin, S + 2*margin);
  ctx.globalCompositeOperation = 'lighter';

  const drawPolys = (blk, ids, colorHex) => {
    if (!ids.length) return;
    ctx.fillStyle = colorHex;
    const { minX, minY, maxX, maxY, ringOff, ringCnt } = blk;
    const tileScale = n * S;
    for (let i = 0; i < ids.length; i++) {
      const pid = ids[i];
      // Sub-pixel culling to skip features invisible at this zoom
      if ((maxX[pid] - minX[pid]) * tileScale < 0.7 && (maxY[pid] - minY[pid]) * tileScale < 0.7) continue;
      const r0 = ringOff[pid];
      const rc = ringCnt[pid];
      if (!rc) continue;
      ctx.beginPath();
      if (isV2) {
        const { rDeltaOff, rDeltaCnt, rStartQx, rStartQy, deltas } = blk;
        for (let r = 0; r < rc; r++) {
          const ri = r0 + r;
          const dOff = rDeltaOff[ri];
          const dCnt = rDeltaCnt[ri];
          if (dCnt < 2) continue;
          let qx = rStartQx[ri];
          let qy = rStartQy[ri];
          if (shelf && blk === d.lakes && dCnt >= 3) {
            const pts = new Float32Array(dCnt * 2);
            let di = dOff * 2;
            for (let k = 0; k < dCnt; k++) {
              pts[2*k] = (qx * HYDRO_INV_Q * n - x) * S;
              pts[2*k+1] = (qy * HYDRO_INV_Q * n - y) * S;
              qx += deltas[di++];
              qy += deltas[di++];
            }
            lakePath(ctx, pts, 2.6 * tileScale * HYDRO_INV_Q);
            continue;
          }
          ctx.moveTo(((qx * HYDRO_INV_Q) * n - x) * S, ((qy * HYDRO_INV_Q) * n - y) * S);
          let dIdx = dOff * 2;
          for (let k = 0; k < dCnt; k++) {
            qx += deltas[dIdx++];
            qy += deltas[dIdx++];
            ctx.lineTo(((qx * HYDRO_INV_Q) * n - x) * S, ((qy * HYDRO_INV_Q) * n - y) * S);
          }
          ctx.closePath();
        }
      } else {
        const { rVOff, rVCnt, verts } = blk;
        for (let r = 0; r < rc; r++) {
          const ri = r0 + r;
          const v0 = rVOff[ri];
          const vc = rVCnt[ri];
          if (vc < 3) continue;
          let vi = v0 * 2;
          ctx.moveTo((verts[vi] * n - x) * S, (verts[vi + 1] * n - y) * S);
          for (let k = 1; k < vc; k++) {
            vi += 2;
            ctx.lineTo((verts[vi] * n - x) * S, (verts[vi + 1] * n - y) * S);
          }
          ctx.closePath();
        }
      }
      ctx.fill('evenodd');
    }
  };

  drawPolys(d.lakes, lakeIds, '#ff0000');
  drawPolys(d.glaciers, glacIds, '#0000ff');

  if (rivIds.length > 0) {
    ctx.strokeStyle = '#00ff00';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const byW = [[], [], [], []];
    for (let i = 0; i < rivIds.length; i++) {
      const rid = rivIds[i];
      byW[Math.min(3, d.rWCls[rid])].push(rid);
    }
    const zScale = z <= 5 ? 0.85 : z === 6 ? 0.95 : 1.08;
    const widths = scale > 1 ? [0.43, 0.55, 0.76, 1.04] :
      [0.45 * zScale, 0.62 * zScale, 0.80 * zScale, 1.02 * zScale];
    for (let w = 0; w < 4; w++) {
      const list = byW[w];
      if (!list.length) continue;
      ctx.lineWidth = widths[w] * scale;
      ctx.beginPath();
      if (isV2) {
        for (let i = 0; i < list.length; i++) {
          const rid = list[i];
          const dCnt = d.rDeltaCnt[rid];
          if (dCnt < 1) continue;
          let qx = d.rStartQx[rid];
          let qy = d.rStartQy[rid];
          // Work in tile-local coordinates. Keep the first and last
          // points exact, limit rounding to part of each adjacent segment.
          const unit = n * S * HYDRO_INV_Q;
          let px = qx * unit - x*S, py = qy * unit - y*S;
          ctx.moveTo(px, py);
          let dIdx = d.rDeltaOff[rid] * 2;
          for (let k = 0; k < dCnt; k++) {
            const dx = d.riverDeltas[dIdx++] * unit;
            const dy = d.riverDeltas[dIdx++] * unit;
            px += dx; py += dy;
            if (k + 1 === dCnt || z < 7) {
              ctx.lineTo(px, py);
              continue;
            }
            const ux = d.riverDeltas[dIdx] * unit, uy = d.riverDeltas[dIdx+1] * unit;
            const a = Math.min(0.46, 8 * unit / Math.max(.001, Math.hypot(dx,dy)));
            const b = Math.min(0.46, 8 * unit / Math.max(.001, Math.hypot(ux,uy)));
            ctx.lineTo(px - dx*a, py - dy*a);
            ctx.quadraticCurveTo(px, py, px + ux*b, py + uy*b);
          }
        }
      } else {
        for (let i = 0; i < list.length; i++) {
          const rid = list[i];
          const v0 = d.rVertOff[rid];
          const vc = d.rVertCnt[rid];
          if (vc < 2) continue;
          let vi = v0 * 2;
          ctx.moveTo((d.riverVerts[vi] * n - x) * S, (d.riverVerts[vi + 1] * n - y) * S);
          for (let k = 1; k < vc; k++) {
            vi += 2;
            ctx.lineTo((d.riverVerts[vi] * n - x) * S, (d.riverVerts[vi + 1] * n - y) * S);
          }
        }
      }
      ctx.stroke();
    }
  }
  return shelf ? packLakes(ctx, S, margin) : packCanvasPixels(ctx, S, 'rgb565');
}

/**
 * Read back a CPU-backed 2D canvas and pack into tightly-aligned Uint16Array RGB565
 * or Uint8Array R8 for zero-Skia GPU texture uploads.
 */
export function packCanvasPixels(ctx, size, format) {
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const n = size * size;
  if (format === 'r8') {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = rgba[i << 2];
    return out;
  }
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const j = i << 2;
    out[i] = ((rgba[j] & 0xf8) << 8) | ((rgba[j + 1] & 0xfc) << 3) | (rgba[j + 2] >> 3);
  }
  return out;
}
