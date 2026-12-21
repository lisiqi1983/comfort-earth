/**
 * Single Source of Truth (SSOT) for Earth v2 scoring formulas, UTCI penalties,
 * altitude/air multipliers, color palette stops, and matching GLSL shader snippets.
 * Pure ES Module (zero DOM, zero I/O, zero WebGL dependencies).
 */

export const ROWS = 721;
export const COLS = 1440;
export const N_CELLS = ROWS * COLS;

// Indigo to violet to gold to jade to cyan. This is a comfort score:
// cold and heat penalties of equal size always get the same colour.
export const COLOR_STOPS = [
  [0,    38,  46, 108],
  [25,   96,  86, 168],
  [50,  168, 138, 217],
  [60,  179, 137, 216],
  [70,  233, 144, 115],
  [80,  255, 203, 106],
  [87.5, 188, 233, 149],
  [93.5, 68, 221, 165],
  [100,  78, 242, 250],
];

export const SCORE_GRADIENT = `linear-gradient(to right, ${COLOR_STOPS
  .map(([score, r, g, b]) => `rgb(${r}, ${g}, ${b}) ${score}%`)
  .join(', ')}`;

const DENOM_0 = 0.95 + 0.05 * Math.exp(0.65 * ((0 - 2500) / 1000));
const DENOM_4100 = 0.95 + 0.05 * Math.exp(0.65 * ((4100 - 2500) / 1000));
export const ALT_POWER = Math.log(36.62 / 46.84) / Math.log(DENOM_0 / DENOM_4100);
export const AIR_BASE = 1.095;

export function buildColormapLUT() {
  const lut = new Uint8Array(1001 * 3);
  for (let s = 0; s <= 1000; s++) {
    const n = Math.min(100, Math.max(0, s / 10));
    let r, g, b;
    for (let i = 1; i < COLOR_STOPS.length; i++) {
      const a = COLOR_STOPS[i - 1], c = COLOR_STOPS[i];
      if (n <= c[0]) {
        const k = (n - a[0]) / (c[0] - a[0]);
        r = Math.round(a[1] + k * (c[1] - a[1]));
        g = Math.round(a[2] + k * (c[2] - a[2]));
        b = Math.round(a[3] + k * (c[3] - a[3]));
        break;
      }
    }
    lut[s * 3] = r;
    lut[s * 3 + 1] = g;
    lut[s * 3 + 2] = b;
  }
  return lut;
}

export const COLOR_LUT = buildColormapLUT();

export const COLOR_CSS_LUT = new Array(1001);
export const TEXT_CSS_LUT = new Array(1001);
const MAP_TEXT_LUT = new Array(1001);

