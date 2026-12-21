/**
 * WebGL2 GLSL shader sources for globe terrain tiles, polar caps, and atmospheric halo.
 * Imports SSOT altitude factor and colormap GLSL snippets from scoring_spec.js.
 */
import { EARTH_RADIUS_M } from './math3d.js';
import { GLSL_ALTITUDE_FACTOR_TERRAIN, GLSL_SCORE_TO_RGB } from '../algo/scoring_spec.js';

export const TILE_VS = `#version 300 es
  precision highp float;
  in vec3 aUvSkirt;
  uniform mat4 uViewProj;
  uniform vec3 uTile; // z, x, y
  uniform float uExag;
  uniform sampler2D uDemTex, uBaseDemTex;
  uniform float uHasDem;
  uniform vec4 uDemUvXform; // offX, offY, scale, 0
  uniform vec4 uSatUvXform; // offX, offY, scale, 0
  uniform vec4 uBorderUvXform; // offX, offY, scale, 0
  uniform vec4 uLandUvXform; // offX, offY, scale, 0
  uniform vec4 uHydroUvXform; // offX, offY, scale, 0
  out vec3 vNormal;
  out vec2 vEquiUv;
  out vec2 vDemUv;
  out vec2 vSatUv;
  out vec2 vBorderUv;
  out vec2 vLandUv;
  out vec2 vHydroUv;
  out float vElevM;
  out vec3 vWorldPos;

  const float PI = 3.141592653589793;

  float decodeTerrarium(vec3 c) {
    return (c.r * 65280.0 + c.g * 255.0 + c.b * (255.0 / 256.0)) - 32768.0;
  }

  float sampleDemSmooth(sampler2D tex, vec2 uv, vec2 sz) {
    vec2 p = uv * sz - 0.5;
    vec2 i = floor(p);
    vec2 f = clamp(p - i, 0.0, 1.0);
    float h00 = decodeTerrarium(texture(tex, (i + vec2(0.5, 0.5)) / sz).rgb);
    float h10 = decodeTerrarium(texture(tex, (i + vec2(1.5, 0.5)) / sz).rgb);
    float h01 = decodeTerrarium(texture(tex, (i + vec2(0.5, 1.5)) / sz).rgb);
    float h11 = decodeTerrarium(texture(tex, (i + vec2(1.5, 1.5)) / sz).rgb);
    return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  }

  float sampleDemPadded(sampler2D tex, vec2 uv) {
    vec2 p = uv * 256.0 + 1.5;
    ivec2 i = ivec2(floor(p));
    vec2 f = p - vec2(i);
    float h00 = decodeTerrarium(texelFetch(tex, clamp(i + ivec2(0, 0), ivec2(0), ivec2(259)), 0).rgb);
    float h10 = decodeTerrarium(texelFetch(tex, clamp(i + ivec2(1, 0), ivec2(0), ivec2(259)), 0).rgb);
    float h01 = decodeTerrarium(texelFetch(tex, clamp(i + ivec2(0, 1), ivec2(0), ivec2(259)), 0).rgb);
    float h11 = decodeTerrarium(texelFetch(tex, clamp(i + ivec2(1, 1), ivec2(0), ivec2(259)), 0).rgb);
    return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  }

  void main() {
    float n = exp2(uTile.x);
    float u = aUvSkirt.x;
    float v = aUvSkirt.y;
    float lon = ((uTile.y + u) / n * 2.0 - 1.0) * PI;
    float mercY = 1.0 - 2.0 * (uTile.z + v) / n;
    float lat = atan(sinh(PI * mercY));
    float cl = cos(lat);
    vec3 N = vec3(cl * cos(lon), cl * sin(lon), sin(lat));
    vec2 equiUv = vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI);
    vec2 demUv = uDemUvXform.xy + vec2(u, v) * uDemUvXform.z;
    vec2 satUv = uSatUvXform.xy + vec2(u, v) * uSatUvXform.z;
    vec2 borderUv = uBorderUvXform.xy + vec2(u, v) * uBorderUvXform.z;
    vec2 landUv = uLandUvXform.xy + vec2(u, v) * uLandUvXform.z;
    vec2 hydroUv = uHydroUvXform.xy + vec2(u, v) * uHydroUvXform.z;

    float absLatV = abs(lat) * (180.0 / PI);
    float polarDemBlendV = smoothstep(82.5, 85.02, absLatV);
    float elev = 0.0;
    if (uHasDem > 0.5) {
      elev = sampleDemPadded(uDemTex, demUv);
      if (polarDemBlendV > 0.001) {
        float elevBase = sampleDemSmooth(uBaseDemTex, equiUv, vec2(2048.0, 1024.0));
        elev = mix(elev, elevBase, polarDemBlendV);
      }
    } else {
      elev = sampleDemSmooth(uBaseDemTex, equiUv, vec2(2048.0, 1024.0));
    }

    float h = max(elev, 0.0) * uExag / ${EARTH_RADIUS_M.toFixed(1)};
    float maxEdgeDrop = (2600.0 / pow(max(1.0, n / 64.0), 0.45)) * max(1.0, uExag) / ${EARTH_RADIUS_M.toFixed(1)};
    float skirt = aUvSkirt.z * max(0.025 / n, maxEdgeDrop);
    vec3 pos = N * (1.0 + h - skirt);

    vNormal = N;
    vEquiUv = equiUv;
    vDemUv = demUv;
    vSatUv = satUv;
    vBorderUv = borderUv;
    vLandUv = landUv;
    vHydroUv = hydroUv;
    vElevM = elev;
    vWorldPos = pos;
    gl_Position = uViewProj * vec4(pos, 1.0);
  }`;

