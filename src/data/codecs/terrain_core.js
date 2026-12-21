import {open} from '../../../vendor/gridfurl/0.1.0/gridfurl.mjs';
/**
 * GridFurl terrain coefficients with parent-to-child cubic reconstruction.
 * Pure ES Module (Worker + Main-thread + Node.js safe, zero DOM/window globals).
 */

const fround = Math.fround;
export const TILE_W = 256;
export const TILE_N = 65536;

const ANCHORS = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120,
  128, 136, 144, 152, 160, 168, 176, 184, 192, 200, 208, 216, 224, 232, 240, 248, 255,
];
const STRIDES = [4, 2, 1];

const sTmp132x256 = new Float32Array(132 * TILE_W);
const sSmoothPred = new Float32Array(TILE_N);
const sRRecon = new Float32Array(TILE_N);
const sQBuf = new Int32Array(TILE_N);
export const ZERO_PRED = new Float32Array(TILE_N);

function buildKnownCoords(stride) {
  const arr = [];
  for (let c = 0; c < 255; c += stride) arr.push(c);
  arr.push(255);
  return Int32Array.from(arr);
}

const KNOWN_2S = [
  buildKnownCoords(8),
  buildKnownCoords(4),
  buildKnownCoords(2),
];
const KNOWN_S = [
  buildKnownCoords(4),
  buildKnownCoords(2),
  buildKnownCoords(1),
];

export function parsePack(module, arrayBuffer) {
  // The GFZ matrix is a catalog of sparse signed terrain corrections.
  // Parent interpolation, vertical scaling and polar smoothing are unchanged.
  const archive=open(module,arrayBuffer);
  if (archive.rank!==2 || archive.shape[2]!==256 || archive.maxError!==0)
    throw Error('Terrain grid must be a lossless GridFurl matrix');
  const data=archive.decode(128*1024*1024);
  const words=new Uint32Array(data.buffer,data.byteOffset,data.length);
  const header={numTiles:words[0], headerFlags:words[1], ebCoarse:data[2], ebFine:data[3],
    seaAlpha:data[4], oceanMult:data[5]};
  if (!(header.numTiles>=1 && header.numTiles<=4096 && header.headerFlags<=2 &&
        6+2*header.numTiles<=words.length && data.subarray(2,6).every(x=>Number.isFinite(x) && x>0)))
    throw Error('Invalid terrain grid metadata');
  const entries=new Map();
  let offset=6+2*header.numTiles;
  for (let i=0;i<header.numTiles;i++) {
    const coord=words[6+2*i], info=words[7+2*i], z=coord>>>20;
    const x=coord&1023, y=(coord>>>10)&1023, flags=info>>>24, len=info&0xffffff;
    const key=`${z}/${x}/${y}`;
    if(z>9 || x>=1<<z || y>=1<<z || entries.has(key) ||
        len>TILE_N || offset+len>words.length || ((flags&1) && len))
      throw Error('Bad GridFurl terrain tile '+key);
    entries.set(key,{z,x,y,flags,offset,len,header});
    offset+=len;
  }
  if (words.length-offset>=256 || words.subarray(offset).some(Boolean))
    throw Error('Invalid terrain matrix padding');
  return {header,entries,payloadBytes:words,byteLength:arrayBuffer.byteLength};
}

