/**
 * WebGL2 GPU FBO Climate Compute Engine for Global 0.25-deg Earth v2.
 * Pure ES Module decoupled from GlobeEngine3D; consumes GLSL formulas from scoring_spec.js.
 */
import { scoreToRGB, GLSL_ALTITUDE_FACTOR_GPU, GLSL_AIR_SCORE } from './scoring_spec.js';

const TEX_W = 1440;
const TEX_H = 720;
const N_TEX = TEX_W * TEX_H;

export class GpuClimateCompute {
  constructor(gl, targetClimateTex, colorLutFn = scoreToRGB) {
    this.gl = gl;
    this.targetTex = targetClimateTex;
    this.supported = false;
    this.broken = false;

    // Content versions identify textures without pinning prior CPU arrays.
    this.cdfReady = false;
    this.cdfKey = null;
    this.winKey = null;
    this.comfKey = null;
    this.latKey = null;
    this.envKey = null;
    this.envReady = false;
    this.winReady = false;
    this.comfReady = false;
    this.latReady = false;
    this.latRows = 361;
    this.latCols = 720;

    this._layerScratch = null;
    this._initGL(colorLutFn);
  }

  _initGL(colorLutFn) {
    const gl = this.gl;
    if (!gl || !this.targetTex) return;
    try {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(sh) || 'GPU compute shader error');
        }
        return sh;
      };
      const link = (vsSrc, fsSrc) => {
        const p = gl.createProgram();
        gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(p) || 'GPU compute link error');
        }
        return p;
      };

      const quadVS = `#version 300 es
        precision highp float;
        void main() {
          float x = float((gl_VertexID & 1) << 2) - 1.0;
          float y = float((gl_VertexID & 2) << 1) - 1.0;
          gl_Position = vec4(x, y, 0.0, 1.0);
        }`;

      const computeFS = `#version 300 es
        precision highp float;
        precision highp sampler2DArray;
        precision highp int;

        uniform sampler2DArray uCdfArray;
        uniform highp sampler2D uEnvTex;
        uniform sampler2DArray uWinArray;
        uniform sampler2DArray uComfArray;
        uniform sampler2DArray uLatArray;
        uniform sampler2D uColorLut;

        uniform float uPenVec[48];
        uniform float uComfVec[48];
        uniform int uOutdoor;
        uniform int uMethodWin;
        uniform int uDuration;
        uniform int uBaseCh;
        uniform int uRIdx;
        uniform int uHasOpt2;
        uniform int uUseExactLi;
        uniform int uUseLattice;
        uniform int uLatRows;
        uniform int uLatCols;
        uniform ivec4 uLatPids;
        uniform vec2 uLatT;
        uniform int uLatBaseShift;
        uniform float uDurF;
        uniform float uRainFactor;
        uniform int uRainOff;
        uniform float uRainWeight;
        uniform float uAirWeight;
        uniform float uAltExp;
        uniform float uAltStartM;
        uniform float uHotNightWeight;
        uniform float uDryWeight;

        out vec4 fragColor;

        ${GLSL_ALTITUDE_FACTOR_GPU}
        ${GLSL_AIR_SCORE}

        float fetchWinCh(int x, int y, int ch) {
          vec4 v = texelFetch(uWinArray, ivec3(x, y, ch >> 2), 0);
          int c = ch & 3;
          return c == 0 ? v.r : (c == 1 ? v.g : (c == 2 ? v.b : v.a));
        }

        float fetchComfCh(int x, int y, int ch) {
          vec4 v = texelFetch(uComfArray, ivec3(x, y, ch >> 2), 0);
          int c = ch & 3;
          return c == 0 ? v.r : (c == 1 ? v.g : (c == 2 ? v.b : v.a));
        }

        float fetchLatCh(int lx, int ly, int ch) {
          vec4 v = texelFetch(uLatArray, ivec3(lx, ly, ch >> 2), 0);
          int c = ch & 3;
          return c == 0 ? v.r : (c == 1 ? v.g : (c == 2 ? v.b : v.a));
        }

        void main() {
          int x = int(gl_FragCoord.x);
          int y = int(gl_FragCoord.y);
          if (x < 0 || x >= 1440 || y < 0 || y >= 720) {
            fragColor = vec4(20.0/255.0, 40.0/255.0, 65.0/255.0, 0.0);
            return;
          }
          vec4 env = texelFetch(uEnvTex, ivec2(x, y), 0);
          if (env.a < 0.5) {
            fragColor = vec4(20.0/255.0, 40.0/255.0, 65.0/255.0, 0.0);
            return;
          }

          // RGBA32F alpha stores the exact packed cell number (zero is sea).
          // Only the lattice and the output use geographic pixel coordinates.
          int slot = int(env.a);
          int px = slot % 1440, py = slot / 1440;
          float prev = 0.0;
          float penSum = 0.0;
          float comfSum = 0.0;
          bool skipCdfLoop = (uOutdoor == 1 && uHasOpt2 == 1 && (uMethodWin == 1 || uUseExactLi == 1));
          if (skipCdfLoop) {
            prev = texelFetch(uCdfArray, ivec3(px, py, 11), 0).a;
          } else {
            bool calcComf = (uOutdoor == 1 && uHasOpt2 == 0 && uMethodWin == 1);
            for (int l = 0; l < 12; l++) {
              vec4 c4 = texelFetch(uCdfArray, ivec3(px, py, l), 0);
              int bi = l * 4;
              float v0 = c4.r;
              if (v0 > prev) {
                float w0 = v0 - prev;
                penSum += w0 * uPenVec[bi];
                if (calcComf) comfSum += w0 * uComfVec[bi];
                prev = v0;
              }
              float v1 = c4.g;
              if (v1 > prev) {
                float w1 = v1 - prev;
                penSum += w1 * uPenVec[bi + 1];
                if (calcComf) comfSum += w1 * uComfVec[bi + 1];
                prev = v1;
              }
              float v2 = c4.b;
              if (v2 > prev) {
                float w2 = v2 - prev;
                penSum += w2 * uPenVec[bi + 2];
                if (calcComf) comfSum += w2 * uComfVec[bi + 2];
                prev = v2;
              }
              float v3 = c4.a;
              if (v3 > prev) {
                float w3 = v3 - prev;
                penSum += w3 * uPenVec[bi + 3];
                if (calcComf) comfSum += w3 * uComfVec[bi + 3];
                prev = v3;
              }
            }
          }
          if (prev <= 0.5) {
            fragColor = vec4(20.0/255.0, 40.0/255.0, 65.0/255.0, 0.0);
            return;
          }

          float thermH = max(0.0, 100.0 * (1.0 - (penSum / prev) / 3.0));
          float sc = thermH;

          if (uOutdoor == 1) {
            float outO = 0.0;
            if (uHasOpt2 == 1) {
              if (uMethodWin == 1) {
                if (uDuration == 2) outO = fetchWinCh(px, py, uBaseCh) * 100.0;
                else if (uDuration == 3) outO = fetchWinCh(px, py, uBaseCh + 1) * 100.0;
                else if (uDuration == 4) outO = fetchWinCh(px, py, uBaseCh + 2) * 100.0;
                else {
                  vec4 w4 = texelFetch(uWinArray, ivec3(px, py, uBaseCh >> 2), 0);
                  int rem = uBaseCh & 3;
                  if (rem == 0) outO = (w4.r + w4.g + w4.b) * (100.0 / 3.0);
                  else outO = (fetchWinCh(px, py, uBaseCh) + fetchWinCh(px, py, uBaseCh + 1) + fetchWinCh(px, py, uBaseCh + 2)) * (100.0 / 3.0);
                }
                outO = clamp(outO, 0.0, 100.0);
                if (uUseLattice == 1) {
                  int ly = (uLatRows == 721) ? y : min(uLatRows - 1, y >> 1);
                  int lx = (uLatCols == 1440) ? x : min(uLatCols - 1, x >> 1);
                  float v00 = fetchLatCh(lx, ly, uLatBaseShift + uLatPids.x);
                  float v01 = fetchLatCh(lx, ly, uLatBaseShift + uLatPids.y);
                  float v10 = fetchLatCh(lx, ly, uLatBaseShift + uLatPids.z);
                  float v11 = fetchLatCh(lx, ly, uLatBaseShift + uLatPids.w);
                  float cVal = mix(mix(v00, v01, uLatT.y), mix(v10, v11, uLatT.y), uLatT.x) * 100.0;
                  float rVal = fetchLatCh(lx, ly, uLatBaseShift + 17) * 100.0;
                  outO = clamp(rVal > 2.0 ? outO * (cVal / rVal) : outO + (cVal - rVal), 0.0, 100.0);
                }
              } else {
                float hBase = (uUseExactLi == 1) ? fetchComfCh(px, py, 7) * 100.0 : thermH;
                float rainP = fetchComfCh(px, py, uRIdx) * 100.0 * uRainWeight;
                outO = clamp(hBase - rainP, 0.0, 100.0);
              }
            } else {
              float rFrac = env.b;
              float baseTherm = (uMethodWin == 1) ? clamp(100.0 * (comfSum / prev), 0.0, 100.0) : thermH;
              outO = (uRainOff == 1)
                ? baseTherm * uDurF
                : clamp(baseTherm * uDurF * (1.0 - rFrac * uRainFactor * uRainWeight), 0.0, 100.0);
            }

            sc = outO;
            if (uAirWeight > 0.0 && env.g >= 0.0) {
              float a = airScoreFromPM25(env.g);
              sc = (1.0 - uAirWeight) * sc + uAirWeight * a;
            }
            if (uAltExp > 0.0) {
              float f = altitudeFactor(env.r, uAltStartM);
              if (f < 0.0) sc = 0.0;
              else if (abs(uAltExp - 1.0) < 0.01) sc *= f;
              else if (abs(uAltExp - 2.0) < 0.01) sc *= f * f;
              else sc *= pow(f, uAltExp);
            }
            if (uHasOpt2 == 1) {
              if (uHotNightWeight > 0.0) {
                float hn = fetchComfCh(px, py, 5) * 365.25;
                if (hn > 0.0) sc = max(0.0, sc - uHotNightWeight * min(35.0, hn * 0.25));
              }
              if (uDryWeight > 0.0) {
                float dr = fetchComfCh(px, py, 4);
                if (dr > 0.20) sc = max(0.0, sc - uDryWeight * min(25.0, (dr - 0.20) * 40.0));
              }
            }
          }

          sc = clamp(sc, 0.0, 100.0);
          vec3 rgb = texture(uColorLut, vec2((sc * 10.0 + 0.5) / 1001.0, 0.5)).rgb;
          float aByte = clamp(floor(sc * 2.55 + 0.5), 1.0, 255.0) / 255.0;
          fragColor = vec4(rgb, aByte);
        }`;

      const apronFS = `#version 300 es
        precision highp float;
        uniform sampler2D uSrcTex;
        out vec4 fragColor;
        void main() {
          int x = int(gl_FragCoord.x);
          int y = int(gl_FragCoord.y);
          vec4 cur = texelFetch(uSrcTex, ivec2(x, y), 0);
          if (cur.a > 0.0) {
            fragColor = cur;
            return;
          }
          const ivec2 DIRS[8] = ivec2[8](
            ivec2(0, -1), ivec2(0, 1), ivec2(-1, 0), ivec2(1, 0),
            ivec2(-1, -1), ivec2(1, -1), ivec2(-1, 1), ivec2(1, 1)
          );
          for (int d = 0; d < 8; d++) {
            int ny = y + DIRS[d].y;
            if (ny < 0 || ny >= 720) continue;
            int nx = (x + DIRS[d].x + 1440) % 1440;
            vec4 nb = texelFetch(uSrcTex, ivec2(nx, ny), 0);
            if (nb.a > 0.0) {
              fragColor = nb;
              return;
            }
          }
          fragColor = cur;
        }`;

      this.computeProg = link(quadVS, computeFS);
      this.apronProg = link(quadVS, apronFS);
      this.vao = gl.createVertexArray();

      this.uC = {};
      for (const name of [
        'uCdfArray', 'uEnvTex', 'uWinArray', 'uComfArray', 'uLatArray', 'uColorLut',
        'uPenVec[0]', 'uComfVec[0]', 'uOutdoor', 'uMethodWin', 'uDuration', 'uBaseCh', 'uRIdx',
        'uHasOpt2', 'uUseExactLi', 'uUseLattice', 'uLatRows', 'uLatCols',
        'uLatPids', 'uLatT', 'uLatBaseShift', 'uDurF', 'uRainFactor',
        'uRainOff', 'uRainWeight', 'uAirWeight', 'uAltExp', 'uAltStartM',
        'uHotNightWeight', 'uDryWeight',
      ]) {
        this.uC[name] = gl.getUniformLocation(this.computeProg, name);
      }
      this.uApronSrc = gl.getUniformLocation(this.apronProg, 'uSrcTex');

      const makeTex2D = (internalFmt, fmt, type, filter, w, h, data = null) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE15);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, fmt, type, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        return t;
      };

      const lutData = new Uint8Array(1001 * 4);
      for (let s = 0; s <= 1000; s++) {
        const rgb = colorLutFn ? colorLutFn(s / 10) : [128, 128, 128];
        lutData[s * 4] = rgb[0];
        lutData[s * 4 + 1] = rgb[1];
        lutData[s * 4 + 2] = rgb[2];
        lutData[s * 4 + 3] = 255;
      }
      this.texColorLut = makeTex2D(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, 1001, 1, lutData);
      this.texEnv = makeTex2D(gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST, TEX_W, TEX_H, null);
      this.texCdfArray = null;
      this.texWinArray = null;
      this.texComfArray = null;
      this.texLatArray = null;

      this.texRaw = makeTex2D(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, TEX_W, TEX_H, null);
      this.texMid = makeTex2D(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, TEX_W, TEX_H, null);

      const attachFbo = (tex) => {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return f;
      };
      this.fboRaw = attachFbo(this.texRaw);
      this.fboMid = attachFbo(this.texMid);
      this.fboOut = attachFbo(this.targetTex);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboRaw);
      const s0 = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboOut);
      const s1 = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      this.supported = (s0 === gl.FRAMEBUFFER_COMPLETE && s1 === gl.FRAMEBUFFER_COMPLETE);
    } catch (err) {
      console.warn('GpuClimateCompute disabled:', err);
      this.supported = false;
    }
  }

  isSupported() {
    return this.supported && !this.broken;
  }

  uploadEnv(elev, pm25, rain, landMask025, index, fixPairs = null, envKey = null) {
    if (!this.isSupported() || !landMask025) return;
    if (envKey != null && this.envReady && this.envKey === envKey) return;
    const buf = new Float32Array(N_TEX * 4);
    for (let i = 0; i < N_TEX; i++) {
      const j = i * 4;
      buf[j] = elev ? (Number.isFinite(elev[i]) ? elev[i] : 9999.0) : 0;
      buf[j + 1] = pm25 && Number.isFinite(pm25[i]) && pm25[i] >= 0 ? pm25[i] : -1.0;
      buf[j + 2] = rain ? rain[i] : 0;
      buf[j + 3] = landMask025[i] ? index[i] : 0;
    }
    if (fixPairs && fixPairs.length > 0) {
      const maxCell = 1440 * 721;
      for (let k = 0; k < fixPairs.length; k += 2) {
        const dstCell = fixPairs[k];
        const srcCell = fixPairs[k + 1];
        if (dstCell < 0 || dstCell >= N_TEX || srcCell < 0 || srcCell >= maxCell) continue;
        const j = dstCell * 4;
        buf[j] = elev ? (Number.isFinite(elev[srcCell]) ? elev[srcCell] : 9999.0) : 0;
        buf[j + 1] = pm25 && Number.isFinite(pm25[srcCell]) && pm25[srcCell] >= 0 ? pm25[srcCell] : -1.0;
        buf[j + 2] = rain ? rain[srcCell] : 0;
        buf[j + 3] = index[srcCell];
      }
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, this.texEnv);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, TEX_H, gl.RGBA, gl.FLOAT, buf);
    this.envKey = envKey;
    this.envReady = true;
  }

  // Climate textures use the same contiguous slots as the CPU. Coastal
  // substitutions are already resolved in the environment texture.
  _uploadPackedArray(tex, values, channels) {
    const gl = this.gl;
    const encoded = values instanceof Uint8Array;
    const n = values.length / channels;
    const rows = Math.ceil(n / TEX_W);
    const bytes = rows * TEX_W * 4;
    if (this._layerScratch?.length !== bytes) this._layerScratch = new Uint8Array(bytes);
    const layer = this._layerScratch;
    const create = !tex;
    if (create) tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (create) {
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, TEX_W, rows, channels/4);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    for (let ch=0; ch<channels; ch+=4) {
      for (let i=0, src=ch; i<n*4; i+=4, src+=channels) {
        for (let k=0; k<4; k++) {
          const v = values[src+k];
          layer[i+k] = encoded ? v : v<=0 ? 0 : v>=1 ? 255 : (v*255+0.5)|0;
        }
      }
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,ch/4,TEX_W,rows,1,gl.RGBA,gl.UNSIGNED_BYTE,layer);
    }
    return tex;
  }

  uploadCdf(cdf, key) {
    if (this.cdfKey === key) return;
    this.texCdfArray = this._uploadPackedArray(this.texCdfArray,cdf.gpuBytes ? cdf.gpuBytes() : cdf,48);
    this.cdfKey = key;
    this.cdfReady = true;
  }

  uploadOutdoor(win, comf, winKey, comfKey) {
    if (win && this.winKey !== winKey) {
      this.texWinArray = this._uploadPackedArray(this.texWinArray,win,8);
      this.winKey = winKey;
      this.winReady = true;
    }
    if (comf && this.comfKey !== comfKey) {
      this.texComfArray = this._uploadPackedArray(this.texComfArray,comf,8);
      this.comfKey = comfKey;
      this.comfReady = true;
    }
  }

  trim(outdoor, windows) {
    if (!windows) {
      if (this.texWinArray) this.gl.deleteTexture(this.texWinArray);
      if (this.texLatArray) this.gl.deleteTexture(this.texLatArray);
      this.texWinArray = this.texLatArray = null;
      this.winKey = this.latKey = null;
      this.winReady = this.latReady = false;
    }
    if (!outdoor && this.texComfArray) {
      this.gl.deleteTexture(this.texComfArray);
      this.texComfArray = this.comfKey = null;
      this.comfReady = false;
    }
  }

  uploadLattice(latFloat32, rows = 361, cols = 720, latKey = null, fixPairs = null) {
    if (!this.isSupported() || !latFloat32) return;
    if (latKey != null && this.latKey === latKey) return;
    const gl = this.gl;
    this.latRows = rows;
    this.latCols = cols;
    if (!this.texLatArray) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE15);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, cols, rows, 16);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.texLatArray = t;
    }
    const nCells = rows * cols;
    const latFixMap = new Map();
    if (fixPairs && fixPairs.length > 0) {
      for (let k = 0; k < fixPairs.length; k += 2) {
        const dstCell = fixPairs[k];
        const srcCell = fixPairs[k + 1];
        if (dstCell < 0 || dstCell >= N_TEX || srcCell < 0 || srcCell >= 1440 * 721) continue;
        const dy = (dstCell / TEX_W) | 0;
        const dx = dstCell % TEX_W;
        const dLy = rows === 721 ? dy : Math.min(rows - 1, dy >> 1);
        const dLx = cols === 1440 ? dx : Math.min(cols - 1, dx >> 1);
        const dIdx = dLy * cols + dLx;
        if (dIdx < 0 || dIdx >= nCells || latFixMap.has(dIdx)) continue;
        if (latFloat32[dIdx * 64 + 17] > 0.001 || latFloat32[dIdx * 64 + 32 + 17] > 0.001) continue;
        const sy = (srcCell / TEX_W) | 0;
        const sx = srcCell % TEX_W;
        const sLy = rows === 721 ? sy : Math.min(rows - 1, sy >> 1);
        const sLx = cols === 1440 ? sx : Math.min(cols - 1, sx >> 1);
        const sIdx = sLy * cols + sLx;
        if (sIdx >= 0 && sIdx < nCells && (latFloat32[sIdx * 64 + 17] > 0.001 || latFloat32[sIdx * 64 + 32 + 17] > 0.001)) {
          latFixMap.set(dIdx, sIdx);
        }
      }
    }
    const lBuf = new Float32Array(nCells * 4);
    for (let l = 0; l < 16; l++) {
      const cBase = l * 4;
      for (let i = 0; i < nCells; i++) {
        const s = i * 64 + cBase;
        const d = i * 4;
        const v0 = latFloat32[s], v1 = latFloat32[s + 1], v2 = latFloat32[s + 2], v3 = latFloat32[s + 3];
        lBuf[d]     = v0 > 0 ? (v0 < 1 ? v0 : 1) : 0;
        lBuf[d + 1] = v1 > 0 ? (v1 < 1 ? v1 : 1) : 0;
        lBuf[d + 2] = v2 > 0 ? (v2 < 1 ? v2 : 1) : 0;
        lBuf[d + 3] = v3 > 0 ? (v3 < 1 ? v3 : 1) : 0;
      }
      for (const [dIdx, sIdx] of latFixMap) {
        const s = sIdx * 64 + cBase;
        const d = dIdx * 4;
        const v0 = latFloat32[s], v1 = latFloat32[s + 1], v2 = latFloat32[s + 2], v3 = latFloat32[s + 3];
        lBuf[d]     = v0 > 0 ? (v0 < 1 ? v0 : 1) : 0;
        lBuf[d + 1] = v1 > 0 ? (v1 < 1 ? v1 : 1) : 0;
        lBuf[d + 2] = v2 > 0 ? (v2 < 1 ? v2 : 1) : 0;
        lBuf[d + 3] = v3 > 0 ? (v3 < 1 ? v3 : 1) : 0;
      }
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, cols, rows, 1, gl.RGBA, gl.FLOAT, lBuf);
    }
    this.latKey = latKey;
    this.latReady = true;
  }

  compute(cfg) {
    if (!this.isSupported() || !this.envReady || !this.cdfReady) return { ok: false, ms: 0 };
    const gl = this.gl;
    const t0 = performance.now();

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.viewport(0, 0, TEX_W, TEX_H);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboRaw);
    gl.useProgram(this.computeProg);

    const u = this.uC;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texCdfArray); gl.uniform1i(u['uCdfArray'], 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texEnv); gl.uniform1i(u['uEnvTex'], 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texWinArray || this.texCdfArray); gl.uniform1i(u['uWinArray'], 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texComfArray || this.texCdfArray); gl.uniform1i(u['uComfArray'], 3);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texLatArray || this.texCdfArray); gl.uniform1i(u['uLatArray'], 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.texColorLut); gl.uniform1i(u['uColorLut'], 5);

    gl.uniform1fv(u['uPenVec[0]'], cfg.penVec);
    if (cfg.comfVec) gl.uniform1fv(u['uComfVec[0]'], cfg.comfVec);
    gl.uniform1i(u['uOutdoor'], cfg.outdoor ? 1 : 0);
    gl.uniform1i(u['uMethodWin'], cfg.methodWin ? 1 : 0);
    gl.uniform1i(u['uDuration'], cfg.duration);
    gl.uniform1i(u['uBaseCh'], cfg.baseCh);
    gl.uniform1i(u['uRIdx'], cfg.rIdx);
    gl.uniform1i(u['uHasOpt2'], (cfg.hasOpt2 && (!cfg.methodWin || this.winReady) && this.comfReady) ? 1 : 0);
    gl.uniform1i(u['uUseExactLi'], cfg.useExactLi ? 1 : 0);
    gl.uniform1i(u['uUseLattice'], (cfg.useLattice && this.latReady) ? 1 : 0);
    gl.uniform1i(u['uLatRows'], this.latRows);
    gl.uniform1i(u['uLatCols'], this.latCols);
    gl.uniform4i(u['uLatPids'], cfg.p00, cfg.p01, cfg.p10, cfg.p11);
    gl.uniform2f(u['uLatT'], cfg.ta, cfg.tb);
    gl.uniform1i(u['uLatBaseShift'], cfg.latBaseShift);
    gl.uniform1f(u['uDurF'], cfg.durF);
    gl.uniform1f(u['uRainFactor'], cfg.rainFactor);
    gl.uniform1i(u['uRainOff'], cfg.rainOff ? 1 : 0);
    gl.uniform1f(u['uRainWeight'], cfg.rainWeight);
    gl.uniform1f(u['uAirWeight'], cfg.airWeight);
    gl.uniform1f(u['uAltExp'], cfg.altExp);
    gl.uniform1f(u['uAltStartM'], cfg.altStartM);
    gl.uniform1f(u['uHotNightWeight'], cfg.hotNightWeight);
    gl.uniform1f(u['uDryWeight'], cfg.dryWeight);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(this.apronProg);
    gl.uniform1i(this.uApronSrc, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMid);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texRaw);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboOut);
    gl.bindTexture(gl.TEXTURE_2D, this.texMid);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    for (let uIdx = 0; uIdx <= 4; uIdx++) {
      if (uIdx === 1) continue;
      gl.activeTexture(gl.TEXTURE0 + uIdx);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

    return { ok: true, ms: performance.now() - t0 };
  }
}