export const TERRAIN_FS = `#version 300 es
  precision highp float;
  in vec3 vNormal;
  in vec2 vEquiUv;
  in vec2 vDemUv;
  in vec2 vSatUv;
  in vec2 vBorderUv;
  in vec2 vLandUv;
  in vec2 vHydroUv;
  in float vElevM;
  in vec3 vWorldPos;

  uniform vec3 uCamEye;
  uniform vec3 uSunDir;
  uniform float uCamDist;
  uniform float uCamPitch;
  uniform float uTileZ;
  uniform float uDemTileZ;
  uniform float uSatTileZ;
  uniform float uExag;
  uniform float uBaseExag;
  uniform int uBasemapMode;
  uniform float uHasDem;
  uniform float uHasSat;
  uniform float uHasBorder;
  uniform float uHasLandTile;
  uniform float uHasHydro;
  uniform float uShowHydro;
  uniform float uShowSnow;
  uniform float uShowAdmin0;
  uniform float uShowAdmin1;
  uniform float uClimateOpacity;
  uniform float uSmoothClimate;
  uniform float uShowIsolines;
  uniform float uThresholdMin;
  uniform float uAltShader;
  uniform float uAltExp;
  uniform float uAltStartM;

  uniform sampler2D uDemTex, uBaseDemTex, uSatTex, uBlueMarbleTex, uLandMaskTex, uClimateTex, uBorderTex, uLandTileTex, uHydroTex;
  uniform highp sampler2D uSurfaceWater, uSurfaceRGB;
  uniform vec4 uSurfaceBox;
  uniform vec3 uSurfaceMix;
  out vec4 fragColor;
  const float PI = 3.141592653589793;

  float decodeTerrarium(vec3 c) {
    return (c.r * 65280.0 + c.g * 255.0 + c.b * (255.0 / 256.0)) - 32768.0;
  }

  float fetchDemPad(ivec2 ic) {
    return decodeTerrarium(texelFetch(uDemTex, clamp(ic, ivec2(0), ivec2(259)), 0).rgb);
  }

  void bsplineWeights(float t, out vec4 w, out vec4 dw, out vec4 d2w) {
    float om = 1.0 - t;
    float t2 = t * t;
    float t3 = t2 * t;
    w = vec4(om * om * om, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) * (1.0 / 6.0);
    dw = vec4(-0.5 * om * om, 1.5 * t2 - 2.0 * t, -1.5 * t2 + t + 0.5, 0.5 * t2);
    d2w = vec4(om, 3.0 * t - 2.0, 1.0 - 3.0 * t, t);
  }

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  vec4 vnoise3Grad(vec3 x) {
    vec3 i = floor(x);
    vec3 f = x - i;
    vec3 f2 = f * f;
    vec3 u = f2 * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec3 du = 30.0 * f2 * (f * (f - 2.0) + 1.0);

    float a = hash31(i + vec3(0.0, 0.0, 0.0));
    float b = hash31(i + vec3(1.0, 0.0, 0.0));
    float c = hash31(i + vec3(0.0, 1.0, 0.0));
    float d = hash31(i + vec3(1.0, 1.0, 0.0));
    float e = hash31(i + vec3(0.0, 0.0, 1.0));
    float g = hash31(i + vec3(1.0, 0.0, 1.0));
    float h = hash31(i + vec3(0.0, 1.0, 1.0));
    float k = hash31(i + vec3(1.0, 1.0, 1.0));

    float k0 = a;
    float k1 = b - a;
    float k2 = c - a;
    float k3 = e - a;
    float k4 = a - b - c + d;
    float k5 = a - c - e + h;
    float k6 = a - b - e + g;
    float k7 = -a + b + c - d + e - g - h + k;

    float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
    vec3 grad = du * vec3(
      k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
      k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
      k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
    );
    return vec4(val * 2.0 - 1.0, grad * 2.0);
  }

  float sampleDemSmooth(sampler2D tex, vec2 uv, vec2 sz) {
    vec2 p = uv * sz - 0.5;
    vec2 i = floor(p);
    vec2 f = clamp(p - i, 0.0, 1.0);
    float h00 = decodeTerrarium(texture(tex, (i + vec2(0.5, 0.5)) / sz).rgb);
    float h10 = decodeTerrarium(texture(tex, (i + vec2(1.5, 0.5)) / sz).rgb);
    float h01 = decodeTerrarium(texture(tex, (i + vec2(0.5, 1.5)) / sz).rgb);
    float h11 = decodeTerrarium(texture(tex, (i + vec2(1.5, 1.5)) / sz).rgb);
    return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  }

  void sampleBaseDemIsoGrad(sampler2D tex, vec2 uv, float cosLatBase, out float hC, out float gx, out float gy, out float curv) {
    vec2 sz = vec2(2048.0, 1024.0);
    float dLatUv = 1.0 / 1024.0;
    float safeCos = max(0.05, cosLatBase);
    float dLonUv = min(0.08, (1.0 / 2048.0) / safeCos);
    hC = sampleDemSmooth(tex, uv, sz);
    float hL = sampleDemSmooth(tex, uv - vec2(dLonUv, 0.0), sz);
    float hR = sampleDemSmooth(tex, uv + vec2(dLonUv, 0.0), sz);
    float hU = sampleDemSmooth(tex, uv - vec2(0.0, dLatUv), sz);
    float hD = sampleDemSmooth(tex, uv + vec2(0.0, dLatUv), sz);
    float stepLatM = 19568.0;
    float stepLonM = max(19568.0, dLonUv * 40030173.0 * safeCos);
    gx = (hL - hR) / max(1.0, 2.0 * stepLonM);
    gy = (hD - hU) / max(1.0, 2.0 * stepLatM);
    curv = clamp((hL + hR + hU + hD - 4.0 * hC) / max(20.0, stepLatM * 0.4), -2.5, 2.5);
  }

${GLSL_ALTITUDE_FACTOR_TERRAIN}

${GLSL_SCORE_TO_RGB}

  // Use the same bathymetric ink on open water and antialiased coastlines.
  vec3 oceanColor(vec3 base, float h, float shade, vec3 normal, vec3 sun, vec3 viewDir) {
    float depth = clamp(-h / 6000.0, 0.0, 1.0);
    vec3 shelf = vec3(0.048, 0.150, 0.245);
    vec3 abyss = vec3(0.014, 0.046, 0.102);
    float relief = mix(0.74, 1.16, clamp((shade - 0.40) / 0.78, 0.0, 1.0));
    float light = 0.85 + 0.2 * max(dot(normal, sun), 0.0);
    float glint = pow(max(dot(normal, normalize(sun + viewDir)), 0.0), 42.0) * 0.18;
    return mix(base, mix(shelf, abyss, depth) * relief * light, 0.65) + vec3(0.4, 0.7, 0.95) * glint;
  }

  // Tint the littoral zone by distance to shore, not measured bathymetry.
  // All variation is fixed to the sphere and fades out at globe scale.
  vec3 lakeColor(vec3 normal, vec3 sun, vec3 viewDir, float inland, float slope, float elevation) {
    float detail = 1.0 - smoothstep(0.085, 0.30, uCamDist);
    float highland = smoothstep(700.0, 3500.0, elevation);
    float steep = smoothstep(0.012, 0.19, slope);
    float basin = vnoise3Grad(normal * 193.0).x;
    float shoal = vnoise3Grad(normal * 1190.0).x;
    // Slanted patches of sky reflection, finer and fainter with distance.
    vec3 wind = vec3(normal.x + normal.y * 0.34, normal.y + normal.z * 0.68, normal.z * 2.7 - normal.x * 0.56);
    float current = vnoise3Grad(wind * 515.0).x;
    float ripple = vnoise3Grad(wind * 8760.0 + vec3(shoal, basin, current) * 1.9).x;
    ripple *= 1.0 - smoothstep(0.042, 0.12, uCamDist);
    float bank = clamp(0.57 + 0.35 * basin + 0.68 * shoal + 0.26 * current + 0.10 * ripple, 0.08, 1.0);
    float edge = exp2(-inland * (3.2 + 6.0 * steep + 5.6 * (1.0 - bank)));
    float shelf = detail * edge * (0.42 + 0.81 * bank) * (1.0 - 0.66 * steep);
    vec3 deep = mix(vec3(0.067, 0.286, 0.368), vec3(0.028, 0.313, 0.492), highland);
    vec3 shallow = mix(vec3(0.216, 0.551, 0.551), vec3(0.133, 0.716, 0.707), highland);
    float tint = 0.64 * basin + 0.20 * shoal + 0.29 * current + 0.053 * ripple;
    vec3 water = deep + vec3(0.043, 0.142, 0.117) * tint * detail;
    water = mix(water, shallow, shelf);
    water = mix(water, vec3(0.72, 0.82, 0.70), shelf * edge * 0.38);
    float light = 0.89 + 0.15 * max(dot(normal, sun), 0.0);
    float sky = pow(1.0 - clamp(dot(normal, viewDir), 0.0, 1.0), 3.0);
    float sunGlint = pow(max(dot(normal, normalize(sun + viewDir)), 0.0), 62.0);
    float reflection = (0.22 * sky + 0.16 * sunGlint) * (1.0 + 0.35 * current);
    float sparkle = smoothstep(0.20, 0.91, ripple + 0.26 * current) * 0.020 * detail;
    return water * light + vec3(0.63, 0.82, 0.94) * (reflection + sparkle);
  }

  vec3 borderColor(vec3 col, vec3 mask) {
    if (uShowAdmin1 > 0.5) col = mix(col, vec3(0.92, 0.96, 1.0), mask.b * 0.44);
    if (uShowAdmin0 > 0.5) {
      col = mix(col, vec3(0.03, 0.08, 0.14), mask.g * 0.28);
      col = mix(col, vec3(0.95, 0.98, 1.0), mask.r * 0.68);
    }
    return col;
  }

  void main() {
    vec2 demGrad = fwidth(vDemUv * 256.0);
    vec2 satGrad = fwidth(vSatUv * 256.0);
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCamEye - vWorldPos);
    float absLatDeg = abs(asin(clamp(N.z, -1.0, 1.0))) * (180.0 / PI);
    float cosLatBase = sqrt(max(0.0, 1.0 - N.z * N.z));
    float polarDemBlend = smoothstep(82.5, 85.02, absLatDeg);
    float land = uHasLandTile > 0.5 ? texture(uLandTileTex, vLandUv).r : texture(uLandMaskTex, vEquiUv).r;
    float landAlpha = uHasLandTile > 0.5
      ? smoothstep(0.25, 0.75, land)
      : smoothstep(0.08, 0.40, land);

    vec3 sunDir = normalize(uSunDir);

    if (landAlpha < 0.004) {
      float hC, hL, hR, hD, hU, reliefGain;
      float sx, sy;
      if (uHasDem > 0.5) {
        vec2 pSea = vDemUv * 256.0 + 1.5;
        ivec2 icSea = clamp(ivec2(floor(pSea + 0.5)), ivec2(1), ivec2(258));
        hC = fetchDemPad(icSea);
        hL = fetchDemPad(icSea + ivec2(-1, 0));
        hR = fetchDemPad(icSea + ivec2(1, 0));
        hU = fetchDemPad(icSea + ivec2(0, -1));
        hD = fetchDemPad(icSea + ivec2(0, 1));
        float demZ = max(0.0, uDemTileZ);
        float cosLat = max(0.25, abs(N.z) < 0.99 ? sqrt(1.0 - N.z * N.z) : 0.14);
        float stepM = max(110.0, 156543.0 / exp2(demZ) * cosLat);
        reliefGain = (1.5 + 0.65 * uBaseExag) * clamp(pow(2.0, max(0.0, 6.0 - demZ) * 0.32), 1.0, 3.6);
        sx = clamp((hL - hR) / (2.0 * stepM) * reliefGain, -2.6, 2.6);
        sy = clamp((hD - hU) / (2.0 * stepM) * reliefGain, -2.6, 2.6);
        if (polarDemBlend > 0.001) {
          float bHC, bGx, bGy, bCurv;
          sampleBaseDemIsoGrad(uBaseDemTex, vEquiUv, cosLatBase, bHC, bGx, bGy, bCurv);
          float bGain = 1.8 + 0.65 * uBaseExag;
          hC = mix(hC, bHC, polarDemBlend);
          sx = mix(sx, clamp(bGx * bGain, -2.6, 2.6), polarDemBlend);
          sy = mix(sy, clamp(bGy * bGain, -2.6, 2.6), polarDemBlend);
        }
      } else {
        float seaGx, seaGy, seaCurv;
        sampleBaseDemIsoGrad(uBaseDemTex, vEquiUv, cosLatBase, hC, seaGx, seaGy, seaCurv);
        reliefGain = 1.8 + 0.65 * uBaseExag;
        sx = clamp(seaGx * reliefGain, -2.6, 2.6);
        sy = clamp(seaGy * reliefGain, -2.6, 2.6);
      }
      float poleFade = smoothstep(0.004, 0.035, cosLatBase);
      float polarSeaSoft = mix(0.25, 1.0, smoothstep(0.9964, 0.9915, abs(N.z)));
      sx *= poleFade * polarSeaSoft;
      sy *= poleFade * polarSeaSoft;
      vec3 eastRaw = cross(vec3(0.0, 0.0, 1.0), N);
      vec3 east = length(eastRaw) > 1e-4 ? normalize(eastRaw) : vec3(1.0, 0.0, 0.0);
      vec3 north = cross(N, east);
      vec3 perturbedN = normalize(N + east * sx + north * sy);
      float reliefShade = clamp(0.48 + 0.70 * max(dot(perturbedN, sunDir), 0.0), 0.40, 1.18);

      vec3 baseSea = uBasemapMode == 1
        ? vec3(0.028, 0.075, 0.128) * reliefShade
        : (texture(uBlueMarbleTex, vEquiUv).rgb * (uBasemapMode == 0 ? vec3(0.82, 0.92, 1.05) * (0.62 + 0.38 * reliefShade) : vec3(reliefShade)));

      vec3 col = oceanColor(baseSea, hC, reliefShade, N, sunDir, V);
      if (uHasBorder > 0.5) col = borderColor(col, texture(uBorderTex, vBorderUv).rgb);
      float tiltMaskSea = smoothstep(14.0, 38.0, uCamPitch) * (1.0 - smoothstep(0.35, 0.85, uCamDist));
      if (tiltMaskSea > 0.01) {
        float viewDistSea = length(uCamEye - vWorldPos);
        float hazeSea = clamp(smoothstep(uCamDist * 1.22, uCamDist * 4.4, viewDistSea) * tiltMaskSea * 0.36, 0.0, 0.36);
        col = mix(col, vec3(0.32, 0.50, 0.68), hazeSea);
      }
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
      fragColor = vec4(col + vec3(0.20, 0.58, 0.88) * fresnel * 0.48, 1.0);
      return;
    }

    float hC, hL, hR, hD, hU, stepM, reliefGain;
    float physGx, physGy;
    float curv = 0.0;
    float oversampleT = 0.0;
    bool hasBaseDemGrad = false;
    float cachedBaseHC = 0.0;
    float cachedBaseGx = 0.0;
    float cachedBaseGy = 0.0;
    if (uHasDem > 0.5) {
      float demZ = max(0.0, uDemTileZ);
      float cosLat = max(0.25, abs(N.z) < 0.99 ? sqrt(1.0 - N.z * N.z) : 0.14);
      stepM = max(110.0, 156543.0 / exp2(demZ) * cosLat);
      reliefGain = (1.5 + 0.65 * uBaseExag) * clamp(pow(2.0, max(0.0, 6.0 - demZ) * 0.32), 1.0, 3.6);
      if (uDemTileZ <= 3.5) {
        ivec2 ic = clamp(ivec2(floor(vDemUv * 256.0 + 2.0)), ivec2(1), ivec2(258));
        hC = fetchDemPad(ic);
        hL = fetchDemPad(ic + ivec2(-1, 0));
        hR = fetchDemPad(ic + ivec2(1, 0));
        hU = fetchDemPad(ic + ivec2(0, -1));
        hD = fetchDemPad(ic + ivec2(0, 1));
        physGx = (hL - hR) / max(1.0, 2.0 * stepM);
        physGy = (hD - hU) / max(1.0, 2.0 * stepM);
        curv = clamp((hL + hR + hU + hD - 4.0 * hC) / max(20.0, stepM * 0.4), -2.5, 2.5);
      } else {
        float pxPerDemTexel = 1.0 / max(1e-4, max(demGrad.x, demGrad.y));
        oversampleT = smoothstep(1.35, 3.2, pxPerDemTexel);
        vec2 p = vDemUv * 256.0 + 1.5;
        ivec2 ib = ivec2(floor(p));
        vec2 f = p - vec2(ib);

        vec4 r1 = vec4(fetchDemPad(ib + ivec2(-1,  0)), fetchDemPad(ib + ivec2(0,  0)), fetchDemPad(ib + ivec2(1,  0)), fetchDemPad(ib + ivec2(2,  0)));
        vec4 r2 = vec4(fetchDemPad(ib + ivec2(-1,  1)), fetchDemPad(ib + ivec2(0,  1)), fetchDemPad(ib + ivec2(1,  1)), fetchDemPad(ib + ivec2(2,  1)));
        float r0y = fetchDemPad(ib + ivec2(0, -1));
        float r0z = fetchDemPad(ib + ivec2(1, -1));
        float r3y = fetchDemPad(ib + ivec2(0,  2));
        float r3z = fetchDemPad(ib + ivec2(1,  2));

        float hNormal = 0.0, gxNormal = 0.0, gyNormal = 0.0, curvNormal = 0.0;
        if (oversampleT < 0.995) {
          float hBilin = mix(mix(r1.y, r1.z, f.x), mix(r2.y, r2.z, f.x), f.y);
          vec4 hx = mix(r1, r2, f.y);
          vec4 hy = vec4(mix(r0y, r0z, f.x), mix(r1.y, r1.z, f.x), mix(r2.y, r2.z, f.x), mix(r3y, r3z, f.x));
          hL = mix(hx.x, hx.y, f.x);
          hR = mix(hx.z, hx.w, f.x);
          hU = mix(hy.x, hy.y, f.y);
          hD = mix(hy.z, hy.w, f.y);
          float mx1 = 0.5 * (hx.z - hx.x);
          float mx2 = 0.5 * (hx.w - hx.y);
          float t2x = f.x * f.x;
          float dhdx = (6.0 * t2x - 6.0 * f.x) * (hx.y - hx.z)
                     + (3.0 * t2x - 4.0 * f.x + 1.0) * mx1
                     + (3.0 * t2x - 2.0 * f.x) * mx2;
          float my1 = 0.5 * (hy.z - hy.x);
          float my2 = 0.5 * (hy.w - hy.y);
          float t2y = f.y * f.y;
          float dhdy = (6.0 * t2y - 6.0 * f.y) * (hy.y - hy.z)
                     + (3.0 * t2y - 4.0 * f.y + 1.0) * my1
                     + (3.0 * t2y - 2.0 * f.y) * my2;
          gxNormal = mix((hL - hR) / max(1.0, 2.0 * stepM), -dhdx / max(1.0, stepM), 0.75);
          gyNormal = mix((hD - hU) / max(1.0, 2.0 * stepM),  dhdy / max(1.0, stepM), 0.75);
          hNormal = hBilin;
          curvNormal = clamp((hL + hR + hU + hD - 4.0 * hBilin) / max(20.0, stepM * 0.4), -2.5, 2.5);
        }

        float hBS = 0.0, gxBS = 0.0, gyBS = 0.0, curvBS = 0.0;
        if (oversampleT > 0.005) {
          vec4 r0 = vec4(fetchDemPad(ib + ivec2(-1, -1)), r0y, r0z, fetchDemPad(ib + ivec2(2, -1)));
          vec4 r3 = vec4(fetchDemPad(ib + ivec2(-1,  2)), r3y, r3z, fetchDemPad(ib + ivec2(2,  2)));
          vec4 wX, dwX, d2wX, wY, dwY, d2wY;
          bsplineWeights(f.x, wX, dwX, d2wX);
          bsplineWeights(f.y, wY, dwY, d2wY);
          vec4 rowVal = vec4(dot(r0, wX), dot(r1, wX), dot(r2, wX), dot(r3, wX));
          vec4 rowDx  = vec4(dot(r0, dwX), dot(r1, dwX), dot(r2, dwX), dot(r3, dwX));
          vec4 rowD2x = vec4(dot(r0, d2wX), dot(r1, d2wX), dot(r2, d2wX), dot(r3, d2wX));
          hBS = dot(wY, rowVal);
          gxBS = -dot(wY, rowDx) / max(1.0, stepM);
          gyBS =  dot(dwY, rowVal) / max(1.0, stepM);
          curvBS = clamp((dot(wY, rowD2x) + dot(d2wY, rowVal)) / max(20.0, stepM * 0.4), -2.5, 2.5);
        }

        hC = oversampleT <= 0.005 ? hNormal : oversampleT >= 0.995 ? hBS : mix(hNormal, hBS, oversampleT);
        physGx = oversampleT <= 0.005 ? gxNormal : oversampleT >= 0.995 ? gxBS : mix(gxNormal, gxBS, oversampleT);
        physGy = oversampleT <= 0.005 ? gyNormal : oversampleT >= 0.995 ? gyBS : mix(gyNormal, gyBS, oversampleT);
        curv = oversampleT <= 0.005 ? curvNormal : oversampleT >= 0.995 ? curvBS : mix(curvNormal, curvBS, oversampleT);
      }
      if (polarDemBlend > 0.001) {
        float baseCurv;
        sampleBaseDemIsoGrad(uBaseDemTex, vEquiUv, cosLatBase, cachedBaseHC, cachedBaseGx, cachedBaseGy, baseCurv);
        hasBaseDemGrad = true;
        float baseGain = 1.8 + 0.65 * uBaseExag;
        hC = mix(hC, cachedBaseHC, polarDemBlend);
        physGx = mix(physGx, cachedBaseGx, polarDemBlend);
        physGy = mix(physGy, cachedBaseGy, polarDemBlend);
        curv = mix(curv, baseCurv, polarDemBlend);
        reliefGain = mix(reliefGain, baseGain, polarDemBlend);
        oversampleT *= (1.0 - polarDemBlend);
      }
    } else {
      sampleBaseDemIsoGrad(uBaseDemTex, vEquiUv, cosLatBase, hC, physGx, physGy, curv);
      hasBaseDemGrad = true;
      cachedBaseHC = hC;
      cachedBaseGx = physGx;
      cachedBaseGy = physGy;
      stepM = 19568.0;
      reliefGain = 1.8 + 0.65 * uBaseExag;
    }
    float poleFade = smoothstep(0.004, 0.035, cosLatBase);
    float physSlope = length(vec2(physGx, physGy));
    float sx = clamp(physGx * reliefGain, -2.6, 2.6) * poleFade;
    float sy = clamp(physGy * reliefGain, -2.6, 2.6) * poleFade;
    vec3 eastRaw = cross(vec3(0.0, 0.0, 1.0), N);
    vec3 east = length(eastRaw) > 1e-4 ? normalize(eastRaw) : vec3(1.0, 0.0, 0.0);
    vec3 north = cross(N, east);
    if (oversampleT > 0.01 && landAlpha > 0.05) {
      vec3 g3 = vnoise3Grad(N * 28000.0).yzw * 0.65 + vnoise3Grad(N * 62000.0).yzw * 0.35;
      float microAmp = 0.095 * oversampleT * smoothstep(0.015, 0.14, physSlope) * landAlpha;
      sx += dot(g3, east) * microAmp;
      sy += dot(g3, north) * microAmp;
    }
    float polarMicroW = smoothstep(82.0, 85.0, absLatDeg) * landAlpha;
    if (polarMicroW > 0.005) {
      vec3 gP = vnoise3Grad(N * 1600.0).yzw * 0.50 + vnoise3Grad(N * 4200.0).yzw * 0.32 + vnoise3Grad(N * 9200.0).yzw * 0.18;
      float pAmp = 0.024 * polarMicroW;
      sx += dot(gP, east) * pAmp;
      sy += dot(gP, north) * pAmp;
    }
    vec3 perturbedN = normalize(N + east * sx + north * sy);

    float elevTint = landAlpha * smoothstep(1400.0, 5200.0, hC) * 0.06;

    float diff = max(dot(perturbedN, sunDir), 0.0);
    float cavityAo = 1.0 - smoothstep(0.08, 1.35, curv) * 0.14 * landAlpha;
    float ridgeLift = smoothstep(0.08, 1.25, -curv) * 0.08 * diff * landAlpha;
    float reliefShade = clamp(clamp(0.48 + 0.70 * diff, 0.40, 1.18) * cavityAo + ridgeLift, 0.36, 1.22);
    vec3 hemiTint = mix(vec3(0.91, 0.95, 1.04), vec3(1.03, 1.01, 0.97), smoothstep(0.08, 0.72, diff));

    float satPolarBlend = smoothstep(84.95, 81.5, absLatDeg);
    float polarIceBlend = smoothstep(79.0, 84.5, absLatDeg);

    vec3 bm = uBasemapMode == 1 ? vec3(0.0) : texture(uBlueMarbleTex, vEquiUv).rgb;
    vec3 sat = uHasSat > 0.5 ? texture(uSatTex, vSatUv).rgb : bm;
    vec3 satEff = mix(bm, sat, uHasSat * satPolarBlend);
    vec3 darkBase = mix(vec3(0.028, 0.075, 0.128), vec3(0.11, 0.17, 0.21) + vec3(0.07) * clamp(vElevM / 3500.0, 0.0, 1.0), landAlpha);

    vec3 baseCol;
    if (uBasemapMode == 0) {
      vec3 fallbackCol = mix(bm * vec3(0.82, 0.92, 1.05), bm, smoothstep(0.945, 0.968, vEquiUv.y) * smoothstep(0.2, 0.8, land));
      baseCol = mix(fallbackCol, sat, uHasSat * satPolarBlend * landAlpha);
      baseCol = baseCol * mix(vec3(0.62 + 0.38 * reliefShade), vec3(reliefShade) * hemiTint, landAlpha) + vec3(elevTint);
    } else if (uBasemapMode == 1) {
      baseCol = darkBase * reliefShade * mix(vec3(1.0), hemiTint, landAlpha) + vec3(elevTint);
    } else {
      baseCol = bm * reliefShade * mix(vec3(1.0), hemiTint, landAlpha) + vec3(elevTint);
    }

    float oceanMask = 1.0 - landAlpha;
    if (oceanMask > 0.005) {
      vec3 oceanCol = oceanColor(baseCol, hC, reliefShade, N, sunDir, V);
      baseCol = mix(baseCol, oceanCol, oceanMask);
    }

    vec2 climTexSz = vec2(1440.0, 720.0);
    vec2 climUv = vEquiUv + 0.5 / climTexSz;
    if (uSmoothClimate > 0.5) {
      vec2 cp = vEquiUv * climTexSz;
      vec2 ci = floor(cp);
      vec2 cf = cp - ci;
      cf = cf * cf * (3.0 - 2.0 * cf);
      climUv = (ci + cf + 0.5) / climTexSz;
    }
    vec4 clim = texture(uClimateTex, climUv);
    float score = (clim.a * 255.0) / 2.55;
    vec3 climCol = clim.rgb;

    if (uAltShader > 0.5 && landAlpha > 0.05) {
      float f = altitudeFactor(hC, uAltStartM);
      float fPow = f <= 0.0 ? 0.0 : pow(f, max(0.0, uAltExp));
      score *= fPow;
      climCol = scoreToRgb(score);
    }

    vec3 hydroMask = (uHasHydro > 0.5 && (uShowHydro > 0.5 || uShowSnow > 0.5))
      ? texture(uHydroTex, vHydroUv).rgb
      : vec3(0.0);
    float lakeMask = uShowHydro > 0.5 ? hydroMask.r : 0.0;
    // Avoid magnifying the raster antialiasing fringe as the camera nears.
    float edgeInset = 0.27 * (1.0 - smoothstep(0.018, 0.068, uCamDist));
    lakeMask = mix(lakeMask, smoothstep(edgeInset, 1.0 - edgeInset, lakeMask), smoothstep(5.0, 8.0, uTileZ));
    // Hydro G is distance to shore on water and river coverage on land.
    float riverMask = uShowHydro > 0.5 ? hydroMask.g * (1.0 - lakeMask) : 0.0;
    float glacMask = uShowSnow > 0.5 ? hydroMask.b : 0.0;

    float hasClim = step(0.002, clim.a) * landAlpha;

    float satDetailMul = 1.0;
    if (uBasemapMode == 0 && uHasSat > 0.5 && landAlpha > 0.01 && hasClim > 0.005 && uClimateOpacity > 0.005) {
      float satZGap = max(0.0, uTileZ - uSatTileZ);
      float satPoleFade = smoothstep(84.95, 82.0, absLatDeg);
      float satResGate = smoothstep(2.6, 0.4, satZGap) * smoothstep(3.2, 5.2, uSatTileZ) * satPoleFade;
      if (satResGate > 0.01) {
        vec3 satBlur = texture(uSatTex, vSatUv, 1.85).rgb;
        float lumaFine = dot(sat, vec3(0.299, 0.587, 0.114));
        float lumaBlur = dot(satBlur, vec3(0.299, 0.587, 0.114));
        float hiFreq = clamp((lumaFine - lumaBlur) / max(0.16, lumaBlur + 0.08), -0.45, 0.45);
        float pxPerSatTexel = 1.0 / max(1e-4, max(satGrad.x, satGrad.y));
        float satOverZoomFade = smoothstep(5.5, 2.2, pxPerSatTexel);
        hiFreq *= satOverZoomFade;
        float macroContrast = clamp((lumaFine - 0.34) * 0.42, -0.14, 0.14);
        float flatness = 1.0 - smoothstep(0.05, 0.28, physSlope);
        float detailStrength = mix(0.45, 1.0, flatness) * satResGate;
        satDetailMul = clamp(1.0 + (hiFreq * 0.85 + macroContrast * 0.55) * detailStrength, 0.68, 1.32);
      }
    }

    float spot = uThresholdMin <= 0.5 ? 1.0 : smoothstep(uThresholdMin - 1.5, uThresholdMin + 0.5, score);
    vec3 dimmedBase = baseCol * mix(1.0, 0.28 + 0.72 * spot, landAlpha);
    // Attenuate the hemispheric lighting gradient only. Keep the local
    // relief contrast, so valleys remain visible on the shaded side.
    float globeLight = 0.48 + 0.70 * max(dot(N, sunDir), 0.0);
    float mapShade = clamp(reliefShade + 0.62 * (1.0 - globeLight), 0.45, 1.22);
    vec3 litClim = climCol * mapShade * mix(vec3(1.0), hemiTint, 0.5)
      * satDetailMul + vec3(elevTint * 0.5);

    vec3 col = mix(dimmedBase, litClim, hasClim * uClimateOpacity * spot);

    float scoreGrad = uShowIsolines > 0.5 ? fwidth(score) : 0.0;
    if (uShowIsolines > 0.5 && hasClim > 0.01 && spot > 0.01) {
      float zoomFade = 1.0 - smoothstep(5.5, 7.2, uDemTileZ);
      if (scoreGrad > 0.005 && scoreGrad < 12.0 && score > 1.0 && zoomFade > 0.01) {
        float d10 = abs(fract(score / 10.0 + 0.5) - 0.5) * 10.0;
        float line10 = 1.0 - smoothstep(0.0, scoreGrad * 1.35, d10);
        float d95 = abs(score - 95.0);
        float line95 = 1.0 - smoothstep(0.0, scoreGrad * 1.45, d95);
        float gradFade = smoothstep(0.005, 0.025, scoreGrad) * smoothstep(1.0, 4.0, score);
        float isoAlpha = 0.28 * zoomFade * max(line10, line95) * gradFade * hasClim * spot * uClimateOpacity;
        col = mix(col, vec3(0.92, 0.99, 1.0), isoAlpha);
      }
    }

    vec3 dryTerrain=col;
    if (lakeMask > 0.0) {
      vec3 lakeCol = lakeColor(N, sunDir, V, hydroMask.g, physSlope, hC);
      col = mix(col, lakeCol, lakeMask);
    }

    float riverZoomFade = smoothstep(4.6, 6.0, uTileZ);
    // Only sharpen exact close-range tiles. A low-resolution ancestor
    // used during a fast zoom must keep its antialiased coverage.
    float detail = step(700.0, float(textureSize(uHydroTex, 0).x))
                 * (1.0 - smoothstep(0.007, 0.030, uCamDist));
    float edge = clamp(fwidth(riverMask) * 0.95, 0.31, 0.48);
    float core = smoothstep(0.48 - edge, 0.48 + edge, riverMask);
    riverMask = mix(riverMask, core, detail * 0.57);
    if (riverMask > 0.01 && landAlpha > 0.05 && riverZoomFade > 0.01) {
      float flow = detail * vnoise3Grad(N * 3540.0).x;
      vec3 water = mix(vec3(0.20, 0.52, 0.51), vec3(0.06, 0.30, 0.37),
                       smoothstep(0.15, 1.0, riverMask));
      vec3 riverCol = water * (0.80 + 0.27 * diff + 0.17 * flow);
      col = mix(col, riverCol, riverMask * landAlpha * riverZoomFade * (0.68 + 0.17 * detail));
    }


    // A geographic crop replaces both coarse lines and lake polygons at once.
    // Keep the previous layer outside the window and on no-data/ocean pixels.
    if (uSurfaceMix.x > 0.0 && uShowHydro > 0.5) {
      vec2 delta = vEquiUv - uSurfaceBox.xy;
      delta.x -= floor(delta.x + 0.5);
      vec2 suv = 0.5 + delta * uSurfaceBox.zw;
      vec2 margin = min(suv, 1.0 - suv);
      float valid = smoothstep(.003,.047,min(margin.x,margin.y));
      float code = textureLod(uSurfaceWater, suv, 0.).r * 255.;
      float D = (code - 128.) / 7.;
      float px = clamp(.56 * length(vec2(dFdx(D),dFdy(D))),.56,3.5);
      float blend = valid * uSurfaceMix.x * smoothstep(.35,.97,landAlpha)
                   * (1. - smoothstep(.012,.023,uCamDist)) * step(1.,code);
      float wet = smoothstep(-px,px,D);
      float near = 1.-smoothstep(.005,.018,uCamDist);
      float roll = vnoise3Grad(N*2140.).x;
      float rip = vnoise3Grad(N*10500.).x * near;
      float flow = roll*.05 + rip*.013;
      float shelf = exp2(-max(0.,D)*.38/max(.2,uSurfaceMix.z));
      vec3 river = mix(vec3(.132,.319,.368)+vec3(.9,1.,.94)*flow,
                       vec3(.309,.518,.52),shelf*.79);
      if (abs(uSurfaceMix.y)>0.) {
        vec3 radiance=textureLod(uSurfaceRGB,suv,0.).rgb;
        vec3 est=textureLod(uSurfaceRGB,suv,1.4).rgb;
        vec3 local=textureLod(uSurfaceRGB,suv,3.45).rgb;
        if (uSurfaceMix.y < 0.) {
          radiance=vec3(radiance.r); est=vec3(est.r); local=vec3(local.r);
        }
        vec3 L=vec3(.33,.49,.18);
        float fine=clamp(dot(radiance-est,L)/(dot(est,L)+.04),-.5,.5);
        float mid=clamp(dot(est-local,L)/(dot(local,L)+.04),-.38,.38);
        float visual=abs(uSurfaceMix.y)*smoothstep(.005,.045,dot(est,L))*near;
        dryTerrain *= 1. + visual * (fine*.34 + mid*.22);
        visual*=step(0.,uSurfaceMix.y);
        float silt = smoothstep(-.034,.062,est.r-.84*est.g);
        vec3 hue=mix(vec3(.146,.337,.337),vec3(.352,.384,.337),silt);
        float tone=clamp(dot(est,L)-.205,-.12,.11);
        river=mix(river,hue+vec3(.82,1.,.96)*(tone*.57+flow),visual*.73*(1.-.8*shelf));
        // A hint of the underlying reflectance, never a classified sand bar.
        float bright = smoothstep(.39,.55,dot(radiance,L))*smoothstep(.4,2.,D);
        river=mix(river,clamp(radiance,0.,.74),visual*bright*.46);
      }
      vec3 detailed = mix(dryTerrain*(1.-.115*exp(-abs(D+.9)*.57)),river,wet);
      col=mix(col,detailed,blend);
      lakeMask=mix(lakeMask,wet,blend);
    }

    if (uShowSnow > 0.5 && landAlpha > 0.05) {
      float subtropDry = exp(-pow((absLatDeg - 30.0) / 10.5, 2.0)) * 520.0;
      float baseSnowLine = mix(4950.0, 750.0, smoothstep(24.0, 74.0, absLatDeg))
                         - 1050.0 * smoothstep(74.0, 83.5, absLatDeg)
                         + subtropDry;
      float poleward = clamp(((N.z >= 0.0 ? physGy : -physGy)) / (physSlope + 0.18), -1.0, 1.0);
      float localSnowLine = baseSnowLine - poleward * 260.0 - max(0.0, curv) * 240.0;

      float rockShed = smoothstep(1.18, 0.38, physSlope);
      float cliffMask = smoothstep(0.68, 1.32, physSlope);
      float satElevFloor = mix(3650.0, 350.0, smoothstep(26.0, 68.0, absLatDeg)) + subtropDry * 0.75;
      float elevGate = smoothstep(satElevFloor - 350.0, satElevFloor + 450.0, hC);

      float satLuma = dot(satEff, vec3(0.299, 0.587, 0.114));
      float demSnow = smoothstep(localSnowLine - 140.0, localSnowLine + 460.0, hC) * rockShed;
      float glacHint = glacMask * smoothstep(satElevFloor - 500.0, satElevFloor + 300.0, hC) * smoothstep(1.28, 0.42, physSlope);

      float snowAmt = 0.0;
      if (uBasemapMode == 0) {
        float satMax = max(satEff.r, max(satEff.g, satEff.b));
        float satMin = min(satEff.r, min(satEff.g, satEff.b));
        float satChroma = satMax - satMin;
        float satSunSnow = smoothstep(0.50, 0.74, satLuma)
                         * smoothstep(0.24, 0.07, satChroma)
                         * smoothstep(-0.055, 0.015, satEff.b - satEff.r);
        float satShadeSnow = smoothstep(0.22, 0.48, satLuma)
                           * smoothstep(0.015, 0.085, satEff.b - satEff.r)
                           * smoothstep(localSnowLine - 250.0, localSnowLine + 350.0, hC);
        float satSnow = clamp(max(satSunSnow, satShadeSnow * 0.88), 0.0, 1.0) * elevGate;
        float satSnowAmt = clamp(max(satSnow, max(demSnow * 0.72, glacHint * 0.52 * smoothstep(0.32, 0.62, satLuma))), 0.0, 1.0);
        float demSnowAmt = clamp(max(demSnow, glacHint * 0.85), 0.0, 1.0);
        snowAmt = mix(satSnowAmt, demSnowAmt, polarIceBlend);
      } else {
        snowAmt = clamp(max(demSnow, glacHint * 0.85), 0.0, 1.0);
      }
      snowAmt *= landAlpha * (1.0 - lakeMask);

      float alpineRock = smoothstep(localSnowLine - 750.0, localSnowLine + 250.0, hC)
                       * cliffMask * (1.0 - snowAmt) * landAlpha * (1.0 - lakeMask);
      if (alpineRock > 0.01) {
        vec3 rockCol = vec3(0.16, 0.19, 0.24) * reliefShade;
        col = mix(col, rockCol, alpineRock * 0.36);
      }

      if (snowAmt > 0.01) {
        float sLit = clamp(diff, 0.0, 1.0);
        vec3 snowNorm = perturbedN;
        float domeMask = smoothstep(60.0, 68.0, absLatDeg) * smoothstep(0.35, 0.85, snowAmt) * landAlpha * (1.0 - lakeMask);
        if (domeMask > 0.005) {
          float iceFlatGate = smoothstep(0.065, 0.012, physSlope);
          float dHC, dGx, dGy, dCurv;
          if (hasBaseDemGrad) {
            dGx = cachedBaseGx;
            dGy = cachedBaseGy;
          } else {
            sampleBaseDemIsoGrad(uBaseDemTex, vEquiUv, cosLatBase, dHC, dGx, dGy, dCurv);
          }
          float domeGain = 32.0 + 3.5 * uBaseExag;
          float rawDsx = dGx * domeGain * poleFade;
          float rawDsy = dGy * domeGain * poleFade;
          float dsx = rawDsx / (1.0 + abs(rawDsx) * 1.35);
          float dsy = rawDsy / (1.0 + abs(rawDsy) * 1.35);
          vec3 domeN = normalize(N + east * dsx + north * dsy);
          float domeDiff = clamp(dot(domeN, sunDir), 0.0, 1.0);
          float sculptW = domeMask * iceFlatGate * 0.72;
          sLit = mix(sLit, domeDiff, sculptW);
          snowNorm = normalize(mix(perturbedN, domeN, sculptW * 0.65));
        }
        vec3 snowShadow = vec3(0.24, 0.38, 0.58);
        vec3 snowMid    = vec3(0.74, 0.84, 0.94);
        vec3 snowSun    = vec3(1.00, 0.99, 0.96);
        vec3 snowCol = sLit < 0.45
          ? mix(snowShadow, snowMid, smoothstep(0.04, 0.45, sLit))
          : mix(snowMid, snowSun, smoothstep(0.45, 0.92, sLit));
        vec3 Hs = normalize(sunDir + V);
        float iceSpec = pow(max(dot(snowNorm, Hs), 0.0), 30.0) * 0.16 * smoothstep(0.35, 0.80, sLit);
        snowCol += vec3(0.95, 0.98, 1.00) * iceSpec;
        if (uBasemapMode == 0) {
          snowCol *= mix(mix(0.76, 1.08, smoothstep(0.22, 0.82, satLuma)), 1.0, polarIceBlend);
        }
        if (domeMask > 0.005) {
          float hDome = clamp((hC - 100.0) / 3400.0, 0.0, 1.0);
          vec3 domeTint = mix(vec3(0.83, 0.89, 0.96), vec3(1.07, 1.07, 1.06), smoothstep(0.0, 1.0, hDome));
          snowCol *= mix(vec3(1.0), domeTint, domeMask);
        }
        col = mix(col, snowCol, snowAmt * 0.86);
      }
    }

    if (uHasBorder > 0.5) col = borderColor(col, texture(uBorderTex, vBorderUv).rgb);

    float tiltMask = smoothstep(14.0, 38.0, uCamPitch) * (1.0 - smoothstep(0.35, 0.85, uCamDist));
    if (tiltMask > 0.01) {
      float viewDist = length(uCamEye - vWorldPos);
      float hazeRaw = smoothstep(uCamDist * 1.22, uCamDist * 4.4, viewDist);
      float altClear = exp(-max(0.0, hC) / 11000.0);
      float hazeAmt = clamp(hazeRaw * tiltMask * altClear * 0.36, 0.0, 0.36);
      col = mix(col, vec3(0.32, 0.50, 0.68), hazeAmt);
    }

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
    col += vec3(0.20, 0.58, 0.88) * fresnel * 0.48;

    fragColor = vec4(col, 1.0);
  }`;

