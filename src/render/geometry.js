/**
 * WebGL2 static mesh geometry builders: skirted tile grids, polar caps, and atmospheric halo shell.
 */
import { PI, RAD, MAX_MERC_LAT } from './math3d.js';

export function buildTileGeometry(gridN = 33) {
  const verts = [];
  const idx = [];
  for (let j = 0; j < gridN; j++) {
    const v = j / (gridN - 1);
    for (let i = 0; i < gridN; i++) {
      const u = i / (gridN - 1);
      verts.push(u, v, 0.0);
    }
  }
  for (let j = 0; j < gridN - 1; j++) {
    for (let i = 0; i < gridN - 1; i++) {
      const a = j * gridN + i;
      const b = a + 1;
      const c = a + gridN;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const addSkirt = (getEdgeIdx) => {
    const base = verts.length / 3;
    for (let k = 0; k < gridN; k++) {
      const ei = getEdgeIdx(k);
      verts.push(verts[ei * 3], verts[ei * 3 + 1], 1.0);
    }
    for (let k = 0; k < gridN - 1; k++) {
      const e0 = getEdgeIdx(k);
      const e1 = getEdgeIdx(k + 1);
      const s0 = base + k;
      const s1 = base + k + 1;
      idx.push(e0, e1, s0, e1, s1, s0);
    }
  };
  addSkirt((k) => k);
  addSkirt((k) => (gridN - 1) * gridN + (gridN - 1 - k));
  addSkirt((k) => (gridN - 1 - k) * gridN);
  addSkirt((k) => k * gridN + (gridN - 1));

  return {
    verts: new Float32Array(verts),
    indices: new Uint16Array(idx),
  };
}

export function buildPolarCapGeometry(north) {
  const rings = 10;
  const segs = 128;
  const verts = [];
  const idx = [];
  for (let r = 0; r <= rings + 1; r++) {
    const lat = r === 0
      ? (north ? 1 : -1) * (MAX_MERC_LAT - 0.12)
      : (north ? 1 : -1) * (MAX_MERC_LAT + ((r - 1) / rings) * (90.0 - MAX_MERC_LAT));
    for (let s = 0; s <= segs; s++) {
      const lon = -180.0 + (s / segs) * 360.0;
      verts.push(lon * RAD, lat * RAD);
    }
  }
  for (let r = 0; r <= rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * (segs + 1) + s;
      const b = a + 1;
      const c = a + (segs + 1);
      const d = c + 1;
      if (north) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  return { verts: new Float32Array(verts), indices: new Uint16Array(idx) };
}

export function buildAtmosGeometry() {
  const latSteps = 32;
  const lonSteps = 64;
  const verts = [];
  const idx = [];
  for (let j = 0; j <= latSteps; j++) {
    const la = (-0.5 + j / latSteps) * PI;
    const cl = Math.cos(la);
    const sl = Math.sin(la);
    for (let i = 0; i <= lonSteps; i++) {
      const lo = (i / lonSteps) * 2 * PI;
      verts.push(cl * Math.cos(lo), cl * Math.sin(lo), sl);
    }
  }
  for (let j = 0; j < latSteps; j++) {
    for (let i = 0; i < lonSteps; i++) {
      const a = j * (lonSteps + 1) + i;
      const b = a + 1;
      const c = a + lonSteps + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  return { verts: new Float32Array(verts), indices: new Uint16Array(idx) };
}