export function upsampleParentCatmullRom(P, qx, qy, outPred) {
  const bx = qx * 128;
  const by = qy * 128;
  const tmp = sTmp132x256;

  for (let ry = 0; ry < 132; ry++) {
    let py = by - 2 + ry;
    if (py < 0) py = 0;
    else if (py > 255) py = 255;
    const pBase = py * TILE_W;
    const tBase = ry * TILE_W;
    for (let k = 0; k < 128; k++) {
      const px = bx + k;
      const p0 = px - 2 < 0 ? 0 : px - 2;
      const p1 = px - 1 < 0 ? 0 : px - 1;
      const p3 = px + 1 > 255 ? 255 : px + 1;
      const p4 = px + 2 > 255 ? 255 : px + 2;
      const v0 = P[pBase + p0];
      const v1 = P[pBase + p1];
      const v2 = P[pBase + px];
      const v3 = P[pBase + p3];
      const v4 = P[pBase + p4];
      tmp[tBase + 2 * k]     = fround((-3.0 * v0 + 29.0 * v1 + 111.0 * v2 - 9.0 * v3) * 0.0078125);
      tmp[tBase + 2 * k + 1] = fround((-9.0 * v1 + 111.0 * v2 + 29.0 * v3 - 3.0 * v4) * 0.0078125);
    }
  }

  for (let k = 0; k < 128; k++) {
    const ry = k + 2;
    const r0 = (ry - 2) * TILE_W;
    const r1 = (ry - 1) * TILE_W;
    const r2 = ry * TILE_W;
    const r3 = (ry + 1) * TILE_W;
    const r4 = (ry + 2) * TILE_W;
    const d0 = (2 * k) * TILE_W;
    const d1 = (2 * k + 1) * TILE_W;
    for (let cx = 0; cx < TILE_W; cx++) {
      const u0 = tmp[r0 + cx];
      const u1 = tmp[r1 + cx];
      const u2 = tmp[r2 + cx];
      const u3 = tmp[r3 + cx];
      const u4 = tmp[r4 + cx];
      outPred[d0 + cx] = fround((-3.0 * u0 + 29.0 * u1 + 111.0 * u2 - 9.0 * u3) * 0.0078125);
      outPred[d1 + cx] = fround((-9.0 * u1 + 111.0 * u2 + 29.0 * u3 - 3.0 * u4) * 0.0078125);
    }
  }
}

function sampleParentExtrap(P, py, px) {
  let sx = px;
  let mx = 0;
  if (sx < 0) { mx = -sx; sx = 0; }
  else if (sx > 255) { mx = sx - 255; sx = 255; }
  const getRowVal = (ry) => {
    const off = ry * TILE_W;
    if (mx === 0) return P[off + sx];
    return sx === 0 ? 2.0 * P[off] - P[off + mx] : 2.0 * P[off + 255] - P[off + 255 - mx];
  };
  if (py < 0) return 2.0 * getRowVal(0) - getRowVal(-py);
  if (py > 255) return 2.0 * getRowVal(255) - getRowVal(510 - py);
  return getRowVal(py);
}

/**
 * Separable Catmull-Rom 2x upsampler using adjacent parent tile borders when available
 * (or linear extrapolation at world bounds) so upsampled tiles cross parent edges seamlessly.
 */
export function upsampleParentSmooth(P, qx, qy, outPred, pH = null, pV = null, pD = null) {
  const bx = qx * 128;
  const by = qy * 128;
  const tmp = sTmp132x256;

  const getVal = (py, px) => {
    const outX = px < 0 || px > 255;
    const outY = py < 0 || py > 255;
    if (!outX && !outY) return P[py * TILE_W + px];
    if (outX && !outY && pH) return pH[py * TILE_W + (px < 0 ? px + 256 : px - 256)];
    if (!outX && outY && pV) return pV[(py < 0 ? py + 256 : py - 256) * TILE_W + px];
    if (outX && outY && pD) return pD[(py < 0 ? py + 256 : py - 256) * TILE_W + (px < 0 ? px + 256 : px - 256)];
    return sampleParentExtrap(P, py, px);
  };

  for (let ry = 0; ry < 132; ry++) {
    const py = by - 2 + ry;
    const tBase = ry * TILE_W;
    for (let k = 0; k < 128; k++) {
      const px = bx + k;
      const v0 = getVal(py, px - 2);
      const v1 = getVal(py, px - 1);
      const v2 = getVal(py, px);
      const v3 = getVal(py, px + 1);
      const v4 = getVal(py, px + 2);
      tmp[tBase + 2 * k]     = fround((-3.0 * v0 + 29.0 * v1 + 111.0 * v2 - 9.0 * v3) * 0.0078125);
      tmp[tBase + 2 * k + 1] = fround((-9.0 * v1 + 111.0 * v2 + 29.0 * v3 - 3.0 * v4) * 0.0078125);
    }
  }

  for (let k = 0; k < 128; k++) {
    const ry = k + 2;
    const r0 = (ry - 2) * TILE_W;
    const r1 = (ry - 1) * TILE_W;
    const r2 = ry * TILE_W;
    const r3 = (ry + 1) * TILE_W;
    const r4 = (ry + 2) * TILE_W;
    const d0 = (2 * k) * TILE_W;
    const d1 = (2 * k + 1) * TILE_W;
    for (let cx = 0; cx < TILE_W; cx++) {
      const u0 = tmp[r0 + cx];
      const u1 = tmp[r1 + cx];
      const u2 = tmp[r2 + cx];
      const u3 = tmp[r3 + cx];
      const u4 = tmp[r4 + cx];
      outPred[d0 + cx] = fround((-3.0 * u0 + 29.0 * u1 + 111.0 * u2 - 9.0 * u3) * 0.0078125);
      outPred[d1 + cx] = fround((-9.0 * u1 + 111.0 * u2 + 29.0 * u3 - 3.0 * u4) * 0.0078125);
    }
  }
}