export const POLAR_VS = `#version 300 es
  precision highp float;
  in vec2 aLonLat;
  uniform mat4 uViewProj;
  uniform float uExag;
  uniform sampler2D uBaseDemTex;
  out vec3 vNormal;
  out vec2 vEquiUv;
  out vec2 vDemUv;
  out vec2 vSatUv;
  out vec2 vBorderUv;
  out vec2 vLandUv;
  out vec2 vHydroUv;
  out float vElevM;
  out vec3 vWorldPos;
  const float PI = 3.141592653589793;
  float decodeTerrarium(vec3 c) {
    return (c.r * 65280.0 + c.g * 255.0 + c.b * (255.0 / 256.0)) - 32768.0;
  }
  float sampleDemSmooth(sampler2D tex, vec2 uv, vec2 sz) {
    vec2 p = uv * sz - 0.5;
    vec2 i = floor(p);
    vec2 f = clamp(p - i, 0.0, 1.0);
    float h00 = decodeTerrarium(texture(tex, (i + vec2(0.5, 0.5)) / sz).rgb);
    float h10 = decodeTerrarium(texture(tex, (i + vec2(1.5, 0.5)) / sz).rgb);
    float h01 = decodeTerrarium(texture(tex, (i + vec2(0.5, 1.5)) / sz).rgb);
    float h11 = decodeTerrarium(texture(tex, (i + vec2(1.5, 1.5)) / sz).rgb);
    return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  }

  void main() {
    float lon = aLonLat.x, lat = aLonLat.y;
    float cl = cos(lat);
    vec3 N = vec3(cl * cos(lon), cl * sin(lon), sin(lat));
    vec2 equiUv = vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI);
    float elev = sampleDemSmooth(uBaseDemTex, equiUv, vec2(2048.0, 1024.0));
    float h = max(elev, 0.0) * uExag / ${EARTH_RADIUS_M.toFixed(1)};
    float absLatDeg = abs(lat) * (180.0 / PI);
    float tuck = smoothstep(85.051, 84.93, absLatDeg) * 0.00025;
    vec3 pos = N * (1.0 + h - tuck);
    vNormal = N;
    vEquiUv = equiUv;
    vDemUv = equiUv;
    vSatUv = equiUv;
    vBorderUv = vec2(0.0);
    vLandUv = vec2(0.0);
    vHydroUv = vec2(0.0);
    vElevM = elev;
    vWorldPos = pos;
    gl_Position = uViewProj * vec4(pos, 1.0);
  }`;