function srgbLin(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

// Keep map swatches and chart fills unaltered. Darken only the ink on
// ivory labels and panels, preserving the hue of each score.
for (let i = 0; i <= 1000; i++) {
  const off = i * 3;
  const r = COLOR_LUT[off];
  const g = COLOR_LUT[off + 1];
  const b = COLOR_LUT[off + 2];
  COLOR_CSS_LUT[i] = `rgb(${r},${g},${b})`;
  const lum = 0.2126 * srgbLin(r) + 0.7152 * srgbLin(g) + 0.0722 * srgbLin(b);
  // Map labels have a dark backing, while rankings and posters use ivory.
  const lift = Math.min(1, Math.max(0, (0.32 - lum) / 0.30));
  MAP_TEXT_LUT[i] = 'rgb(' + [
    Math.round(r + (182 - r) * lift),
    Math.round(g + (192 - g) * lift),
    Math.round(b + (255 - b) * lift),
  ].join(',') + ')';
  const ink = Math.min(1, Math.sqrt(0.10 / lum));
  TEXT_CSS_LUT[i] = `rgb(${Math.round(r * ink)},${Math.round(g * ink)},${Math.round(b * ink)})`;
}

export function scoreToRGB(score) {
  const idx = Math.min(1000, Math.max(0, Math.round((score || 0) * 10))) * 3;
  return [COLOR_LUT[idx], COLOR_LUT[idx + 1], COLOR_LUT[idx + 2]];
}

export function scoreToCss(score) {
  const idx = Math.min(1000, Math.max(0, Math.round((score || 0) * 10)));
  return COLOR_CSS_LUT[idx];
}

export function scoreToMapTextCss(score) {
  const idx = Math.min(1000, Math.max(0, Math.round((score || 0) * 10)));
  return MAP_TEXT_LUT[idx];
}

export function scoreToTextCss(score) {
  const idx = Math.min(1000, Math.max(0, Math.round((score || 0) * 10)));
  return TEXT_CSS_LUT[idx];
}

export function coldPenalty(utci, lower, slope) {
  const d = lower - utci;
  if (d <= 0) return 0;
  if (slope === 'steep') {
    const span = lower + 27;
    if (span <= 0) return 0;
    const s1 = span * 13 / 40;
    const s2 = s1;
    const s3 = span * 14 / 40;
    if (d <= s1) return d / s1;
    if (d <= s1 + s2) return 1 + (d - s1) / s2;
    if (d <= span) return 2 + (d - s1 - s2) / s3;
    return 3 + (-27 - utci) / 13;
  }
  const span = lower + 40;
  if (span <= 0) return 0;
  const s1 = span * 22 / 49;
  const s2 = span * 14 / 49;
  const s3 = span * 13 / 49;
  if (d <= s1) return d / s1;
  if (d <= s1 + s2) return 1 + (d - s1) / s2;
  if (d <= span) return 2 + (d - s1 - s2) / s3;
  return 3 + (-40 - utci) / 13;
}

export function heatPenalty(utci, upper) {
  const d = utci - upper;
  if (d <= 0) return 0;
  const span = 46 - upper;
  if (span <= 0) return 0;
  const s1 = span * 0.3;
  const s2 = span * 0.3;
  const s3 = span * 0.4;
  if (d <= s1) return d / s1;
  if (d <= s1 + s2) return 1 + (d - s1) / s2;
  if (d <= span) return 2 + (d - s1 - s2) / s3;
  return 3 + (utci - 46) / 8;
}

export function altitudeFactor(heightM, startM = 2000) {
  if (!Number.isFinite(heightM) || heightM > 5100) return NaN;
  const s = Math.max(0, startM ?? 2000);
  if (heightM <= s) return 1.0;
  const d0 = 0.95 + 0.05 * Math.exp(0.65 * ((s - 2500) / 1000));
  const dh = 0.95 + 0.05 * Math.exp(0.65 * ((heightM - 2500) / 1000));
  return Math.min(1.0, Math.max(0.0, Math.pow(d0 / dh, ALT_POWER)));
}

export function airScoreFromPM25(c) {
  if (!Number.isFinite(c) || c < 0) return NaN;
  return 100 * Math.pow(AIR_BASE, -Math.max(0, c - 5) / 10);
}

/* ==================== GLSL Codegen from SSOT Constants ==================== */

export const GLSL_ALTITUDE_FACTOR_GPU = `
float altitudeFactor(float m, float startM) {
  if (m > 5100.0) return -1.0;
  float s = max(0.0, startM);
  float h = max(s, m);
  float ds = 0.95 + 0.05 * exp(0.65 * ((s - 2500.0) / 1000.0));
  float dh = 0.95 + 0.05 * exp(0.65 * ((h - 2500.0) / 1000.0));
  return pow(ds / dh, ${ALT_POWER.toFixed(7)});
}`;

export const GLSL_ALTITUDE_FACTOR_TERRAIN = `
float altitudeFactor(float m, float startM) {
  if (m > 5100.0) return 0.0;
  float s = max(0.0, startM);
  float h = max(s, m);
  float ds = 0.95 + 0.05 * exp(0.65 * ((s - 2500.0) / 1000.0));
  float dh = 0.95 + 0.05 * exp(0.65 * ((h - 2500.0) / 1000.0));
  return pow(ds / dh, ${ALT_POWER.toFixed(7)});
}`;

export const GLSL_AIR_SCORE = `
float airScoreFromPM25(float c) {
  return 100.0 * pow(${AIR_BASE.toFixed(3)}, -max(0.0, c - 5.0) / 10.0);
}`;

function buildGlslScoreToRgb() {
  const decls = COLOR_STOPS.map(
    ([, r, g, b], i) => `  vec3 c${i} = vec3(${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)}) / 255.0;`
  ).join('\n');
  const branches = [];
  for (let i = 1; i < COLOR_STOPS.length - 1; i++) {
    const lo = COLOR_STOPS[i - 1][0].toFixed(1);
    const span = (COLOR_STOPS[i][0] - COLOR_STOPS[i - 1][0]).toFixed(1);
    branches.push(`  if (n <= ${COLOR_STOPS[i][0].toFixed(1)}) return mix(c${i - 1}, c${i}, (n - ${lo}) / ${span});`);
  }
  const lastIdx = COLOR_STOPS.length - 1;
  const prevStop = COLOR_STOPS[lastIdx - 1][0].toFixed(1);
  const lastSpan = (COLOR_STOPS[lastIdx][0] - COLOR_STOPS[lastIdx - 1][0]).toFixed(1);
  return `vec3 scoreToRgb(float s) {
  float n = clamp(s, 0.0, 100.0);
${decls}
${branches.join('\n')}
  return mix(c${lastIdx - 1}, c${lastIdx}, (n - ${prevStop}) / ${lastSpan});
}`;
}

export const GLSL_SCORE_TO_RGB = buildGlslScoreToRgb();