/** Fetch the 3 adjacent parent-level tiles straddled by child (z,x,y) before upsampling. */
export function fetchParentNeighbors(z, x, y, getWarpedFn) {
  if (z <= 1 || !getWarpedFn) return { pH: null, pV: null, pD: null };
  const pz = z - 1;
  const pn = 1 << pz;
  const px = x >> 1;
  const py = y >> 1;
  const dx = (x & 1) === 0 ? -1 : 1;
  const dy = (y & 1) === 0 ? -1 : 1;
  const nx = (px + dx + pn) & (pn - 1);
  const ny = py + dy;
  const pH = getWarpedFn(pz, nx, py);
  const pV = (ny >= 0 && ny < pn) ? getWarpedFn(pz, px, ny) : null;
  const pD = (ny >= 0 && ny < pn) ? getWarpedFn(pz, nx, ny) : null;
  return { pH, pV, pD };
}

/** True for Antarctica (y5 >= 24) and Greenland (x5 in 10..13, y5 in 2..8) at z >= 5. */
export function isPolarIceRegion(z, x, y) {
  if (z < 5) return false;
  const sh = z - 5;
  const x5 = x >> sh;
  const y5 = y >> sh;
  return y5 >= 24 || (x5 >= 10 && x5 <= 13 && y5 >= 2 && y5 <= 8);
}

/** Preserve z=4 ice-sheet surface at z=5 and build smooth 0..255 ice mask for z >= 6 children. */
export function applyPolarIceZ5(parentWarped, x, y, outWarped, nbrs = null) {
  upsampleParentSmooth(parentWarped, x & 1, y & 1, sSmoothPred, nbrs?.pH, nbrs?.pV, nbrs?.pD);
  const iceMask = new Uint8Array(TILE_N);
  for (let i = 0; i < TILE_N; i++) {
    const p = sSmoothPred[i];
    const raw = outWarped[i];
    const drop = p - raw;
    if (p > 5.0 && drop > 18.0) {
      const tP = p >= 40.0 ? 1.0 : (p - 5.0) * (1.0 / 35.0);
      const wP = tP * tP * (3.0 - 2.0 * tP);
      const tD = drop >= 80.0 ? 1.0 : (drop - 18.0) * (1.0 / 62.0);
      const wD = tD * tD * (3.0 - 2.0 * tD);
      const w = wP * wD;
      iceMask[i] = (w * 255.0 + 0.5) | 0;
      outWarped[i] = fround(raw + w * (p - raw));
    }
  }
  return iceMask;
}