export const ATMOS_VS = `#version 300 es
  precision highp float;
  in vec3 aPos;
  uniform mat4 uViewProj;
  out vec3 vNormal;
  out vec3 vWorldPos;
  void main() {
    vec3 p = aPos * 1.055;
    vNormal = normalize(aPos);
    vWorldPos = p;
    gl_Position = uViewProj * vec4(p, 1.0);
  }`;

export const ATMOS_FS = `#version 300 es
  precision highp float;
  in vec3 vNormal;
  in vec3 vWorldPos;
  uniform vec3 uCamEye;
  uniform vec3 uSunDir;
  out vec4 fragColor;
  void main() {
    vec3 V = normalize(uCamEye - vWorldPos);
    float rim = max(0.0, dot(vNormal, -V));
    float innerGlow = pow(clamp(rim / 0.36, 0.0, 1.0), 2.1);
    float outerGlow = pow(clamp(rim / 0.42, 0.0, 1.0), 4.2);
    float sunWrap = 0.78 + 0.28 * clamp(dot(vNormal, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
    vec3 atmosCol = mix(vec3(0.08, 0.26, 0.62), vec3(0.32, 0.76, 1.00), outerGlow) * sunWrap;
    fragColor = vec4(atmosCol, clamp(innerGlow * 0.84, 0.0, 0.92));
  }`;
