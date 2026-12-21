/**
 * Pure 3D math, geodesic projections, and camera matrix helpers.
 * Zero DOM, zero WebGL state, zero globals.
 */
export const PI = Math.PI;
export const RAD = PI / 180;
export const DEG = 180 / PI;
export const MAX_MERC_LAT = 85.05112877980659;
export const EARTH_RADIUS_M = 6371000.0;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

export function latLonToUnit(latDeg, lonDeg) {
  const la = latDeg * RAD;
  const lo = lonDeg * RAD;
  const cl = Math.cos(la);
  return [cl * Math.cos(lo), cl * Math.sin(lo), Math.sin(la)];
}

export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const norm3 = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

export function rotateAroundAxis(v, axis, sinA, cosA) {
  const kDotV = dot3(axis, v);
  const kCrossV = cross3(axis, v);
  const oneMinusC = 1.0 - cosA;
  return [
    v[0] * cosA + kCrossV[0] * sinA + axis[0] * kDotV * oneMinusC,
    v[1] * cosA + kCrossV[1] * sinA + axis[1] * kDotV * oneMinusC,
    v[2] * cosA + kCrossV[2] * sinA + axis[2] * kDotV * oneMinusC,
  ];
}

export function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

export function mat4Perspective(fovYRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}