/** Replace corrupted sub-glacial z>=6 residuals with smooth parent ice surface using z=5 ice mask. */
export function applyPolarIceChild(z, x, y, parentWarped, iceMask5, outWarped, nbrs = null) {
  if (!iceMask5) return outWarped;
  upsampleParentSmooth(parentWarped, x & 1, y & 1, sSmoothPred, nbrs?.pH, nbrs?.pV, nbrs?.pD);
  const sh = z - 5;
  const scale = 1.0 / (1 << sh);
  const subX = (x & ((1 << sh) - 1)) * (256 * scale);
  const subY = (y & ((1 << sh) - 1)) * (256 * scale);
  const inv255 = 1.0 / 255.0;

  for (let py = 0; py < TILE_W; py++) {
    let fy = subY + (py + 0.5) * scale - 0.5;
    if (fy < 0.0) fy = 0.0;
    else if (fy > 255.0) fy = 255.0;
    const y0 = fy | 0;
    const y1 = y0 < 255 ? y0 + 1 : 255;
    const wy = fy - y0;
    const r0 = y0 * TILE_W;
    const r1 = y1 * TILE_W;
    const rowOff = py * TILE_W;

    for (let px = 0; px < TILE_W; px++) {
      let fx = subX + (px + 0.5) * scale - 0.5;
      if (fx < 0.0) fx = 0.0;
      else if (fx > 255.0) fx = 255.0;
      const x0 = fx | 0;
      const x1 = x0 < 255 ? x0 + 1 : 255;
      const wx = fx - x0;
      const top = iceMask5[r0 + x0] * (1.0 - wx) + iceMask5[r0 + x1] * wx;
      const bot = iceMask5[r1 + x0] * (1.0 - wx) + iceMask5[r1 + x1] * wx;
      const w = (top * (1.0 - wy) + bot * wy) * inv255;
      if (w > 0.0) {
        const idx = rowOff + px;
        outWarped[idx] = fround(outWarped[idx] * (1.0 - w) + sSmoothPred[idx] * w);
      }
    }
  }
  return outWarped;
}

/** Shared worker/fallback dispatch for polar ice-sheet preservation across z >= 5. */
export function applyPolarIceLayer(z, x, y, parentWarped, outWarped, iceMask5Map, getWarpedFn) {
  if (!isPolarIceRegion(z, x, y)) return;
  if (z === 5) {
    const nbrs = fetchParentNeighbors(z, x, y, getWarpedFn);
    iceMask5Map.set(`5/${x}/${y}`, applyPolarIceZ5(parentWarped, x, y, outWarped, nbrs));
    return;
  }
  if (z >= 6) {
    const sh = z - 5;
    const x5 = x >> sh;
    const y5 = y >> sh;
    const k5 = `5/${x5}/${y5}`;
    if (!iceMask5Map.has(k5)) getWarpedFn(5, x5, y5);
    const m5 = iceMask5Map.get(k5);
    if (m5) {
      const nbrs = fetchParentNeighbors(z, x, y, getWarpedFn);
      applyPolarIceChild(z, x, y, parentWarped, m5, outWarped, nbrs);
    }
  }
}

export function readCorrections(words, offset, len, out) {
  out.fill(0);
  let pos=0;
  for(let i=offset;i<offset+len;i++){
    const record=words[i], code=(record<<16)>>16;
    pos+=record>>>16;
    if (pos>=TILE_N || code===-32768) throw Error('Invalid terrain correction');
    out[pos++]=code>0 ? code : code-1;
  }
}

function interp1dRow(R, rowOff, i, s) {
  const L = i - s;
  const Rp = i + s;
  const Ridx = Rp < 255 ? Rp : 255;
  const distR = Ridx - i;
  const vL = R[rowOff + L];
  const vR = R[rowOff + Ridx];
  if (distR === s) {
    if (L >= 2 * s && Ridx + 2 * s <= 255) {
      const vLL = R[rowOff + L - 2 * s];
      const vRR = R[rowOff + Ridx + 2 * s];
      return (9.0 * (vL + vR) - (vLL + vRR)) * 0.0625;
    }
    return 0.5 * (vL + vR);
  }
  return vL + (s / (s + distR)) * (vR - vL);
}

function interp1dCol(R, x, i, s) {
  const L = i - s;
  const Rp = i + s;
  const Ridx = Rp < 255 ? Rp : 255;
  const distR = Ridx - i;
  const vL = R[L * TILE_W + x];
  const vR = R[Ridx * TILE_W + x];
  if (distR === s) {
    if (L >= 2 * s && Ridx + 2 * s <= 255) {
      const vLL = R[(L - 2 * s) * TILE_W + x];
      const vRR = R[(Ridx + 2 * s) * TILE_W + x];
      return (9.0 * (vL + vR) - (vLL + vRR)) * 0.0625;
    }
    return 0.5 * (vL + vR);
  }
  return vL + (s / (s + distR)) * (vR - vL);
}

