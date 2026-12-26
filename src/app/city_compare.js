import {cityMatcher,findCities,fold} from './centres.js';
import {shareLabels} from './percentages.js';
import {fetchPointSeries} from '../data/rhythm.js';
/**
 * Multi-City Climate & Comfort Comparison Controller for Global 3D Earth v2.
 * Supports up to 6 cities or probed points side-by-side across all 3 modes
 * (thermal / travel / livable), all city zoning rules, weekly playback, and 11 languages.
 */

const MAX_COMPARE = 6;
const PALETTE = ['#17674f', '#ad4c2b', '#345d91', '#84577b', '#84601d', '#3c6870'];

// WUP 2025 IDs keep the comparison groups stable across languages and homonyms.
const PRESETS = {
  china:  [8296, 6602, 11040, 9020, 11738, 9738],
  spring: [8296, 2524, 2295, 217, 5439],
  winter: [11040, 2286, 865, 1, 3224],
  summer: [9300, 8296, 3826, 334, 1668],
};

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (v) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[v]
  ));
}

function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return `rgba(23, 89, 68, ${alpha})`;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function setupHiDpiCanvas(cv, fallbackW = 480, fallbackH = 220) {
  const rect = cv.getBoundingClientRect();
  const W = Math.max(200, Math.round(rect.width || fallbackW));
  const H = Math.max(120, Math.round(rect.height || fallbackH));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(W * dpr);
  const bh = Math.round(H * dpr);
  if (cv.width !== bw || cv.height !== bh) {
    cv.width = bw;
    cv.height = bh;
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  return { ctx, W, H };
}

export class CityCompareController {
  constructor(deps) {
    this.deps = deps;
    this._monthlyPromise = null;
    this._failedMonthlyAt = {};
    this._hoverMonthIdx = -1;
    this._limitNoticeTimer = 0;
    this._limitNoticeActive = false;
    this._bound = false;
    this._lastProfiles = [];
    this._lastDropItems = [];
    this._dropActiveIdx = -1;
    this._resizeRaf = 0;
  }

  $(id) {
    return document.getElementById(id);
  }

  t(k, vars) {
    return this.deps.I18N.t(k, vars);
  }

  isOpen() {
    return Boolean(this.$('compareDialog')?.open);
  }

  keyForCity(city) {
    return city ? `city:${city.id}` : '';
  }

  keyForGazetteer(gc) {
    if (!gc) return '';
    return gc.id != null ? `gaz:${gc.id}` : `gaz:${gc.lat.toFixed(3)},${gc.lon.toFixed(3)}`;
  }

  keyForPoint(row, col) {
    return `pt:${row},${col}`;
  }

  keyForProbe(probe) {
    if (!probe) return '';
    if (probe.entry?.city) return this.keyForCity(probe.entry.city);
    if (probe.cityId != null) return `city:${probe.cityId}`;
    if (probe.gazCity) {
      const catHit = this.deps.state.byAlias.get(probe.gazCity.id);
      if (catHit) return this.keyForCity(catHit);
      return this.keyForGazetteer(probe.gazCity);
    }
    return this.keyForPoint(probe.row, probe.col);
  }

  hasKey(key) {
    return Boolean(key && this.deps.state.compareList.some((x) => x.key === key));
  }

  getColorForKey(key) {
    if (!key) return '';
    const hit = this.deps.state.compareList.find((x) => x.key === key);
    return hit ? hit.color : '';
  }

  _nextColor() {
    const used = new Set(this.deps.state.compareList.map((x) => x.color));
    for (const c of PALETTE) {
      if (!used.has(c)) return c;
    }
    return PALETTE[this.deps.state.compareList.length % PALETTE.length];
  }

  _showLimitNotice() {
    this._limitNoticeActive = true;
    clearTimeout(this._limitNoticeTimer);
    this.renderDnaCompareState();
    const input = this.$('cmpSearchInput');
    if (input && this.isOpen()) {
      input.placeholder = this.t('cmp.limitReached', { max: MAX_COMPARE });
      input.classList.add('cmp-limit-shake');
      setTimeout(() => input.classList.remove('cmp-limit-shake'), 380);
    }
    this._limitNoticeTimer = setTimeout(() => {
      this._limitNoticeActive = false;
      this.renderDnaCompareState();
      if (input) input.placeholder = this.t('cmp.searchPlaceholder');
    }, 2400);
  }

  _findCityItemSpec(cid) {
    const { state, comfort, overlay, scoreLatLonFast } = this.deps;
    const rankedHit = state.rankedById.get(cid);
    const catCity = rankedHit?.city || state.catalogById?.get(cid) || null;
    if (!catCity) return null;
    const bz = rankedHit?.bestZone;
    const row = bz ? bz.row : (catCity.zones?.[0]?.[0] ?? clamp(Math.round((90 - catCity.lat) * 4), 0, 720));
    const col = bz ? bz.col : (catCity.zones?.[0]?.[1] ?? (((Math.round((catCity.lon + 180) * 4) % 1440) + 1440) % 1440));
    const elevM = rankedHit?.diag?.elevM ?? overlay.sampleElev(catCity.lat, catCity.lon);
    const sc = rankedHit ? rankedHit.score : scoreLatLonFast(catCity.lat, catCity.lon);
    return {
      key: this.keyForCity(catCity),
      kind: 'city',
      city: catCity,
      row,
      col,
      lat: catCity.lat,
      lon: catCity.lon,
      elevM: Number.isFinite(elevM) ? elevM : 0,
      label: this.deps.I18N.cityName(catCity),
      score: Number.isFinite(sc) ? sc : 0,
    };
  }

  _addItem(spec) {
    if (!spec || !spec.key) return false;
    const list = this.deps.state.compareList;
    if (list.some((x) => x.key === spec.key)) return false;
    if (list.length >= MAX_COMPARE) {
      this._showLimitNotice();
      return false;
    }
    list.push({ ...spec, color: this._nextColor() });
    if(list.length>=2) document.dispatchEvent(new Event('earth:compare'));
    this._afterMutate();
    if (this.isOpen()) this.ensureMonthlyReady();
    return true;
  }

  addCityById(cid) {
    const spec = this._findCityItemSpec(Number(cid));
    return this._addItem(spec);
  }

  toggleCityById(cid) {
    const key = `city:${Number(cid)}`;
    if (this.hasKey(key)) {
      this.removeByKey(key);
      return false;
    }
    return this.addCityById(cid);
  }

  toggleGazetteerCity(gc) {
    if (!gc) return false;
    const catHit = gc.id != null ? this.deps.state.byAlias.get(gc.id) : null;
    if (catHit) return this.toggleCityById(catHit.id);
    const key = this.keyForGazetteer(gc);
    if (this.hasKey(key)) {
      this.removeByKey(key);
      return false;
    }
    const { nearestLandCellWithFallback, overlay, scoreCity } = this.deps;
    const cell = nearestLandCellWithFallback(gc.lat, gc.lon);
    const sc = typeof scoreCity === 'function' ? scoreCity(gc) : overlay.sampleClimateScore(gc.lat, gc.lon);
    return this._addItem({
      key,
      kind: 'gaz',
      city: gc,
      row: cell.row,
      col: cell.col,
      lat: gc.lat,
      lon: gc.lon,
      elevM: Number.isFinite(gc.elev_m) ? gc.elev_m : overlay.sampleElev(gc.lat, gc.lon),
      label: this.deps.I18N.cityName(gc),
      score: Number.isFinite(sc) ? sc : 0,
    });
  }

  toggleCurrentProbe() {
    const { state, comfort, engine3d, overlay, I18N } = this.deps;
    const probe = state.probe;
    if (!probe) return false;
    const key = this.keyForProbe(probe);
    if (this.hasKey(key)) {
      this.removeByKey(key);
      return false;
    }
    if (probe.entry?.city) {
      return this.addCityById(probe.entry.city.id);
    }
    if (probe.cityId != null) {
      return this.addCityById(probe.cityId);
    }
    if (probe.gazCity) {
      return this.toggleGazetteerCity(probe.gazCity);
    }
    const ptLat = probe.clickLatLon ? probe.clickLatLon[0] : (90 - probe.row * 0.25);
    const ptLon = probe.clickLatLon ? probe.clickLatLon[1] : (-180 + probe.col * 0.25);
    const demElev = 'demElev' in probe ? probe.demElev :
      probe.clickLatLon ? engine3d.sampleElevationM(ptLat, ptLon) : NaN;
    const elevOverrideM = Number.isFinite(demElev) ? demElev : null;
    const info = comfort.inspectPoint(
      probe.row,
      probe.col,
      state.params,
      state.weeklyMode ? state.currentWeek : null,
      elevOverrideM != null ? { elevOverrideM } : null,
    );
    const latStr = `${Math.abs(ptLat).toFixed(1)}°${ptLat < 0 ? 'S' : 'N'}`;
    const lonStr = `${Math.abs(ptLon).toFixed(1)}°${ptLon < 0 ? 'W' : 'E'}`;
    return this._addItem({
      key,
      kind: 'point',
      city: null,
      row: probe.row,
      col: probe.col,
      lat: ptLat,
      lon: ptLon,
      elevOverrideM,
      elevM: elevOverrideM ?? info.elevM ?? 0,
      label: `${latStr}, ${lonStr}`,
      score: Number.isFinite(info.score) ? info.score : 0,
    });
  }

  removeByKey(key) {
    const list = this.deps.state.compareList;
    const idx = list.findIndex((x) => x.key === key);
    if (idx < 0) return;
    list.splice(idx, 1);
    this._afterMutate();
  }

  clearAll() {
    this.deps.state.compareList.length = 0;
    this._limitNoticeActive = false;
    this._lastProfiles = [];
    const cv = this.$('cmpMonthlyCanvas');
    if (cv) cv._plotGeom = null;
    this._afterMutate();
  }

  applyPreset(presetId) {
    const ids = PRESETS[presetId];
    if (!ids || !this.deps.state.catalogById.size) return;
    const list = this.deps.state.compareList;
    list.length = 0;
    this._limitNoticeActive = false;
    for (const id of ids) {
      const item = this._findCityItemSpec(id);
      if (!item) continue;
      item.color = this._nextColor();
      list.push(item);
    }
    this._afterMutate();
    if (this.isOpen()) this.ensureMonthlyReady();
  }

  _afterMutate() {
    this.syncOverlayPins();
    this.renderTray();
    this.renderDnaCompareState();
    this.deps.renderRankingRows(false);
    if (this.isOpen()) this.renderModal();
    this.deps.overlay.draw();
  }

  refresh() {
    this.syncOverlayPins();
    this.renderTray();
    this.renderDnaCompareState();
    if (this.isOpen()) {
      this.renderModal();
      const failedAt = this._failedMonthlyAt[this.deps.state.params.mode] || 0;
      if (!this._monthlyPromise && Date.now() - failedAt > 15000 && this._lastProfiles.some((pr) => pr.monthlyLoadedCount < 12)) {
        this.ensureMonthlyReady();
      }
    }
  }

  onLanguageChanged() {
    for (const item of this.deps.state.compareList) {
      if (item.city) item.label = this.deps.I18N.cityName(item.city);
    }
    this.syncOverlayPins();
    this.renderTray();
    this.renderDnaCompareState();
    if (this.isOpen()) {
      const inp = this.$('cmpSearchInput');
      if (inp) inp.placeholder = this.t('cmp.searchPlaceholder');
      this.renderModal();
    }
  }

  syncOverlayPins() {
    const { state, overlay, I18N, scoreLatLonFast, scoreUnscopedCatalogCity, comfort } = this.deps;
    if (!state.compareList.length) {
      overlay.setComparePoints(state.compareList);
      return;
    }
    const weeklyWeek = state.weeklyMode ? state.currentWeek : null;
    for (let i = 0; i < state.compareList.length; i++) {
      const cp = state.compareList[i];
      if (cp.city) {
        cp.label = I18N.cityName(cp.city);
      }
      if (cp.kind === 'city' && cp.city) {
        const r = state.rankedById.get(cp.city.id);
        if (r) {
          cp.score = r.score;
          cp.elevM = r.diag?.elevM ?? cp.elevM;
        } else if (typeof scoreUnscopedCatalogCity === 'function') {
          const catCity = state.catalogById?.get(cp.city.id) || cp.city;
          const single = catCity.hasZones && catCity.zones?.length
            ? catCity
            : { ...catCity, hasZones: true, zones: [[cp.row, cp.col, 100, 0, 1, 0, 0]] };
          const ev = scoreUnscopedCatalogCity(single, weeklyWeek, false);
          if (ev && Number.isFinite(ev.score)) {
            cp.score = ev.score;
            cp.elevM = ev.diag?.elevM ?? cp.elevM;
          }
        }
      } else if (cp.kind === 'point' && cp.elevOverrideM != null && comfort?.scorePointWithElev) {
        const sc = comfort.scorePointWithElev(cp.row, cp.col, state.params, weeklyWeek, cp.elevOverrideM);
        if (Number.isFinite(sc)) cp.score = sc;
      } else if (cp.kind === 'gaz' && cp.city) {
        const elevOv = Number.isFinite(cp.city.elev_m) ? cp.city.elev_m : null;
        if (elevOv != null) cp.elevM = elevOv;
        const sc = (state.params.altExp > 0 && elevOv != null && comfort?.scorePointWithElev)
          ? comfort.scorePointWithElev(cp.row, cp.col, state.params, weeklyWeek, elevOv)
          : scoreLatLonFast(cp.lat, cp.lon);
        if (Number.isFinite(sc)) cp.score = sc;
      } else {
        const sc = scoreLatLonFast(cp.lat, cp.lon);
        if (Number.isFinite(sc)) cp.score = sc;
      }
    }
    overlay.setComparePoints(state.compareList);
  }

  renderTray() {
    const { state, I18N } = this.deps;
    const list = state.compareList;
    const badge = this.$('compareCountBadge');
    const openBtn = this.$('btnCompareOpen');
    if (badge) badge.textContent = String(list.length);
    if (openBtn) openBtn.classList.toggle('has-items', list.length > 0);

    const tray = this.$('compareTray');
    const chipsEl = this.$('compareTrayChips');
    if (!tray || !chipsEl) return;

    if (!list.length) {
      tray.hidden = true;
      chipsEl.innerHTML = '';
      return;
    }

    tray.hidden = false;
    chipsEl.innerHTML = list.map((cp) => {
      const name = cp.city ? I18N.cityName(cp.city) : cp.label;
      return `<span class="cmp-tray-chip" style="--cmp-c:${cp.color}">
        <i class="cmp-dot" style="background:${cp.color}"></i>
        <button type="button" class="cmp-chip-go" data-cmp-open="${escapeHtml(cp.key)}" title="${escapeHtml(this.t('cmp.trayFlyTip'))}">${escapeHtml(name)}</button>
        <button type="button" class="cmp-chip-rm" data-cmp-rm="${escapeHtml(cp.key)}" aria-label="${escapeHtml(this.t('cmp.removeTip'))}">×</button>
      </span>`;
    }).join('');
  }

  renderDnaCompareState() {
    const { state, I18N } = this.deps;
    const btn = this.$('btnPinCompare');
    const txt = this.$('dnaCompareText');
    const list = state.compareList;

    if (btn) {
      const key = this.keyForProbe(state.probe);
      const inList = this.hasKey(key);
      const col = this.getColorForKey(key);
      btn.classList.toggle('on', inList);
      btn.style.borderColor = inList && col ? col : '';
      btn.style.color = inList && col ? col : '';
      btn.textContent = this.t(inList ? 'cmp.addedBtn' : 'cmp.addBtn');
    }

    if (!txt) return;
    if (this._limitNoticeActive) {
      txt.classList.remove('cmp-clickable');
      txt.textContent = this.t('cmp.limitReached', { max: MAX_COMPARE });
      return;
    }
    if (!list.length) {
      txt.classList.remove('cmp-clickable');
      txt.textContent = this.t('dna.comparePrompt');
    } else if (list.length === 1) {
      const a = list[0];
      const lbl = a.city ? I18N.cityName(a.city) : a.label;
      txt.classList.add('cmp-clickable');
      txt.textContent = this.t('cmp.dnaOne', { label: lbl, sc: Number.isFinite(a.score) ? a.score.toFixed(1) : '—' });
    } else {
      const [a, b] = list;
      const la = a.city ? I18N.cityName(a.city) : a.label;
      const lb = b.city ? I18N.cityName(b.city) : b.label;
      txt.classList.add('cmp-clickable');
      txt.innerHTML = this.t('cmp.dnaMany', {
        n: list.length,
        a: escapeHtml(la),
        b: escapeHtml(lb),
      });
    }
  }

  async openModal() {
    if (this.deps.state.animPlaying && !await this.deps.pauseForDetails()) return;
    const dlg = this.$('compareDialog');
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
    this.renderModal();
    this.ensureMonthlyReady();
  }

  closeModal() {
    const dlg = this.$('compareDialog');
    if (dlg?.open) dlg.close();
  }

  _dismissSearch(clear = false) {
    const drop = this.$('cmpSearchDrop');
    if (drop) {
      drop.hidden = true;
      drop.replaceChildren();
    }
    if (clear) this.$('cmpSearchInput').value = '';
    this._lastDropItems = [];
    this._dropActiveIdx = -1;
  }

  async ensureMonthlyReady() {
    if (this._monthlyPromise) return this._monthlyPromise;
    const mode=this.deps.state.params.mode;
    if (Date.now()-(this._failedMonthlyAt[mode]||0)<15000) return;
    this._monthlyPromise = (async () => {
      try {
        for (let pass=0; pass<4 && this.isOpen(); pass++) {
          if (!await fetchPointSeries()) break;
          if (this.isOpen()) this.renderModal();
        }
      } catch (err) {
        console.warn('Monthly series unavailable', err);
        this._failedMonthlyAt[mode] = Date.now();
        if (this.isOpen()) this.renderModal();
      } finally { this._monthlyPromise = null; }
    })();
    return this._monthlyPromise;
  }

  resolveProfile(item) {
    const { state, comfort, getBinConfig, I18N, scoreUnscopedCatalogCity, engine3d } = this.deps;
    const p = state.params;
    const weeklyWeek = state.weeklyMode ? state.currentWeek : null;
    const { N_BINS } = getBinConfig();

    if (item.kind === 'city') {
      let rankedHit = state.rankedById.get(item.city.id) || null;
      let evalEntry = rankedHit;
      if (!evalEntry) {
        const catCity = state.catalogById?.get(item.city.id) || item.city;
        if (catCity.hasZones && Array.isArray(catCity.zones) && catCity.zones.length > 0) {
          evalEntry = scoreUnscopedCatalogCity(catCity, weeklyWeek, false);
        } else {
          const single = {
            ...catCity,
            hasZones: true,
            zones: [[item.row, item.col, 100, 0, 1, 0, 0]],
          };
          evalEntry = scoreUnscopedCatalogCity(single, weeklyWeek, false);
        }
      }

      if (evalEntry && evalEntry.scoredZones?.length) {
        let activeZones = [];
        if (state.cityRule === 'max' || evalEntry.scoredZones.length === 1) {
          activeZones = [{ zone: evalEntry.bestZone, weight: 1.0 }];
        } else if (state.cityRule === 'top30') {
          const core = evalEntry.scoredZones.filter((z) => z.inTop30 && z.top30Share > 0);
          if (core.length) {
            const sumW = core.reduce((s, z) => s + z.top30Share, 0) || 1;
            activeZones = core.map((z) => ({ zone: z, weight: z.top30Share / sumW }));
          } else {
            activeZones = [{ zone: evalEntry.bestZone, weight: 1.0 }];
          }
        } else {
          const all = evalEntry.scoredZones;
          const sumW = all.reduce((s, z) => s + Math.max(0.01, z.popPct), 0) || 1;
          activeZones = all.map((z) => ({ zone: z, weight: Math.max(0.01, z.popPct) / sumW }));
        }

        const pdf = new Float32Array(N_BINS);
        const monthlyScores = new Float32Array(12);
        const monthlyWeights = new Float32Array(12);
        const monthlyLoaded = new Uint8Array(12);
        let coldPct = 0, comfPct = 0, hotPct = 0;
        let coldLoss = 0, heatLoss = 0, outdoorO = 0;
        let airScoreAcc = 0, airScoreW = 0;
        let rhBelow30 = 0, altFactor = 0, rainFrac = 0;

        for (let zi = 0; zi < activeZones.length; zi++) {
          const { zone, weight } = activeZones[zi];
          const info = comfort.inspectPoint(
            zone.row,
            zone.col,
            p,
            weeklyWeek,
            Number.isFinite(zone.elevM) ? { elevOverrideM: zone.elevM } : null,
          );
          for (let b = 0; b < N_BINS; b++) pdf[b] += weight * info.pdf[b];
          coldPct += weight * info.coldPct;
          comfPct += weight * info.comfPct;
          hotPct += weight * info.hotPct;
          coldLoss += weight * info.coldLoss;
          heatLoss += weight * info.heatLoss;
          outdoorO += weight * info.outdoorO;
          rhBelow30 += weight * info.rhBelow30;
          altFactor += weight * (Number.isFinite(info.altFactor) ? info.altFactor : 0);
          rainFrac += weight * (info.rainFrac || 0);
          if (Number.isFinite(info.airScore)) {
            airScoreAcc += weight * info.airScore;
            airScoreW += weight;
          }
          for (let m = 0; m < 12; m++) {
            if (info.monthlyLoaded[m] === 1 && Number.isFinite(info.monthlyScores[m])) {
              monthlyScores[m] += weight * info.monthlyScores[m];
              monthlyWeights[m] += weight;
            }
          }
        }

        let monthlyLoadedCount = 0;
        for (let m = 0; m < 12; m++) {
          // A partial set of districts must not be presented as a whole-city estimate.
          if (Math.abs(monthlyWeights[m]-1) < 1e-5) {
            monthlyScores[m] /= monthlyWeights[m];
            monthlyLoaded[m] = 1;
            monthlyLoadedCount++;
          } else {
            monthlyScores[m] = NaN;
          }
        }

        return this._finalizeProfile({
          key: item.key,
          kind: item.kind,
          color: item.color,
          city: evalEntry.city,
          row: evalEntry.bestZone.row,
          col: evalEntry.bestZone.col,
          lat: evalEntry.city.lat,
          lon: evalEntry.city.lon,
          name: I18N.cityDisplayName(evalEntry.city),
          shortName: I18N.cityName(evalEntry.city),
          country: I18N.countryName(evalEntry.city),
          elevM: Number.isFinite(evalEntry.diag?.elevM) ? evalEntry.diag.elevM : item.elevM,
          score: evalEntry.score,
          rank: rankedHit?._scopedRank ?? null,
          top30Score: evalEntry.top30Score,
          all100Score: evalEntry.all100Score,
          maxZoneScore: evalEntry.maxZoneScore,
          zoneCount: evalEntry.scoredZones.length,
          comfPct,
          coldPct,
          hotPct,
          coldLoss,
          heatLoss,
          losses: evalEntry.losses,
          outdoorO,
          days2: evalEntry.diag?.days2 ?? 0,
          trip2plus: evalEntry.diag?.trip2plus ?? 0,
          airScore: airScoreW > 0 ? (airScoreAcc / airScoreW) : NaN,
          pm25: evalEntry.diag?.pm25 ?? NaN,
          altFactor,
          altPow: evalEntry.diag?.altPow ?? 1,
          hotNights: evalEntry.diag?.hotNights ?? 0,
          rhBelow30,
          rainFrac,
          pdf,
          monthlyScores,
          monthlyLoaded,
          monthlyLoadedCount,
        });
      }
    }

    // Gazetteer point or arbitrary globe coordinate
    const elevOv = item.kind === 'point'
      ? item.elevOverrideM
      : (item.kind === 'gaz' && Number.isFinite(item.city?.elev_m) ? item.city.elev_m : null);
    const info = comfort.inspectPoint(
      item.row,
      item.col,
      p,
      weeklyWeek,
      Number.isFinite(elevOv) ? { elevOverrideM: elevOv } : null,
    );
    const altPow = p.altExp === 0 ? 1.0 : (info.altFactor > 0 ? Math.pow(info.altFactor, p.altExp) : 0);
    return this._finalizeProfile({
      key: item.key,
      kind: item.kind,
      color: item.color,
      city: item.city || null,
      row: item.row,
      col: item.col,
      lat: item.lat,
      lon: item.lon,
      name: item.city ? I18N.cityName(item.city) : item.label,
      shortName: item.city ? I18N.cityName(item.city) : item.label,
      country: item.city ? I18N.countryName(item.city) : `${Math.round(info.elevM)} m`,
      elevM: info.elevM,
      score: info.score,
      rank: null,
      top30Score: NaN,
      all100Score: NaN,
      maxZoneScore: NaN,
      zoneCount: 1,
      comfPct: info.comfPct,
      coldPct: info.coldPct,
      hotPct: info.hotPct,
      coldLoss: info.coldLoss,
      heatLoss: info.heatLoss,
      losses: {
        thermal: info.lossThermal,
        rain: info.lossRain,
        air: info.lossAir,
        alt: info.lossAlt,
      },
      outdoorO: info.outdoorO,
      days2: info.days2,
      trip2plus: info.trip2plus,
      airScore: info.airScore,
      pm25: info.pm25,
      altFactor: info.altFactor,
      altPow,
      hotNights: info.hotNights,
      rhBelow30: info.rhBelow30,
      rainFrac: info.rainFrac,
      pdf: info.pdf,
      monthlyScores: info.monthlyScores,
      monthlyLoaded: info.monthlyLoaded,
      monthlyLoadedCount: info.monthlyLoadedCount,
    });
  }

  _finalizeProfile(prof) {
    let bestM = -1, bestVal = -Infinity;
    let worstM = -1, worstVal = Infinity;
    let comfortMonths = 0;
    for (let m = 0; m < 12; m++) {
      if (prof.monthlyLoaded[m] !== 1 || !Number.isFinite(prof.monthlyScores[m])) continue;
      const v = prof.monthlyScores[m];
      if (v > bestVal) { bestVal = v; bestM = m + 1; }
      if (v < worstVal) { worstVal = v; worstM = m + 1; }
      if (v >= 75) comfortMonths++;
    }
    const seasonRange = (bestM > 0 && worstM > 0) ? (bestVal - worstVal) : NaN;
    const avgOf = (idxs) => {
      let s = 0, c = 0;
      for (const m of idxs) {
        if (prof.monthlyLoaded[m] === 1 && Number.isFinite(prof.monthlyScores[m])) {
          s += prof.monthlyScores[m];
          c++;
        }
      }
      return c === idxs.length ? s / c : NaN;
    };
    const isSouth = prof.lat < 0;
    const winterIdxs = isSouth ? [5, 6, 7] : [11, 0, 1];
    const summerIdxs = isSouth ? [11, 0, 1] : [5, 6, 7];
    const winterAvg = avgOf(winterIdxs);
    const summerAvg = avgOf(summerIdxs);

    const sc = Number.isFinite(prof.score) ? prof.score : 0;
    const radar = [
      clamp(sc, 0, 100),
      prof.monthlyLoadedCount >= 6 && Number.isFinite(seasonRange) ? clamp(100 - seasonRange * 1.0, 0, 100) : clamp(prof.comfPct, 0, 100),
      clamp(100 - prof.coldLoss * 1.4, 0, 100),
      clamp(100 - prof.heatLoss * 1.4, 0, 100),
      Number.isFinite(prof.airScore) ? clamp(prof.airScore, 0, 100) : 75,
      clamp((Number.isFinite(prof.altFactor) ? prof.altFactor : 1) * 100, 0, 100),
    ];

    let archetypeKey = 'cmp.tag.balanced';
    if (prof.elevM >= 2000) archetypeKey = 'cmp.tag.highland';
    else if (Number.isFinite(seasonRange) && seasonRange <= 18 && sc >= 82) archetypeKey = 'cmp.tag.spring';
    else if (Number.isFinite(winterAvg) && winterAvg >= 84 && prof.hotNights >= 60) archetypeKey = 'cmp.tag.winterRefuge';
    else if (Number.isFinite(summerAvg) && summerAvg >= 84 && prof.coldLoss >= 10) archetypeKey = 'cmp.tag.summerEscape';
    else if (prof.hotNights >= 100 && prof.heatLoss >= prof.coldLoss) archetypeKey = 'cmp.tag.hotHumid';
    else if (prof.coldLoss >= 22) archetypeKey = 'cmp.tag.coldWinter';
    else if (prof.rhBelow30 >= 0.32) archetypeKey = 'cmp.tag.drySunny';

    return {
      ...prof,
      bestMonth: bestM > 0 ? { m: bestM, sc: bestVal } : null,
      worstMonth: worstM > 0 ? { m: worstM, sc: worstVal } : null,
      seasonRange,
      winterAvg, summerAvg,
      decFeb:avgOf([11,0,1]), junAug:avgOf([5,6,7]),
      comfortMonths,
      radar,
      archetypeKey,
    };
  }

  renderModal() {
    if (!this.isOpen()) return;
    const { state, I18N } = this.deps;
    const p = state.params;

    // Context pill & mode/rule switch sync
    const modeEl = this.$('cmpModeSwitch');
    if (modeEl) {
      for (const b of modeEl.children) b.classList.toggle('on', b.dataset.mode === p.mode);
    }
    const ruleEl = this.$('cmpRuleSwitch');
    if (ruleEl) {
      for (const b of ruleEl.children) b.classList.toggle('on', b.dataset.rule === state.cityRule);
    }
    const btnExp = this.$('btnCmpExport');
    const btnClr = this.$('btnCmpClear');
    if (btnExp) btnExp.disabled = state.ranksPending || state._gpuFastDragActive || state.compareList.length === 0;
    this.$('posterCompare').disabled = btnExp.disabled;
    if (btnClr) btnClr.disabled = state.compareList.length === 0;
    const ctxPill = this.$('cmpContextPill');
    this.$('compareDialog').setAttribute('aria-busy', String(state.ranksPending));
    if (state.ranksPending) {
      if (ctxPill) ctxPill.textContent = this.$('busy').querySelector('.progress-label').textContent || '…';
      this._hideMonthlyHover();
    } else if (ctxPill) {
      const bandTxt = this.$('bandReadout').textContent;
      const periodTxt = state.weeklyMode
        ? this.t('week.clockBadge', { w: state.currentWeek })
        : `${I18N.monthShort(p.start)}–${I18N.monthShort(p.end)}`;
      const ruleTxt = this.t('rule.' + state.cityRule);
      const metTxt = p.mode === 'thermal' ? '' : ` · ${this.t('method.' + p.method)}`;
      ctxPill.textContent = `${this.t('mode.' + p.mode)}${metTxt} · ${bandTxt} · ${periodTxt} · ${ruleTxt}`;
    }

    // Keep the chips editable while recalculating. Show scores and charts only
    // once they all refer to the new settings.
    const profiles = state.ranksPending
      ? state.compareList.map(({key, color, city, label}) => ({key, color, shortName: city ? I18N.cityName(city) : label}))
      : state.compareList.map((item) => this.resolveProfile(item));
    this._lastProfiles = profiles;
    if(profiles.some(x=>x.monthlyLoadedCount<12) && this.isOpen()) this.ensureMonthlyReady();

    // Selected chips bar
    this.$('cmpTotal').textContent=profiles.length+' / '+MAX_COMPARE;
    this.$('cmpLegend').innerHTML=profiles.map(pr=>`<span><i style="background:${pr.color}"></i>${escapeHtml(pr.shortName)}</span>`).join('');
    const selBar = this.$('cmpSelectedBar');
    if (selBar) {
      if (!profiles.length) {
        selBar.innerHTML = `<span class="cmp-sel-hint">${escapeHtml(this.t('cmp.countTag', { n: 0, max: MAX_COMPARE }))}</span>`;
      } else {
        selBar.innerHTML = profiles.map((pr, idx) => `
          <span class="cmp-sel-chip" style="--cmp-c:${pr.color}">
            <span class="cmp-sel-idx" style="background:${pr.color}">${idx + 1}</span>
            <button type="button" class="cmp-sel-fly" ${state.ranksPending ? 'disabled' : ''} data-cmp-fly="${escapeHtml(pr.key)}" title="${escapeHtml(this.t('cmp.flyTip'))}">
              <b>${escapeHtml(pr.shortName)}</b>
              <span class="cmp-sel-sc">${Number.isFinite(pr.score) ? pr.score.toFixed(1) : '—'}</span>
            </button>
            <button type="button" class="cmp-sel-rm" data-cmp-rm="${escapeHtml(pr.key)}" aria-label="${escapeHtml(this.t('cmp.removeTip'))}">×</button>
          </span>
        `).join('') + `<span class="cmp-sel-hint">${escapeHtml(this.t('cmp.countTag', { n: profiles.length, max: MAX_COMPARE }))}</span>`;
      }
    }

    const emptyEl = this.$('cmpEmpty');
    const contentEl = this.$('cmpContent');
    if (!profiles.length || state.ranksPending) {
      if (emptyEl) emptyEl.hidden = profiles.length > 0;
      if (contentEl) contentEl.hidden = true;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    if (contentEl) contentEl.hidden = false;

    const loadedMin = Math.min(...profiles.map((pr) => pr.monthlyLoadedCount));
    const mNote = this.$('cmpMonthlyNote');
    if (mNote) {
      mNote.textContent = loadedMin < 12
        ? (Date.now()-(this._failedMonthlyAt[p.mode]||0)<15000
          ? this.t('dna.monthlyFailed') : this.t('cmp.monthlyLoading', { n: loadedMin }))
        : this.t('cmp.monthlyReady');
    }
    this.$('cmpRetry').hidden=!(loadedMin<12 && Date.now()-(this._failedMonthlyAt[p.mode]||0)<15000);
    const uNote = this.$('cmpUtciNote');
    if (uNote) {
      const bandTxt = this.$('bandReadout').textContent;
      uNote.textContent = this.t('cmp.utciBand', { band: bandTxt });
    }

    this.renderInsights(profiles);
    this.drawMonthlyComparison(profiles);
    this.drawRadarComparison(profiles);
    this.drawUtciComparison(profiles);
    this.renderThermalBars(profiles);
    this.renderTable(profiles);
  }

  renderInsights(profiles) {
    const el = this.$('cmpInsights');
    if (!el) return;
    if (profiles.length < 2) {
      el.innerHTML = profiles.length === 1
        ? `<div class="cmp-single-hint">${escapeHtml(this.t('cmp.singleHint'))}</div>`
        : '';
      return;
    }
    const { I18N } = this.deps;
    const cards = [];

    // 1. Overall Score Leader
    const byScore = profiles.filter((pr) => Number.isFinite(pr.score)).sort((a, b) => b.score - a.score);
    if (byScore.length >= 2) {
      const top = byScore[0];
      const second = byScore[1];
      const lead = (top.score - second.score).toFixed(2);
      cards.push({
        color: top.color,
        title: this.t('cmp.insight.leader'),
        body: this.t('cmp.insight.leaderBody', {
          city: top.shortName,
          sc: top.score.toFixed(1),
          lead,
          second: second.shortName,
        }),
      });
    }

    // 2. Seasonal Stability
    const withRange = profiles.filter((pr) => pr.monthlyLoadedCount === 12 && Number.isFinite(pr.seasonRange)).sort((a, b) => a.seasonRange - b.seasonRange);
    if (withRange.length >= 2 && withRange.length===profiles.length) {
      const stable = withRange[0];
      const wild = withRange[withRange.length - 1];
      cards.push({
        color: stable.color,
        title: this.t('cmp.insight.stable'),
        body: this.t('cmp.insight.stableBody', {
          city: stable.shortName,
          amp: stable.seasonRange.toFixed(1),
          other: wild.shortName,
          otherAmp: wild.seasonRange.toFixed(1),
        }),
      });
    }

    // Compare identical calendar months across hemispheres and the equator.
    const leader = key=>profiles.filter(pr=>Number.isFinite(pr[key])).sort((a,b)=>b[key]-a[key])[0];
    const first = leader('decFeb'), second = leader('junAug');
    if (first && second && profiles.every(pr=>pr.monthlyLoadedCount===12)) {
      const label = (a,b,pr,sc) => `${I18N.monthShort(a)}–${I18N.monthShort(b)}  ${pr.shortName} ${sc.toFixed(1)}`;
      cards.push({
        color:first.color, title:this.t('cmp.calendarLeaders'),
        body:label(12,2,first,first.decFeb)+'  ·  '+label(6,8,second,second.junAug),
      });
    }

    // 4. Cleanest Air & Elevation Contrast
    const withPm = profiles.filter((pr) => Number.isFinite(pr.pm25)).sort((a, b) => a.pm25 - b.pm25);
    if (withPm.length >= 2) {
      const clean = withPm[0];
      const highAlt = profiles.slice().sort((a, b) => b.elevM - a.elevM)[0];
      cards.push({
        color: clean.color,
        title: this.t('cmp.insight.air'),
        body: this.t('cmp.insight.airBody', {
          city: clean.shortName,
          pm: clean.pm25.toFixed(1),
          hcity: highAlt.shortName,
          elev: Math.round(highAlt.elevM),
        }),
      });
    }

    el.innerHTML = cards.slice(0, 4).map((c) => `
      <div class="cmp-insight-card" style="--cmp-c:${c.color}">
        <b>${escapeHtml(c.title)}</b>
        <span>${escapeHtml(c.body)}</span>
      </div>
    `).join('');
  }

  drawMonthlyComparison(profiles) {
    const cv = this.$('cmpMonthlyCanvas');
    if (!cv) return;
    const { state, selectedMonthIndices, I18N } = this.deps;
    const { ctx, W, H } = setupHiDpiCanvas(cv, 540, 235);
    const padL = 34, padR = 44, padT = 16, padB = 26;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(60, H - padT - padB);
    const xAt = (m) => padL + (m / 11) * pw;
    // Fit the tick range to the compared cities, keeping 100 as an anchor.
    let lowest = 100;
    for (const profile of profiles) for (let m=0; m<12; m++) {
      if (profile.monthlyLoaded[m] && Number.isFinite(profile.monthlyScores[m]))
        lowest = Math.min(lowest,profile.monthlyScores[m]);
    }
    const span = [10,20,40,60,80,100].find(v=>100-lowest+1<=v) || 100;
    this.$('cmpScale').textContent=`${100-span}–100`;
    const yAt = sc => padT + (100-clamp(sc,100-span,100)) / span * ph;

    // Active period highlight
    if (state.weeklyMode) {
      const wf = clamp((state.currentWeek - 1) / 52 * 11, 0, 11);
      const wx = xAt(wf);
      ctx.strokeStyle = '#17594480';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(wx, padT);
      ctx.lineTo(wx, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      const sel = new Set(selectedMonthIndices(state.params.start, state.params.end));
      if (sel.size < 12) {
        const colStep = pw / 11;
        ctx.fillStyle = '#1759441c';
        for (const m of sel) {
          const cx = xAt(m);
          const x0 = Math.max(padL, cx - colStep * 0.45);
          const x1 = Math.min(padL + pw, cx + colStep * 0.45);
          ctx.fillRect(x0, padT, Math.max(4, x1 - x0), ph);
        }
      }
    }

    // Horizontal reference grid
    const refs = Array.from({length:6},(_,i)=>100-i*span/5);
    ctx.font = '10px "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const r of refs) {
      const y = yAt(r);
      ctx.strokeStyle = r === 75 || r === 90 ? '#17594438' : '#475e5524';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + pw, y);
      ctx.stroke();
      ctx.fillStyle = r === 75 || r === 90 ? '#175944' : '#52615a';
      ctx.fillText(String(r), padL - 6, y);
    }

    // Hover crosshair
    if (this._hoverMonthIdx >= 0 && this._hoverMonthIdx < 12) {
      const hx = xAt(this._hoverMonthIdx);
      ctx.strokeStyle = '#475e5559';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + ph);
      ctx.stroke();
    }

    // Month labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let m = 0; m < 12; m++) {
      ctx.fillStyle = m === this._hoverMonthIdx ? '#212d29' : '#52615a';
      ctx.fillText(pw<385?String(m+1):I18N.monthShort(m+1), xAt(m), padT + ph + 7);
    }

    // Curves
    const rightLabels = [];
    for (let pi = 0; pi < profiles.length; pi++) {
      const pr = profiles[pi];
      const pts = [];
      for (let m = 0; m < 12; m++) {
        if (pr.monthlyLoaded[m] === 1 && Number.isFinite(pr.monthlyScores[m])) {
          pts.push({ m, x: xAt(m), y: yAt(pr.monthlyScores[m]), v: pr.monthlyScores[m] });
        }
      }
      if (!pts.length) continue;

      ctx.strokeStyle = pr.color;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < pts.length; k++) {
        const pt = pts[k];
        if (k === 0) ctx.moveTo(pt.x, pt.y);
        else {
          const prev = pts[k - 1];
          if (pt.m === prev.m + 1) {
            const mx = (prev.x + pt.x) * 0.5;
            ctx.bezierCurveTo(mx, prev.y, mx, pt.y, pt.x, pt.y);
          } else {
            ctx.moveTo(pt.x, pt.y);
          }
        }
      }
      ctx.stroke();

      for (let k = 0; k < pts.length; k++) {
        const pt = pts[k];
        const isHov = pt.m === this._hoverMonthIdx;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isHov ? 4.5 : 2.7, 0, Math.PI * 2);
        ctx.fillStyle = pr.color;
        ctx.fill();
        if (isHov) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#fffef9';
          ctx.stroke();
        }
      }

      const last = pts[pts.length - 1];
      rightLabels.push({ y: last.y, val: last.v.toFixed(0), color: pr.color });
    }

    // Two-pass de-overlap right-edge score tags
    rightLabels.sort((a, b) => a.y - b.y);
    const minGap = 13;
    const minBound = padT + 6;
    const maxBound = padT + ph - 6;
    for (let i = 0; i < rightLabels.length; i++) {
      rightLabels[i].yy = clamp(rightLabels[i].y, minBound, maxBound);
      if (i > 0 && rightLabels[i].yy < rightLabels[i - 1].yy + minGap) {
        rightLabels[i].yy = rightLabels[i - 1].yy + minGap;
      }
    }
    if (rightLabels.length && rightLabels[rightLabels.length - 1].yy > maxBound) {
      rightLabels[rightLabels.length - 1].yy = maxBound;
      for (let i = rightLabels.length - 2; i >= 0; i--) {
        if (rightLabels[i].yy > rightLabels[i + 1].yy - minGap) {
          rightLabels[i].yy = Math.max(minBound, rightLabels[i + 1].yy - minGap);
        }
      }
    }
    ctx.font = 'bold 10.5px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const lb of rightLabels) {
      ctx.fillStyle = lb.color;
      ctx.fillText(lb.val, padL + pw + 6, lb.yy);
    }

    cv._plotGeom = { padL, pw, profiles };
  }

  drawRadarComparison(profiles) {
    const cv = this.$('cmpRadarCanvas');
    if (!cv) return;
    const { ctx, W, H } = setupHiDpiCanvas(cv, 340, 235);
    const cx = W * 0.5;
    const cy = H * 0.52;
    const rad = Math.max(42, Math.min(W * 0.25, H * 0.34));
    const axes = [
      this.t('cmp.radar.overall'),
      this.t('cmp.radar.stability'),
      this.t('cmp.radar.coldRes'),
      this.t('cmp.radar.heatRes'),
      this.t('cmp.radar.air'),
      this.t('cmp.radar.lowAlt'),
    ];
    const N = axes.length;

    // Rings 25, 50, 75, 100
    for (const frac of [0.25, 0.5, 0.75, 1.0]) {
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / N;
        const x = cx + Math.cos(ang) * rad * frac;
        const y = cy + Math.sin(ang) * rad * frac;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = frac === 1.0 ? '#475e5552' : '#475e5529';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Spokes & axis labels
    ctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < N; i++) {
      const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / N;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + cosA * rad, cy + sinA * rad);
      ctx.strokeStyle = '#475e552e';
      ctx.lineWidth = 1;
      ctx.stroke();

      const lx = cx + cosA * (rad + 12);
      const ly = cy + sinA * (rad + 12);
      const maxLblW = Math.max(46, Math.abs(cosA) < 0.18 ? W * 0.45 : (cosA > 0 ? W - lx - 6 : lx - 6));
      ctx.textAlign = Math.abs(cosA) < 0.18 ? 'center' : cosA > 0 ? 'left' : 'right';
      ctx.fillStyle = '#364740';
      ctx.fillText(axes[i], lx, ly, maxLblW);
    }

    // Polygons
    for (const pr of profiles) {
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / N;
        const f = clamp((pr.radar[i] || 0) / 100, 0.02, 1.0);
        const x = cx + Math.cos(ang) * rad * f;
        const y = cy + Math.sin(ang) * rad * f;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = hexToRgba(pr.color, 0.13);
      ctx.fill();
      ctx.strokeStyle = pr.color;
      ctx.lineWidth = 2;
      ctx.stroke();

      for (let i = 0; i < N; i++) {
        const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / N;
        const f = clamp((pr.radar[i] || 0) / 100, 0.02, 1.0);
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * rad * f, cy + Math.sin(ang) * rad * f, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = pr.color;
        ctx.fill();
      }
    }
  }

  drawUtciComparison(profiles) {
    const cv = this.$('cmpUtciCanvas');
    if (!cv) return;
    const { state, getBinConfig } = this.deps;
    const { ctx, W, H } = setupHiDpiCanvas(cv, 520, 175);
    const { BIN_MIN_C, BIN_WIDTH_C, N_BINS, BIN_CENTERS } = getBinConfig();
    const isF = state.params.unit === 'F';
    const cToF = (c) => (c * 9) / 5 + 32;
    const fToC = (f) => ((f - 32) * 5) / 9;
    const fmtDeg = (c) => (isF ? Math.round(cToF(c)) : (Number.isInteger(c) ? c : Number(c.toFixed(1))));

    const maxBinC = BIN_MIN_C + N_BINS * BIN_WIDTH_C;
    const scan = (thresh) => {
      let lo = Infinity, hi = -Infinity;
      for (const pr of profiles) {
        if (!pr.pdf) continue;
        for (let b = 0; b < N_BINS; b++) {
          if (pr.pdf[b] >= thresh) {
            const bLo = BIN_MIN_C + b * BIN_WIDTH_C;
            if (bLo < lo) lo = bLo;
            if (bLo + BIN_WIDTH_C > hi) hi = bLo + BIN_WIDTH_C;
          }
        }
      }
      return Number.isFinite(lo) ? [lo, hi] : null;
    };
    const found = scan(0.0015) || scan(1e-6) || [state.params.loC, state.params.hiC];
    let lo = Math.min(found[0], state.params.loC) - 4;
    let hi = Math.max(found[1], state.params.hiC) + 4;
    if (hi - lo < 36) {
      const mid = (lo + hi) * 0.5;
      lo = mid - 18;
      hi = mid + 18;
    }
    lo = Math.max(BIN_MIN_C, lo);
    hi = Math.min(maxBinC, hi);

    let minDispC = lo, maxDispC = hi;
    const ticks = [];
    const unit = isF ? '°F' : '°C';
    if (isF) {
      const loF = cToF(lo), hiF = cToF(hi);
      const minF = cToF(BIN_MIN_C), maxF = cToF(maxBinC);
      let stepF = 50, sLoF = 0, sHiF = 0;
      for (const cand of [20, 30, 40, 50]) {
        const a = Math.max(Math.ceil(minF / cand) * cand, Math.floor(loF / cand) * cand);
        const b = Math.min(Math.floor(maxF / cand) * cand, Math.ceil(hiF / cand) * cand);
        const cnt = Math.round((b - a) / cand) + 1;
        stepF = cand; sLoF = a; sHiF = b;
        if (cnt >= 4 && cnt <= 7) break;
      }
      minDispC = clamp(fToC(sLoF), BIN_MIN_C, maxBinC - BIN_WIDTH_C);
      maxDispC = clamp(fToC(sHiF), minDispC + BIN_WIDTH_C, maxBinC);
      for (let tf = sLoF; tf <= sHiF + 1e-6; tf += stepF) {
        ticks.push({ c: fToC(tf), val: Math.round(tf) });
      }
    } else {
      let step = 30, sLo = BIN_MIN_C, sHi = maxBinC;
      for (const cand of [10, 15, 20, 30]) {
        const a = Math.max(BIN_MIN_C, Math.floor(lo / cand) * cand);
        const b = Math.min(maxBinC, Math.ceil(hi / cand) * cand);
        const cnt = Math.floor((b - a) / cand) + 1;
        step = cand; sLo = a; sHi = b;
        if (cnt >= 4 && cnt <= 7) break;
      }
      minDispC = sLo; maxDispC = sHi;
      const first = Math.ceil(sLo / step) * step;
      for (let deg = first; deg <= sHi + 1e-6; deg += step) {
        ticks.push({ c: deg, val: deg });
      }
    }

    const padL = 16, padR = 16, padT = 18, padB = 22;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(48, H - padT - padB);
    const spanC = Math.max(1e-6, maxDispC - minDispC);
    const xOfC = (c) => padL + clamp((c - minDispC) / spanC, 0, 1) * pw;

    // Faint vertical gridlines
    ctx.strokeStyle = '#475e551f';
    ctx.lineWidth = 1;
    for (const tk of ticks) {
      const tx = Math.round(xOfC(tk.c)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(tx, padT);
      ctx.lineTo(tx, padT + ph);
      ctx.stroke();
    }

    // Comfort band
    const xLo = xOfC(state.params.loC);
    const xHi = xOfC(state.params.hiC);
    ctx.fillStyle = '#17594421';
    ctx.fillRect(xLo, padT, Math.max(2, xHi - xLo), ph);
    ctx.strokeStyle = '#1759448c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xLo, padT); ctx.lineTo(xLo, padT + ph);
    ctx.moveTo(xHi, padT); ctx.lineTo(xHi, padT + ph);
    ctx.stroke();

    // Comfort band bound labels
    ctx.fillStyle = '#175944';
    ctx.font = 'bold 10px "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    if (xHi - xLo < 38) {
      ctx.fillText(`${fmtDeg(state.params.loC)}–${fmtDeg(state.params.hiC)}°`, clamp((xLo + xHi) * 0.5, padL + 22, W - padR - 22), 3);
    } else {
      ctx.fillText(`${fmtDeg(state.params.loC)}°`, clamp(xLo, padL + 12, W - padR - 12), 3);
      ctx.fillText(`${fmtDeg(state.params.hiC)}°`, clamp(xHi, padL + 12, W - padR - 12), 3);
    }

    // Baseline & ticks
    ctx.strokeStyle = '#475e5555';
    ctx.beginPath();
    ctx.moveTo(padL, padT + ph + 0.5);
    ctx.lineTo(padL + pw, padT + ph + 0.5);
    for (const tk of ticks) {
      const tx = Math.round(xOfC(tk.c)) + 0.5;
      ctx.moveTo(tx, padT + ph + 0.5);
      ctx.lineTo(tx, padT + ph + 4);
    }
    ctx.stroke();

    let maxP = 0.04;
    for (const pr of profiles) {
      for (let b = 0; b < N_BINS; b++) {
        if (BIN_CENTERS[b] >= minDispC && BIN_CENTERS[b] <= maxDispC && pr.pdf[b] > maxP) {
          maxP = pr.pdf[b];
        }
      }
    }

    for (const pr of profiles) {
      const pts = [];
      for (let b = 0; b < N_BINS; b++) {
        const c = BIN_CENTERS[b];
        if (c < minDispC - BIN_WIDTH_C || c > maxDispC + BIN_WIDTH_C) continue;
        const x = xOfC(c);
        const y = padT + ph - (pr.pdf[b] / maxP) * (ph - 4);
        pts.push([x, y]);
      }
      if (pts.length < 2) continue;

      ctx.beginPath();
      ctx.moveTo(pts[0][0], padT + ph);
      for (let k = 0; k < pts.length; k++) {
        if (k === 0) ctx.lineTo(pts[k][0], pts[k][1]);
        else {
          const mx = (pts[k - 1][0] + pts[k][0]) * 0.5;
          ctx.quadraticCurveTo(pts[k - 1][0], pts[k - 1][1], mx, (pts[k - 1][1] + pts[k][1]) * 0.5);
        }
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.lineTo(last[0], padT + ph);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(pr.color, 0.09);
      ctx.fill();

      ctx.beginPath();
      for (let k = 0; k < pts.length; k++) {
        if (k === 0) ctx.moveTo(pts[k][0], pts[k][1]);
        else {
          const mx = (pts[k - 1][0] + pts[k][0]) * 0.5;
          ctx.quadraticCurveTo(pts[k - 1][0], pts[k - 1][1], mx, (pts[k - 1][1] + pts[k][1]) * 0.5);
        }
      }
      ctx.lineTo(last[0], last[1]);
      ctx.strokeStyle = pr.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Uniform X-axis ticks with unit suffix on rightmost tick
    ctx.font = '10px "Segoe UI", sans-serif';
    ctx.fillStyle = '#52615a';
    ctx.textBaseline = 'top';
    for (let i = 0; i < ticks.length; i++) {
      const tk = ticks[i];
      const tx = xOfC(tk.c);
      const isLast = i === ticks.length - 1;
      const lbl = isLast ? `${tk.val}${unit}` : `${tk.val}°`;
      if (tx < padL + 10) ctx.textAlign = 'left';
      else if (tx > padL + pw - (isLast ? 22 : 12)) ctx.textAlign = 'right';
      else ctx.textAlign = 'center';
      ctx.fillText(lbl, clamp(tx, 4, W - 4), padT + ph + 6);
    }
  }

  renderThermalBars(profiles) {
    const el = this.$('cmpThermalBars');
    if (!el) return;
    el.innerHTML = profiles.map((pr) => {
      const cPct = clamp(pr.coldPct, 0, 100);
      const mPct = clamp(pr.comfPct, 0, 100);
      const hPct = clamp(pr.hotPct, 0, 100);
      const [cold,comf,hot] = shareLabels(cPct,mPct,hPct);
      const [wc,wm,wh] = [cPct,mPct,hPct];
      return `<div class="cmp-tbar-item">
        <div class="cmp-tbar-head">
          <span class="cmp-tbar-name"><i class="cmp-dot" style="background:${pr.color}"></i><b>${escapeHtml(pr.shortName)}</b></span>
          <span class="cmp-tbar-nums">
            <span style="color:#335f78">${this.t('cmp.cold')} ${cold}%</span> ·
            <span style="color:#175944">${this.t('cmp.comf')} ${comf}%</span> ·
            <span style="color:#a34a29">${this.t('cmp.hot')} ${hot}%</span>
          </span>
        </div>
        <div class="cmp-tbar-track">
          ${wc > 0.3 ? `<span class="cmp-seg-cold" style="width:${wc.toFixed(1)}%"></span>` : ''}
          ${wm > 0.3 ? `<span class="cmp-seg-comf" style="width:${wm.toFixed(1)}%"></span>` : ''}
          ${wh > 0.3 ? `<span class="cmp-seg-hot" style="width:${wh.toFixed(1)}%"></span>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  _buildTableRows(profiles) {
    const { state, I18N, scoreToTextCss, scoreToCss } = this.deps;
    const textCol = scoreToTextCss || scoreToCss;
    const anyMultiZone = profiles.some((pr) => pr.zoneCount > 1);
    const hasOutdoor = state.params.mode !== 'thermal';

    const rows = [
      {
        label: this.t('cmp.row.score'),
        better: 'high',
        vals: profiles.map((pr) => pr.score),
        fmt: (v) => Number.isFinite(v) ? `<b style="color:${textCol(v)}">${v.toFixed(2)}</b>` : '—',
      },
      {
        label: this.t('cmp.row.rank'),
        better: 'low',
        vals: profiles.map((pr) => (pr.rank != null ? pr.rank : NaN)),
        fmt: (v) => Number.isFinite(v) ? `#${Math.round(v)}` : '—',
      },
      {
        label: this.t('cmp.row.comfPct'),
        better: 'high',
        vals: profiles.map((pr) => pr.comfPct),
        fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)}%` : '—',
      },
      {
        label: this.t('cmp.row.coldLoss'),
        better: 'low',
        vals: profiles.map((pr) => pr.coldLoss),
        fmt: (v) => Number.isFinite(v) ? v.toFixed(1) : '—',
      },
      {
        label: this.t('cmp.row.heatLoss'),
        better: 'low',
        vals: profiles.map((pr) => pr.heatLoss),
        fmt: (v) => Number.isFinite(v) ? v.toFixed(1) : '—',
      },
      {
        label: this.t('cmp.row.bestMonth'),
        better: 'high',
        vals: profiles.map((pr) => pr.bestMonth?.sc ?? NaN),
        fmt: (v, idx) => {
          const bm = profiles[idx].bestMonth;
          return bm ? `${I18N.monthShort(bm.m)} (${bm.sc.toFixed(1)})` : '—';
        },
      },
      {
        label: this.t('cmp.row.worstMonth'),
        better: 'high',
        vals: profiles.map((pr) => pr.worstMonth?.sc ?? NaN),
        fmt: (v, idx) => {
          const wm = profiles[idx].worstMonth;
          return wm ? `${I18N.monthShort(wm.m)} (${wm.sc.toFixed(1)})` : '—';
        },
      },
      {
        label: this.t('cmp.row.swing'),
        better: 'low',
        vals: profiles.map((pr) => pr.seasonRange),
        fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)}` : '—',
      },
      {
        label: this.t('cmp.row.comfortMonths'),
        better: 'high',
        vals: profiles.map((pr) => (pr.monthlyLoadedCount >= 12 ? pr.comfortMonths : NaN)),
        fmt: (v) => Number.isFinite(v) ? `${Math.round(v)} / 12` : '—',
      },
    ];

    if (hasOutdoor) {
      rows.push(
        {
          label: this.t('cmp.row.rainLoss'),
          better: 'low',
          vals: profiles.map((pr) => pr.losses?.rain ?? NaN),
          fmt: (v) => Number.isFinite(v) ? v.toFixed(1) : '—',
        },
        {
          label: this.t('cmp.row.days2'),
          better: 'high',
          vals: profiles.map((pr) => pr.days2),
          fmt: (v) => Number.isFinite(v) ? `${v.toFixed(0)} d` : '—',
        },
        {
          label: this.t('cmp.row.trip3d'),
          better: 'high',
          vals: profiles.map((pr) => pr.trip2plus),
          fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)}%` : '—',
        },
      );
    }

    rows.push(
      {
        label: this.t('cmp.row.pm25'),
        better: 'low',
        vals: profiles.map((pr) => pr.pm25),
        fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)} μg/m³` : '—',
      },
      {
        label: this.t('cmp.row.elev'),
        better: null,
        vals: profiles.map((pr) => pr.elevM),
        fmt: (v) => Number.isFinite(v) ? `${Math.round(v)} m` : '—',
      },
      {
        label: this.t('cmp.row.hotNights'),
        better: 'low',
        vals: profiles.map((pr) => pr.hotNights),
        fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)}` : '—',
      },
      {
        label: this.t('cmp.row.dryness'),
        better: 'low',
        vals: profiles.map((pr) => pr.rhBelow30 * 100),
        fmt: (v) => Number.isFinite(v) ? `${v.toFixed(1)}%` : '—',
      },
    );

    if (anyMultiZone) {
      rows.push(
        {
          label: this.t('cmp.row.top30'),
          better: 'high',
          vals: profiles.map((pr) => pr.top30Score),
          fmt: (v) => Number.isFinite(v) ? v.toFixed(2) : '—',
        },
        {
          label: this.t('cmp.row.all100'),
          better: 'high',
          vals: profiles.map((pr) => pr.all100Score),
          fmt: (v) => Number.isFinite(v) ? v.toFixed(2) : '—',
        },
      );
    }

    return rows;
  }

  renderTable(profiles) {
    const wrap = this.$('cmpTableWrap');
    if (!wrap) return;
    const rows = this._buildTableRows(profiles);

    const headCols = profiles.map((pr, idx) => `
      <th style="border-top:3px solid ${pr.color}">
        <button type="button" class="cmp-th-city" data-cmp-fly="${escapeHtml(pr.key)}" title="${escapeHtml(this.t('cmp.flyTip'))}">
          <span class="cmp-th-top"><i class="cmp-dot" style="background:${pr.color}"></i><b>${escapeHtml(pr.shortName)}</b></span>
          <small>${escapeHtml(pr.country)}</small>
          <span class="cmp-tag">${escapeHtml(this.t(pr.archetypeKey))}</span>
        </button>
      </th>
    `).join('');

    const bodyRows = rows.map((row) => {
      const finiteVals = row.vals.filter((v) => Number.isFinite(v));
      let bestTarget = null;
      if (profiles.length >= 2 && finiteVals.length >= 2 && row.better) {
        bestTarget = row.better === 'high' ? Math.max(...finiteVals) : Math.min(...finiteVals);
      }
      const cells = row.vals.map((v, idx) => {
        const isBest = bestTarget != null && Number.isFinite(v) && Math.abs(v - bestTarget) < 1e-4;
        return `<td class="${isBest ? 'cmp-best' : ''}">${row.fmt(v, idx)}</td>`;
      }).join('');
      return `<tr><th>${escapeHtml(row.label)}</th>${cells}</tr>`;
    }).join('');

    wrap.innerHTML = `<table class="cmp-table">
      <thead><tr><th>${escapeHtml(this.t('cmp.table.metric'))}</th>${headCols}</tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>`;
  }

  flyToItem(key) {
    const { state, selectCityEntry, selectGazetteerCity, renderDnaCard, engine3d, overlay } = this.deps;
    const item = state.compareList.find((x) => x.key === key);
    if (!item) return;
    this.closeModal();
    if (item.kind === 'city' && item.city) {
      const rankedHit = state.rankedById.get(item.city.id);
      if (rankedHit) {
        selectCityEntry(rankedHit, true);
      } else {
        selectGazetteerCity(item.city, true);
      }
      return;
    }
    if (item.kind === 'gaz' && item.city) {
      selectGazetteerCity(item.city, true);
      return;
    }
    state.selectedCity = null;
    state.selectedZoneIdx = -1;
    const zd = this.$('zoneDrawer');
    if (zd) zd.hidden = true;
    overlay.setSelectedCity(null);
    state.probe = {
      row: item.row,
      col: item.col,
      cityId: null,
      entry: null,
      zoneIdx: null,
      clickLatLon: [item.lat, item.lon],
      demElev: item.elevOverrideM ?? null,
    };
    overlay.setProbe(item.lat, item.lon);
    renderDnaCard(item.row, item.col, null, null, null, [item.lat, item.lon], item.elevOverrideM ?? null);
    this.deps.navigateTo(item.lat, item.lon, 0.12, Math.max(engine3d.pitch, 42), engine3d.heading, 780);
  }

  _searchCandidates(rawQuery) {
    const q = fold(rawQuery.trim());
    if (!q) return [];
    const {state,overlay,I18N,scoreCity} = this.deps;
    const matches = findCities(state,I18N,q);
    const list = matches.map(({city,rank}) => ({
      type:'city', key:this.keyForCity(city), id:city.id, city,
      name:I18N.cityDisplayName(city), country:I18N.countryName(city),
      score:rank?.score ?? scoreCity(city),
    }));
    // Supplement city results only with distinct, unmapped places.
    if (list.length < 12) {
      const seen = new Set(list.map(({city})=>city.iso3+'|'+fold(I18N.cityName(city))));
      const {matches:matchesCity} = cityMatcher(I18N,q);
      for (const {city} of overlay.gazetteerEntries) {
        if (!city || state.byAlias.has(city.id) || !matchesCity(city)) continue;
        const name = I18N.cityName(city), id = city.iso3+'|'+fold(name);
        if (seen.has(id)) continue;
        seen.add(id);
        list.push({type:'gaz',key:this.keyForGazetteer(city),city,name,
          country:I18N.countryName(city),score:scoreCity(city)});
        if (list.length===12) break;
      }
    }
    return list;
  }

  _stepSuggestion(delta) {
    const items = this.$('cmpSearchDrop').querySelectorAll('[data-drop-idx]');
    if (!items.length) return;
    items[this._dropActiveIdx]?.classList.remove('active');
    this._dropActiveIdx = (this._dropActiveIdx + delta + items.length) % items.length;
    const next = items[this._dropActiveIdx];
    next.classList.add('active');
    next.scrollIntoView({block:'nearest'});
  }

  _renderSearchDropdown() {
    const inp = this.$('cmpSearchInput');
    const drop = this.$('cmpSearchDrop');
    if (!inp || !drop) return;
    const list = this._searchCandidates(inp.value);
    if (!inp.value.trim() || !list.length) {
      this._lastDropItems = [];
      this._dropActiveIdx = -1;
      drop.hidden = !inp.value.trim() ? true : false;
      if (!inp.value.trim()) {
        drop.innerHTML = '';
        return;
      }
      drop.innerHTML = `<div class="cmp-drop-empty">${escapeHtml(this.t('rank.noMatch'))}</div>`;
      return;
    }
    this._lastDropItems = list;
    this._dropActiveIdx = 0;
    const textCol = this.deps.scoreToTextCss || this.deps.scoreToCss;
    drop.hidden = false;
    drop.innerHTML = list.map((it, idx) => {
      const added = this.hasKey(it.key);
      const col = added ? this.getColorForKey(it.key) : '';
      const scStr = Number.isFinite(it.score) ? it.score.toFixed(1) : '—';
      const scCss = Number.isFinite(it.score) ? textCol(it.score) : '#52615a';
      const actCls = idx === this._dropActiveIdx ? ' active' : '';
      return `<button type="button" class="cmp-drop-row${added ? ' added' : ''}${actCls}" data-drop-idx="${idx}">
        <span class="cmp-drop-name"><b>${escapeHtml(it.name)}</b><small>${escapeHtml(it.country)}</small></span>
        <span class="cmp-drop-right">
          <span style="color:${scCss}">${scStr}</span>
          <span class="cmp-drop-act" style="${col ? `background:${col};color:#fffef9;border-color:${col}` : ''}">${added ? '✓' : '+'}</span>
        </span>
      </button>`;
    }).join('');
  }

  _handleMonthlyHover(e) {
    const cv = this.$('cmpMonthlyCanvas');
    const tip = this.$('cmpMonthlyTip');
    if (!cv || !tip || !cv._plotGeom) return;
    const rect = cv.getBoundingClientRect();
    const { padL, pw, profiles } = cv._plotGeom;
    const relX = e.clientX - rect.left - padL;
    if (relX < -14 || relX > pw + 14) {
      this._hideMonthlyHover();
      return;
    }
    const mi = clamp(Math.round((relX / pw) * 11), 0, 11);
    if (mi !== this._hoverMonthIdx) {
      this._hoverMonthIdx = mi;
      this.drawMonthlyComparison(profiles);
    }

    const rows = profiles
      .map((pr) => ({
        name: pr.shortName,
        color: pr.color,
        sc: pr.monthlyLoaded[mi] === 1 ? pr.monthlyScores[mi] : NaN,
      }))
      .filter((r) => Number.isFinite(r.sc))
      .sort((a, b) => b.sc - a.sc);

    if (!rows.length) {
      tip.hidden = true;
      return;
    }

    tip.hidden = false;
    tip.innerHTML = `<div class="cmp-tip-head">${escapeHtml(this.deps.I18N.monthShort(mi + 1))}</div>` +
      rows.map((r) => `<div class="cmp-tip-row">
        <span><i class="cmp-dot" style="background:${r.color}"></i>${escapeHtml(r.name)}</span>
        <b>${r.sc.toFixed(1)}</b>
      </div>`).join('');

    const box = cv.parentElement.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let tx = e.clientX - box.left + 12;
    if (tx + tipRect.width > box.width - 6) tx = Math.max(6, e.clientX - box.left - tipRect.width - 12);
    const ty = clamp(e.clientY - box.top - tipRect.height * 0.5, 6, Math.max(6, box.height - tipRect.height - 6));
    tip.style.left = `${Math.round(tx)}px`;
    tip.style.top = `${Math.round(ty)}px`;
  }

  _hideMonthlyHover() {
    const tip = this.$('cmpMonthlyTip');
    if (tip) tip.hidden = true;
    if (this._hoverMonthIdx !== -1) {
      this._hoverMonthIdx = -1;
      if (this._lastProfiles.length && this.isOpen()) {
        this.drawMonthlyComparison(this._lastProfiles);
      }
    }
  }

  bindUI() {
    if (this._bound) return;
    this._bound = true;

    this.$('btnCompareOpen')?.addEventListener('click', () => this.openModal());
    this.$('btnTrayCompare')?.addEventListener('click', () => this.openModal());
    this.$('btnTrayClear')?.addEventListener('click', () => this.clearAll());
    this.$('btnCmpClose')?.addEventListener('click', () => this.closeModal());
    this.$('btnCmpClear')?.addEventListener('click', () => this.clearAll());
    this.$('btnCmpExport')?.addEventListener('click', () => this.deps.openExport(this));

    this.$('compareTrayChips')?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-cmp-rm]');
      if (rm) {
        e.stopPropagation();
        this.removeByKey(rm.dataset.cmpRm);
        return;
      }
      const go = e.target.closest('[data-cmp-open]');
      if (go) this.flyToItem(go.dataset.cmpOpen);
    });

    this.$('cmpRetry').onclick=()=>{
      delete this._failedMonthlyAt[this.deps.state.params.mode];
      this.renderModal();
    };
    this.$('cmpSelectedBar')?.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-cmp-rm]');
      if (rm) {
        e.stopPropagation();
        this.removeByKey(rm.dataset.cmpRm);
        return;
      }
      const fly = e.target.closest('[data-cmp-fly]');
      if (fly) this.flyToItem(fly.dataset.cmpFly);
    });

    this.$('cmpTableWrap')?.addEventListener('click', (e) => {
      const fly = e.target.closest('[data-cmp-fly]');
      if (fly) this.flyToItem(fly.dataset.cmpFly);
    });

    this.$('cmpModeSwitch')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      this.deps.switchMode(btn.dataset.mode);
    });
    this.$('cmpRuleSwitch')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rule]');
      if (!btn) return;
      this.deps.setCityRule?.(btn.dataset.rule);
    });

    this.$('cmpPresetsRow')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmp-preset]');
      if (!btn) return;
      this.applyPreset(btn.dataset.cmpPreset);
    });

    const inp = this.$('cmpSearchInput');
    const drop = this.$('cmpSearchDrop');
    if (inp && drop) {
      this.$('compareDialog').addEventListener('close', () => this._dismissSearch(true));
      inp.addEventListener('input', () => this._renderSearchDropdown());
      inp.addEventListener('focus', () => {
        if (inp.value.trim()) this._renderSearchDropdown();
      });
      inp.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Escape') {
          if (!drop.hidden || inp.value) {
            e.preventDefault();
            e.stopPropagation();
            this._dismissSearch(true);
          }
        } else if (e.key === 'ArrowDown' && this._lastDropItems?.length) {
          e.preventDefault();
          this._stepSuggestion(1);
        } else if (e.key === 'ArrowUp' && this._lastDropItems?.length) {
          e.preventDefault();
          this._stepSuggestion(-1);
        } else if (e.key === 'Enter' && this._lastDropItems?.length) {
          e.preventDefault();
          const pickIdx = this._dropActiveIdx >= 0 && this._dropActiveIdx < this._lastDropItems.length ? this._dropActiveIdx : 0;
          const chosen = this._lastDropItems[pickIdx];
          if (chosen.type === 'city') this.toggleCityById(chosen.id);
          else this.toggleGazetteerCity(chosen.city);
          this._dismissSearch(true);
        }
      });
      drop.addEventListener('click', (e) => {
        const row = e.target.closest('[data-drop-idx]');
        if (!row) return;
        const item = this._lastDropItems?.[Number(row.dataset.dropIdx)];
        if (!item) return;
        if (item.type === 'city') this.toggleCityById(item.id);
        else this.toggleGazetteerCity(item.city);
        this._dismissSearch(true);
      });
      this.$('compareDialog')?.addEventListener('click', (e) => {
        if (!drop.hidden && !e.target.closest('.cmp-search-wrap')) this._dismissSearch();
      });
    }

    const dlg = this.$('compareDialog');
    if (dlg) {
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) this.closeModal();
      });
      window.addEventListener('resize', () => {
        if (!this.isOpen() || !this._lastProfiles.length) return;
        cancelAnimationFrame(this._resizeRaf);
        this._resizeRaf = requestAnimationFrame(() => {
          if (!this.isOpen() || !this._lastProfiles.length) return;
          this.drawMonthlyComparison(this._lastProfiles);
          this.drawRadarComparison(this._lastProfiles);
          this.drawUtciComparison(this._lastProfiles);
        });
      });
    }

    const mCv = this.$('cmpMonthlyCanvas');
    if (mCv) {
      mCv.addEventListener('mousemove', (e) => this._handleMonthlyHover(e));
      mCv.addEventListener('click', (e) => this._handleMonthlyHover(e));
      this.$('compareDialog').addEventListener('pointerdown', (e) => {
        if (e.target !== mCv) this._hideMonthlyHover();
      });
      mCv.addEventListener('mouseleave', () => this._hideMonthlyHover());
    }

    this.renderTray();
    this.renderDnaCompareState();
  }
}
