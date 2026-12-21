/**
 * Unified GPU texture pyramid LRU cache and GLTEXTURE15-isolated texture upload helpers.
 * Preserves live-frame protection (lastUsed < frameId - 1) and base-zoom pinning (z <= pinMaxZ).
 */
export function queryAnisotropy(gl) {
  const extAniso =
    gl.getExtension('EXT_texture_filter_anisotropic') ||
    gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
    gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
  const maxAniso = extAniso
    ? Math.min(4, gl.getParameter(extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1)
    : 1;
  return { extAniso, maxAniso };
}

export function makeSolidTex(gl, rgba, wrapS = gl.CLAMP_TO_EDGE, filter = gl.LINEAR) {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  return tex;
}

export function createRgbByteTex(gl, width, height, bytes, filter = gl.NEAREST) {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, width, height, 0, gl.RGB, gl.UNSIGNED_BYTE, bytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  return tex;
}

export function updateRgbSubTex(gl, tex, xoff, yoff, width, height, bytes) {
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, xoff, yoff, width, height, gl.RGB, gl.UNSIGNED_BYTE, bytes);
}

export function createTypedTex(gl, width, height, pixels, opts = {}) {
  const {
    format = 'rgb565',
    filter = gl.LINEAR,
    useMipmap = false,
    extAniso = null,
    maxAniso = 1,
  } = opts;
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  if (format === 'r8') {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB565, width, height, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, pixels);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (useMipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (extAniso && maxAniso > 1) {
      gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    }
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  }
  return tex;
}

export function createSourceTex(gl, source, opts = {}) {
  const {
    isRgb = true,
    filter = gl.LINEAR,
    useMipmap = false,
    rgb565 = false,
    extAniso = null,
    maxAniso = 1,
  } = opts;
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  if (rgb565) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB565, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, source);
  } else {
    const fmt = isRgb ? gl.RGB : gl.RGBA;
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, fmt, gl.UNSIGNED_BYTE, source);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (useMipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (extAniso && maxAniso > 1) {
      gl.texParameterf(gl.TEXTURE_2D, extAniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    }
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  }
  return tex;
}

export class TilePyramidCache {
  constructor(gl, { maxTiles = 320, maxEntries = 2000, pinMaxZ = -1 } = {}) {
    this.gl = gl;
    this.maxTiles = maxTiles;
    this.maxEntries = maxEntries;
    this.pinMaxZ = pinMaxZ;
    this.entries = new Map();
    this.realCount = 0;
    this.frameId = 0;
  }

  beginFrame() {
    this.frameId++;
  }

  touch(key) {
    const entry = this.entries.get(key);
    if (entry) entry.lastUsed = this.frameId;
    return entry;
  }

  // Budget by texture area in baseline tile units.
  setReady(key, z, tex, { isSingleton = false, isEmpty = false, cost = 1 } = {}) {
    const prev = this.entries.get(key);
    const wasReal = Boolean(prev && !prev.isSingleton && prev.state === 'ready');
    if (prev && prev.tex && !prev.isSingleton && prev.tex !== tex) {
      this.gl.deleteTexture(prev.tex);
    }
    this.realCount = Math.max(0, this.realCount + (!isSingleton ? cost : 0) - (wasReal ? prev.cost : 0));
    const entry = { tex, state: 'ready', isSingleton, isEmpty, cost, lastUsed: this.frameId, z };
    this.entries.set(key, entry);
    return entry;
  }

  findAncestor(z, x, y) {
    let cz = z;
    let cx = x;
    let cy = y;
    let scale = 1;
    let offX = 0;
    let offY = 0;
    while (cz > 0) {
      offX = (cx & 1) * 0.5 + offX * 0.5;
      offY = (cy & 1) * 0.5 + offY * 0.5;
      scale *= 0.5;
      cz--;
      cx >>= 1;
      cy >>= 1;
      const anc = this.entries.get(`${cz}/${cx}/${cy}`);
      if (anc) {
        anc.lastUsed = this.frameId;
        if (anc.state === 'ready') {
          return { tex: anc.tex, offX, offY, scale, z: cz };
        }
      }
    }
    return null;
  }

  clearAll() {
    for (const v of this.entries.values()) {
      if (v.tex && !v.isSingleton) this.gl.deleteTexture(v.tex);
    }
    this.entries.clear();
    this.realCount = 0;
  }

  evict() {
    if (this.realCount <= this.maxTiles && this.entries.size <= this.maxEntries) return;
    const minKeepFrame = this.frameId - 1;
    if (this.realCount > this.maxTiles) {
      const reals = [];
      for (const pair of this.entries.entries()) {
        const v = pair[1];
        if (v.state === 'ready' && !v.isSingleton && v.lastUsed < minKeepFrame && v.z > this.pinMaxZ) {
          reals.push(pair);
        }
      }
      if (reals.length > 0) {
        reals.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        for (let i = 0; i < reals.length && this.realCount > this.maxTiles; i++) {
          const [k, v] = reals[i];
          if (v.tex) this.gl.deleteTexture(v.tex);
          this.entries.delete(k);
          this.realCount -= v.cost;
        }
      }
    }
    if (this.entries.size > this.maxEntries) {
      const singletons = [];
      for (const pair of this.entries.entries()) {
        const v = pair[1];
        if ((v.isSingleton || v.state === 'error') && v.lastUsed < minKeepFrame && v.z > this.pinMaxZ) {
          singletons.push(pair);
        }
      }
      if (singletons.length > 0) {
        singletons.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        const drop = Math.min(this.entries.size - this.maxEntries, singletons.length);
        for (let i = 0; i < drop; i++) {
          this.entries.delete(singletons[i][0]);
        }
      }
    }
  }
}