export function decodeTileWarped(entry, payloadBytes, wPred, outWarped) {
  if ((entry.flags & 1) !== 0) {
    outWarped.set(wPred);
    return outWarped;
  }

  const q = sQBuf;
  readCorrections(payloadBytes, entry.offset, entry.len, q);

  const hdr = entry.header;
  const presetIdx = (entry.flags >> 2) & 3;
  const mult = presetIdx === 0 ? 1.0 : hdr.oceanMult;
  const mode = ((entry.flags & 2) !== 0 || hdr.headerFlags === 0) ? 0 : hdr.headerFlags;

  if (mode === 1) {
    const step = 2.0 * (hdr.ebFine * mult);
    for (let i = 0; i < TILE_N; i++) {
      const rRec = fround(q[i] * step);
      outWarped[i] = fround(wPred[i] + rRec);
    }
    return outWarped;
  }

  const R = sRRecon;
  let qp = 0;

  if (mode === 2) {
    const stepEven = 2.0 * (hdr.ebCoarse * mult);
    const stepOdd = 2.0 * (hdr.ebFine * mult);
    const known = KNOWN_2S[2];
    const nKnown = known.length;

    for (let yi = 0; yi < nKnown; yi++) {
      const rowOff = known[yi] * TILE_W;
      for (let xi = 0; xi < nKnown; xi++) {
        R[rowOff + known[xi]] = fround(q[qp++] * stepEven);
      }
    }
    for (let yi = 0; yi < nKnown; yi++) {
      const rowOff = known[yi] * TILE_W;
      for (let x = 1; x < 255; x += 2) {
        const rPred = interp1dRow(R, rowOff, x, 1);
        R[rowOff + x] = fround(rPred + q[qp++] * stepOdd);
      }
    }
    for (let y = 1; y < 255; y += 2) {
      const rowOff = y * TILE_W;
      for (let x = 0; x < TILE_W; x++) {
        const rPred = interp1dCol(R, x, y, 1);
        R[rowOff + x] = fround(rPred + q[qp++] * stepOdd);
      }
    }
    for (let i = 0; i < TILE_N; i++) {
      outWarped[i] = fround(wPred[i] + R[i]);
    }
    return outWarped;
  }

  const step0 = 2.0 * (hdr.ebCoarse * mult);
  const step1 = 2.0 * (1.15 * hdr.ebCoarse * mult);
  const step2 = 2.0 * (0.55 * (hdr.ebCoarse + hdr.ebFine) * mult);
  const step3 = 2.0 * (hdr.ebFine * mult);
  const steps = [step0, step1, step2, step3];

  for (let ayi = 0; ayi < 33; ayi++) {
    const ay = ANCHORS[ayi];
    const rowOff = ay * TILE_W;
    const prevRowOff = ayi > 0 ? ANCHORS[ayi - 1] * TILE_W : 0;
    for (let axi = 0; axi < 33; axi++) {
      const ax = ANCHORS[axi];
      let rPred = 0.0;
      if (ayi === 0 && axi === 0) rPred = 0.0;
      else if (ayi === 0) rPred = R[ANCHORS[axi - 1]];
      else if (axi === 0) rPred = R[prevRowOff];
      else rPred = 0.5 * (R[rowOff + ANCHORS[axi - 1]] + R[prevRowOff + ax]);
      R[rowOff + ax] = fround(rPred + q[qp++] * step0);
    }
  }

  for (let li = 0; li < 2; li++) {
    const s = STRIDES[li];
    const step = steps[li + 1];
    const known = KNOWN_2S[li];
    const knownCols = KNOWN_S[li];
    const twoS = 2 * s;

    for (let yi = 0; yi < known.length; yi++) {
      const rowOff = known[yi] * TILE_W;
      for (let x = s; x < 255; x += twoS) {
        const rPred = interp1dRow(R, rowOff, x, s);
        R[rowOff + x] = fround(rPred + q[qp++] * step);
      }
    }

    for (let y = s; y < 255; y += twoS) {
      const rowOff = y * TILE_W;
      for (let xi = 0; xi < knownCols.length; xi++) {
        const x = knownCols[xi];
        const rPred = interp1dCol(R, x, y, s);
        R[rowOff + x] = fround(rPred + q[qp++] * step);
      }
    }
  }

  const known1 = KNOWN_2S[2];
  const nKnown1 = known1.length;
  for (let yi = 0; yi < nKnown1; yi++) {
    const rowOff = known1[yi] << 8;
    R[rowOff + 1] = fround(0.5 * (R[rowOff] + R[rowOff + 2]) + q[qp++] * step3);
    for (let x = 3; x <= 251; x += 2) {
      const p = rowOff + x;
      R[p] = fround((9.0 * (R[p - 1] + R[p + 1]) - (R[p - 3] + R[p + 3])) * 0.0625 + q[qp++] * step3);
    }
    R[rowOff + 253] = fround(0.5 * (R[rowOff + 252] + R[rowOff + 254]) + q[qp++] * step3);
  }

  for (let x = 0; x < TILE_W; x++) {
    R[256 + x] = fround(0.5 * (R[x] + R[512 + x]) + q[qp++] * step3);
  }
  for (let y = 3; y <= 251; y += 2) {
    const rLL = (y - 3) << 8;
    const rL = (y - 1) << 8;
    const rC = y << 8;
    const rR = (y + 1) << 8;
    const rRR = (y + 3) << 8;
    for (let x = 0; x < TILE_W; x++) {
      R[rC + x] = fround((9.0 * (R[rL + x] + R[rR + x]) - (R[rLL + x] + R[rRR + x])) * 0.0625 + q[qp++] * step3);
    }
  }
  {
    const rL = 252 << 8;
    const rC = 253 << 8;
    const rR = 254 << 8;
    for (let x = 0; x < TILE_W; x++) {
      R[rC + x] = fround(0.5 * (R[rL + x] + R[rR + x]) + q[qp++] * step3);
    }
  }

  for (let i = 0; i < TILE_N; i++) {
    outWarped[i] = fround(wPred[i] + R[i]);
  }
  return outWarped;
}

