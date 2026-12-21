/**
 * Synced 2D HUD Canvas Overlay for 3D Terrain Globe:
 *  - Mercator Point Quadtree spatial index over ranked cities + multi-tier gazetteer places
 *  - Pass 0: Localized country & province/state labels with distance fade & collision pruning
 *  - Pass 1: 4-way collision-free multi-tier city pills with composite score-aware priority
 *  - Pass 2: Clickable secondary score dots (hoverable/clickable everywhere)
 *  - Projects city residential zone polygons (footprints) with Top-30% Population CVaR core highlights
 *  - Draws clicked probe reticle & pinned comparison markers
 */
import { scoreToCss, scoreToMapTextCss } from '../algo/scoring_spec.js';

  const PI = Math.PI;
  const RAD = PI / 180;
  const DEG = 180 / PI;
  const MAX_MERC_LAT = 85.05112877980659;
  const QT_MAX_DEPTH = 6;
  const QT_CAP = 16;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function latLonToUnit(latDeg, lonDeg) {
    const la = latDeg * RAD;
    const lo = lonDeg * RAD;
    const cl = Math.cos(la);
    return [cl * Math.cos(lo), cl * Math.sin(lo), Math.sin(la)];
  }

  function latLonToMerc(latDeg, lonDeg) {
    const mx = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
    const latC = clamp(latDeg, -MAX_MERC_LAT, MAX_MERC_LAT);
    const sinLat = Math.sin(latC * RAD);
    const my = clamp(0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * PI), 0, 1);
    return [mx, my];
  }

  function mercToUnit(mx, my) {
    const lon = mx * 360 - 180;
    const lat = Math.atan(Math.sinh(PI * (1 - 2 * my))) * DEG;
    return latLonToUnit(lat, lon);
  }

  function boxesOverlap(a, b) {
    return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  }

  function normIso(iso) {
    const s = String(iso || '').trim().toUpperCase();
    return (s === 'TWN' || s === 'HKG' || s === 'MAC') ? 'CHN' : s;
  }

  function isoCompat(a, b) {
    const na = normIso(a);
    const nb = normIso(b);
    return na !== '' && na === nb;
  }

  function normName(s) {
    return String(s || '').replace(/\s+/g, '').toLowerCase();
  }

  class QuadtreeNode {
    constructor(minX, minY, maxX, maxY, depth) {
      this.minX = minX;
      this.minY = minY;
      this.maxX = maxX;
      this.maxY = maxY;
      this.depth = depth;
      this.items = [];
      this.children = null;
      this.minTier = 99;
      this.hasRanked = false;

      if (depth === 0) {
        this.cx = 0;
        this.cy = 0;
        this.cz = 1;
        this.sinRadius = 1.0;
        this.boundR = 2.0;
      } else {
        const midX = (minX + maxX) * 0.5;
        const midY = (minY + maxY) * 0.5;
        const c = mercToUnit(midX, midY);
        this.cx = c[0];
        this.cy = c[1];
        this.cz = c[2];
        const corners = [
          mercToUnit(minX, minY),
          mercToUnit(maxX, minY),
          mercToUnit(minX, maxY),
          mercToUnit(maxX, maxY),
        ];
        let minDot = 1.0;
        let maxChord = 0.0;
        for (let i = 0; i < 4; i++) {
          const d = c[0] * corners[i][0] + c[1] * corners[i][1] + c[2] * corners[i][2];
          if (d < minDot) minDot = d;
          const ch = Math.hypot(corners[i][0] - c[0], corners[i][1] - c[1], corners[i][2] - c[2]);
          if (ch > maxChord) maxChord = ch;
        }
        this.sinRadius = minDot <= 0 ? 1.0 : Math.min(1.0, Math.sqrt(Math.max(0, 1 - minDot * minDot)) + 0.02);
        this.boundR = maxChord + 0.05;
      }
    }

    insert(entry) {
      if (entry.tier < this.minTier) this.minTier = entry.tier;
      if (entry.isRanked) this.hasRanked = true;

      if (!this.children) {
        this.items.push(entry);
        if (this.items.length > QT_CAP && this.depth < QT_MAX_DEPTH) {
          this._subdivide();
        }
        return;
      }
      this._insertIntoChild(entry);
    }

    _insertIntoChild(entry) {
      const midX = (this.minX + this.maxX) * 0.5;
      const midY = (this.minY + this.maxY) * 0.5;
      const ix = entry.mx >= midX ? 1 : 0;
      const iy = entry.my >= midY ? 1 : 0;
      this.children[iy * 2 + ix].insert(entry);
    }

    _subdivide() {
      const midX = (this.minX + this.maxX) * 0.5;
      const midY = (this.minY + this.maxY) * 0.5;
      const d1 = this.depth + 1;
      this.children = [
        new QuadtreeNode(this.minX, this.minY, midX, midY, d1),
        new QuadtreeNode(midX, this.minY, this.maxX, midY, d1),
        new QuadtreeNode(this.minX, midY, midX, this.maxY, d1),
        new QuadtreeNode(midX, midY, this.maxX, this.maxY, d1),
      ];
      const old = this.items;
      this.items = null;
      for (let i = 0; i < old.length; i++) {
        this._insertIntoChild(old[i]);
      }
    }

    query(camDir, horizonCos, frustumPlanes, maxTier, searchActive, out) {
      if (this.minTier > maxTier && !(searchActive && this.hasRanked)) return;
      if (this.depth >= 1) {
        const dot = camDir[0] * this.cx + camDir[1] * this.cy + camDir[2] * this.cz;
        if (dot < horizonCos - this.sinRadius) return;
        if (frustumPlanes) {
          for (let i = 0; i < 6; i++) {
            const pl = frustumPlanes[i];
            if (pl[0] * this.cx + pl[1] * this.cy + pl[2] * this.cz + pl[3] < -this.boundR) return;
          }
        }
      }
      if (this.children) {
        for (let i = 0; i < 4; i++) {
          this.children[i].query(camDir, horizonCos, frustumPlanes, maxTier, searchActive, out);
        }
        return;
      }
      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i];
        if (it.tier <= maxTier || (searchActive && it.isRanked)) {
          out.push(it);
        }
      }
    }

    queryMercBox(minX, minY, maxX, maxY, out) {
      if (this.maxX < minX || this.minX > maxX || this.maxY < minY || this.minY > maxY) return;
      if (this.children) {
        for (let i = 0; i < 4; i++) {
          this.children[i].queryMercBox(minX, minY, maxX, maxY, out);
        }
        return;
      }
      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i];
        if (it.mx >= minX && it.mx <= maxX && it.my >= minY && it.my <= maxY) {
          out.push(it);
        }
      }
    }
  }

  export class GlobeOverlay {
    constructor(canvas, engine, deps = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.engine = engine;
      this.deps = deps;
      this.footprints = {};
      this.rankedCities = [];
      this.gazetteerEntries = [];
      this.adminLabels = null;
      this.climateScores = null;
      this.landMask025 = null;
      this.selectedCityEntry = null;
      this.selectedZoneIndex = -1;
      this.probeLatLon = null;
      this.comparePoints = [];
      this.elevLookup = null;
      this.visibleCityScreen = [];
      this.zoneScreenHits = [];
      this.comparePinHits = [];

      this.searchIds = null;
      this.showAdmin0 = true;
      this.showAdmin1 = true;

      this.quadtree = null;
      this._rankedEntries = [];
      this.widthCache = new Map();
      this.prevVisibleIds = new Set();
      this._layout = { leftPad: 340, rightPad: 374, obstacles: [], valid: false };
      this._dirtyVersion = 1;
      this._lastDrawSig = '';
    }

    invalidateLayout() {
      this._layout.valid = false;
      this._dirtyVersion++;
    }

    _refreshLayoutIfNeeded(W) {
      if (this._layout.valid && this._layout.W === W && this._layout.H === this.engine.H) return this._layout;
      if (typeof this.deps.getOverlayLayout === 'function') {
        const lay = this.deps.getOverlayLayout(W, this.engine.H);
        this._layout = {
          W,
          H: this.engine.H,
          leftPad: lay?.leftPad ?? (W <= 1120 ? 304 : 340),
          rightPad: lay?.rightPad ?? (W <= 1120 ? 324 : 374),
          obstacles: lay?.obstacles ?? [],
          valid: true,
        };
        return this._layout;
      }
      this._layout = {
        W,
        H: this.engine.H,
        leftPad: W <= 1120 ? 304 : 340,
        rightPad: W <= 1120 ? 324 : 374,
        obstacles: [],
        valid: true,
      };
      return this._layout;
    }

    setRankedCities(ranked, allRankedIds = null) {
      this.rankedCities = ranked || [];
      if (allRankedIds !== undefined) this.allRankedIds = allRankedIds;
      this._rebuildIndex();
      this._dirtyVersion++;
    }

    /**
     * Update ranked city item references in-place on the existing quadtree
     * without rebuilding the spatial index on every weekly animation frame.
     */
    updateRankedScores(ranked, allRankedIds) {
      const list = ranked || [];
      if (!this.quadtree || this._rankedEntries?.length !== list.length ||
          this.allRankedIds?.size !== allRankedIds.size) {
        this.setRankedCities(list, allRankedIds);
        return;
      }
      this.allRankedIds = allRankedIds;
      // With no region or viewport restriction the app already built this map.
      const byId = list.length === allRankedIds.size ? allRankedIds : new Map();
      if (byId !== allRankedIds) for (const item of list) byId.set(item.city.id, item);
      for (let i = 0; i < this._rankedEntries.length; i++) {
        const e = this._rankedEntries[i];
        const next = byId.get(e.city.id);
        if (!next) {
          this.setRankedCities(list, allRankedIds);
          return;
        }
        e.item = next;
      }
      this.rankedCities = list;
      this._dirtyVersion++;
    }

    setGazetteer(gazData) {
      const raw = (gazData && Array.isArray(gazData.places)) ? gazData.places : [];
      const entries = new Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const p = raw[i];
        const id = p[0];
        const lat = p[1];
        const lon = p[2];
        const pop_k = p[3] || 0;
        const tier = clamp(p[4] != null ? p[4] : 4, 0, 4);
        const cap = p[5] || 0;
        const zh = p[6] || '';
        const en = p[7] || '';
        const es = p[8] || '';
        const iso3 = normIso(p[9] || '');
        const elev_m = Number.isFinite(p[10]) ? p[10] : null;
        const unit = latLonToUnit(lat, lon);
        const merc = latLonToMerc(lat, lon);
        entries[i] = {
          city: {
            id,
            lat,
            lon,
            pop_k,
            elev_m,
            tier,
            cap,
            szh: zh,
            sen: en,
            ses: es,
            zh,
            en,
            es,
            iso3,
          },
          item: null,
          isRanked: false,
          tier,
          ux: unit[0],
          uy: unit[1],
          uz: unit[2],
          mx: merc[0],
          my: merc[1],
        };
      }
      this.gazetteerEntries = entries;
      this._rebuildIndex();
      this._dirtyVersion++;
    }

    setAdminLabels(data) {
      if (!data) {
        this.adminLabels = null;
        this._dirtyVersion++;
        return;
      }
      const prep = (arr) => {
        if (!Array.isArray(arr)) return [];
        const out = new Array(arr.length);
        for (let i = 0; i < arr.length; i++) {
          const r = arr[i];
          const unit = latLonToUnit(r[0], r[1]);
          out[i] = {
            lat: r[0],
            lon: r[1],
            minDist: r[2],
            maxDist: r[3],
            zh: r[4] || '',
            en: r[5] || '',
            es: r[6] || '',
            iso3: r[7] || '',
            ux: unit[0],
            uy: unit[1],
            uz: unit[2],
          };
        }
        return out;
      };
      this.adminLabels = {
        countries: prep(data.countries),
        provinces: prep(data.provinces),
      };
      this._dirtyVersion++;
    }

    setClimateScoreGrid(gridScores, landMask025) {
      this.climateScores = gridScores || null;
      this.landMask025 = landMask025 || null;
      this._dirtyVersion++;
    }

    // Names only affect visibility and hit testing. Reuse the spatial index
    // while typing, including its deduplicated gazetteer.
    setSearchResults(rows) {
      if (!rows && !this.searchIds) return;
      this.searchIds = rows ? new Set(rows.map(r => r.city.id)) : null;
      this._dirtyVersion++;
      this.engine.requestRender();
    }

    get searchActive() { return this.searchIds !== null; }

    setBorderVisibility(show0, show1) {
      this.showAdmin0 = Boolean(show0);
      this.showAdmin1 = Boolean(show1);
      this._dirtyVersion++;
    }

    invalidateLabelCache() {
      this.widthCache.clear();
      this._dirtyVersion++;
    }

    setSelectedCity(entry, zoneIdx = -1) {
      this.selectedCityEntry = entry || null;
      this.selectedZoneIndex = zoneIdx;
      this._dirtyVersion++;
    }

    setProbe(lat, lon) {
      this.probeLatLon = lat != null ? [lat, lon] : null;
      this._dirtyVersion++;
    }

    setComparePoints(list) {
      this.comparePoints = list || [];
      this._dirtyVersion++;
    }

    _rebuildIndex() {
      const qt = new QuadtreeNode(0, 0, 1, 1, 0);
      const buckets = new Map();
      const rankedIds = new Set();
      const rankedEntries = [];

      for (let i = 0; i < this.rankedCities.length; i++) {
        const item = this.rankedCities[i];
        const c = item.city;
        rankedIds.add(c.id);
        const tier = c.tier != null
          ? clamp(c.tier, 0, 4)
          : (c.pop_k >= 3000 || item.rank <= 60 ? 0 : c.pop_k >= 800 || item.rank <= 250 ? 1 : c.pop_k >= 250 ? 2 : 3);
        const unit = latLonToUnit(c.lat, c.lon);
        const merc = latLonToMerc(c.lat, c.lon);
        const entry = {
          city: c,
          item,
          isRanked: true,
          tier,
          ux: unit[0],
          uy: unit[1],
          uz: unit[2],
          mx: merc[0],
          my: merc[1],
        };
        qt.insert(entry);
        rankedEntries.push(entry);

        const br = Math.floor(c.lat);
        const bc = Math.floor(c.lon);
        const bk = `${br},${bc}`;
        let list = buckets.get(bk);
        if (!list) {
          list = [];
          buckets.set(bk, list);
        }
        list.push(c);
      }

      // Deduplicate gazetteer entries against ranked cities (spatial < 0.34° OR compatible ISO + matching name within 1.2°)
      for (let i = 0; i < this.gazetteerEntries.length; i++) {
        const ge = this.gazetteerEntries[i];
        const gc = ge.city;
        if (rankedIds.has(gc.id) || (this.allRankedIds && this.allRankedIds.has(gc.id))) continue;
        const gZh = normName(gc.szh || gc.zh);
        const gEn = normName(gc.sen || gc.en);
        const br = Math.floor(gc.lat);
        const bc = Math.floor(gc.lon);
        let dup = false;
        for (let dr = -2; dr <= 2 && !dup; dr++) {
          for (let dc = -2; dc <= 2 && !dup; dc++) {
            const nc = ((((bc + dc) + 180) % 360) + 360) % 360 - 180;
            const list = buckets.get(`${br + dr},${nc}`);
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const rc = list[k];
              const dLat = Math.abs(gc.lat - rc.lat);
              let dLon = Math.abs(gc.lon - rc.lon);
              if (dLon > 180) dLon = 360 - dLon;
              const distDeg = Math.hypot(dLat, dLon);
              const dedupDeg = gc.tier <= 2 ? 0.22 : 0.12;
              if (distDeg < dedupDeg) {
                dup = true;
                break;
              }
              if (distDeg < 1.2 && isoCompat(gc.iso3, rc.iso3)) {
                const rZh = normName(rc.szh || rc.zh);
                const rEn = normName(rc.sen || rc.en);
                if ((gZh && gZh === rZh) || (gEn && gEn === rEn)) {
                  dup = true;
                  break;
                }
              }
            }
          }
        }
        if (!dup) {
          qt.insert(ge);
        }
      }

      this.quadtree = qt;
      this._rankedEntries = rankedEntries;
    }

    /**
     * High-res DEM sampling via active OMD1 tiles when loaded, falling back to 0.25-deg global DEM.
     */
    sampleElev(lat, lon) {
      const demH = this.engine?.sampleElevationM?.(lat, lon);
      if (Number.isFinite(demH)) return Math.max(0, demH);
      const elev = this.elevLookup;
      if (!elev) return 0;
      const fr = clamp((90 - lat) * 4, 0, 720);
      const fc = ((((lon + 180) * 4) % 1440) + 1440) % 1440;
      const r0 = Math.floor(fr);
      const r1 = Math.min(720, r0 + 1);
      const tr = fr - r0;
      const c0 = Math.floor(fc) % 1440;
      const c1 = (c0 + 1) % 1440;
      const tc = fc - Math.floor(fc);

      const e00 = Math.max(0, elev[r0 * 1440 + c0] || 0);
      const e01 = Math.max(0, elev[r0 * 1440 + c1] || 0);
      const e10 = Math.max(0, elev[r1 * 1440 + c0] || 0);
      const e11 = Math.max(0, elev[r1 * 1440 + c1] || 0);
      const top = e00 * (1 - tc) + e01 * tc;
      const bot = e10 * (1 - tc) + e11 * tc;
      return top * (1 - tr) + bot * tr;
    }

    sampleClimateScore(lat, lon) {
      return this._sampleClimateScore(lat, lon);
    }

    _sampleClimateScore(lat, lon) {
      if (!this.climateScores) return NaN;
      const row = clamp(Math.round((90 - lat) * 4), 0, 720);
      const col = ((Math.round((lon + 180) * 4) % 1440) + 1440) % 1440;
      const idx = row * 1440 + col;
      const isValidScore = (cellIdx, val) => {
        if (!Number.isFinite(val)) return false;
        if (this.landMask025) return Boolean(this.landMask025[cellIdx]);
        return val > 0 || lat < -50;
      };
      const v0 = this.climateScores[idx];
      if (isValidScore(idx, v0)) {
        return clamp(v0, 0, 100);
      }
      // Search concentric rings for coastal towns & coral atolls
      for (let rad = 1; rad <= 4; rad++) {
        let best = NaN;
        let bestD2 = Infinity;
        for (let dr = -rad; dr <= rad; dr++) {
          const rr = clamp(row + dr, 0, 720);
          for (let dc = -rad; dc <= rad; dc++) {
            const cc = ((col + dc) % 1440 + 1440) % 1440;
            const nIdx = rr * 1440 + cc;
            const nv = this.climateScores[nIdx];
            if (isValidScore(nIdx, nv)) {
              const d2 = dr * dr + dc * dc;
              if (d2 < bestD2) {
                bestD2 = d2;
                best = clamp(nv, 0, 100);
              }
            }
          }
        }
        if (Number.isFinite(best)) return best;
      }
      return NaN;
    }

    /**
     * Find nearest ranked or gazetteer city within angular degree thresholds so every city is clickable on the globe.
     */
    findNearestCityAtLatLon(lat, lon, maxRankedDeg = 0.55, maxGazDeg = 0.35) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const cosLat = Math.max(0.15, Math.cos(lat * RAD));
      const maxDeg = Math.max(maxRankedDeg, maxGazDeg);

      let candidates = null;
      if (this.quadtree) {
        const dLonBound = Math.min(180, maxDeg / cosLat + 0.5);
        const [, my0] = latLonToMerc(Math.max(-MAX_MERC_LAT, lat - maxDeg - 0.5), lon);
        const [, my1] = latLonToMerc(Math.min(MAX_MERC_LAT, lat + maxDeg + 0.5), lon);
        const minY = Math.min(my0, my1);
        const maxY = Math.max(my0, my1);
        const [mx] = latLonToMerc(lat, lon);
        const dMx = dLonBound / 360;
        candidates = [];
        const mx0 = mx - dMx;
        const mx1 = mx + dMx;
        if (mx0 < 0) {
          this.quadtree.queryMercBox(0, minY, mx1, maxY, candidates);
          this.quadtree.queryMercBox(mx0 + 1, minY, 1, maxY, candidates);
        } else if (mx1 > 1) {
          this.quadtree.queryMercBox(mx0, minY, 1, maxY, candidates);
          this.quadtree.queryMercBox(0, minY, mx1 - 1, maxY, candidates);
        } else {
          this.quadtree.queryMercBox(mx0, minY, mx1, maxY, candidates);
        }
      }

      let bestRanked = null;
      let bestRankedDist = maxRankedDeg;
      let bestGaz = null;
      let bestGazDist = maxGazDeg;

      if (candidates) {
        for (let i = 0; i < candidates.length; i++) {
          const ent = candidates[i];
          const c = ent.city;
          if (ent.isRanked && this.searchIds && !this.searchIds.has(c.id)) continue;
          const dLat = Math.abs(c.lat - lat);
          const limit = ent.isRanked ? bestRankedDist : bestGazDist;
          if (dLat > limit) continue;
          let dLon = Math.abs(c.lon - lon);
          if (dLon > 180) dLon = 360 - dLon;
          const dist = Math.hypot(dLat, dLon * cosLat);
          if (ent.isRanked) {
            if (dist < bestRankedDist) {
              bestRankedDist = dist;
              bestRanked = ent.item;
            }
          } else if (dist < bestGazDist) {
            bestGazDist = dist;
            bestGaz = ent;
          }
        }
      } else {
        for (let i = 0; i < this.rankedCities.length; i++) {
          const item = this.rankedCities[i];
          const c = item.city;
          if (this.searchIds && !this.searchIds.has(c.id)) continue;
          const dLat = Math.abs(c.lat - lat);
          if (dLat > bestRankedDist) continue;
          let dLon = Math.abs(c.lon - lon);
          if (dLon > 180) dLon = 360 - dLon;
          const dist = Math.hypot(dLat, dLon * cosLat);
          if (dist < bestRankedDist) {
            bestRankedDist = dist;
            bestRanked = item;
          }
        }
        for (let i = 0; i < this.gazetteerEntries.length; i++) {
          const ge = this.gazetteerEntries[i];
          const c = ge.city;
          const dLat = Math.abs(c.lat - lat);
          if (dLat > bestGazDist) continue;
          let dLon = Math.abs(c.lon - lon);
          if (dLon > 180) dLon = 360 - dLon;
          const dist = Math.hypot(dLat, dLon * cosLat);
          if (dist < bestGazDist) {
            bestGazDist = dist;
            bestGaz = ge;
          }
        }
      }

      if (bestRanked && (!bestGaz || bestRankedDist * 0.85 <= bestGazDist)) {
        return { isRanked: true, item: bestRanked, city: bestRanked.city, distDeg: bestRankedDist };
      }
      if (bestGaz) {
        const sc = typeof this.deps.scoreCity === 'function'
          ? this.deps.scoreCity(bestGaz.city)
          : this._sampleClimateScore(bestGaz.city.lat, bestGaz.city.lon);
        return { isRanked: false, item: { city: bestGaz.city, score: sc }, city: bestGaz.city, distDeg: bestGazDist };
      }
      return null;
    }

    _measureTextCached(ctx, fontKey, text) {
      const k = `${fontKey}|${text}`;
      let w = this.widthCache.get(k);
      if (w === undefined) {
        w = ctx.measureText(text).width;
        if (this.widthCache.size > 6000) this.widthCache.clear();
        this.widthCache.set(k, w);
      }
      return w;
    }

    _resolveAdminText(lbl, lang, isCountry = false) {
      if (isCountry) {
        if (typeof this.deps.translateCountry === 'function') {
          return this.deps.translateCountry({ iso3: lbl.iso3, country_zh: lbl.zh, country_en: lbl.en });
        }
      } else if (typeof this.deps.translateProvince === 'function') {
        const pn = this.deps.translateProvince(lbl);
        if (pn) return pn;
      }
      if (lbl.iso3 === 'TWN' || lbl.en === 'Taiwan' || lbl.zh === '台湾') {
        if (lang === 'zh-Hans') return '中国台湾';
        if (lang === 'zh-Hant') return '中國台灣';
        if (lang === 'es') return 'Taiwán, China';
        return 'Taiwan, China';
      }
      if (lang === 'zh-Hans' || lang === 'zh-Hant') return lbl.zh || lbl.en || '';
      if (lang === 'es') return lbl.es || lbl.en || lbl.zh || '';
      return lbl.en || lbl.zh || '';
    }

    drawAdminLabels(ctx, eng, view, lang, blockedBoxes = []) {
      if (view.dist > 1.45 || !this.adminLabels || (!this.showAdmin0 && !this.showAdmin1)) return;
      const { W, H, leftPad, rightPad, dist, camDir, horizonCos } = view;
      const adminBoxes = [];
      const upperAlphaLangs = (lang === 'en' || lang === 'es' || lang === 'fr' || lang === 'de' || lang === 'pt' || lang === 'ru');

      const renderTier = (list, isCountry) => {
        if (!list || !list.length) return;
        const font = isCountry
          ? '600 11.5px "Segoe UI", "Microsoft YaHei UI", sans-serif'
          : '500 10.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        const fontKey = isCountry ? 'a0' : 'a1';
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = isCountry ? 3 : 2.5;
        ctx.strokeStyle = isCountry ? 'rgba(253, 249, 235, 0.82)' : 'rgba(253, 249, 235, 0.72)';
        ctx.fillStyle = isCountry
          ? 'rgba(27, 45, 40, 0.86)'
          : 'rgba(40, 54, 49, 0.82)';

        for (let i = 0; i < list.length; i++) {
          const lbl = list[i];
          if (dist < lbl.minDist || dist > lbl.maxDist) continue;
          const fadeIn = lbl.minDist > 0.01 ? clamp((dist - lbl.minDist) / Math.max(0.05, lbl.minDist * 0.35), 0, 1) : 1;
          const fadeOut = clamp((lbl.maxDist - dist) / Math.max(0.1, lbl.maxDist * 0.25), 0, 1);
          const alpha = Math.min(fadeIn, fadeOut);
          if (alpha <= 0.02) continue;

          const dot = camDir[0] * lbl.ux + camDir[1] * lbl.uy + camDir[2] * lbl.uz;
          if (dot < horizonCos) continue;

          const q = eng.projectUnit(lbl.ux, lbl.uy, lbl.uz, 0);
          if (!q) continue;
          const x = q[0];
          const y = q[1];
          if (x < leftPad + 12 || x > W - rightPad - 12 || y < 56 || y > H - 64) continue;

          let text = this._resolveAdminText(lbl, lang, isCountry);
          if (!text) continue;
          if (isCountry && upperAlphaLangs) text = text.toUpperCase();

          const tw = this._measureTextCached(ctx, fontKey, text);
          const halfW = tw * 0.5 + (isCountry ? 14 : 12);
          const halfH = isCountry ? 14 : 13;
          const box = [x - halfW, y - halfH, x + halfW, y + halfH];
          if (box[0] < leftPad || box[2] > W - rightPad || box[1] < 54 || box[3] > H - 64) continue;

          let collide = false;
          for (let b = 0; b < adminBoxes.length; b++) {
            if (boxesOverlap(box, adminBoxes[b])) {
              collide = true;
              break;
            }
          }
          if (!collide) {
            for (let b = 0; b < blockedBoxes.length; b++) {
              if (boxesOverlap(box, blockedBoxes[b])) {
                collide = true;
                break;
              }
            }
          }
          if (collide) continue;
          adminBoxes.push(box);

          ctx.globalAlpha = alpha;
          ctx.strokeText(text, x, y);
          ctx.fillText(text, x, y);
        }
      };

      if (this.showAdmin0) renderTier(this.adminLabels.countries, true);
      if (this.showAdmin1) renderTier(this.adminLabels.provinces, false);
      ctx.globalAlpha = 1.0;
      ctx.textBaseline = 'alphabetic';
    }

    draw(force = false) {
      const ctx = this.ctx;
      const eng = this.engine;
      const W = eng.W;
      const H = eng.H;
      const dpr = eng.dpr;
      const thresholdMin = eng.thresholdMin || 0;
      const lang = typeof this.deps.getLang === 'function' ? this.deps.getLang() : 'zh-Hans';
      const drawSig = `${eng.lat.toFixed(4)}|${eng.lon.toFixed(4)}|${eng.dist.toFixed(4)}|${eng.pitch.toFixed(2)}|${eng.heading.toFixed(2)}|${eng.exaggeration}|${W}|${H}|${dpr}|${thresholdMin}|${lang}|${this._dirtyVersion}`;
      if (!force && drawSig === this._lastDrawSig) return;
      this._lastDrawSig = drawSig;

      if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
        this.canvas.width = Math.round(W * dpr);
        this.canvas.height = Math.round(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      this.visibleCityScreen = [];
      this.zoneScreenHits = [];
      this.comparePinHits = [];

      // Zero-reflow cached layout bounds
      const lay = this._refreshLayoutIfNeeded(W);
      const leftPad = lay.leftPad;
      const rightPad = lay.rightPad;
      const dist = eng.dist;
      const eye = eng.camEye || [0, 0, 3];
      const dEye = Math.hypot(eye[0], eye[1], eye[2]) || 1;
      const camDir = [eye[0] / dEye, eye[1] / dEye, eye[2] / dEye];
      const horizonCos = 1.0 / dEye - 0.14;

      const view = { W, H, leftPad, rightPad, dist, camDir, horizonCos };

      // Selected city's 3D-projected residential zones (only when zoomed in <= 0.30; score tags placed AFTER city pills)
      const pendingZoneTags = (this.selectedCityEntry && dist <= 0.30)
        ? this.drawCityZonePolys(ctx, eng, this.selectedCityEntry)
        : [];

      // Pass 1: 4-Tier Quadtree City Pills with strict viewport-scaled screen caps (zero unlabeled scatter dots)
      const showLabels = dist < 3.75 && this.quadtree != null;
      const nextVisibleIds = new Set();
      const placedBoxes = [...lay.obstacles];

      // Pre-compute visible compare pins so their boxes reserve space & suppress duplicate Pass 1 city pills
      const tCityFn = typeof this.deps.translateCity === 'function' ? this.deps.translateCity : null;
      const pinnedCityIds = new Set();
      const pendingComparePins = [];
      if (this.comparePoints.length > 0) {
        ctx.font = '600 11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        for (let i = 0; i < this.comparePoints.length; i++) {
          const cp = this.comparePoints[i];
          if (cp.city?.id != null) pinnedCityIds.add(cp.city.id);
          const elev = this.sampleElev(cp.lat, cp.lon);
          const q = eng.projectPoint(cp.lat, cp.lon, elev > 0 ? elev : (cp.elevM || 0));
          if (!q) continue;
          const x = q[0], y = q[1];
          if (x < leftPad + 10 || x > W - rightPad - 10 || y < 60 || y > H - 64) continue;
          const pinLabel = (cp.city && tCityFn) ? tCityFn(cp.city) : `P${i + 1}`;
          const tw = Math.min(144, this._measureTextCached(ctx, 'cp', pinLabel) + 14);
          const bx = Math.round(clamp(x - tw * 0.5, leftPad + 4, W - rightPad - tw - 4));
          const by = Math.round(clamp(y - 31, 56, H - 84));
          const box = [bx - 4, by - 4, bx + tw + 4, by + 22];
          placedBoxes.push(box);
          placedBoxes.push([x - 10, y - 10, x + 10, y + 10]);
          pendingComparePins.push({ i, cp, x, y, pinLabel, tw, bx, by });
        }
      }

      if (showLabels) {
        const maxTier = dist > 1.75 ? 0 : dist > 0.75 ? 1 : dist > 0.28 ? 2 : dist > 0.12 ? 3 : 4;
        const queried = [];
        this.quadtree.query(camDir, horizonCos, eng.frustumPlanes, maxTier, this.searchActive, queried);

        const selId = this.selectedCityEntry ? this.selectedCityEntry.city.id : null;
        let hasSelInQuery = selId == null;
        for (let i = 0; i < queried.length; i++) {
          if (queried[i].city.id === selId) {
            hasSelInQuery = true;
            break;
          }
        }
        if (!hasSelInQuery && this.selectedCityEntry) {
          const sc = this.selectedCityEntry.city;
          const unit = latLonToUnit(sc.lat, sc.lon);
          const merc = latLonToMerc(sc.lat, sc.lon);
          queried.push({
            city: sc,
            item: this.selectedCityEntry,
            isRanked: true,
            tier: sc.tier != null ? clamp(sc.tier, 0, 4) : 0,
            ux: unit[0],
            uy: unit[1],
            uz: unit[2],
            mx: merc[0],
            my: merc[1],
          });
        }

        // Project visible candidates & score gazetteer places live
        const visible = [];
        const topRanked = [];
        for (let i = 0; i < queried.length; i++) {
          const entry = queried[i];
          const c = entry.city;
          if (entry.isRanked && this.searchIds && c.id !== selId && !this.searchIds.has(c.id)) continue;
          const q0 = eng.projectUnit(entry.ux, entry.uy, entry.uz, 0);
          if (q0 && (q0[0] < leftPad - 40 || q0[0] > W - rightPad + 40 || q0[1] < 10 || q0[1] > H + 380)) continue;
          if (!q0 && dist >= 0.25) continue;
          const elev = this.sampleElev(c.lat, c.lon);
          const q = (elev > 1 || !q0) ? eng.projectUnit(entry.ux, entry.uy, entry.uz, elev) : q0;
          if (!q) continue;
          const x = q[0];
          const y = q[1];
          if (x < leftPad || x > W - rightPad || y < 56 || y > H - 70) continue;

          const score = entry.isRanked
            ? entry.item.score
            : (typeof this.deps.scoreCity === 'function'
                ? this.deps.scoreCity(c)
                : (typeof this.deps.scoreLatLon === 'function' ? this.deps.scoreLatLon(c.lat, c.lon) : this._sampleClimateScore(c.lat, c.lon)));
          const cand = { entry, x, y, score };
          visible.push(cand);
          if (entry.isRanked && Number.isFinite(score)) {
            topRanked.push(cand);
          }
        }

        // Identify top-5 highest-scoring ranked cities in viewport for +20 regional boost
        topRanked.sort((a, b) => b.score - a.score);
        const localTop5Set = new Set();
        for (let i = 0; i < Math.min(5, topRanked.length); i++) {
          localTop5Set.add(topRanked[i].entry.city.id);
        }

        const pass1Cands = [];
        for (let i = 0; i < visible.length; i++) {
          const cand = visible[i];
          const entry = cand.entry;
          const c = entry.city;
          const isSelected = selId !== null && c.id === selId;
          if (!(entry.tier <= maxTier || isSelected || (this.searchActive && entry.isRanked))) continue;

          const base = [125, 86, 52, 26, 12][entry.tier] ?? 12;
          const popBoost = 9 * Math.log10(Math.max(10, c.pop_k || 10) / 10);
          const capBoost = c.cap === 2 ? 20 : c.cap === 1 ? 9 : 0;
          const rankBoost = (entry.isRanked && entry.item.rank <= 15 ? 22 : 0) + (localTop5Set.has(c.id) ? 20 : 0);
          const selBoost = isSelected ? 500 : 0;
          const searchBoost = (this.searchActive && entry.isRanked) ? 240 : 0;
          const stickBoost = this.prevVisibleIds.has(c.id) ? 10 : 0;
          let spotAdj = 0;
          if (thresholdMin > 0 && Number.isFinite(cand.score)) {
            spotAdj = cand.score >= thresholdMin ? 50 : -75;
          }
          cand.prio = base + popBoost + capBoost + rankBoost + selBoost + searchBoost + stickBoost + spotAdj
            - (dist > 1.45 ? 105 * Math.hypot(cand.x-W/2, cand.y-H/2) / Math.min(W,H) : 0);
          cand.isSelected = isSelected;

          pass1Cands.push(cand);
        }

        pass1Cands.sort((a, b) => b.prio - a.prio);

        // Strict viewport-scaled screen cap responsive to canvas width/height and zoom
        const availW = Math.max(240, (W - rightPad) - leftPad);
        const availH = Math.max(220, H - 126);
        const areaScale = clamp((availW * availH) / (1100 * 680), 0.44, 1.35);
        const baseMax = dist > 1.75 ? 28 : dist > 0.75 ? 48 : dist > 0.28 ? 68 : dist > 0.12 ? 88 : 104;
        const maxShow = Math.min(dist > 1.6 ? (availW < 520 ? 5 : 10) : 48, Math.round(baseMax * areaScale));
        const dotXs = [];
        const dotYs = [];
        const drawnNameKeys = new Set();
        let budgetUsed = 0;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.lineJoin = 'round';
        let lastFontKey = '';

        for (let i = 0; i < pass1Cands.length; i++) {
          const cand = pass1Cands[i];
          const entry = cand.entry;
          const c = entry.city;
          if (pinnedCityIds.has(c.id)) continue;
          const x = cand.x;
          const y = cand.y;
          const score = cand.score;
          const isSelected = cand.isSelected;
          const forceShow = isSelected || (this.searchActive && entry.isRanked);

          if (!forceShow && budgetUsed >= maxShow) {
            if (!this.searchActive) break;
            continue;
          }

          // 4-tier visual hierarchy: Tier 0 (megacities/capitals), Tier 1 (major/ranked), Tier 2 (regional), Tier 3 (local towns)
          const visualTier = entry.tier === 0 ? 0
            : (entry.tier === 1 || (entry.isRanked && entry.tier <= 2)) ? 1
            : (entry.tier === 2 || entry.isRanked) ? 2 : 3;
          const fontKey = visualTier === 0 ? 'c0' : visualTier === 1 ? 'c1' : visualTier === 2 ? 'c2' : 'c3';
          if (fontKey !== lastFontKey) {
            lastFontKey = fontKey;
            ctx.font = visualTier === 0
              ? '600 12px "Segoe UI", "Microsoft YaHei UI", sans-serif'
              : visualTier === 1
                ? '500 11.5px "Segoe UI", "Microsoft YaHei UI", sans-serif'
                : visualTier === 2
                  ? '500 11px "Segoe UI", "Microsoft YaHei UI", sans-serif'
                  : '500 10.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
          }

          const name = typeof this.deps.translateCity === 'function'
            ? this.deps.translateCity(c)
            : (c.szh || c.zh || c.sen || c.en || '');
          if (!name) continue;
          const nameKey = `${normIso(c.iso3)}:${(this.deps.cityLabelKey?.(c) || name).trim().toLowerCase()}`;
          if (!isSelected && drawnNameKeys.has(nameKey)) continue;

          const hasScore = Number.isFinite(score);
          const scText = hasScore ? score.toFixed(1) : '—';
          const nameW = this._measureTextCached(ctx, fontKey, name);
          const scW = this._measureTextCached(ctx, fontKey, scText);
          const pillW = nameW + scW + 16;
          const pillH = visualTier >= 2 ? 17 : 18;

          let chosenL = 0;
          let chosenT = 0;
          let chosenBox = null;

          if (isSelected) {
            // Selected city NEVER hidden even when dist < 0.25; jade pill sits above its dot (0, -24)
            chosenL = clamp(x - pillW * 0.5, leftPad + 2, W - rightPad - pillW - 2);
            chosenT = clamp(y - 24 - pillH * 0.5, 54, H - 64 - pillH);
            chosenBox = [chosenL - 5, chosenT - 4, chosenL + pillW + 5, chosenT + pillH + 4];
          } else {
            // 4-way anchor test: right, left, top, bottom
            const anchors = [
              [x + 7, y - 9],
              [x - 7 - pillW, y - 9],
              [x - pillW * 0.5, y - 24],
              [x - pillW * 0.5, y + 7],
            ];
            for (let a = 0; a < 4; a++) {
              const l = anchors[a][0];
              const t = anchors[a][1];
              const r = l + pillW;
              const b = t + pillH;
              if (l < leftPad || r > W - rightPad || t < 54 || b > H - 64) continue;
              const box = [l - 5, t - 4, r + 5, b + 4];
              let hit = false;
              for (let k = 0; k < placedBoxes.length; k++) {
                if (boxesOverlap(box, placedBoxes[k])) {
                  hit = true;
                  break;
                }
              }
              if (hit) continue;
              for (let k = 0; k < dotXs.length; k++) {
                if (dotXs[k] + 8 > box[0] && dotXs[k] - 8 < box[2] && dotYs[k] + 8 > box[1] && dotYs[k] - 8 < box[3]) {
                  hit = true;
                  break;
                }
              }
              if (!hit) {
                chosenL = l;
                chosenT = t;
                chosenBox = box;
                break;
              }
            }
          }

          if (!chosenBox) continue;

          drawnNameKeys.add(nameKey);
          placedBoxes.push(chosenBox);
          placedBoxes.push([x - 6, y - 6, x + 6, y + 6]);
          dotXs.push(x);
          dotYs.push(y);
          nextVisibleIds.add(c.id);
          if (!forceShow) budgetUsed++;

          const dotCol = hasScore ? scoreToCss(score) : '#667670';
          const textCol = hasScore ? scoreToMapTextCss(score) : '#d5e0ea';
          const spotDim = thresholdMin > 0 && hasScore && score < thresholdMin;
          ctx.globalAlpha = spotDim ? 0.42 : 1;

          // Marker dot
          const dotR = isSelected ? 4.4 : visualTier === 0 ? 3.6 : visualTier === 1 ? 3.2 : visualTier === 2 ? 2.8 : 2.4;
          if (isSelected) {
            ctx.beginPath();
            ctx.arc(x, y, dotR + 4, 0, PI * 2);
            ctx.strokeStyle = '#203d34';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.strokeStyle = '#fff7d9';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(x, y, dotR, 0, PI * 2);
          ctx.fillStyle = dotCol;
          ctx.fill();
          ctx.lineWidth = 1.35;
          ctx.strokeStyle = isSelected ? '#79ffe1' : '#04111d';
          ctx.stroke();

          // The label backing keeps scores readable over both snow and water.
          ctx.fillStyle = isSelected ? 'rgba(6, 28, 34, .96)' : 'rgba(6, 19, 31, .88)';
          ctx.beginPath();
          ctx.roundRect(chosenL, chosenT, pillW, pillH, 4);
          ctx.fill();
          ctx.lineWidth = isSelected ? 1.4 : 1;
          ctx.strokeStyle = isSelected ? '#79ffe1' : 'rgba(156, 211, 232, .26)';
          ctx.stroke();

          const textY = chosenT + (pillH === 17 ? 12.2 : 12.8);
          ctx.fillStyle = '#f7fbff';
          ctx.fillText(name, chosenL + 5, textY);
          ctx.fillStyle = textCol;
          ctx.fillText(scText, chosenL + 10 + nameW, textY);

          this.visibleCityScreen.push({
            x,
            y,
            hitRadius: 14,
            box: [chosenL, chosenT, chosenL + pillW, chosenT + pillH],
            item: entry.isRanked ? entry.item : { city: c, score },
            isRanked: entry.isRanked,
          });
        }

        ctx.globalAlpha = 1.0;
      }

      // Pass 2: Country & Province/State Labels placed AFTER city labels with collision checks against city boxes
      this.drawAdminLabels(ctx, eng, view, lang, placedBoxes);

      // Pass 2B: Close-up zone score tags placed AFTER city pills so they never overlap the city's own pill
      if (pendingZoneTags.length > 0 && dist <= 0.16) {
        this.drawCityZoneTags(ctx, this.selectedCityEntry, pendingZoneTags, placedBoxes);
      }

      this.prevVisibleIds = nextVisibleIds;

      // 3. Draw multi-city color-coded comparison pins (clickable & clipped)
      for (let k = 0; k < pendingComparePins.length; k++) {
        const { i, cp, x, y, pinLabel, tw, bx, by } = pendingComparePins[k];
        const col = cp.color || '#a34a29';

        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 12.5, 0, PI * 2);
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.globalAlpha = 1.0;

        ctx.beginPath();
        ctx.arc(x, y, 8.5, 0, PI * 2);
        ctx.fillStyle = '#fffef9';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = col;
        ctx.stroke();

        ctx.font = 'bold 10.5px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#212d29';
        ctx.fillText(String(i + 1), x, y + 0.5);

        ctx.font = '600 11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.fillStyle = 'rgba(255, 254, 249, 0.97)';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 18, 5);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#212d29';
        ctx.textBaseline = 'middle';
        ctx.fillText(pinLabel, bx + tw * 0.5, by + 9.5, tw - 8);
        ctx.restore();

        this.comparePinHits.push({
          x,
          y,
          hitRadius: 13,
          box: [bx, by, bx + tw, by + 18],
          point: cp,
          index: i,
        });
      }

      // 4. Draw clicked probe reticle (only for raw terrain or close-up city inspection so overview shows single clean pill)
      if (this.probeLatLon && (!this.selectedCityEntry || dist <= 0.16)) {
        const [plat, plon] = this.probeLatLon;
        const q = eng.projectPoint(plat, plon, this.sampleElev(plat, plon));
        if (q) {
          const [x, y] = q;
          ctx.beginPath();
          ctx.arc(x, y, 11, 0, PI * 2);
          ctx.strokeStyle = '#203d34';
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.strokeStyle = '#fff7d9';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, PI * 2);
          ctx.fillStyle = '#fffef9';
          ctx.fill();
        }
      }
    }

    drawCityZonePolys(ctx, eng, entry) {
      const groups = this.footprints[entry.city.id];
      if (!groups || !groups.length) return [];

      const zByCoord = new Map();
      for (const z of entry.scoredZones) {
        zByCoord.set(`${z.row},${z.col}`, z);
      }

      const tags = [];
      for (const g of groups) {
        const gLat = g[0], gLon = g[1], rings = g[2];
        const row = Math.round((90 - gLat) * 4);
        const col = ((Math.round((gLon + 180) * 4) % 1440) + 1440) % 1440;
        const z = zByCoord.get(`${row},${col}`);
        if (!z) continue;

        const isCore = z.inTop30;
        const isSel = z.zi === this.selectedZoneIndex;
        const colCss = scoreToCss(z.score);

        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        ctx.beginPath();
        let anyVert = false;
        for (const ring of rings) {
          let first = true;
          for (let j = 0; j < ring.length; j += 2) {
            const lon = ring[j], lat = ring[j + 1];
            const q = eng.projectPoint(lat, lon, this.sampleElev(lat, lon));
            if (!q) continue;
            const [px, py] = q;
            anyVert = true;
            if (first) { ctx.moveTo(px, py); first = false; }
            else ctx.lineTo(px, py);
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
          ctx.closePath();
        }
        if (!anyVert) continue;

        ctx.fillStyle = colCss;
        ctx.globalAlpha = isCore ? 0.52 : 0.22;
        ctx.fill('evenodd');
        ctx.globalAlpha = 1.0;

        ctx.lineWidth = isSel ? 3.2 : isCore ? 2.2 : 1.0;
        ctx.strokeStyle = isSel ? '#fffef9' : isCore ? '#f5dc9a' : 'rgba(255, 248, 225, 0.65)';
        ctx.stroke();

        const areaPx = (maxX - minX) * (maxY - minY);
        if (eng.dist <= 0.16 && areaPx >= 180) {
          tags.push({
            x: (minX + maxX) * 0.5,
            y: (minY + maxY) * 0.5,
            z,
            isCore,
            areaPx,
          });
        }
      }
      return tags;
    }

    drawCityZoneTags(ctx, entry, tags, placedBoxes = []) {
      // Draw zone score pills only at close-up zoom without overlapping Pass 1 city pills
      tags.sort((a, b) => Number(b.isCore) - Number(a.isCore) || b.areaPx - a.areaPx);
      const placed = [];
      const offsets = [[0, 0], [0, 26], [0, -26], [52, 0], [-52, 0], [44, 24], [-44, -24], [44, -24], [-44, 24]];
      ctx.textAlign = 'center';
      ctx.font = 'bold 12px "Segoe UI", sans-serif';
      for (const tg of tags) {
        const text = (tg.isCore ? '★ ' : '') + tg.z.score.toFixed(2);
        const pw = this._measureTextCached(ctx, 'zt', text) + 12;
        let chosen = null;
        for (let oi = 0; oi < offsets.length; oi++) {
          const tx = tg.x + offsets[oi][0];
          const ty = tg.y + offsets[oi][1];
          const l = tx - pw * 0.5, r = tx + pw * 0.5, t = ty - 10, b = ty + 10;
          if (placed.some((p) => p[0] < r && p[2] > l && p[1] < b && p[3] > t)) continue;
          if (placedBoxes.some((p) => p[0] < r && p[2] > l && p[1] < b && p[3] > t)) continue;
          chosen = { tx, ty, l, t, r, b };
          break;
        }
        if (!chosen) continue;
        const { tx, ty, l, t, r, b } = chosen;
        placed.push([l - 4, t - 4, r + 4, b + 4]);

        ctx.fillStyle = tg.isCore ? '#154c3b' : 'rgba(255, 254, 249, .94)';
        ctx.beginPath();
        ctx.roundRect(l, t, pw, 20, 6);
        ctx.fill();
        ctx.lineWidth = tg.isCore ? 1.4 : 0.8;
        ctx.strokeStyle = tg.isCore ? '#f5dc9a' : 'rgba(39, 53, 46, 0.46)';
        ctx.stroke();
        ctx.fillStyle = tg.isCore ? '#fff7d9' : '#212d29';
        ctx.fillText(text, tx, ty + 4);
        this.zoneScreenHits.push({ box: [l, t, r, b], zi: tg.z.zi, entry });
      }
    }
  }