export function unwarpElev(w, seaAlpha = 0.20) {
  if (w >= 0.0) {
    const u = w * 0.1;
    return u * (u + 20.0);
  }
  const seaScale = 10.0 * seaAlpha;
  const u = -w / seaScale;
  return -u * (u + 20.0);
}

export function warpedToTerrariumRgb(warpedF32, outRgb = null, seaAlpha = 0.20) {
  const dst = outRgb || new Uint8Array(TILE_N * 3);
  const seaScale = 10.0 * seaAlpha;
  for (let p = 0; p < TILE_N; p++) {
    const w = warpedF32[p];
    let h;
    if (w >= 0.0) {
      const u = w * 0.1;
      h = u * (u + 20.0);
    } else {
      const u = -w / seaScale;
      h = -u * (u + 20.0);
    }
    let v = h + 32768.0;
    if (v < 0.0) v = 0.0;
    else if (v > 65535.99609375) v = 65535.99609375;
    const scaled = (v * 256.0 + 0.5) | 0;
    const o = p * 3;
    dst[o]     = (scaled >>> 16) & 0xff;
    dst[o + 1] = (scaled >>> 8) & 0xff;
    dst[o + 2] = scaled & 0xff;
  }
  return dst;
}

export function sampleTerrariumRgbM(rgb, subX, subY) {
  const px = Math.max(0.0, Math.min(255.0, subX * 256.0 - 0.5));
  const py = Math.max(0.0, Math.min(255.0, subY * 256.0 - 0.5));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(255, x0 + 1);
  const y1 = Math.min(255, y0 + 1);
  const tx = px - x0;
  const ty = py - y0;
  const dec = (o) => (rgb[o] * 256.0 + rgb[o + 1] + rgb[o + 2] / 256.0) - 32768.0;
  const h00 = dec((y0 * 256 + x0) * 3);
  const h10 = dec((y0 * 256 + x1) * 3);
  const h01 = dec((y1 * 256 + x0) * 3);
  const h11 = dec((y1 * 256 + x1) * 3);
  return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
}
