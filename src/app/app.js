import {manifestReady} from '../data/startup.js';
import {readFrame,restorePlace} from './bookmark.js';
import {installExport} from '../export/dialog.js';
import {rankingProgress} from './progress.js';
import {ClimateSource,loadProjection} from '../data/climate_source.js';
import {TiledCdf} from '../../grid/tiled_cdf.mjs';
import {centres,scopeOptions,subset,populationMin,cityIndex,cityMatcher} from './centres.js';
import {shareLabels} from './percentages.js';
import {fetchPointSeries} from '../data/rhythm.js';
import {installExplorer, viewportInsets} from './explorer.js?v=20261226b';
/**
 * Main application controller for Global 3D Thermal Comfort Earth v2.
 * Supports top-of-leftDock 3-mode selector: 体感舒适 | 旅游 | 宜居,
 * progressive-disclosure parameter panels, localized labels and place names,
 * Option 2 global 0.25-deg shards, and smooth 3D relief.
 */
export function initEarthApp(deps) {
  const {
    shardCache,
    TerrainStore,
    GpuClimateCompute,
    ComfortEngine,
    getBinConfig,
    scoreToRGB,
    scoreToCss,
    scoreToTextCss,
    selectedMonthIndices,
    weekToMonthBracket,
    GlobeEngine3D,
    GlobeOverlay,
    GeoTaxonomy,
    EarthI18N,
    CityCompareController,
  } = deps;

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cToF = (c) => (c * 9) / 5 + 32;
  const fToC = (f) => (f - 32) * (5 / 9);
  const I18N = EarthI18N;
  const t = (k, vars) => I18N.t(k, vars);

  I18N.initLang();

  const THERMAL_PRESETS = {
    standard: { low: 9,  high: 26,   start: 1,  end: 12, slope: 'standard', cw: 1.0, hw: 1.0 },
    li13:     { low: 13, high: 26,   start: 1,  end: 12, slope: 'steep',    cw: 1.0, hw: 1.0 },
    warm:     { low: 13, high: 29.5, start: 1,  end: 12, slope: 'standard', cw: 1.0, hw: 1.0 },
    cool:     { low: 7,  high: 23,   start: 1,  end: 12, slope: 'standard', cw: 1.0, hw: 1.0 },
    winter:   { low: 15, high: 28,   start: 12, end: 2,  slope: 'steep',    cw: 1.5, hw: 1.0 },
    summer:   { low: 12, high: 25,   start: 6,  end: 8,  slope: 'standard', cw: 0.8, hw: 1.5 },
  };

  const TRAVEL_PRESETS = {
    official: { low: 13, high: 26, start: 1,  end: 12, duration: 0, rainRule: 'shower', clock: 'activity', airWeight: 0.0, altExp: 1, altStartM: 2000, rainWeight: 1.0 },
    spring:   { low: 13, high: 26, start: 3,  end: 5,  duration: 0, rainRule: 'shower', clock: 'activity', airWeight: 0.0, altExp: 1, altStartM: 2000, rainWeight: 1.0 },
    summer:   { low: 13, high: 26, start: 7,  end: 8,  duration: 0, rainRule: 'shower', clock: 'activity', airWeight: 0.0, altExp: 1, altStartM: 2000, rainWeight: 1.0 },
    autumn:   { low: 13, high: 26, start: 9,  end: 11, duration: 0, rainRule: 'shower', clock: 'activity', airWeight: 0.0, altExp: 1, altStartM: 2000, rainWeight: 1.0 },
    winter:   { low: 13, high: 26, start: 12, end: 2,  duration: 0, rainRule: 'shower', clock: 'activity', airWeight: 0.0, altExp: 1, altStartM: 2000, rainWeight: 1.0 },
  };

  const LIVABLE_PRESETS = {
    official:  { low: 13, high: 26, start: 1, end: 12, airWeight: 0.20, altExp: 2, altStartM: 2000, toughWeight: 0.0,  hotNightWeight: 0.0, dryWeight: 0.0, rainWeight: 1.0 },
    cleanair:  { low: 13, high: 26, start: 1, end: 12, airWeight: 0.40, altExp: 2, altStartM: 2000, toughWeight: 0.0,  hotNightWeight: 0.0, dryWeight: 0.0, rainWeight: 1.0 },
    hotnights: { low: 13, high: 26, start: 1, end: 12, airWeight: 0.20, altExp: 2, altStartM: 2000, toughWeight: 0.0,  hotNightWeight: 1.4, dryWeight: 0.0, rainWeight: 1.0 },
    tough:     { low: 13, high: 26, start: 1, end: 12, airWeight: 0.20, altExp: 2, altStartM: 2000, toughWeight: 0.35, hotNightWeight: 0.0, dryWeight: 0.0, rainWeight: 1.0 },
    noalt:     { low: 13, high: 26, start: 1, end: 12, airWeight: 0.20, altExp: 0, altStartM: 2000, toughWeight: 0.0,  hotNightWeight: 0.0, dryWeight: 0.0, rainWeight: 1.0 },
  };

  const BOOKMARKS = {
    globe:      { lat: 25.0,  lon: 94.0,   dist: 2.35,  pitch: 12, heading: 0 },
    yunnan:     { lat: 26.8,  lon: 99.6,   dist: 0.048, pitch: 66, heading: -22 },
    andes:      { lat: -0.25, lon: -78.5,  dist: 0.045, pitch: 65, heading: 28 },
    alps:       { lat: 46.5,  lon: 8.0,    dist: 0.042, pitch: 66, heading: 14 },
    socal:      { lat: 33.4,  lon: -117.3, dist: 0.055, pitch: 58, heading: 18 },
    antarctica: { lat: -76.0, lon: 20.0,   dist: 1.35,  pitch: 18, heading: 0 },
  };

  const ALL_DYNAMIC_CONTROL_IDS = [
    'rowDuration', 'rowRainRule', 'rowClock',
    'rowTiming', 'rowRoutineBadge', 'rowRainW',
    'rowAirW', 'rowAltExp', 'rowAltStart',
    'thermalAdvGroup', 'livableTolGroup',
  ];

  const state = {
    params: {
      mode: 'thermal', // 'thermal' | 'travel' | 'livable'
      method: 'comfort', // 'comfort' | 'windows'
      unit: 'C',
      loC: 9,
      hiC: 26,
      start: 1,
      end: 12,
      years: '2006-2025',
      slope: 'standard',
      cw: 1.0,
      hw: 1.0,
      duration: 0,
      rainRule: 'shower',
      clock: 'activity',
      timing: 'free',
      rainWeight: 1.0,
      airWeight: 0.0,
      altExp: 0,
      altStartM: 2000,
      toughWeight: 0.0,
      hotNightWeight: 0.0,
      dryWeight: 0.0,
    },
    leftTab: 'config', // 'config' | 'visual'
    rankView: 'cities', // 'cities' | 'countries'
    sortDir: 'desc',    // 'desc' | 'asc'
    viewportOnly: false,
    geoRegion: 'all',
    geoCountry: 'all',
    cityRule: 'all100', // 'top30' | 'all100' | 'max'
    scope: 'all',
    search: '',
    shownLimit: 60,
    catalogCities: [],
    catalogById: new Map(),
    ranked: [],
    filtered: [],
    rankedCountries: [],
    filteredCountries: [],
    gazetteerMatches: [],
    selectedCity: null,
    selectedZoneIdx: -1,
    probe: null,
    compareList: [],
    animTimer: 0,
    animPlaying: false,
    animSession: 0,
    computeSeq: 0,
    ranksPending: true,
    weeklyMode: false,
    currentWeek: 1,
    weekSpeed: 1,
    _preWeeklyRange: null,
    _gpuFastDragActive: false,
    rankedById: new Map(),
    byAlias: new Map(),
    lastTileCount: 0,
    lastVpCamKey: '',
    _settleTimer: 0,
    _vpTimer: 0,
    loadErrorMsg: null,
    gridStats: { ratio: 0, decodeMs: 0, cacheSource: '…', gridMs: 0 },
    dnaMonthlyLoading: new Map(),
    manifest: null,
  };

  function getOverlayLayout(W) {
    const {leftPad, rightPad} = viewportInsets();
    // Cache the projected control rectangles with the rest of the layout.
    const stage=$('stage').getBoundingClientRect();
    const obstacles=[];
    for(const control of document.querySelectorAll('.stage-tools,.hud-pill,#modeSwitch,#miniSwitch,#seasonClock,#weekBar')){
      const box=control.getBoundingClientRect();
      if(!box.width || !box.height || box.bottom<=stage.top || box.top>=stage.bottom)continue;
      obstacles.push([box.left-stage.left-4,box.top-stage.top-4,
        box.right-stage.left+4,box.bottom-stage.top+4]);
    }
    return {leftPad,rightPad,obstacles};
  }

  const engine3d = new GlobeEngine3D($('stage'), $('stars'), $('glCanvas'), {
    inputCanvas: $('glCanvas'),
    getViewportInsets: viewportInsets,
    onFrame: (tileCount, cam) => {
      if (cam.dist < .18 && !engine3d.camera.isMoving()) loadDetailVectors();
      overlay.draw();
      state.lastTileCount = tileCount;
      if (state.viewportOnly && !state.sharedFrame && cam && !$('exportDialog').open) {
        const {leftPad,rightPad} = viewportInsets();
        const key = [cam.lat,cam.lon,cam.dist,cam.pitch,engine3d.heading,
          engine3d.W,engine3d.H,leftPad,rightPad].join('|');
        if (key !== state.lastVpCamKey) {
          state.lastVpCamKey = key;
          clearTimeout(state._vpTimer);
          state._vpTimer = setTimeout(() => { if (state.viewportOnly) applyCityFilter(); }, 180);
        }
      }
    },
    onCameraChange: () => {
      $('rangePitch').value = Math.round(engine3d.pitch);
      $('pitchVal').textContent = Math.round(engine3d.pitch) + '°';
      const needle = $('compassNeedle');
      if (needle) needle.style.transform = `rotate(${(-engine3d.heading).toFixed(1)}deg)`;
      $('toolCompass')?.classList.toggle('rotated', Math.abs(engine3d.heading) > 1.0);
    },
    onSpinChange: (on) => $('toolSpin').classList.toggle('on', on),
    onHover: (x, y) => handleHover(x, y),
    onHoverOut: () => { $('hoverTip').hidden = true; $('glCanvas').style.cursor = ''; },
    onPick: (x, y) => handlePick(x, y),
  });

  const gpuClimate = GpuClimateCompute
    ? new GpuClimateCompute(engine3d.getContext(), engine3d.getClimateTexture(), scoreToRGB)
    : null;
  engine3d.setGpuClimate(gpuClimate);

  const cityElevM = (c) => (c && Number.isFinite(c.elev_m) ? c.elev_m : overlay.sampleElev(c.lat, c.lon));

  const scoreLatLonFast = (lat, lon) => {
    if (!state._gpuFastDragActive || state.weeklyMode) return overlay.sampleClimateScore(lat, lon);
    const { row, col, isLand } = nearestLandCellWithFallback(lat, lon);
    if (!isLand) return NaN;
    return comfort.scoreCellFull(row * 1440 + col, state.params).score;
  };

  function scoreCatalogCityFromGrid(city) {
    if (!city) return NaN;
    const cat = state.catalogById.get(city.id) || state.byAlias.get(city.id) || city;
    const ranked = state.rankedById.get(cat.id);
    if (ranked) return ranked.score;
    const p = state.params;
    const weeklyWeek = state.weeklyMode ? state.currentWeek : null;
    if (!cat.hasZones || !Array.isArray(cat.zones) || cat.zones.length === 0) {
      if (!playingMonths && p.altExp > 0 && Number.isFinite(cat.elev_m)) {
        const { row, col, isLand } = nearestLandCellWithFallback(cat.lat, cat.lon);
        const gridEl = comfort.elevGrid ? comfort.elevGrid[row * 1440 + col] : 0;
        if (isLand && (cat.elev_m > p.altStartM || gridEl > p.altStartM)) {
          const ovSc = comfort.scorePointWithElev(row, col, p, weeklyWeek, cat.elev_m);
          if (Number.isFinite(ovSc)) return ovSc;
        }
      }
      return scoreLatLonFast(cat.lat, cat.lon);
    }
    return scoreUnscopedCatalogCity(cat, weeklyWeek, true)?.score ?? NaN;
  }

  function scoreUnscopedCatalogCity(catCity, weeklyWeek = null, liteDiag = false) {
    if (!catCity || !catCity.hasZones || !Array.isArray(catCity.zones) || catCity.zones.length === 0) return null;
    const list = comfort.rankCities([catCity], state.cityRule, state.params, {
      weeklyWeek,
      season: playingMonths,
      useDirectEval: weeklyWeek == null,
      liteDiag,
      sortAsc: state.sortDir === 'asc',
      focusCityId: catCity.id,
    });
    const entry = list && list[0] ? list[0] : null;
    if (entry) entry._unscoped = true;
    return entry;
  }

  // A received viewport is fixed only until the user navigates elsewhere.
  function releaseExtent() {
    if (state.restoring || !state.sharedFrame) return;
    state.sharedFrame = null;
    state.lastVpCamKey = null;
    engine3d.requestRender();
  }

  function navigateTo(...args) {
    releaseExtent();
    engine3d.flyTo(...args);
  }

  function syncSelectedCityAfterRank(weeklyWeek = null, liteDiag = false) {
    // Closing the zone drawer can leave the city's details visible.
    const probe = state.probe;
    const city = state.selectedCity?.city ?? probe?.entry?.city;
    if (!city) return;
    const updated = state.rankedById.get(city.id) || scoreUnscopedCatalogCity(city, weeklyWeek, liteDiag);
    if (!updated) return;
    if (probe?.cityId === city.id) {
      probe.entry = updated;
      if (probe.zoneIdx == null) {
        const {row,col,zi} = updated.bestZone;
        state.selectedZoneIdx = zi;
        Object.assign(probe,{row,col});
        overlay.setProbe(90-row/4,-180+col/4);
      }
    }
    if (state.selectedCity) {
      state.selectedCity = updated;
      overlay.setSelectedCity(updated, state.selectedZoneIdx);
      renderZoneDrawer(updated);
    }
  }

  const overlay = new GlobeOverlay($('overlay'), engine3d, {
    getOverlayLayout,
    getLang: () => I18N.getLang(),
    translateCity: (c) => I18N.mapCityName(c),
    cityLabelKey: (c) => I18N.cityName(c),
    translateCountry: (o) => I18N.countryName(o),
    translateProvince: (o) => I18N.provinceName(o),
    scoreLatLon: scoreLatLonFast,
    scoreCity: scoreCatalogCityFromGrid,
  });
  const comfort = new ComfortEngine();

  function populateMonthSelects() {
    const s1 = $('selStartM'), s2 = $('selEndM');
    s1.innerHTML = '';
    s2.innerHTML = '';
    for (let m = 1; m <= 12; m++) {
      const label = I18N.monthShort(m);
      const o1 = document.createElement('option');
      o1.value = String(m); o1.textContent = label;
      s1.appendChild(o1);
      const o2 = document.createElement('option');
      o2.value = String(m); o2.textContent = label;
      s2.appendChild(o2);
    }
    s1.value = String(state.params.start);
    s2.value = String(state.params.end);
  }

  function placeControls(primaryIds, advIds) {
    const pSlot = $('primarySlot');
    const aSlot = $('advSlot');
    const priSet = new Set(primaryIds);
    const advSet = new Set(advIds);
    for (const id of ALL_DYNAMIC_CONTROL_IDS) {
      const el = $(id);
      if (!el) continue;
      if (!priSet.has(id) && !advSet.has(id)) {
        el.hidden = true;
        aSlot.appendChild(el);
      }
    }
    for (const id of primaryIds) {
      const el = $(id);
      if (el) { el.hidden = false; pSlot.appendChild(el); }
    }
    for (const id of advIds) {
      const el = $(id);
      if (el) { el.hidden = false; aSlot.appendChild(el); }
    }
  }

  function updateAdvSummary() {
    const p = state.params;
    const summaryEl = $('advSummary');
    if (!summaryEl) return;
    const parts = [];

    if (p.mode === 'thermal') {
      if (p.slope !== 'standard') parts.push(t('adv.slopeSteep'));
      if (Math.abs(p.cw - 1) > 0.05) parts.push(t('adv.cw', { v: p.cw.toFixed(1) }));
      if (Math.abs(p.hw - 1) > 0.05) parts.push(t('adv.hw', { v: p.hw.toFixed(1) }));
    } else if (p.mode === 'travel') {
      if (p.method === 'windows') {
        if (p.clock === 'daylight') parts.push(t('adv.daylight'));
      } else {
        if (p.slope !== 'steep') parts.push(t('adv.slopeStd'));
        if (Math.abs(p.cw - 1) > 0.05) parts.push(t('adv.cw', { v: p.cw.toFixed(1) }));
        if (Math.abs(p.hw - 1) > 0.05) parts.push(t('adv.hw', { v: p.hw.toFixed(1) }));
      }
      if (p.airWeight > 0.001) parts.push(t('adv.airW', { v: Math.round(p.airWeight * 100) }));
      if (p.altExp !== 1) parts.push(t('adv.altF', { v: p.altExp }));
      if (p.altStartM !== 2000) parts.push(t('adv.altStart', { v: p.altStartM }));
    } else {
      if (p.method === 'windows') {
        if (p.duration && p.duration !== 0) parts.push(`${p.duration}h`);
        if (p.rainRule && p.rainRule !== 'shower') parts.push(p.rainRule);
        if (p.clock === 'daylight') parts.push(t('adv.daylight'));
      } else {
        if (Math.abs(p.rainWeight - 1) > 0.05) parts.push(t('adv.rainW', { v: p.rainWeight.toFixed(1) }));
        if (p.slope !== 'steep') parts.push(t('adv.slopeStd'));
        if (Math.abs(p.cw - 1) > 0.05) parts.push(t('adv.cw', { v: p.cw.toFixed(1) }));
        if (Math.abs(p.hw - 1) > 0.05) parts.push(t('adv.hw', { v: p.hw.toFixed(1) }));
      }
      if (p.altStartM !== 2000) parts.push(t('adv.altStart', { v: p.altStartM }));
      if (p.toughWeight > 0.001) parts.push(t('adv.tough', { v: Math.round(p.toughWeight * 100) }));
      if (p.hotNightWeight > 0.001) parts.push(t('adv.hotN', { v: p.hotNightWeight.toFixed(1) }));
      if (p.dryWeight > 0.001) parts.push(t('adv.dry', { v: p.dryWeight.toFixed(1) }));
    }

    if (parts.length === 0) {
      summaryEl.textContent = t('adv.defaultTag');
      summaryEl.classList.remove('modified');
    } else {
      summaryEl.textContent = parts.slice(0, 3).join(' · ');
      summaryEl.classList.add('modified');
    }
  }

  function syncYearControl() {
    const p = state.params;
    // The five-year distributions cover whole years. Monthly climatology
    // always uses all observations, including while playing the seasons.
    const annual = p.mode==='thermal' && !state.weeklyMode && selectedMonthIndices(p.start,p.end).length===12;
    $('selYears').disabled = !annual;
    $('selYears').value = annual ? p.years : '2006-2025';
  }

  function syncModeVisibility() {
    const p = state.params;
    const isTh = p.mode === 'thermal';
    const isTr = p.mode === 'travel';
    const isLv = p.mode === 'livable';

    for (const b of $('modeSwitch').children) {
      const on = b.dataset.mode === p.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    for (const b of $('leftTabSwitch').children) {
      b.classList.toggle('on', b.dataset.tab === state.leftTab);
    }
    $('tabConfig').hidden = state.leftTab !== 'config';
    $('tabVisual').hidden = state.leftTab !== 'visual';

    for (const b of $('methodSwitch').children) {
      b.classList.toggle('on', b.dataset.method === p.method);
    }

    $('rightPanelTitle').textContent = rankTitle();
    $('legendLabel').textContent = t('legend.' + p.mode);
    $('rankColTitle').textContent = state.rankView === 'countries'
      ? t('rank.col.country')
      : t(isTh ? 'rank.col.thermal' : 'rank.col.outdoor');
    $('cityRuleSwitch').hidden = state.rankView === 'countries';
    $('modeHint').textContent = t('hint.' + p.mode);

    $('methodWrap').hidden = isTh;
    $('thermalPresets').hidden = !isTh;
    $('travelPresets').hidden = !isTr;
    $('livablePresets').hidden = !isLv;

    $('yearRow').hidden = !isTh;
    $('lblMonths').textContent = t(isLv ? 'lbl.monthsLivable' : 'lbl.months');

    // Place up to 2 key scenario controls visibly and tuck secondary knobs inside #advConfig
    if (isTh) {
      placeControls([], ['thermalAdvGroup']);
    } else if (isTr) {
      if (p.method === 'windows') {
        placeControls(['rowDuration', 'rowRainRule'], ['rowClock', 'rowAirW', 'rowAltExp', 'rowAltStart']);
      } else {
        placeControls(['rowTiming', 'rowRainW'], ['thermalAdvGroup', 'rowAirW', 'rowAltExp', 'rowAltStart']);
      }
    } else {
      if (p.method === 'windows') {
        placeControls(['rowAirW', 'rowAltExp'], ['rowDuration', 'rowRainRule', 'rowClock', 'rowAltStart', 'livableTolGroup']);
      } else {
        placeControls(['rowAirW', 'rowAltExp'], ['rowRoutineBadge', 'rowRainW', 'thermalAdvGroup', 'rowAltStart', 'livableTolGroup']);
      }
    }

    updateAdvSummary();
  }

  function syncSlidersUI() {
    const p = state.params;
    const isF = p.unit === 'F';
    const rLo = $('rangeLow'), rHi = $('rangeHigh');
    const lo = isF ? cToF(p.loC) : p.loC;
    const hi = isF ? cToF(p.hiC) : p.hiC;
    for (const range of [rLo,rHi]) {
      range.min = isF ? 43 : 6;
      range.max = isF ? 86 : 30;
      range.step = isF ? 1 : 0.5;
    }
    // Native thumbs snap to their step. Changing display units must never
    // round the scoring inputs, including the endpoint the user did not move.
    rLo.value = lo;
    rHi.value = hi;
    const label = value => Number(value.toFixed(1));
    rLo.setAttribute('aria-valuetext', label(lo) + ' °' + p.unit);
    rHi.setAttribute('aria-valuetext', label(hi) + ' °' + p.unit);
    $('bandReadout').textContent = label(lo) + '–' + label(hi) + ' °' + p.unit;
    const minAll = Number(rLo.min), maxAll = Number(rHi.max);
    const span = Math.max(1e-6, maxAll - minAll);
    const fracL = clamp((Number(rLo.value) - minAll) / span, 0, 1);
    const fracR = clamp((Number(rHi.value) - minAll) / span, 0, 1);
    $('bandFill').style.insetInlineStart = `calc(7.5px + (100% - 15px) * ${fracL.toFixed(5)})`;
    $('bandFill').style.width = `calc((100% - 15px) * ${Math.max(0, fracR - fracL).toFixed(5)})`;
    rLo.style.zIndex = Number(rLo.value) > (minAll + maxAll) * 0.5 ? '4' : '3';
    rHi.style.zIndex = '3';

    $('selStartM').value = String(p.start);
    $('selEndM').value = String(p.end);
    syncYearControl();
    $('selSlope').value = p.slope;
    $('rangeCw').value = p.cw;
    $('cwVal').textContent = p.cw.toFixed(1) + '×';
    $('rangeHw').value = p.hw;
    $('hwVal').textContent = p.hw.toFixed(1) + '×';

    $('selDuration').value = String(p.duration);
    $('selRainRule').value = p.rainRule;
    $('selClock').value = p.clock;
    $('selTiming').value = p.timing;
    $('rangeRainW').value = p.rainWeight;
    $('rainWVal').textContent = p.rainWeight.toFixed(1) + '×';

    $('rangeAirW').value = Math.round(p.airWeight * 100);
    $('airWVal').textContent = `${Math.round(p.airWeight * 100)}%`;
    $('selAltExp').value = String(p.altExp);
    $('selAltStart').value = String(p.altStartM);

    $('rangeToughW').value = Math.round(p.toughWeight * 100);
    $('toughWVal').textContent = `${Math.round(p.toughWeight * 100)}%`;
    $('rangeHotNW').value = p.hotNightWeight;
    $('hotNWVal').textContent = p.hotNightWeight.toFixed(1) + '×';
    $('rangeDryW').value = p.dryWeight;
    $('dryWVal').textContent = p.dryWeight.toFixed(1) + '×';

    syncModeVisibility();
  }

  function updateDataBadge() {
    if (state.loadErrorMsg) {
      $('dataModeBadge').textContent = t('badge.err', { msg: state.loadErrorMsg });
    } else if (state.manifest?.files?.outdoor) {
      $('dataModeBadge').textContent = t('badge.opt2');
    } else {
      $('dataModeBadge').textContent = t('badge.real');
    }
  }

  function updateSpotText(v) {
    $('spotVal').textContent = v > 0 ? t('spot.gte', { v }) : t('spot.all');
  }

  function renderCompareText() {
    cityCompare?.renderDnaCompareState();
  }

  let cityCompare = null;
  let langApplySeq = 0;

  async function applyLanguage(newLang) {
    const myLangSeq = ++langApplySeq;
    if (newLang) await I18N.setLang(newLang);
    if (myLangSeq !== langApplySeq) return;
    I18N.indexNames();
    const cur = I18N.getLang();
    if ($('langSelect')) $('langSelect').value = cur;
    I18N.applyDom();
    syncSortButton();
    scopeOptions($('selScope'),I18N.getLang(),state.scope);
    document.dispatchEvent(new Event('earth:lang'));
    populateMonthSelects();

    $('toggleLeft').textContent = t($('leftDock').classList.contains('collapsed') ? 'btn.expand' : 'btn.collapse');
    $('toggleRight').textContent = t($('rightDock').classList.contains('collapsed') ? 'btn.expand' : 'btn.collapse');
    $('btnPlayMonths').textContent = t(state.animPlaying ? 'btn.pauseSeasons' : 'btn.playSeasons');
    syncWeekButton();
    if ($('btnWeekSpeed')) $('btnWeekSpeed').textContent = `${state.weekSpeed}×`;
    updateSeasonClock(state.currentWeek);
    $('btnSmooth').textContent = t($('btnSmooth').classList.contains('on') ? 'btn.smooth' : 'btn.grid025');
    updateSpotText(Number($('rangeSpot').value));
    updateDataBadge();
    syncSlidersUI();
    populateGeoSelectors();
    applyCityFilter();

    if (state.selectedCity) {
      renderZoneDrawer(state.selectedCity);
    }
    if (state.probe && !state.animPlaying) {
      const entry = state.probe.entry || null;
      renderDnaCard(state.probe.row, state.probe.col, entry, state.probe.zoneIdx, state.probe.gazCity || null, state.probe.clickLatLon || null, state.probe.demElev ?? null);
    }
    renderCompareText();
    cityCompare?.onLanguageChanged();
    overlay.invalidateLabelCache();
    overlay.draw();
  }

  const loadGrid = shardCache.decodeGridAsync;
  let climate;

  async function prepareFields(seq, bracket = null) {
    watchLoading(seq);
    try {
      const data = await climate.prepare(state.params, bracket, (value,phase)=>advanceProgress(seq,value,phase));
      if (!data || seq !== state.computeSeq) return false;
      const outdoor = state.params.mode !== 'thermal';
      const windows = outdoor && state.params.method === 'windows';
      engine3d.gpuClimate?.trim(outdoor, windows);
      if (!windows) comfort.outBandLattice = null;
      comfort.activate(data);
      return true;
    } catch (error) {
      if (seq === state.computeSeq) {
        progress.cancel();
        state._gpuFastDragActive = false;
        if (state.animPlaying) stopSeasonPlayback(true);
        if (cityCompare?.isOpen()) cityCompare.closeModal();
        document.dispatchEvent(new CustomEvent('earth:error', {
          detail: {retry: state.ranked.length ? () => recomputeAll() : null},
        }));
        console.warn('Climate data unavailable', error);
      }
      return false;
    }
  }

  function formatWeekLabel(w) {
    const br = weekToMonthBracket(w);
    return t('week.fmt', {
      w: br.week,
      m: br.calMonth,
      mon: I18N.monthShort(br.calMonth),
      d: br.calDay,
    });
  }

  const WEEK_FRAME_MS = { 0.5: 160, 1: 80, 2: 42 };
  let playingMonths = null;
  let loadingMonths = null;
  const SEASON_COLORS = { winter: '#396080', spring: '#287353', summer: '#97691f', autumn: '#a34a29' };

  function updateSeasonClock(w) {
    const el = $('seasonClock');
    if (!el) return;
    if (!state.weeklyMode) {
      el.hidden = true;
      return;
    }
    const br = weekToMonthBracket(w);
    el.hidden = false;
    const label = formatWeekLabel(w);
    $('weekLabel').textContent = label;
    $('rangeWeek').setAttribute('aria-valuetext',label);
    if (loadingMonths != null) {
      $('scDate').textContent = t('badge.loading');
      $('scWeek').textContent = loadingMonths+' / 12';
      $('scProgress').style.width = (loadingMonths/12*100)+'%';
      return;
    }
    $('scDate').textContent = t('week.clockRange', {
      m0: br.startMonth,
      d0: br.startDay,
      mon0: I18N.monthShort(br.startMonth),
      m1: br.endMonth,
      d1: br.endDay,
      mon1: I18N.monthShort(br.endMonth),
    });
    $('scWeek').textContent = t('week.clockBadge', { w: br.week });
    $('scProgress').style.width = `${((br.week / 52) * 100).toFixed(1)}%`;
    const m = br.calMonth;
    const season = m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn';
    const dot = $('scDot');
    if (dot) dot.style.color = dot.style.background = SEASON_COLORS[season];
  }

  const progress = rankingProgress($('busy'),()=>I18N.getLang());
  function advanceProgress(seq,value,phase) {
    if (seq===state.computeSeq) progress.update(seq,value,phase);
  }
  function updateExportState() {
    const list=state.rankView==='countries'?state.filteredCountries:state.filtered;
    $('btnExport').disabled=state.ranksPending || state._gpuFastDragActive || !list.length;
  }
  function setRanksPending(pending) {
    state.ranksPending = pending;
    if (pending && cityCompare?.isOpen() && !state.animPlaying) cityCompare.renderModal();
    updateExportState();
    $('posterCity').disabled = $('shareCity').disabled = pending || state._gpuFastDragActive;
    $('posterCompare').disabled = $('btnCmpExport').disabled = pending || state._gpuFastDragActive || !state.compareList.length;
  }
  function watchLoading(seq) {
    const waiting = $('waiting');
    if (waiting.querySelector('.retryAction')) waiting.hidden = true;
    if (state.weeklyMode) progress.cancel();
    else progress.start(seq,state._gpuFastDragActive ? 220 : 75);
    setRanksPending(true);
  }

  function beginWeek(week) {
    // A weekly frame supersedes any queued preview, including its settle timer.
    cancelAnimationFrame(_fastRecomputeRaf);
    _fastRecomputeRaf = 0;
    clearTimeout(state._settleTimer);
    state._settleTimer = 0;
    state._gpuFastDragActive = false;
    state.computeSeq++;
    const p = state.params;
    const w = clamp(Math.round(week), 1, 52);
    if (!state._preWeeklyRange) {
      state._preWeeklyRange = { start: p.start, end: p.end };
    }
    state.weeklyMode = true;
    syncYearControl();
    state.currentWeek = w;
    const br = weekToMonthBracket(w);
    $('weekBar').hidden = false;
    $('stage')?.classList.add('week-open');
    $('rangeWeek').value = String(w);
    updateSeasonClock(w);
    return br;
  }

  async function applyWeeklyFrame(week) {
    if (state.animPlaying) stopSeasonPlayback(true);
    const br = beginWeek(week);
    const mySeq = state.computeSeq;
    if (!await prepareFields(mySeq, br) || !state.weeklyMode || mySeq !== state.computeSeq) return false;
    return drawWeek(br);
  }

  function drawWeek(br) {
    const w = br.week, p = state.params;
    const altPixelOn = p.mode !== 'thermal' && p.altExp > 0 && p.hotNightWeight <= 0 && p.dryWeight <= 0 && $('btnAltPixel').classList.contains('on');
    const res = comfort.computeWeeklyFrame(w, p, {
      skipAltitudeInTexture:altPixelOn, season:playingMonths || climate.readySeason(p),
    });
    if (!res.ok) return false;

    state.currentWeek = w;
    $('rangeWeek').value = String(w);
    updateSeasonClock(w);
    overlay.setClimateScoreGrid(comfort.gridScores, comfort.landMask025);
    state.gridStats.gridMs = res.ms;
    engine3d.altitudeShader = altPixelOn;
    engine3d.altExponent = p.altExp;
    engine3d.altStartM = p.altStartM;
    engine3d.updateClimateTexture(comfort.texRGBA);

    if (p.start !== br.calMonth || p.end !== br.calMonth) {
      p.start = p.end = br.calMonth;
      $('selStartM').value = $('selEndM').value = String(br.calMonth);
    }

    refreshRanks(w, Boolean(playingMonths), false);
    return true;
  }

  function refreshRanks(week = state.weeklyMode ? state.currentWeek : null, lite = false, reset = true) {
    if (!state.catalogCities.length) return;
    const previous = playingMonths && !state.ranksPending && !reset ? state.rankedById : null;
    lite ||= Boolean(playingMonths);
    state.liteRanks = lite;
    state.ranked = comfort.rankCities(activeCatalogSubset(), state.cityRule, state.params, {
      weeklyWeek: week, useDirectEval: week == null, liteDiag: lite,
      season: playingMonths, previous,
      sortAsc: state.sortDir === 'asc',
      focusCityId: state.selectedCity?.city?.id ?? state.probe?.cityId,
    });
    if (!previous) state.rankedById = new Map(state.ranked.map(r=>[r.city.id,r]));
    if (state.ranksPending) setRanksPending(false);
    applyCityFilter(reset, true);
    syncSelectedCityAfterRank(week, lite);
    if (!lite && state.probe) {
      const {row,col,entry,zoneIdx,gazCity,clickLatLon,demElev} = state.probe;
      renderDnaCard(row,col,entry,zoneIdx,gazCity,clickLatLon,demElev);
    }
    if (!lite || cityCompare?.isOpen()) cityCompare?.refresh();
    if (!playingMonths) overlay.draw(); // onFrame draws the updated texture and labels together.
  }

  function activeCatalogSubset() {
    return subset(state.catalogCities, state.scope);
  }

  function populateGeoSelectors() {
    const regEl = $('selGeoRegion');
    const ctyEl = $('selGeoCountry');
    const geo = GeoTaxonomy;
    if (!regEl || !ctyEl || !geo) return;
    const lang = I18N.getLang();

    const regionHtml = [
      `<option value="all">${escapeHtml(t('geo.global'))}</option>`,
      `<optgroup label="${escapeHtml(t('geo.continents'))}">`,
      ...geo.continentList(lang).map((c) => `<option value="${c.key}">${escapeHtml(c.label)}</option>`),
      `</optgroup>`,
      `<optgroup label="${escapeHtml(t('geo.subregions'))}">`,
      ...geo.subregionList(lang).map((s) => `<option value="${s.key}">${escapeHtml(s.label)}</option>`),
      `</optgroup>`,
    ].join('');
    regEl.innerHTML = regionHtml;
    regEl.value = state.geoRegion;

    // Build countries available in current catalog scale matching geoRegion
    // Keep zero-match countries selectable. A stricter population cutoff must
    // never silently broaden a country-specific ranking to the entire globe.
    const sub = state.catalogCities;
    const eligible = new Set(activeCatalogSubset());
    const counts = new Map();
    const sampleByIso = new Map();
    for (let i = 0; i < sub.length; i++) {
      const c = sub[i];
      if (!geo.matchesGeoFilter(c.iso3, state.geoRegion)) continue;
      counts.set(c.iso3, (counts.get(c.iso3) || 0) + Number(eligible.has(c)));
      if (!sampleByIso.has(c.iso3)) sampleByIso.set(c.iso3, c);
    }
    const isoRows = [...counts.entries()].map(([iso3, cnt]) => ({
      iso3,
      cnt,
      name: I18N.countryName(sampleByIso.get(iso3)),
    }));
    isoRows.sort((a, b) => a.name.localeCompare(b.name, lang === 'zh-Hans' ? 'zh-Hans-CN' : lang));
    if (state.geoCountry !== 'all' && !counts.has(state.geoCountry)) {
      state.geoCountry = 'all';
    }
    const number = new Intl.NumberFormat(lang).format;
    ctyEl.innerHTML = [
      `<option value="all">${escapeHtml(t('geo.allCountries', { n: isoRows.length }))}</option>`,
      ...isoRows.map(r => {
        const name = escapeHtml(r.name);
        // A national count would be misleading when only the visible map qualifies.
        const count = state.viewportOnly ? '' : ' (' + number(r.cnt) + ')';
        return `<option value="${r.iso3}" data-name="${name}">${name}${count}</option>`;
      }),
    ].join('');
    ctyEl.value = state.geoCountry;
  }

  function syncGpuTextures(cdf, win, comf, lat, isOutdoor = true) {
    const gc = engine3d.gpuClimate;
    if (!gc || !gc.isSupported()) return false;
    const fixPairs = comfort.fixPairs;
    const fixCount = fixPairs ? fixPairs.length : 0;
    if (comfort.landMask025) {
      const eVer = `${comfort.landMaskVersion}|${comfort.elevGrid ? 1 : 0}|${comfort.pm25Grid ? 1 : 0}|${fixCount}`;
      gc.uploadEnv(comfort.elevGrid, comfort.pm25Grid, comfort.rainGrid, comfort.landMask025, comfort.cells.index, fixPairs, eVer);
    }
    const cVer = `${comfort.activeCdfVersion}|${comfort.landMaskVersion}`;
    const wVer = `${comfort.activeWinVersion}|${comfort.landMaskVersion}|${fixCount}`;
    const cmVer = `${comfort.activeComfVersion}|${comfort.landMaskVersion}|${fixCount}`;
    const lVer = `${comfort.latVersion}|${comfort.landMaskVersion}|${fixCount}`;
    if (cdf) {
      gc.uploadCdf(cdf, cVer);
    }
    if (isOutdoor && (win || comf)) {
      const windows = state.params.method === 'windows';
      gc.uploadOutdoor(windows ? win : null, comf, wVer, cmVer);
    }
    if (isOutdoor && lat) {
      gc.uploadLattice(lat, comfort.latRows, comfort.latCols, lVer, fixPairs);
    }
    return true;
  }

  let _fastRecomputeRaf = 0;
  function scheduleFastRecompute() {
    if (!state.weeklyMode && state.params.toughWeight > 0) {
      // Stop scheduling stale months as soon as a slider starts moving.
      state.computeSeq++;
      cancelAnimationFrame(_fastRecomputeRaf);
      _fastRecomputeRaf = 0;
      climate?.cancelPendingQuarter();
      progress.cancel();
      setRanksPending(true);
      clearTimeout(state._settleTimer);
      state._settleTimer = setTimeout(()=>recomputeAll(),140);
      return;
    }
    if (_fastRecomputeRaf) return;
    _fastRecomputeRaf = requestAnimationFrame(() => {
      _fastRecomputeRaf = 0;
      recomputeAll({ fastDrag: true });
    });
  }

  async function recomputeAll(opts = null) {
    if (!comfort.annualCdf) return;
    syncYearControl();

    if (state.weeklyMode) {
      await applyWeeklyFrame(state.currentWeek);
      return;
    }
    const fastDrag = Boolean(opts && opts.fastDrag);
    if (fastDrag) {
      clearTimeout(state._settleTimer);
      state._settleTimer = setTimeout(() => recomputeAll({ fastDrag: false }), 140);
    } else {
      cancelAnimationFrame(_fastRecomputeRaf);
      _fastRecomputeRaf = 0;
      clearTimeout(state._settleTimer);
      state._settleTimer = 0;
    }
    state._gpuFastDragActive = fastDrag;
    const mySeq = ++state.computeSeq;
    const p = state.params;
    if (!await prepareFields(mySeq) || mySeq !== state.computeSeq || state.weeklyMode) return;
    const tGpu0 = performance.now();

    const altPixelOn = p.mode !== 'thermal' && p.altExp > 0 && p.hotNightWeight <= 0 && p.dryWeight <= 0 && $('btnAltPixel').classList.contains('on');
    engine3d.altitudeShader = altPixelOn;
    engine3d.altExponent = p.altExp;
    engine3d.altStartM = p.altStartM;

    // Settled scores already need the exact CPU grid for probes and export.
    // Unpacking all the same tiles again for a GPU preview stalls a period change.
    const canGpu = fastDrag && p.toughWeight <= 0 && syncGpuTextures(comfort.activeCdf, comfort.activeWin, comfort.activeComf, comfort.outBandLattice, p.mode !== 'thermal');
    const gpuRes = canGpu ? engine3d.computeClimateGPU(comfort.getGpuComputePayload(p, { skipAltitude: altPixelOn })) : { ok: false, ms: 0 };

    if (!gpuRes.ok && comfort.activeCdf?.profile) {
      const plan=comfort.quarterPlan(p);
      const start=p.mode==='livable' && p.toughWeight>0 ? .67 : .25;
      const current=()=>mySeq===state.computeSeq;
      if (!await comfort.activeCdf.score(plan.vectors.penVec,f=>advanceProgress(mySeq,start+(.86-start)*f),current) || !current()) return;
    }
    if (gpuRes.ok) {
      state.gridStats.gridMs = gpuRes.ms;
    } else {
      state._gpuFastDragActive = false;
      comfort.computeGlobalGrid(p, { skipAltitudeInTexture: altPixelOn });
      state.gridStats.gridMs = performance.now() - tGpu0;
      engine3d.updateClimateTexture(comfort.texRGBA);
      overlay.setClimateScoreGrid(comfort.gridScores, comfort.landMask025);
    }

    advanceProgress(mySeq,.92,3);
    if (!$('busy').hidden && !fastDrag) {
      await new Promise(resolve=>setTimeout(resolve,0));
      if (mySeq!==state.computeSeq) return;
    }
    refreshRanks(null, fastDrag, !fastDrag);
    progress.finish(mySeq);
  }

  function inRankArea(city, insets) {
    if (state.geoCountry !== 'all' && city.iso3 !== state.geoCountry) return false;
    if (state.geoRegion !== 'all' && !GeoTaxonomy.matchesGeoFilter(city.iso3, state.geoRegion)) return false;
    return !state.viewportOnly || engine3d.isLatLonInViewport(city.lat, city.lon, 8,
      state.sharedFrame?.insets ?? insets, state.sharedFrame?.camera);
  }

  function searchGazetteerFallback(matchesCity) {
    const entries = overlay.gazetteerEntries || [];
    if (!entries.length) return [];
    const minPopulation = populationMin(state.scope) / 1000;
    const insets = state.viewportOnly ? viewportInsets() : null;
    const seen = new Set();
    const matches = [];
    for (let i = 0; i < entries.length; i++) {
      const c = entries[i].city;
      if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lon)) continue;
      if (c.pop_k < minPopulation || !matchesCity(c) || !inRankArea(c, insets)) continue;
      const nameKey = `${(c.iso3 || '').toUpperCase()}:${I18N.cityName(c).trim().toLowerCase()}`;
      if (seen.has(nameKey)) continue;
      seen.add(nameKey);
      const sc = scoreCatalogCityFromGrid(c);
      matches.push({ idx: i, city: c, score: sc });
    }
    matches.sort((a, b) => (b.city.pop_k || 0) - (a.city.pop_k || 0));
    return matches.slice(0, 40);
  }

  function applyCityFilter(resetScroll = true, fromRank = false) {
    // Read layout once per pass, not once per projected city.
    const insets = state.viewportOnly ? viewportInsets() : null;
    const shared=state.sharedFrame;
    if(state.viewportOnly) {
      // A pending animation frame may have moved the camera since the last draw.
      if(!shared)engine3d.updateCamera();
      const {lat,lon,dist,pitch,heading,W,H}=engine3d.camera;
      state.rankedFrame = shared?.frame ?? [lat,lon,dist,pitch,heading,W,H,insets.leftPad,insets.rightPad];
    }
    const geoAndVp = [];
    for (let i = 0; i < state.ranked.length; i++) {
      const item = state.ranked[i];
      item._scopedRank = null;
      if (inRankArea(item.city, insets)) geoAndVp.push(item);
    }

    // Assign scoped display ranks
    let prev = -1, rnk = 1;
    for (let i = 0; i < geoAndVp.length; i++) {
      const s = Math.round(geoAndVp[i].score * 1e6);
      if (s !== prev) { rnk = i + 1; prev = s; }
      geoAndVp[i]._scopedRank = rnk;
    }
    state.scopedCities = geoAndVp;
    state.scopeCount = geoAndVp.length;
    // A filter/sort change need not recompute the point, charts or climate field.
    if (state.probe?.entry && !$('dnaCard').hidden) {
      const {entry,zoneIdx} = state.probe;
      const current = state.rankedById.get(entry.city.id) || entry;
      updateDetailRank(current, zoneIdx);
    }
    if (!playingMonths || state.rankView==='countries') {
      state.rankedCountries = comfort.rankCountries(geoAndVp, state.sortDir === 'asc');
    }
    overlay.updateRankedScores(geoAndVp, state.rankedById);
    filterRankNames(resetScroll);
    if (!fromRank) {
      engine3d.requestRender();
      if (cityCompare?.isOpen() && !state.ranksPending) cityCompare.renderModal();
    }
  }

  // A text query narrows the rows and labels, never the denominator or ranks.
  function filterRankNames(resetScroll = true) {
    const {q,matches} = cityMatcher(I18N,state.search,state.catalogCities);
    const geoAndVp = state.scopedCities || [];
    const searchingCities = q && state.rankView === 'cities';
    const filteredCities = searchingCities ? geoAndVp.filter(item => matches(item.city)) : geoAndVp;
    state.filtered = filteredCities;
    state.filteredCountries = q && state.rankView === 'countries'
      ? state.rankedCountries.filter(g => I18N.countrySearchKey(g.sampleCity).includes(q))
      : state.rankedCountries;

    state.gazetteerMatches = (q && filteredCities.length === 0 && state.rankView === 'cities') ? searchGazetteerFallback(matches) : [];

    let highlights = searchingCities ? filteredCities : null;
    if (q && state.rankView === 'countries') {
      const codes = new Set(state.filteredCountries.map(g => g.iso3));
      highlights = geoAndVp.filter(item => codes.has(item.city.iso3));
    }
    overlay.setSearchResults(highlights?.length ? highlights : null);
    renderRankingRows(resetScroll);
  }

  function buildLossBarHtml(l, show) {
    if (!show) return '';
    const tot = Math.max(100, l.thermal + l.rain + l.air + l.alt);
    const pt = clamp((l.thermal / tot) * 100, 0, 100);
    const pr = clamp((l.rain / tot) * 100, 0, 100);
    const pa = clamp((l.air / tot) * 100, 0, 100);
    const pe = clamp((l.alt / tot) * 100, 0, 100);
    const tip = t('loss.tooltip', {
      t: l.thermal.toFixed(1),
      r: l.rain.toFixed(1),
      a: l.air.toFixed(1),
      e: l.alt.toFixed(1),
    });
    return `<div class="r-loss-bar" title="${escapeHtml(tip)}">
      ${pt > 0.2 ? `<span class="r-loss-t" style="width:${pt.toFixed(1)}%"></span>` : ''}
      ${pr > 0.2 ? `<span class="r-loss-r" style="width:${pr.toFixed(1)}%"></span>` : ''}
      ${pa > 0.2 ? `<span class="r-loss-a" style="width:${pa.toFixed(1)}%"></span>` : ''}
      ${pe > 0.2 ? `<span class="r-loss-e" style="width:${pe.toFixed(1)}%"></span>` : ''}
    </div>`;
  }

  function rankTitle() {
    const mode = state.params.mode;
    return state.rankView === 'countries'
      ? t('view.countries') + ' · ' + t('mode.' + mode)
      : t('right.title.' + mode);
  }

  function renderRankingRows(resetScroll = false) {
    updateExportState();
    document.dispatchEvent(new Event('earth:ranks'));
    const container = $('rankRows');
    const search = $('citySearch');
    const prompt = t(state.rankView === 'countries' ? 'rank.countrySearch' : 'search.placeholder');
    if (search.placeholder !== prompt) {
      search.placeholder = prompt;
      search.setAttribute('aria-label', prompt);
    }
    $('rightDock').classList.toggle('has-query', Boolean(state.search.trim()));
    const number = new Intl.NumberFormat(I18N.getLang()).format;
    const p = state.params;
    const isOutdoor = p.mode !== 'thermal';
    const textColFn = scoreToTextCss || scoreToCss;
    $('rankColTitle').textContent = state.rankView === 'countries'
      ? t('rank.col.country')
      : t(p.mode === 'thermal' ? 'rank.col.thermal' : 'rank.col.outdoor');
    $('cityRuleSwitch').hidden = state.rankView === 'countries';

    if (state.rankView === 'countries') {
      const cItems = state.filteredCountries.slice(0, state.shownLimit);
      $('rankScoreCol').textContent = t('rank.colScore.country');
      if (cItems.length > 0) {
        container.innerHTML = cItems
          .map((g) => {
            const colCss = textColFn(g.score);
            const coName = I18N.countryName(g.sampleCity);
            const bestName = I18N.cityName(g.bestCity.city);
            const sub = t('rank.countrySub', {
              n: number(g.cityCount),
              best: bestName,
              bsc: g.bestCity.score.toFixed(1),
            });
            const altSub = t('rank.countryAlt', { mean: g.allMean.toFixed(1) });
            const action = t('rank.drill') + ' · ' + coName;
            return `<button type="button" class="r-row r-country-row" data-iso3="${escapeHtml(g.iso3)}" title="${escapeHtml(action)}">
              <span class="r-rank">${g.rank}</span>
              <span class="r-info"><b>${escapeHtml(coName)}</b><small>${escapeHtml(sub)}</small></span>
              <span class="r-score"><b style="color:${colCss}">${g.score.toFixed(2)}</b><small>${escapeHtml(altSub)}</small></span>
            </button>`;
          })
          .join('');
        $('rankCount').textContent = t('rank.countryCount', { shown: number(cItems.length), total: number(state.filteredCountries.length) });
        $('btnMore').hidden = cItems.length >= state.filteredCountries.length;
      } else {
        container.innerHTML = `<div class="rank-empty">${escapeHtml(t(state.search.trim() ? 'rank.noCountry' : 'rank.emptyFiltered'))}</div>`;
        $('rankCount').textContent = t('rank.countryCount', { shown: 0, total: 0 });
        $('btnMore').hidden = true;
      }
      if (resetScroll) container.scrollTop = 0;
      return;
    }

    const items = state.filtered.slice(0, state.shownLimit);
    $('rankScoreCol').textContent = t('rank.colScore.' + state.cityRule);

    if (items.length > 0) {
      container.innerHTML = items
        .map((item) => {
          const c = item.city;
          const isSel = state.selectedCity && state.selectedCity.city.id === c.id;
          const colCss = textColFn(item.score);
          const cName = I18N.cityDisplayName(c);
          const coName = I18N.countryName(c);
          const sub = (c.hasZones && item.scoredZones.length > 1)
            ? t('rank.sub', {country: coName, n: item.scoredZones.length})
            : t('rank.subPoint', {country: coName});

          let altSub = '';
          if (!item.losses && isOutdoor) {
            // Detailed diagnostics are calculated when the user pauses.
            altSub = '';
          } else if (p.mode === 'travel') {
            altSub = p.method === 'comfort'
              ? t('rank.alt.trip', { v: item.diag.trip2plus.toFixed(0) })
              : t('rank.alt.days2', { v: item.diag.days2.toFixed(0) });
          } else if (p.mode === 'livable') {
            const pmStr = Number.isFinite(item.diag.pm25) ? item.diag.pm25.toFixed(0) : '—';
            altSub = t('rank.alt.pmHot', { pm: pmStr, hot: item.diag.hotNights.toFixed(0) });
          } else {
            altSub = (c.hasZones && item.scoredZones.length > 1)
              ? (state.cityRule === 'top30' && Math.abs(item.top30Score - item.all100Score) > 0.05
                  ? t('rank.alt.all100', { v: item.all100Score.toFixed(1) })
                  : t('rank.alt.max', { v: item.maxZoneScore.toFixed(1) }))
              : (I18N.formatPopCompact(c.pop_k) || '');
          }

          const lossBar = buildLossBarHtml(item.losses, isOutdoor && Boolean(item.losses));
          const cmpColor = cityCompare ? cityCompare.getColorForKey(cityCompare.keyForCity(c)) : '';
          return `<div class="r-row${isSel ? ' selected' : ''}">
            <button type="button" class="r-row-main" data-cid="${c.id}">
              <span class="r-rank">${item._scopedRank || item.rank}</span>
              <span class="r-info"><b>${escapeHtml(cName)}</b><small>${escapeHtml(sub)}</small>${lossBar}</span>
              <span class="r-score"><b style="color:${colCss}">${item.score.toFixed(2)}</b><small>${escapeHtml(altSub)}</small></span>
            </button>
            <button type="button" class="r-cmp-btn${cmpColor ? ' on' : ''}" data-cmp-cid="${c.id}" style="${cmpColor ? `--cmp-c:${cmpColor}` : ''}" title="${escapeHtml(t(cmpColor ? 'cmp.removeTip' : 'cmp.addTip'))}" aria-pressed="${cmpColor ? 'true' : 'false'}">${cmpColor ? '✓' : '+'}</button>
          </div>`;
        })
        .join('');

      $('rankCount').textContent = t('rank.count', { shown: number(items.length), total: number(state.filtered.length) });
      $('btnMore').hidden = items.length >= state.filtered.length;
    } else if (state.gazetteerMatches.length > 0) {
      const gList = state.gazetteerMatches;
      container.innerHTML = gList
        .map((m, idx) => {
          const c = m.city;
          const isSel = state.probe?.gazCity && state.probe.gazCity === c;
          const hasSc = Number.isFinite(m.score);
          const colCss = hasSc ? textColFn(m.score) : '#52615a';
          const cName = I18N.cityName(c);
          const coName = I18N.countryName(c);
          const elev = Math.round(cityElevM(c));
          const cmpColor = cityCompare ? cityCompare.getColorForKey(cityCompare.keyForGazetteer(c)) : '';
          return `<div class="r-row r-gaz${isSel ? ' selected' : ''}">
            <button type="button" class="r-row-main" data-gaz-idx="${idx}">
              <span class="r-rank">—</span>
              <span class="r-info"><b>${escapeHtml(cName)}</b><small>${escapeHtml(coName)} · ${elev}m</small></span>
              <span class="r-score"><b style="color:${colCss}">${hasSc ? m.score.toFixed(2) : '—'}</b><span class="r-gaz-badge">${escapeHtml(t('rank.gazTag'))}</span></span>
            </button>
            <button type="button" class="r-cmp-btn${cmpColor ? ' on' : ''}" data-cmp-gaz-idx="${idx}" style="${cmpColor ? `--cmp-c:${cmpColor}` : ''}" title="${escapeHtml(t(cmpColor ? 'cmp.removeTip' : 'cmp.addTip'))}" aria-pressed="${cmpColor ? 'true' : 'false'}">${cmpColor ? '✓' : '+'}</button>
          </div>`;
        })
        .join('');
      $('rankCount').textContent = t('rank.count', { shown: gList.length, total: gList.length });
      $('btnMore').hidden = true;
    } else {
      container.innerHTML = `<div class="rank-empty">${escapeHtml(t(state.search.trim() ? 'rank.noMatch' : 'rank.emptyFiltered'))}</div>`;
      $('rankCount').textContent = t('rank.count', { shown: 0, total: 0 });
      $('btnMore').hidden = true;
    }
    if (resetScroll) container.scrollTop = 0;
  }

  const fetchedLayers = new Map();
  function oncePerLayer(path, job) {
    if (!path || fetchedLayers.has(path)) return;
    const versioned = path + '?v=' + state.manifest.data_version;
    fetchedLayers.set(path, job(versioned).then(()=>engine3d.requestRender()).catch(e=>{
      console.warn('Optional map layer unavailable',path,e);
      setTimeout(()=>fetchedLayers.delete(path),15000);
    }));
  }
  function loadDetailVectors() {
    const f = state.manifest?.files;
    if (!f) return;
    if (engine3d.showHydro || engine3d.showSnow)
      oncePerLayer(f.hydro,async path=>engine3d.setHydroData((await shardCache.fetchGunzipBuffer(path + '&rivers=1')).buffer));
  }
  function selectCityEntry(entry, fly = true) {
    const zones=state.manifest.files.zone_groups;
    const zoneId=entry.city.id;
    if (entry.city.hasZones) {
      oncePerLayer(`${zones}/${zoneId % 64}.json.gz`,async path=>{
        Object.assign(overlay.footprints,(await shardCache.fetchGunzipJson(path)).data);
      });
    }
    state.selectedCity = entry;
    document.dispatchEvent(new CustomEvent('earth:city',{detail:entry.city.id}));
    state.selectedZoneIdx = entry.bestZone.zi;
    overlay.setSelectedCity(entry, state.selectedZoneIdx);
    renderZoneDrawer(entry);
    renderRankingRows(false);

    const bz = entry.bestZone;
    const zLat = 90 - bz.row * 0.25;
    const zLon = -180 + bz.col * 0.25;
    state.probe = {
      row: bz.row,
      col: bz.col,
      cityId: entry.city.id,
      entry,
      zoneIdx: null,
    };
    overlay.setProbe(zLat, zLon);
    renderDnaCard(bz.row, bz.col, entry, null);

    if (fly) {
      navigateTo(entry.city.lat, entry.city.lon, 0.22, Math.max(engine3d.pitch, 18), engine3d.heading, 780);
    } else {
      overlay.draw();
    }
  }

  function renderZoneDrawer(entry) {
    const d = $('zoneDrawer');
    if (!entry || !entry.city.hasZones || entry.scoredZones.length <= 1) {
      d.hidden = true;
      return;
    }
    d.hidden = false;
    $('zoneDrawerTitle').textContent = t('zone.titleFmt', {
      city: I18N.cityName(entry.city),
      n: entry.scoredZones.length,
    });
    $('zoneSummaryLine').innerHTML = t('zone.summary', {
      t30: entry.top30Score.toFixed(2),
      a100: entry.all100Score.toFixed(2),
      mx: entry.maxZoneScore.toFixed(2),
    });
    $('zonePills').innerHTML = entry.scoredZones
      .map((z) => {
        const cls = ['zone-pill', z.inTop30 ? 'core' : '', z.zi === state.selectedZoneIdx ? 'active' : '']
          .filter(Boolean)
          .join(' ');
        const tag = z.inTop30 ? t('zone.coreTag') : t('zone.km2', { v: z.largestKm2 });
        return `<button type="button" class="${cls}" data-zi="${z.zi}">
          <span><b>${z.score.toFixed(2)}</b> <small>${z.popPct.toFixed(1)}%</small></span>
          <span class="tag">${escapeHtml(tag)}</span>
        </button>`;
      })
      .join('');
  }

  function updateDetailRank(entry, zoneIdx) {
    const rank = entry._scopedRank;
    const zone = zoneIdx == null ? null : entry.scoredZones.find(z => z.zi === zoneIdx);
    const country = I18N.countryName(entry.city);
    const tag = zone && t(zone.inTop30 ? 'dna.zoneCore' : 'dna.zoneNonCore');
    $('dnaSub').textContent = rank == null
      ? t('dna.outsideRank',{country}) + (tag ? ' · ' + tag : '')
      : tag ? t('dna.subZoneRank',{rank,tag}) : t('dna.subRank',{country,rank});
  }

  function renderDnaCard(row, col, cityEntry = null, zoneZi = null, gazCity = null, clickLatLon = null, elevOverrideM = null) {
    // A point inspection needs histograms, not just the animated score.
    // The settled frame will redraw this probe from all four source months.
    if (state.animPlaying || (state.ranksPending && cityEntry && !cityEntry.losses)) {
      if (state.animPlaying) pauseForDetails();
      return;
    }
    const zoneObj = cityEntry && zoneZi != null
      ? cityEntry.scoredZones.find((q) => q.zi === zoneZi) || null
      : null;
    const rawDem = Number.isFinite(elevOverrideM)
      ? elevOverrideM
      : (Number.isFinite(zoneObj?.elevM) ? zoneObj.elevM
        : (Number.isFinite(cityEntry?.diag?.elevM) ? cityEntry.diag.elevM
          : (Number.isFinite(gazCity?.elev_m) ? gazCity.elev_m
            : NaN)));
    const demElev = Number.isFinite(rawDem) ? rawDem : NaN;
    if (state.probe && clickLatLon && !cityEntry && !gazCity && Number.isFinite(demElev)) {
      state.probe.demElev = demElev;
    }
    const info = comfort.inspectPoint(
      row,
      col,
      state.params,
      state.weeklyMode ? state.currentWeek : null,
      Number.isFinite(demElev) ? { elevOverrideM: demElev } : null
    );
    const p = state.params;
    const wasHidden = $('dnaCard').hidden;
    $('dnaCard').hidden = false;
    if (wasHidden) document.dispatchEvent(new Event('earth:detail'));

    const ptLat = clickLatLon ? clickLatLon[0] : info.lat;
    const ptLon = clickLatLon ? clickLatLon[1] : info.lon;
    const dispElevM = Math.round(Number.isFinite(demElev) ? demElev : info.elevM);

    const latStr = `${Math.abs(ptLat).toFixed(2)}°${ptLat < 0 ? 'S' : 'N'}`;
    const lonStr = `${Math.abs(ptLon).toFixed(2)}°${ptLon < 0 ? 'W' : 'E'}`;

    if (cityEntry && zoneObj) {
      $('dnaTitle').textContent = t('dna.labelZone', {
        city: I18N.cityName(cityEntry.city),
        pct: zoneObj.popPct.toFixed(1),
      });
      updateDetailRank(cityEntry, zoneZi);
    } else if (cityEntry) {
      const useCoreTitle = cityEntry.city.hasZones && cityEntry.scoredZones.length > 1 && state.cityRule === 'top30';
      $('dnaTitle').textContent = t(useCoreTitle ? 'dna.labelCore' : 'dna.labelCity', {
        city: I18N.cityDisplayName(cityEntry.city),
      });
      updateDetailRank(cityEntry, null);
    } else if (gazCity) {
      const gazElev = Math.round(info.elevM);
      $('dnaTitle').textContent = I18N.cityName(gazCity);
      $('dnaSub').textContent = t('dna.subGazetteer', {
        country: I18N.countryName(gazCity),
        elev: gazElev,
      });
    } else {
      $('dnaTitle').textContent = t('dna.posTitle', { lat: latStr, lon: lonStr });
      $('dnaSub').textContent = t('dna.subGrid', { elev: dispElevM, row, col });
    }

    const dispScore = zoneObj ? zoneObj.score : (cityEntry ? cityEntry.score : info.score);
    const hasDisp = Number.isFinite(dispScore);
    const dispStr = hasDisp ? dispScore.toFixed(2) : '—';
    const textColFn = scoreToTextCss || scoreToCss;
    const colCss = hasDisp ? textColFn(dispScore) : '#52615a';
    const pmVal = cityEntry && Number.isFinite(cityEntry.diag.pm25) ? cityEntry.diag.pm25 : info.pm25;
    const pmStr = Number.isFinite(pmVal) ? `${pmVal.toFixed(1)}` : '—';

    if (p.mode === 'thermal') {
      $('dnaKpis').innerHTML = `
        <div class="dna-kpi"><b style="color:${colCss}">${dispStr}</b><small>${t('dna.kpi.thermal')}</small></div>
        <div class="dna-kpi"><b>${hasDisp ? info.comfPct.toFixed(1) + '%' : '—'}</b><small>${t('dna.kpi.comfPct')}</small></div>
        <div class="dna-kpi"><b style="color:#335f78">${hasDisp ? info.coldLoss.toFixed(1) : '—'}</b><small>${t('dna.kpi.coldLoss')}</small></div>
        <div class="dna-kpi"><b style="color:#a34a29">${hasDisp ? info.heatLoss.toFixed(1) : '—'}</b><small>${t('dna.kpi.heatLoss')}</small></div>
      `;
      $('dnaLossWrap').hidden = true;
    } else if (p.mode === 'travel') {
      const zAltF = zoneObj?.detail?.altFactor ?? info.altFactor;
      const fPow = (cityEntry && !zoneObj && Number.isFinite(cityEntry.diag?.altPow))
        ? cityEntry.diag.altPow
        : (p.altExp === 0 ? 1.0 : (zAltF > 0 ? Math.pow(zAltF, p.altExp) : 0));
      const d2 = cityEntry ? cityEntry.diag.days2 : info.days2;
      const t2 = cityEntry ? cityEntry.diag.trip2plus : info.trip2plus;
      const metric3 = p.method === 'comfort'
        ? `<div class="dna-kpi"><b>${t2.toFixed(1)}%</b><small>${t('dna.kpi.trip3d')}</small></div>`
        : `<div class="dna-kpi"><b>${t('dna.kpi.days2Unit', { v: d2.toFixed(0) })}</b><small>${t('dna.kpi.days2')}</small></div>`;
      $('dnaKpis').innerHTML = `
        <div class="dna-kpi"><b style="color:${colCss}">${dispStr}</b><small>${t('dna.kpi.travel')}</small></div>
        <div class="dna-kpi"><b>${info.outdoorO.toFixed(1)}</b><small>${t('dna.kpi.outdoorO')}</small></div>
        ${metric3}
        <div class="dna-kpi"><b style="color:#744b66">×${fPow.toFixed(3)}</b><small>${t('dna.kpi.altF', { exp: p.altExp })}</small></div>
      `;
    } else {
      const zAltF = zoneObj?.detail?.altFactor ?? info.altFactor;
      const fPow = (cityEntry && !zoneObj && Number.isFinite(cityEntry.diag?.altPow))
        ? cityEntry.diag.altPow
        : (p.altExp === 0 ? 1.0 : (zAltF > 0 ? Math.pow(zAltF, p.altExp) : 0));
      const hn = cityEntry ? cityEntry.diag.hotNights : info.hotNights;
      const aStr = Number.isFinite(info.airScore) ? info.airScore.toFixed(1) : '—';
      $('dnaKpis').innerHTML = `
        <div class="dna-kpi"><b style="color:${colCss}">${dispStr}</b><small>${t('dna.kpi.livable')}</small></div>
        <div class="dna-kpi"><b>${aStr}</b><small>${t('dna.kpi.airPm', { pm: pmStr })}</small></div>
        <div class="dna-kpi"><b style="color:#845221">${t('dna.kpi.hotUnit', { v: hn.toFixed(1) })}</b><small>${t('dna.kpi.hotNights')}</small></div>
        <div class="dna-kpi"><b style="color:#744b66">×${fPow.toFixed(3)}</b><small>${t('dna.kpi.altF', { exp: p.altExp })}</small></div>
      `;
    }

    if (p.mode !== 'thermal') {
      const L = zoneObj?.detail
        ? { thermal: zoneObj.detail.lossThermal, rain: zoneObj.detail.lossRain, air: zoneObj.detail.lossAir, alt: zoneObj.detail.lossAlt }
        : (cityEntry ? cityEntry.losses : { thermal: info.lossThermal, rain: info.lossRain, air: info.lossAir, alt: info.lossAlt });
      const tot = Math.max(100, L.thermal + L.rain + L.air + L.alt);
      const wrap = $('dnaLossWrap');
      wrap.hidden = false;
      const toughNote = cityEntry?.diag?.toughStart
        ? t('dna.lossTough', { m: I18N.monthShort(cityEntry.diag.toughStart), val: cityEntry.diag.toughOutdoor.toFixed(1) })
        : '';
      const airText = L.air > 0
        ? `-${L.air.toFixed(1)}`
        : p.airWeight > 0
          ? `+${(info.airDelta || 0).toFixed(1)}`
          : t('dna.leg.off');
      wrap.innerHTML = `
        <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted)">
          <span>${t('dna.lossTitle')}</span>
          <span>${t('dna.lossRem', { sc: hasDisp ? dispScore.toFixed(1) : '—', tough: toughNote })}</span>
        </div>
        <div class="dna-loss-bar">
          <span class="r-loss-t" style="width:${(L.thermal / tot * 100).toFixed(1)}%"></span>
          <span class="r-loss-r" style="width:${(L.rain / tot * 100).toFixed(1)}%"></span>
          <span class="r-loss-a" style="width:${(L.air / tot * 100).toFixed(1)}%"></span>
          <span class="r-loss-e" style="width:${(L.alt / tot * 100).toFixed(1)}%"></span>
        </div>
        <div class="dna-loss-leg">
          <span><i class="r-loss-t"></i>${t('dna.leg.t', { v: L.thermal.toFixed(1) })}</span>
          <span><i class="r-loss-r"></i>${t('dna.leg.r', { v: L.rain.toFixed(1) })}</span>
          <span><i class="r-loss-a"></i>${t('dna.leg.a', { v: airText })}</span>
          <span><i class="r-loss-e"></i>${t('dna.leg.e', { v: L.alt.toFixed(1) })}</span>
        </div>`;
    }

    const [cold,comfortable,hot] = shareLabels(info.coldPct,info.comfPct,info.hotPct);
    $('dnaBandStat').textContent = t('dna.bandStat', {c:cold,m:comfortable,h:hot});
    $('dnaEnvStat').textContent = t('dna.envStat', {
      elev: dispElevM,
      pm: pmStr,
      dry: (info.rhBelow30 * 100).toFixed(0),
    });

    drawHistCanvas(info);
    drawMonthlyCanvas(info);
    cityCompare?.renderDnaCompareState();
    if (info.monthlyLoadedCount < 12) {
      ensureDnaMonthlyReady();
    }
  }

  async function ensureDnaMonthlyReady() {
    const probe = state.probe;
    try {
      if (await fetchPointSeries() && probe && state.probe === probe && !$('dnaCard').hidden) {
        const cur = comfort.inspectPoint(probe.row, probe.col, state.params,
          state.weeklyMode ? state.currentWeek : null,
          probe.demElev != null ? {elevOverrideM:probe.demElev} : null);
        drawMonthlyCanvas(cur);
      }
    } catch (error) {
      console.warn('Monthly series unavailable', error);
      if (state.probe === probe) {
        const cv=$('dnaMonthly');
        const {ctx,W,H}=setupDnaCanvas(cv,316,68);
        ctx.fillStyle='#364740';ctx.textAlign='center';ctx.font='12px system-ui';
        ctx.fillText(t('dna.monthlyFailed'),W/2,H/2,W-12);
        cv.dataset.failed='yes';
      }
    }
  }

  function setupDnaCanvas(cv, fallbackW, fallbackH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = cv.getBoundingClientRect();
    const W = Math.max(180, Math.round(rect.width || fallbackW));
    const H = Math.max(40, Math.round(rect.height || fallbackH));
    const pw = Math.round(W * dpr);
    const ph = Math.round(H * dpr);
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    return { ctx, W, H };
  }

  function computeUtciAxis(pdfs, minC, widthC, nBins, loC, hiC, isF) {
    const maxC = minC + nBins * widthC;
    const scan = (thresh) => {
      let lo = Infinity, hi = -Infinity;
      for (const pdf of pdfs) {
        if (!pdf) continue;
        for (let b = 0; b < nBins; b++) {
          if (pdf[b] >= thresh) {
            const bLo = minC + b * widthC;
            const bHi = bLo + widthC;
            if (bLo < lo) lo = bLo;
            if (bHi > hi) hi = bHi;
          }
        }
      }
      return Number.isFinite(lo) ? [lo, hi] : null;
    };
    const found = scan(0.0015) || scan(1e-6) || [loC, hiC];
    let lo = Math.min(found[0], loC) - 4;
    let hi = Math.max(found[1], hiC) + 4;
    if (hi - lo < 36) {
      const mid = (lo + hi) * 0.5;
      lo = mid - 18;
      hi = mid + 18;
    }
    lo = Math.max(minC, lo);
    hi = Math.min(maxC, hi);

    if (isF) {
      const loF = cToF(lo), hiF = cToF(hi);
      const minF = cToF(minC), maxF = cToF(maxC);
      let stepF = 50, snapLoF = 0, snapHiF = 0;
      for (const cand of [20, 30, 40, 50]) {
        const sLo = Math.max(Math.ceil(minF / cand) * cand, Math.floor(loF / cand) * cand);
        const sHi = Math.min(Math.floor(maxF / cand) * cand, Math.ceil(hiF / cand) * cand);
        const count = Math.round((sHi - sLo) / cand) + 1;
        stepF = cand; snapLoF = sLo; snapHiF = sHi;
        if (count >= 4 && count <= 7) break;
      }
      const dispMinC = clamp(fToC(snapLoF), minC, maxC - widthC);
      const dispMaxC = clamp(fToC(snapHiF), dispMinC + widthC, maxC);
      const ticks = [];
      for (let tf = snapLoF; tf <= snapHiF + 1e-6; tf += stepF) {
        const tc = fToC(tf);
        if (tc >= dispMinC - 1e-4 && tc <= dispMaxC + 1e-4) {
          ticks.push({ c: tc, lbl: `${Math.round(tf)}°`, val: Math.round(tf) });
        }
      }
      return { dispMinC, dispMaxC, ticks, unit: '°F' };
    }

    let step = 30, snapLo = minC, snapHi = maxC;
    for (const cand of [10, 15, 20, 30]) {
      const sLo = Math.max(minC, Math.floor(lo / cand) * cand);
      const sHi = Math.min(maxC, Math.ceil(hi / cand) * cand);
      const count = Math.floor((sHi - sLo) / cand) + 1;
      step = cand; snapLo = sLo; snapHi = sHi;
      if (count >= 4 && count <= 7) break;
    }
    const ticks = [];
    const firstTick = Math.ceil(snapLo / step) * step;
    for (let t = firstTick; t <= snapHi + 1e-6; t += step) {
      ticks.push({ c: t, lbl: `${t}°`, val: t });
    }
    return { dispMinC: snapLo, dispMaxC: snapHi, ticks, unit: '°C' };
  }

  function formatHistDeg(c, isF) {
    return isF ? Math.round(cToF(c)) : (Number.isInteger(c) ? c : Number(c.toFixed(1)));
  }

  function drawHistCanvas(info, hoverBin = -1) {
    const cv = $('dnaHist');
    const { ctx, W, H } = setupDnaCanvas(cv, 316, 76);

    const { BIN_MIN_C: minC, BIN_WIDTH_C: widthC, N_BINS: nBins } = getBinConfig();
    const isF = state.params.unit === 'F';
    const loC = state.params.loC;
    const hiC = state.params.hiC;
    const { dispMinC, dispMaxC, ticks, unit } = computeUtciAxis(
      [info.pdf], minC, widthC, nBins, loC, hiC, isF
    );
    const spanC = Math.max(1e-6, dispMaxC - dispMinC);
    const padL = 12, padR = 12, padT = 14, padB = 16;
    const plotW = Math.max(40, W - padL - padR);
    const plotH = Math.max(24, H - padT - padB);
    const yBase = H - padB;
    const xOfC = (c) => padL + ((c - dispMinC) / spanC) * plotW;

    cv._histMeta = { info, dispMinC, dispMaxC, padL, plotW, minC, widthC, nBins };

    // Faint vertical gridlines at uniform major ticks
    ctx.strokeStyle = '#475e551f';
    ctx.lineWidth = 1;
    for (const tk of ticks) {
      const tx = Math.round(xOfC(tk.c)) + 0.5;
      if (tx < padL - 0.5 || tx > W - padR + 0.5) continue;
      ctx.beginPath();
      ctx.moveTo(tx, padT);
      ctx.lineTo(tx, yBase);
      ctx.stroke();
    }

    // Comfort band highlight
    const xL = clamp(xOfC(loC), padL, W - padR);
    const xR = clamp(xOfC(hiC), padL, W - padR);
    ctx.fillStyle = '#17594426';
    ctx.fillRect(xL, padT, Math.max(2, xR - xL), plotH);
    ctx.strokeStyle = '#17594499';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xL, padT); ctx.lineTo(xL, yBase);
    ctx.moveTo(xR, padT); ctx.lineTo(xR, yBase);
    ctx.stroke();

    // Comfort band bound labels at top
    ctx.fillStyle = '#175944';
    ctx.font = 'bold 9.5px "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';
    const loLbl = `${formatHistDeg(loC, isF)}°`;
    const hiLbl = `${formatHistDeg(hiC, isF)}°`;
    if (xR - xL < 34) {
      ctx.textAlign = 'center';
      const mid = clamp((xL + xR) * 0.5, padL + 18, W - padR - 18);
      ctx.fillText(`${formatHistDeg(loC, isF)}–${formatHistDeg(hiC, isF)}°`, mid, 2);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(loLbl, clamp(xL, padL + 11, W - padR - 11), 2);
      ctx.fillText(hiLbl, clamp(xR, padL + 11, W - padR - 11), 2);
    }
    ctx.textBaseline = 'alphabetic';

    // Visible-range peak normalization with sub-bin split coloring
    let maxP = 0.04;
    for (let b = 0; b < nBins; b++) {
      const leftC = minC + b * widthC;
      if (leftC + widthC <= dispMinC || leftC >= dispMaxC) continue;
      if (info.pdf[b] > maxP) maxP = info.pdf[b];
    }

    const pxPerBin = (widthC / spanC) * plotW;
    const gap = pxPerBin >= 6 ? 1.2 : (pxPerBin >= 3.5 ? 0.8 : 0.4);
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();
    for (let b = 0; b < nBins; b++) {
      const prob = info.pdf[b];
      if (prob <= 0) continue;
      const leftC = minC + b * widthC;
      if (leftC + widthC <= dispMinC || leftC >= dispMaxC) continue;
      const bh = Math.max(1, (prob / maxP) * (plotH - 3));
      const x = xOfC(leftC) + gap * 0.5;
      const width = Math.max(1, pxPerBin - gap);
      const edge = (temp) => clamp((temp - leftC) / widthC, 0, 1) * width;
      const lower = edge(loC), upper = edge(hiC);
      if (lower > 0) { ctx.fillStyle = '#4e7998'; ctx.fillRect(x, yBase - bh, lower, bh); }
      if (upper > lower) { ctx.fillStyle = '#175944'; ctx.fillRect(x + lower, yBase - bh, upper - lower, bh); }
      if (width > upper) { ctx.fillStyle = '#b44c27'; ctx.fillRect(x + upper, yBase - bh, width - upper, bh); }
      if (b === hoverBin) {
        ctx.strokeStyle = '#1c2b25d9';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x + 0.5, yBase - bh + 0.5, Math.max(1, width - 1), Math.max(1, bh - 1));
      }
    }
    ctx.restore();

    // Baseline & tick marks
    ctx.strokeStyle = '#475e5566';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, yBase + 0.5);
    ctx.lineTo(W - padR, yBase + 0.5);
    for (const tk of ticks) {
      const tx = Math.round(xOfC(tk.c)) + 0.5;
      if (tx < padL - 0.5 || tx > W - padR + 0.5) continue;
      ctx.moveTo(tx, yBase + 0.5);
      ctx.lineTo(tx, yBase + 3.5);
    }
    ctx.stroke();

    // Uniform tick labels with unit suffix on rightmost tick
    ctx.fillStyle = '#52615a';
    ctx.font = '10px "Segoe UI", sans-serif';
    for (let i = 0; i < ticks.length; i++) {
      const tk = ticks[i];
      const tx = xOfC(tk.c);
      const isLast = i === ticks.length - 1;
      const lbl = isLast ? `${tk.val}${unit}` : tk.lbl;
      if (tx < padL + 10) ctx.textAlign = 'left';
      else if (tx > W - padR - (isLast ? 22 : 12)) ctx.textAlign = 'right';
      else ctx.textAlign = 'center';
      ctx.fillText(lbl, clamp(tx, 3, W - 3), H - 3);
    }
  }

  function drawMonthlyCanvas(info) {
    const cv = $('dnaMonthly');
    delete cv.dataset.failed;
    const { ctx, W, H } = setupDnaCanvas(cv, 316, 68);
    const sel = new Set(selectedMonthIndices(state.params.start, state.params.end));
    const colW = W / 12;
    cv._monthlyScores = info.monthlyScores;
    cv._monthlyLoaded = info.monthlyLoaded;
    for (let m = 0; m < 12; m++) {
      const loaded = info.monthlyLoaded ? info.monthlyLoaded[m] === 1 : true;
      const sc = info.monthlyScores[m];
      const x = m * colW + 3;
      const bw = colW - 6;
      if (loaded && Number.isFinite(sc)) {
        const bh = (sc / 100) * (H - 16);
        ctx.globalAlpha = sel.has(m) ? 1.0 : 0.35;
        ctx.fillStyle = scoreToCss(sc);
        ctx.fillRect(x, H - 14 - bh, bw, bh);
        ctx.globalAlpha = 1;
        ctx.fillStyle = bh>18 && sel.has(m) && (sc>=95.8 || sc<36) ? '#fff' : '#000';
        ctx.font = 'bold 10px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(Math.round(sc)),(m+.5)*colW,H-14-bh+(bh>18?12:-3),bw);
      } else {
        ctx.globalAlpha = 1.0;
        ctx.fillStyle = '#475e5524';
        ctx.fillRect(x, 6, bw, H - 20);
      }
      ctx.globalAlpha = 1.0;
      ctx.fillStyle = sel.has(m) ? '#212d29' : '#52615a';
      ctx.font = '10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(m + 1), m * colW + colW * 0.5, H - 2);
    }
    if (info.monthlyLoadedCount != null && info.monthlyLoadedCount < 12) {
      const msg = t('dna.monthlyLoading', { n: info.monthlyLoadedCount });
      ctx.font = '10.5px "Segoe UI", sans-serif';
      const tw = Math.min(W - 16, ctx.measureText(msg).width + 16);
      const bx = (W - tw) * 0.5;
      const by = (H - 14) * 0.5 - 9;
      ctx.fillStyle = '#fffef9d6';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 18, 9);
      ctx.fill();
      ctx.strokeStyle = '#17594452';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#175944';
      ctx.textAlign = 'center';
      ctx.fillText(msg, W * 0.5, by + 12.5);
    }
  }

  function nearestGridLand(lat, lon) {
    const row = clamp(Math.round((90 - lat) * 4), 0, 720);
    const col = ((Math.round((lon + 180) * 4) % 1440) + 1440) % 1440;
    const isLand = comfort.landMask025[row * 1440 + col];
    return { row, col, isLand };
  }

  function nearestLandCellWithFallback(lat, lon) {
    const base = nearestGridLand(lat, lon);
    if (base.isLand) return base;
    for (let rad = 1; rad <= 2; rad++) {
      let best = null;
      let bestD2 = Infinity;
      for (let dr = -rad; dr <= rad; dr++) {
        const rr = clamp(base.row + dr, 0, 720);
        for (let dc = -rad; dc <= rad; dc++) {
          const cc = ((base.col + dc) % 1440 + 1440) % 1440;
          if (comfort.landMask025[rr * 1440 + cc]) {
            const d2 = dr * dr + dc * dc;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = { row: rr, col: cc, isLand: 1 };
            }
          }
        }
      }
      if (best) return best;
    }
    return base;
  }

  function findHitCity(x, y, defaultRadius) {
    let best = null;
    let bestD = Infinity;
    for (const vc of overlay.visibleCityScreen) {
      const b = vc.box;
      const inBox = b && x >= b[0] - 2 && x <= b[2] + 2 && y >= b[1] - 2 && y <= b[3] + 2;
      const hr = vc.hitRadius || defaultRadius;
      const d = Math.hypot(x - vc.x, y - vc.y);
      if (inBox || d <= hr) {
        const metric = inBox ? Math.min(d, 2) : d;
        if (metric < bestD) {
          bestD = metric;
          best = vc;
        }
      }
    }
    return best;
  }

  function findHitZone(x, y) {
    const hits = overlay.zoneScreenHits || [];
    for (let i = 0; i < hits.length; i++) {
      const zh = hits[i];
      const b = zh.box;
      if (b && x >= b[0] - 2 && x <= b[2] + 2 && y >= b[1] - 2 && y <= b[3] + 2) {
        return zh;
      }
    }
    return null;
  }

  function getClickSnapRadii() {
    const degPerPx = (44 * engine3d.dist) / Math.max(300, engine3d.H);
    return {
      maxRankedDeg: clamp(degPerPx * 18, 0.14, 1.35),
      maxGazDeg: clamp(degPerPx * 14, 0.10, 0.85),
    };
  }

  function selectGazetteerCity(gc, fly = false) {
    if (!gc || !Number.isFinite(gc.lat) || !Number.isFinite(gc.lon)) return;
    gc = state.byAlias.get(gc.id) || gc;
    const rankedHit = state.rankedById.get(gc.id);
    if (rankedHit) {
      selectCityEntry(rankedHit, fly);
      return;
    }
    const catCity = state.catalogById?.get(gc.id);
    if (catCity && catCity.hasZones) {
      const unscopedEntry = scoreUnscopedCatalogCity(catCity, state.weeklyMode ? state.currentWeek : null, false);
      if (unscopedEntry) {
        selectCityEntry(unscopedEntry, fly);
        return;
      }
    }
    const { row, col } = nearestLandCellWithFallback(gc.lat, gc.lon);
    state.selectedCity = null;
    state.selectedZoneIdx = -1;
    $('zoneDrawer').hidden = true;
    overlay.setSelectedCity(null);
    renderRankingRows(false);
    const gazElevOv = Number.isFinite(gc.elev_m) ? gc.elev_m : null;
    state.probe = { row, col, cityId: null, entry: null, zoneIdx: null, gazCity: gc, demElev: gazElevOv };
    overlay.setProbe(gc.lat, gc.lon);
    renderDnaCard(row, col, null, null, gc, null, gazElevOv);
    if (fly) {
      navigateTo(gc.lat, gc.lon, 0.22, Math.max(engine3d.pitch, 18), engine3d.heading, 780);
    } else {
      overlay.draw();
    }
  }

  function selectCityZone(entry, zi, fly = false) {
    if (!entry) return;
    const z = entry.scoredZones.find((q) => q.zi === zi);
    if (!z) return;
    state.selectedZoneIdx = zi;
    overlay.setSelectedCity(entry, zi);
    renderZoneDrawer(entry);
    const lat = 90 - z.row * 0.25, lon = -180 + z.col * 0.25;
    state.probe = {
      row: z.row, col: z.col, cityId: entry.city.id, entry, zoneIdx: zi,
    };
    overlay.setProbe(lat, lon);
    renderDnaCard(z.row, z.col, entry, zi);
    if (fly) {
      navigateTo(lat, lon, Math.min(engine3d.dist, 0.085), Math.max(engine3d.pitch, 45), engine3d.heading, 550);
    } else {
      overlay.draw();
    }
  }

  function findHitComparePin(x, y) {
    const hits = overlay.comparePinHits || [];
    for (let i = 0; i < hits.length; i++) {
      const ph = hits[i];
      const b = ph.box;
      const inBox = b && x >= b[0] - 2 && x <= b[2] + 2 && y >= b[1] - 2 && y <= b[3] + 2;
      const d = Math.hypot(x - ph.x, y - ph.y);
      if (inBox || d <= (ph.hitRadius || 13)) return ph;
    }
    return null;
  }

  function positionHoverTip(tip, x, y) {
    const w = tip.offsetWidth || 200;
    const h = tip.offsetHeight || 32;
    tip.style.left = clamp(x + 14, 8, Math.max(8, engine3d.W - w - 10)) + 'px';
    tip.style.top = clamp(y - h - 8, 8, Math.max(8, engine3d.H - h - 10)) + 'px';
  }

  function showCityHoverTip(x, y, c, sc, elevOverride = null) {
    const tip = $('hoverTip');
    const name = I18N.mapCityName(c);
    const elev = Math.round(Number.isFinite(elevOverride) ? elevOverride : cityElevM(c));
    const scStr = Number.isFinite(sc) ? sc.toFixed(2) : '—';
    const textColFn = scoreToTextCss || scoreToCss;
    const colCss = Number.isFinite(sc) ? textColFn(sc) : '#52615a';
    tip.hidden = false;
    tip.innerHTML = t('hover.cityFmt', {
      name: escapeHtml(name),
      elev,
      sc: `<b style="color:${colCss}">${scStr}</b>`,
    });
    positionHoverTip(tip, x, y);
    $('glCanvas').style.cursor = 'pointer';
  }

  function handleHover(x, y) {
    const tip = $('hoverTip');
    // (0) Compare pin pill/badge hit
    const hitPin = findHitComparePin(x, y);
    if (hitPin?.point) {
      const cp = hitPin.point;
      if (cp.city) {
        showCityHoverTip(x, y, cp.city, cp.score, cp.elevM);
      } else {
        const textColFn = scoreToTextCss || scoreToCss;
        const scOk = Number.isFinite(cp.score);
        const colCss = scOk ? textColFn(cp.score) : '#52615a';
        const elev = Math.round(Number.isFinite(cp.elevM) ? cp.elevM : overlay.sampleElev(cp.lat, cp.lon));
        tip.hidden = false;
        tip.innerHTML = `${t('hover.elev', { elev })} <b style="color:${colCss}">${scOk ? cp.score.toFixed(2) : '—'}</b>`;
        positionHoverTip(tip, x, y);
        $('glCanvas').style.cursor = 'pointer';
      }
      return;
    }

    // (a) Rendered city pill box & dot hitRadius
    const hitVc = findHitCity(x, y, 12);
    if (hitVc) {
      showCityHoverTip(x, y, hitVc.item.city, hitVc.item.score, hitVc.isRanked ? hitVc.item.diag?.elevM : null);
      return;
    }

    // (b) Rendered city zone box
    const hitZh = findHitZone(x, y);
    if (hitZh) {
      const z = hitZh.entry.scoredZones.find((q) => q.zi === hitZh.zi);
      if (z) {
        const textColFn = scoreToTextCss || scoreToCss;
        const colCss = Number.isFinite(z.score) ? textColFn(z.score) : '#52615a';
        tip.hidden = false;
        tip.innerHTML = `${escapeHtml(I18N.mapCityName(hitZh.entry.city))} · ${z.popPct.toFixed(1)}% <b style="color:${colCss}">${z.score.toFixed(2)}</b>`;
        positionHoverTip(tip, x, y);
        $('glCanvas').style.cursor = 'pointer';
        return;
      }
    }

    const ll = engine3d.screenToLatLon(x, y, true);
    if (!ll) {
      tip.hidden = true;
      $('glCanvas').style.cursor = '';
      return;
    }
    const [lat, lon] = ll;

    // (c) Nearest ranked or gazetteer city
    const { maxRankedDeg, maxGazDeg } = getClickSnapRadii();
    const nearCity = overlay.findNearestCityAtLatLon(lat, lon, maxRankedDeg, maxGazDeg);
    if (nearCity) {
      showCityHoverTip(x, y, nearCity.city, nearCity.item.score, nearCity.isRanked ? nearCity.item.diag?.elevM : null);
      return;
    }

    const { row, col, isLand } = nearestGridLand(lat, lon);
    if (!isLand) {
      tip.hidden = true;
      $('glCanvas').style.cursor = '';
      return;
    }
    const demElev = engine3d.sampleElevationM(lat, lon);
    const elev = Math.round(Number.isFinite(demElev) ? demElev : overlay.sampleElev(lat, lon));
    const usePointDemScore = !playingMonths && state.params.mode !== 'thermal' && state.params.altExp > 0 && Number.isFinite(demElev);
    const sc = usePointDemScore
      ? comfort.scorePointWithElev(row, col, state.params, state.weeklyMode ? state.currentWeek : null, demElev)
      : state._gpuFastDragActive ? scoreLatLonFast(lat, lon) : comfort.gridScores[row * 1440 + col];
    const scOk = Number.isFinite(sc);
    const textColFn = scoreToTextCss || scoreToCss;
    const colCss = scOk ? textColFn(sc) : '#52615a';
    tip.hidden = false;
    tip.innerHTML = `${t('hover.elev', { elev })} <b style="color:${colCss}">${scOk ? sc.toFixed(2) : '—'}</b>`;
    positionHoverTip(tip, x, y);
    $('glCanvas').style.cursor = 'crosshair';
  }

  function handlePick(x, y) {
    $('hoverTip').hidden = true;
    // (0) Compare pin pill/badge click
    const hitPin = findHitComparePin(x, y);
    if (hitPin?.point) {
      const cp = hitPin.point;
      if (cp.kind === 'city' && cp.city) {
        const rankedHit = state.rankedById.get(cp.city.id);
        if (rankedHit) {
          selectCityEntry(rankedHit, false);
        } else if (cp.city.hasZones) {
          const unscoped = scoreUnscopedCatalogCity(cp.city, state.weeklyMode ? state.currentWeek : null, false);
          if (unscoped) selectCityEntry(unscoped, false);
          else selectGazetteerCity(cp.city, false);
        } else {
          selectGazetteerCity(cp.city, false);
        }
        return;
      }
      if (cp.kind === 'gaz' && cp.city) {
        selectGazetteerCity(cp.city, false);
        return;
      }
      state.selectedCity = null;
      state.selectedZoneIdx = -1;
      $('zoneDrawer').hidden = true;
      overlay.setSelectedCity(null);
      state.probe = {
        row: cp.row,
        col: cp.col,
        cityId: null,
        entry: null,
        zoneIdx: null,
        clickLatLon: [cp.lat, cp.lon],
        demElev: cp.elevOverrideM ?? null,
      };
      overlay.setProbe(cp.lat, cp.lon);
      renderDnaCard(cp.row, cp.col, null, null, null, [cp.lat, cp.lon], cp.elevOverrideM ?? null);
      overlay.draw();
      return;
    }

    // (a) Rendered city pill box & dot hitRadius
    const hitVc = findHitCity(x, y, 14);
    if (hitVc) {
      if (hitVc.isRanked) {
        selectCityEntry(hitVc.item, false);
        return;
      }
      selectGazetteerCity(hitVc.item.city, false);
      return;
    }

    // (b) Rendered city zone box
    const hitZh = findHitZone(x, y);
    if (hitZh) {
      selectCityZone(hitZh.entry, hitZh.zi, false);
      return;
    }

    const ll = engine3d.screenToLatLon(x, y, true);
    if (!ll) return;
    const [lat, lon] = ll;

    // (c) Nearest ranked or gazetteer city before raw coordinate fallback
    const { maxRankedDeg, maxGazDeg } = getClickSnapRadii();
    const nearCity = overlay.findNearestCityAtLatLon(lat, lon, maxRankedDeg, maxGazDeg);
    if (nearCity) {
      if (nearCity.isRanked) {
        selectCityEntry(nearCity.item, false);
      } else {
        selectGazetteerCity(nearCity.city, false);
      }
      return;
    }

    // (d) Raw (lat, lon) coordinate DNA inspection fallback
    const { row, col, isLand } = nearestGridLand(lat, lon);
    if (!isLand) {
      $('dnaClose').click();
      return;
    }
    state.selectedCity = null;
    $('zoneDrawer').hidden = true;
    overlay.setSelectedCity(null);
    const rawDemElev = engine3d.sampleElevationM(lat, lon);
    const demElevVal = Number.isFinite(rawDemElev) ? rawDemElev : null;
    state.probe = { row, col, cityId: null, entry: null, zoneIdx: null, clickLatLon: [lat, lon], demElev: demElevVal };
    overlay.setProbe(lat, lon);
    renderDnaCard(row, col, null, null, null, [lat, lon], demElevVal);
    overlay.draw();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (v) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[v]));
  }

  function stopSeasonPlayback(keepWeekBar = false) {
    playingMonths = null;
    loadingMonths = null;
    $('seasonClock').setAttribute('aria-live','polite');
    state.animPlaying = false;
    state.animSession += 1;
    if (state.animTimer) {
      clearTimeout(state.animTimer);
      state.animTimer = 0;
    }
    if (!keepWeekBar) {
      state.weeklyMode = false;
      state._preWeeklyRange = null;
      const wb = $('weekBar');
      if (wb) wb.hidden = true;
      const sc = $('seasonClock');
      if (sc) sc.hidden = true;
      $('stage')?.classList.remove('week-open');
    }
    const btn = $('btnPlayMonths');
    if (btn) {
      btn.classList.remove('on');
      btn.textContent = t('btn.playSeasons');
    }
    syncWeekButton();
  }

  function syncWeekButton() {
    const button = $('btnWeekPlay');
    button.textContent = state.animPlaying ? '⏸' : '▶';
    button.title = t(state.animPlaying ? 'week.pauseTitle' : 'week.playTitle');
    button.setAttribute('aria-label', button.title);
  }

  async function pauseForDetails() {
    if (!state.animPlaying) return !state.ranksPending;
    stopSeasonPlayback(true);
    return applyWeeklyFrame(state.currentWeek);
  }

  async function startWeeklyPlayback(startWeek = null) {
    if (!comfort.annualCdf) return;
    const p = state.params;
    const m = p.start === p.end ? p.start : 1;
    const first = startWeek ?? (state.weeklyMode ? state.currentWeek : Math.round((m-.5)*52/12));
    stopSeasonPlayback(true);
    state.animPlaying = true;
    const session = state.animSession;
    const current = () => state.animPlaying && session === state.animSession;
    if (!$('dnaCard').hidden) $('dnaClose').click();
    $('btnPlayMonths').classList.add('on');
    $('btnPlayMonths').textContent = t('btn.pauseSeasons');
    syncWeekButton();
    let w = beginWeek(first).week;
    watchLoading(state.computeSeq);
    $('seasonClock').setAttribute('aria-live','off');

    function failed(error) {
      if (!current()) return;
      stopSeasonPlayback(true);
      $('seasonClock').hidden = true;
      console.warn('Season playback unavailable',error);
      document.dispatchEvent(new CustomEvent('earth:error',{
        detail:{retry:()=>startWeeklyPlayback(w)},
      }));
    }
    function stepWeek() {
      if (!current()) return;
      const start = performance.now();
      try {
        if (!drawWeek(weekToMonthBracket(w))) throw Error('Missing month');
        w = w%52+1;
        const target = WEEK_FRAME_MS[state.weekSpeed] || 80;
        state.animTimer = setTimeout(stepWeek,Math.max(8,target-(performance.now()-start)));
      } catch (error) {
        failed(error);
      }
    }

    try {
      const months = await climate.prepareSeason(p,state.catalogCities,current,done=>{
        loadingMonths = done;
        updateSeasonClock(w);
      });
      if (!current() || !months) return;
      loadingMonths = null;
      playingMonths = months;
      stepWeek();
    } catch (error) {
      failed(error);
    }
  }

  function clearActivePresets() {
    for (const id of ['thermalPresets', 'travelPresets', 'livablePresets']) {
      const wrap = $(id);
      if (wrap) for (const b of wrap.children) b.classList.remove('on');
    }
  }

  function applyModeDefaults(mode, keepMonths = false) {
    const p = state.params;
    const thermal = mode === 'thermal', living = mode === 'livable';
    const preset = thermal ? THERMAL_PRESETS.standard : living ? LIVABLE_PRESETS.official : TRAVEL_PRESETS.official;
    Object.assign(p, {
      mode, method: 'comfort', loC: preset.low, hiC: preset.high,
      slope: thermal ? 'standard' : 'steep', cw: 1, hw: 1,
      duration: 0, rainRule: 'shower', clock: 'activity', timing: living ? 'routine' : 'free',
      rainWeight: 1, airWeight: preset.airWeight ?? 0, altExp: preset.altExp ?? 0, altStartM: 2000,
      toughWeight: 0, hotNightWeight: 0, dryWeight: 0,
    });
    if (!keepMonths) Object.assign(p, {start: preset.start, end: preset.end});
    const group = $(mode + 'Presets');
    for (const b of group.children) {
      const active = thermal ? b.dataset.preset === 'standard' : (b.dataset.lpreset || b.dataset.tpreset) === 'official';
      b.classList.toggle('on', active && p.start === 1 && p.end === 12);
    }
  }

  function resetCurrentModeParams() {
    stopSeasonPlayback();
    state._preWeeklyRange = null;
    const p = state.params;
    rulesByMode.delete(p.mode);
    selectModeRule(p.mode);
    applyModeDefaults(p.mode);
    if (p.mode === 'thermal') p.years = '2006-2025';
    syncSlidersUI();
    recomputeAll();
  }

  // Keep manual choices within each mode for the current session.
  const rulesByMode = new Map();
  function selectModeRule(mode, explicit) {
    state.cityRule = explicit ?? rulesByMode.get(mode) ?? (mode === 'livable' ? 'top30' : 'all100');
    for (const b of $('cityRuleSwitch').children) b.classList.toggle('on', b.dataset.rule === state.cityRule);
  }

  function switchMode(newMode, forceMethod = null) {
    const p = state.params;
    if (p.mode === newMode && (!forceMethod || forceMethod === p.method)) return;
    if (p.mode !== newMode) {
      rulesByMode.set(p.mode, state.cityRule);
      selectModeRule(newMode);
      if (newMode === 'livable') {
        stopSeasonPlayback();
        state._preWeeklyRange = null;
      }
      applyModeDefaults(newMode, newMode !== 'livable');
    }
    if (forceMethod) p.method = forceMethod;
    syncSlidersUI();
    recomputeAll();
  }

  function setupUiTooltip() {
    const tipEl = $('uiTooltip');
    if (!tipEl) return;
    let activeTarget = null;
    const hideTip = () => {
      activeTarget = null;
      tipEl.hidden = true;
    };
    const showTipFor = (el) => {
      const raw = el?.dataset?.tip;
      if (!raw) { hideTip(); return; }
      activeTarget = el;
      const lines = raw.split('\n').map((s) => s.trim()).filter(Boolean);
      const titleLine = lines[0] || '';
      const bodyLines = lines.slice(1).join('\n');
      tipEl.innerHTML = bodyLines
        ? `<div class="ui-tooltip-title">${escapeHtml(titleLine)}</div><div class="ui-tooltip-body">${escapeHtml(bodyLines)}</div>`
        : `<div class="ui-tooltip-body">${escapeHtml(titleLine)}</div>`;
      tipEl.hidden = false;
      const tr = el.getBoundingClientRect();
      const pr = tipEl.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      let left = tr.left;
      if (left + pr.width > vw - 10) left = Math.max(10, vw - pr.width - 10);
      left = Math.max(10, left);
      let top = tr.bottom + 7;
      if (top + pr.height > vh - 10) top = Math.max(10, tr.top - pr.height - 7);
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(top)}px`;
    };
    document.addEventListener('mouseover', (e) => {
      const el = e.target?.closest?.('[data-tip]');
      if (!el) return;
      if (activeTarget !== el) showTipFor(el);
    });
    document.addEventListener('mouseout', (e) => {
      if (!activeTarget) return;
      const next = e.relatedTarget?.closest?.('[data-tip]');
      if (next === activeTarget) return;
      hideTip();
    });
    document.addEventListener('focusin', (e) => {
      const el = e.target?.closest?.('[data-tip]');
      if (el) showTipFor(el);
    });
    document.addEventListener('focusout', () => hideTip());
    document.addEventListener('pointerdown', () => hideTip());
    document.addEventListener('scroll', () => hideTip(), true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideTip();
    });
  }

  function setCityRule(rule) {
    if (!rule || state.cityRule === rule) return;
    state.cityRule = rule;
    const sw = $('cityRuleSwitch');
    if (sw) for (const b of sw.children) b.classList.toggle('on', b.dataset.rule === rule);
    if (!state.ranksPending) refreshRanks();
    else if (cityCompare?.isOpen()) cityCompare.renderModal();
  }

  // Read only supported preferences. Never assign arbitrary URL keys to app state.
  function readBookmark() {
    const args = new URLSearchParams(location.hash.slice(1));
    if (args.get('v') !== '1' || location.hash.length>4096) return null;
    const p = state.params;
    // A mode shortcut opens its preset. Links made by shareLink always
    // include rule and scope, and omit settings equal to the base defaults.
    const mode = args.get('mode');
    if ((mode === 'livable' || mode === 'travel') && !(args.has('rule') && args.has('scope')) &&
        !Object.keys(p).some(k => k !== 'mode' && k !== 'unit' && args.has(k))) {
      applyModeDefaults(mode);
    }
    const option = (id,k) => Array.from($(id).options).some(o => o.value === args.get(k));
    const validNumber = (k,min,max) => args.has(k) && args.get(k).trim() !== '' && +args.get(k) >= min && +args.get(k) <= max;
    for (const [k,values] of Object.entries({mode:['thermal','travel','livable'],method:['comfort','windows'],unit:['C','F']})) {
      if (values.includes(args.get(k))) p[k] = args.get(k);
    }
    for (const [k,id] of Object.entries({start:'StartM',end:'EndM',years:'Years',rainRule:'RainRule',
        duration:'Duration',timing:'Timing',clock:'Clock',altStartM:'AltStart',altExp:'AltExp',slope:'Slope'})) {
      if (option('sel'+id,k)) p[k] = typeof p[k] === 'number' ? +args.get(k) : args.get(k);
    }
    // Routine is implicit for livability and isn't an option in the travel menu.
    if(p.mode==='livable' || (p.mode==='thermal' && args.get('timing')==='routine'))p.timing='routine';
    const weights = {cw:[.5,2.5],hw:[.5,2.5],rainWeight:[0,2],airWeight:[0,.4],toughWeight:[0,.5],hotNightWeight:[0,2],dryWeight:[0,2]};
    for (const [k,range] of Object.entries(weights)) if (validNumber(k,...range)) p[k] = +args.get(k);
    const lo = validNumber('loC',6,22.3) ? +args.get('loC') : p.loC;
    const hi = validNumber('hiC',17.7,30) ? +args.get('hiC') : p.hiC;
    if (lo < hi) { p.loC=lo; p.hiC=hi; }
    if (option('selScope','scope')) state.scope = $('selScope').value = args.get('scope');
    const rule = args.get('rule');
    selectModeRule(p.mode, ['max','all100','top30'].includes(rule) ? rule : undefined);
    state.sortDir = args.get('sort')==='asc' ? 'asc' : 'desc';
    state.sharedFrame=readFrame(args);
    if(state.sharedFrame) {
      state.viewportOnly=true;
      $('btnViewportOnly').classList.add('on');
      engine3d.flyTo(...state.sharedFrame.frame.slice(0,5),1);
    }
    if (option('selGeoRegion','region')) state.geoRegion = args.get('region');
    populateGeoSelectors();
    const country = option('selGeoCountry','country') ? args.get('country') : 'all';
    setRankScope(args.get('view'), country);
    if (args.get('board') === '1' && args.has('q')) {
      const query = args.get('q').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (query.length <= $('citySearch').maxLength) state.search = $('citySearch').value = query;
    }
    for (const b of document.querySelectorAll('[data-unit]')) b.classList.toggle('on', b.dataset.unit === p.unit);
    syncSortButton();
    clearActivePresets();
    const [group,key,presets]=p.mode==='thermal'?['thermalPresets','preset',THERMAL_PRESETS]:
      p.mode==='travel'?['travelPresets','tpreset',TRAVEL_PRESETS]:['livablePresets','lpreset',LIVABLE_PRESETS];
    for(const button of $(group).children) {
      const template=presets[button.dataset[key]];
      const matched=template && Object.entries(template).every(([k,v])=>p[k==='low'?'loC':k==='high'?'hiC':k]===v);
      button.classList.toggle('on',!!matched && (p.mode==='thermal' ||
        (p.slope==='steep' && p.cw===1 && p.hw===1 && (p.mode==='livable'||p.timing==='free'))));
    }
    syncSlidersUI();
    const week = validNumber('week',1,52) ? Math.round(+args.get('week')) : null;
    function restoreLocation() {
      if(args.get('board')==='1'){
        document.dispatchEvent(new Event('earth:board'));
        return;
      }
      state.restoring=true;
      try{restorePlace(args,{state,cityCompare,engine3d,overlay},selectGazetteerCity,selectCityZone,renderDnaCard)}
      finally{state.restoring=false}
    }
    return {week,restoreLocation};
  }

  function syncSortButton() {
    $('btnSortDir').classList.toggle('asc', state.sortDir === 'asc');
    $('btnSortDir').textContent = t(state.sortDir === 'asc' ? 'btn.sortAsc' : 'btn.sortDesc');
  }

  // Choosing a single country opens its cities. A country comparison spans
  // the active region, population threshold and optional map extent.
  function setRankScope(view, country) {
    state.rankView = view === 'countries' && country === 'all' ? 'countries' : 'cities';
    state.geoCountry = $('selGeoCountry').value = country;
    state.shownLimit = 60;
    for (const b of $('rankViewSwitch').children) {
      const active = b.dataset.view === state.rankView;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', String(active));
    }
  }

  function selectCountry(group) {
    if (!group) return;
    state.search = $('citySearch').value = '';
    setRankScope('cities', group.iso3);
    applyCityFilter(true);
    // Moving the globe would change which cities qualify under a viewport filter.
    const best = group.bestCity?.city;
    if (best && !state.viewportOnly) navigateTo(best.lat,best.lon,0.16,Math.max(engine3d.pitch,28),engine3d.heading,820);
  }

  function bindUI() {
    engine3d.basemapMode = 2; $("selBasemap").value="2";
    const openExport=installExport({state,I18N,GeoTaxonomy,comfort,async prepare(){
      if (state.animPlaying && !await pauseForDetails()) return false;
      if (state.viewportOnly) {
        clearTimeout(state._vpTimer);
        engine3d.camera.stopMotion();
        applyCityFilter(false);
        if (cityCompare?.isOpen()) cityCompare.refresh();
      }
      if (state.weeklyMode && state.liteRanks) refreshRanks(state.currentWeek,false,false);
      return true;
    }});
    $('exportDialog').addEventListener('close',()=>{
      if (state.viewportOnly) engine3d.requestRender();
    });
    if (CityCompareController) {
      cityCompare = new CityCompareController({
        openExport,
        pauseForDetails,
        state,
        comfort,
        engine3d,
        overlay,
        I18N,
        getBinConfig,
        scoreToCss,
        scoreToTextCss,
        selectedMonthIndices,
        scoreLatLonFast,
        scoreCity: scoreCatalogCityFromGrid,
        nearestLandCellWithFallback,
        scoreUnscopedCatalogCity,
        selectCityEntry,
        navigateTo,
        selectGazetteerCity,
        renderDnaCard,
        renderRankingRows,
        switchMode,
        setCityRule,
      });
    }
    // Initialize localized static DOM & month selects first
    I18N.applyDom();
    scopeOptions($('selScope'),I18N.getLang(),state.scope);
    document.dispatchEvent(new Event('earth:lang'));
    populateMonthSelects();
    if ($('langSelect')) $('langSelect').value = I18N.getLang();
    setupUiTooltip();
    syncSlidersUI();
    cityCompare?.bindUI();

    // Language switch dropdown
    if ($('langSelect')) {
      $('langSelect').onchange = (e) => {
        applyLanguage(e.target.value);
      };
    }

    $('btnResetParams').onclick = () => resetCurrentModeParams();

    $('toggleLeft').onclick = () => {
      const d = $('leftDock');
      d.classList.toggle('collapsed');
      $('toggleLeft').textContent = t(d.classList.contains('collapsed') ? 'btn.expand' : 'btn.collapse');
      overlay.invalidateLayout();
      overlay.draw();
    };
    $('toggleRight').onclick = () => {
      const d = $('rightDock');
      d.classList.toggle('collapsed');
      $('toggleRight').textContent = t(d.classList.contains('collapsed') ? 'btn.expand' : 'btn.collapse');
      overlay.invalidateLayout();
      overlay.draw();
    };

    // Left sub-tabs: Parameters vs 3D View
    $('leftTabSwitch').onclick = (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      state.leftTab = btn.dataset.tab;
      syncModeVisibility();
    };

    // Top-of-leftDock Mode Switch: 体感舒适 | 旅游 | 宜居
    $('modeSwitch').onclick = (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      switchMode(btn.dataset.mode);
    };

    // Sub-method switch: 出门机会 vs 全天体感
    $('methodSwitch').onclick = (e) => {
      const btn = e.target.closest('[data-method]');
      if (!btn || state.params.method === btn.dataset.method) return;
      state.params.method = btn.dataset.method;
      if (state.params.mode !== 'thermal' && state.params.method === 'comfort') {
        state.params.slope = 'steep';
      }
      syncSlidersUI();
      recomputeAll();
    };

    // Thermal presets
    $('thermalPresets').onclick = (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn) return;
      stopSeasonPlayback();
      for (const b of $('thermalPresets').children) b.classList.toggle('on', b === btn);
      const pr = THERMAL_PRESETS[btn.dataset.preset];
      Object.assign(state.params, {
        loC: pr.low, hiC: pr.high, start: pr.start, end: pr.end,
        slope: pr.slope, cw: pr.cw, hw: pr.hw,
      });
      syncSlidersUI();
      recomputeAll();
    };

    // Travel presets
    $('travelPresets').onclick = (e) => {
      const btn = e.target.closest('[data-tpreset]');
      if (!btn) return;
      stopSeasonPlayback();
      state._preWeeklyRange = null;
      for (const b of $('travelPresets').children) b.classList.toggle('on', b === btn);
      const pr = TRAVEL_PRESETS[btn.dataset.tpreset];
      Object.assign(state.params, {
        loC: pr.low, hiC: pr.high, start: pr.start, end: pr.end,
        slope: 'steep', cw: 1.0, hw: 1.0,
        duration: pr.duration, rainRule: pr.rainRule, clock: pr.clock, timing: 'free',
        airWeight: pr.airWeight, altExp: pr.altExp, altStartM: pr.altStartM, rainWeight: pr.rainWeight,
      });
      syncSlidersUI();
      recomputeAll();
    };

    // Livable presets
    $('livablePresets').onclick = (e) => {
      const btn = e.target.closest('[data-lpreset]');
      if (!btn) return;
      stopSeasonPlayback();
      state._preWeeklyRange = null;
      for (const b of $('livablePresets').children) b.classList.toggle('on', b === btn);
      const pr = LIVABLE_PRESETS[btn.dataset.lpreset];
      Object.assign(state.params, {
        loC: pr.low, hiC: pr.high, start: pr.start, end: pr.end,
        slope: 'steep', cw: 1.0, hw: 1.0,
        duration: 0, rainRule: 'shower', clock: 'activity', timing: 'routine',
        airWeight: pr.airWeight, altExp: pr.altExp, altStartM: pr.altStartM,
        toughWeight: pr.toughWeight, hotNightWeight: pr.hotNightWeight, dryWeight: pr.dryWeight,
        rainWeight: pr.rainWeight,
      });
      syncSlidersUI();
      recomputeAll();
    };

    // Unit toggle
    document.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.onclick = () => {
        state.params.unit = btn.dataset.unit;
        document.dispatchEvent(new Event('earth:ranks'));
        document.querySelectorAll('[data-unit]').forEach((b) => b.classList.toggle('on', b === btn));
        syncSlidersUI();
        if (state.probe && !$('dnaCard').hidden) {
          renderDnaCard(state.probe.row, state.probe.col, state.probe.entry || null, state.probe.zoneIdx, state.probe.gazCity || null, state.probe.clickLatLon || null, state.probe.demElev ?? null);
        }
        cityCompare?.refresh();
      };
    });

    // Dual temperature sliders (shared track scale with physiological clamping & z-order management)
    const onTempSlide = (e) => {
      const isF = state.params.unit === 'F';
      const loMin = isF ? 43 : 6, loMax = isF ? 72 : 22;
      const hiMin = isF ? 64 : 18, hiMax = isF ? 86 : 30;
      const gap = isF ? 5 : 3;
      const step = isF ? 1 : .5;
      const p = state.params;
      if (e.target === $('rangeLow')) {
        const cap = (isF ? cToF(p.hiC) : p.hiC) - gap;
        const lo = clamp(Number(e.target.value), loMin, Math.min(loMax, Math.floor((cap + 1e-8) / step) * step));
        p.loC = isF ? fToC(lo) : lo;
      } else {
        const floor = (isF ? cToF(p.loC) : p.loC) + gap;
        const hi = clamp(Number(e.target.value), Math.max(hiMin, Math.ceil((floor - 1e-8) / step) * step), hiMax);
        p.hiC = isF ? fToC(hi) : hi;
      }
      clearActivePresets();
      syncSlidersUI();
      scheduleFastRecompute();
    };
    $('rangeLow').oninput = onTempSlide;
    $('rangeHigh').oninput = onTempSlide;
    // A release commits the final position without waiting out the debounce.
    $('rangeLow').onchange = $('rangeHigh').onchange = () => {
      if (state.params.toughWeight > 0 && !state.weeklyMode && state._settleTimer) recomputeAll();
    };

    $('selStartM').onchange = () => { stopSeasonPlayback(); state._preWeeklyRange = null; clearActivePresets(); state.params.start = Number($('selStartM').value); recomputeAll(); };
    $('selEndM').onchange = () => { stopSeasonPlayback(); state._preWeeklyRange = null; clearActivePresets(); state.params.end = Number($('selEndM').value); recomputeAll(); };
    $('selYears').onchange = async () => {
      clearActivePresets();
      state.params.years = $('selYears').value;
      recomputeAll();
    };
    $('selSlope').onchange = () => { clearActivePresets(); state.params.slope = $('selSlope').value; updateAdvSummary(); recomputeAll(); };
    $('rangeCw').oninput = () => { clearActivePresets(); state.params.cw = Number($('rangeCw').value); $('cwVal').textContent = state.params.cw.toFixed(1) + '×'; updateAdvSummary(); scheduleFastRecompute(); };
    $('rangeHw').oninput = () => { clearActivePresets(); state.params.hw = Number($('rangeHw').value); $('hwVal').textContent = state.params.hw.toFixed(1) + '×'; updateAdvSummary(); scheduleFastRecompute(); };

    // Outing windows & whole-day controls
    $('selDuration').onchange = () => { clearActivePresets(); state.params.duration = Number($('selDuration').value); updateAdvSummary(); recomputeAll(); };
    $('selRainRule').onchange = () => { clearActivePresets(); state.params.rainRule = $('selRainRule').value; updateAdvSummary(); recomputeAll(); };
    $('selClock').onchange = () => { clearActivePresets(); state.params.clock = $('selClock').value; updateAdvSummary(); recomputeAll(); };
    $('selTiming').onchange = () => { clearActivePresets(); state.params.timing = $('selTiming').value; updateAdvSummary(); recomputeAll(); };
    $('rangeRainW').oninput = () => { clearActivePresets(); state.params.rainWeight = Number($('rangeRainW').value); $('rainWVal').textContent = state.params.rainWeight.toFixed(1) + '×'; updateAdvSummary(); scheduleFastRecompute(); };

    // Env weights
    $('rangeAirW').oninput = () => {
      clearActivePresets();
      state.params.airWeight = Number($('rangeAirW').value) / 100;
      $('airWVal').textContent = $('rangeAirW').value + '%';
      updateAdvSummary();
      scheduleFastRecompute();
    };
    $('selAltExp').onchange = () => { clearActivePresets(); state.params.altExp = Number($('selAltExp').value); updateAdvSummary(); recomputeAll(); };
    $('selAltStart').onchange = () => { clearActivePresets(); state.params.altStartM = Number($('selAltStart').value); updateAdvSummary(); recomputeAll(); };

    // Livable tolerance weights
    $('rangeToughW').oninput = () => {
      clearActivePresets();
      state.params.toughWeight = Number($('rangeToughW').value) / 100;
      $('toughWVal').textContent = $('rangeToughW').value + '%';
      updateAdvSummary();
      scheduleFastRecompute();
    };
    $('rangeHotNW').oninput = () => {
      clearActivePresets();
      state.params.hotNightWeight = Number($('rangeHotNW').value);
      $('hotNWVal').textContent = state.params.hotNightWeight.toFixed(1) + '×';
      updateAdvSummary();
      scheduleFastRecompute();
    };
    $('rangeDryW').oninput = () => {
      clearActivePresets();
      state.params.dryWeight = Number($('rangeDryW').value);
      $('dryWVal').textContent = state.params.dryWeight.toFixed(1) + '×';
      updateAdvSummary();
      scheduleFastRecompute();
    };

    // 52-week continuous seasonal playback & bottom scrubber
    $('btnPlayMonths').onclick = $('btnWeekPlay').onclick = () => {
      if (state.animPlaying) pauseForDetails();
      else startWeeklyPlayback();
    };
    if ($('btnWeekSpeed')) {
      $('btnWeekSpeed').onclick = () => {
        state.weekSpeed = state.weekSpeed === 1 ? 2 : state.weekSpeed === 2 ? 0.5 : 1;
        $('btnWeekSpeed').textContent = `${state.weekSpeed}×`;
      };
    }
    $('rangeWeek').oninput = () => {
      stopSeasonPlayback(true);
      const week = Number($('rangeWeek').value);
      const months = climate.readySeason(state.params);
      if (!months) {
        applyWeeklyFrame(week);
        return;
      }
      // Scrub directly through the prepared maps. Only the final selection
      // needs full point profiles, loss breakdowns and export diagnostics.
      const br = beginWeek(week);
      watchLoading(state.computeSeq);
      playingMonths = months;
      try { drawWeek(br); } finally { playingMonths = null; }
      setRanksPending(true);
      state._settleTimer = setTimeout(()=>applyWeeklyFrame(week),140);
    };
    $('btnWeekClose').onclick = () => {
      const prevRange = state._preWeeklyRange;
      state._preWeeklyRange = null;
      stopSeasonPlayback(false);
      state.params.start = prevRange ? prevRange.start : 1;
      state.params.end = prevRange ? prevRange.end : 12;
      syncSlidersUI();
      recomputeAll();
    };

    // 3D Terrain & Visual controls
    $('selBasemap').onchange = () => { engine3d.basemapMode = Number($('selBasemap').value); engine3d.requestRender(); };
    $('selLight').onchange = () => { engine3d.lightPreset = $('selLight').value; engine3d.requestRender(); };
    $('rangeExag').oninput = () => {
      engine3d.exaggeration = Number($('rangeExag').value);
      $('exagVal').textContent = engine3d.exaggeration.toFixed(1) + '×';
      engine3d.requestRender();
    };
    $('btnAutoExag').onclick = () => {
      const on = !$('btnAutoExag').classList.contains('on');
      $('btnAutoExag').classList.toggle('on', on);
      engine3d.autoExag = on;
      engine3d.requestRender();
    };
    $('rangePitch').oninput = () => {
      engine3d.pitch = Number($('rangePitch').value);
      $('pitchVal').textContent = Math.round(engine3d.pitch) + '°';
      engine3d.requestRender();
    };
    $('rangeOpacity').oninput = () => {
      engine3d.climateOpacity = Number($('rangeOpacity').value) / 100;
      $('opVal').textContent = $('rangeOpacity').value + '%';
      engine3d.requestRender();
    };
    $('rangeSpot').oninput = () => {
      const v = Number($('rangeSpot').value);
      engine3d.thresholdMin = v;
      updateSpotText(v);
      engine3d.requestRender();
    };
    $('btnSmooth').onclick = () => {
      const on = !$('btnSmooth').classList.contains('on');
      $('btnSmooth').classList.toggle('on', on);
      $('btnSmooth').textContent = t(on ? 'btn.smooth' : 'btn.grid025');
      engine3d.setClimateFilter(on);
    };
    $('btnIsolines').onclick = () => {
      const on = !$('btnIsolines').classList.contains('on');
      $('btnIsolines').classList.toggle('on', on);
      engine3d.showIsolines = on;
      engine3d.requestRender();
    };
    if ($('btnHydro')) {
      $('btnHydro').onclick = () => {
        const on = !$('btnHydro').classList.contains('on');
        $('btnHydro').classList.toggle('on', on);
        engine3d.showHydro = on;
        if (on) loadDetailVectors();
        engine3d.requestRender();
      };
    }
    if ($('btnSnow')) {
      $('btnSnow').onclick = () => {
        const on = !$('btnSnow').classList.contains('on');
        $('btnSnow').classList.toggle('on', on);
        engine3d.showSnow = on;
        if (on) loadDetailVectors();
        engine3d.requestRender();
      };
    }
    $('btnAltPixel').onclick = () => {
      $('btnAltPixel').classList.toggle('on');
      recomputeAll();
    };
    $('btnBorders0').onclick = () => {
      const on = !$('btnBorders0').classList.contains('on');
      $('btnBorders0').classList.toggle('on', on);
      engine3d.showAdmin0 = on;
      overlay.setBorderVisibility(on, $('btnBorders1').classList.contains('on'));
      engine3d.requestRender();
      overlay.draw();
    };
    $('btnBorders1').onclick = () => {
      const on = !$('btnBorders1').classList.contains('on');
      $('btnBorders1').classList.toggle('on', on);
      engine3d.showAdmin1 = on;
      overlay.setBorderVisibility($('btnBorders0').classList.contains('on'), on);
      engine3d.requestRender();
      overlay.draw();
    };
    $('btnResetView').onclick = () => {
      const b = BOOKMARKS.globe;
      navigateTo(b.lat, b.lon, b.dist, b.pitch, b.heading);
      $('rangePitch').value = b.pitch;
      $('pitchVal').textContent = b.pitch + '°';
    };

    // Tools
    $('toolHome').onclick = () => $('btnResetView').click();
    $('toolZoomIn').onclick = () => engine3d.zoomBy(0.60);
    $('toolZoomOut').onclick = () => engine3d.zoomBy(1.65);
    $('toolTiltUp').onclick = () => {
      const nextPitch = engine3d.pitch >= 50 ? 12 : clamp(engine3d.pitch + 22, 0, 72);
      navigateTo(engine3d.lat, engine3d.lon, engine3d.dist, nextPitch, engine3d.heading, 320);
    };
    $('toolCompass').onclick = () => {
      if (Math.abs(engine3d.heading) > 1.0) {
        navigateTo(engine3d.lat, engine3d.lon, engine3d.dist, engine3d.pitch, 0, 420);
      } else if (engine3d.pitch > 15) {
        navigateTo(engine3d.lat, engine3d.lon, engine3d.dist, 12, 0, 380);
      }
    };
    $('toolSpin').onclick = () => engine3d.toggleSpin();

    // Clickable 6-ranking overview chips inside DNA Card
    // Ranking view, sort direction, viewport lock, geo filters, scale scope, rule, search, rows
    $('rankViewSwitch').onclick = (e) => {
      const btn = e.target.closest('[data-view]');
      if (!btn || state.rankView === btn.dataset.view) return;
      const leavingCountry = state.geoCountry !== 'all';
      if (leavingCountry) state.search = $('citySearch').value = '';
      setRankScope(btn.dataset.view, 'all');
      if (leavingCountry) {
        applyCityFilter(true);
        return;
      }
      if (playingMonths && state.rankView==='countries') {
        state.rankedCountries = comfort.rankCountries(state.scopedCities, state.sortDir==='asc');
      }
      filterRankNames();
    };
    $('btnSortDir').onclick = () => {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      syncSortButton();
      if (state.ranked.length > 0) {
        const asc = state.sortDir === 'asc';
        state.ranked.sort((a, b) => (asc ? (a.score - b.score) : (b.score - a.score)) || (b.city.pop_k - a.city.pop_k) || (a.city.id - b.city.id));
        let prev = -1, rnk = 1;
        for (let i = 0; i < state.ranked.length; i++) {
          const s = Math.round(state.ranked[i].score * 1e6);
          if (s !== prev) { rnk = i + 1; prev = s; }
          state.ranked[i].rank = rnk;
        }
        applyCityFilter(true);
      }
    };
    for(const event of ['wheel','pointerdown'])$('stage').addEventListener(event, e=>{
      if(e.target.tagName==='CANVAS' || e.target===$('stage')) releaseExtent();
    },{passive:true});
    for(const id of ['toolHome','toolZoomIn','toolZoomOut','toolTiltUp','toolSpin'])$(id).addEventListener('click',releaseExtent);
    $('btnViewportOnly').onclick = () => {
      state.sharedFrame=null;
      state.viewportOnly = !state.viewportOnly;
      $('btnViewportOnly').classList.toggle('on', state.viewportOnly);
      state.shownLimit = 60;
      populateGeoSelectors();
      applyCityFilter(true);
    };
    $('resetFilters').onclick = () => {
      const scopeChanged = state.scope !== 'all';
      const sortChanged = state.sortDir !== 'desc';
      state.sortDir = 'desc';
      syncSortButton();
      state.geoRegion=state.geoCountry=state.scope='all';
      state.search=$('citySearch').value='';
      state.viewportOnly=false;
      state.sharedFrame=null;
      state.shownLimit=60;
      $('btnViewportOnly').classList.remove('on');
      $('selScope').value='all';
      populateGeoSelectors();
      if ((scopeChanged || sortChanged) && !state.ranksPending) refreshRanks();
      else applyCityFilter(true);
    };
    $('selGeoRegion').onchange = () => {
      state.geoRegion = $('selGeoRegion').value;
      state.geoCountry = 'all';
      state.shownLimit = 60;
      populateGeoSelectors();
      applyCityFilter(true);
    };
    $('selGeoCountry').onchange = () => {
      const country = $('selGeoCountry').value;
      if (state.rankView === 'countries' && country !== 'all') state.search = $('citySearch').value = '';
      setRankScope(state.rankView, country);
      applyCityFilter(true);
    };
    $('cityRuleSwitch').onclick = (e) => {
      const btn = e.target.closest('[data-rule]');
      if (!btn) return;
      setCityRule(btn.dataset.rule);
    };
    $('selScope').onchange = () => {
      state.scope = $('selScope').value;
      state.shownLimit = 60;
      populateGeoSelectors();
      if (!state.ranksPending) refreshRanks();
    };
    $('citySearch').oninput = () => { state.search = $('citySearch').value; state.shownLimit = 60; filterRankNames(); };
    $('citySearch').onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
      if (state.rankView === 'countries') {
        if (state.filteredCountries.length) selectCountry(state.filteredCountries[0]);
        return;
      }
      if (state.filtered.length > 0 && state.filtered[0]?.city) {
        selectCityEntry(state.filtered[0], true);
      } else if (state.gazetteerMatches.length > 0 && state.gazetteerMatches[0]?.city) {
        selectGazetteerCity(state.gazetteerMatches[0].city, true);
      }
    };
    $('btnMore').onclick = () => { state.shownLimit += 60; renderRankingRows(false); };
    $('rankRows').onclick = (e) => {
      const cmpBtn = e.target.closest('[data-cmp-cid], [data-cmp-gaz-idx]');
      if (cmpBtn) {
        e.stopPropagation();
        if (cmpBtn.dataset.cmpCid != null) {
          cityCompare?.toggleCityById(Number(cmpBtn.dataset.cmpCid));
        } else if (cmpBtn.dataset.cmpGazIdx != null) {
          const match = state.gazetteerMatches[Number(cmpBtn.dataset.cmpGazIdx)];
          if (match?.city) cityCompare?.toggleGazetteerCity(match.city);
        }
        return;
      }
      const btn = e.target.closest('[data-iso3], [data-cid], [data-gaz-idx]');
      if (!btn) return;
      if (btn.dataset.iso3 != null) {
        selectCountry(state.rankedCountries.find((r) => r.iso3 === btn.dataset.iso3));
        return;
      }
      if (btn.dataset.cid != null) {
        const cid = Number(btn.dataset.cid);
        const entry = state.rankedById.get(cid);
        if (entry) selectCityEntry(entry, true);
        return;
      }
      if (btn.dataset.gazIdx != null) {
        const gIdx = Number(btn.dataset.gazIdx);
        const match = state.gazetteerMatches[gIdx];
        if (match?.city && Number.isFinite(match.city.lat) && Number.isFinite(match.city.lon)) {
          selectGazetteerCity(match.city, true);
        }
      }
    };
    $('zonePills').onclick = (e) => {
      const btn = e.target.closest('[data-zi]');
      if (!btn || !state.selectedCity) return;
      const zi = Number(btn.dataset.zi);
      selectCityZone(state.selectedCity, zi, true);
    };
    $('btnCloseZones').onclick = () => {
      state.selectedCity = null;
      $('zoneDrawer').hidden = true;
      overlay.setSelectedCity(null);
      renderRankingRows(false);
      overlay.draw();
    };

    // Click monthly rhythm bar to jump to month + hover exact month score
    const inspectHistAt = (e) => {
      const cv = $('dnaHist');
      const meta = cv._histMeta;
      if (!meta || !meta.info) return;
      const rect = cv.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const degC = meta.dispMinC + ((px - meta.padL) / Math.max(1, meta.plotW)) * (meta.dispMaxC - meta.dispMinC);
      const b = clamp(Math.floor((degC - meta.minC) / meta.widthC), 0, meta.nBins - 1);
      const bLo = meta.minC + b * meta.widthC;
      const bHi = bLo + meta.widthC;
      const isF = state.params.unit === 'F';
      const pct = (meta.info.pdf[b] || 0) * 100;
      const rangeLbl = isF
        ? `${Math.round(cToF(bLo))}–${Math.round(cToF(bHi))} °F`
        : `${bLo}–${bHi} °C`;
      cv.title = `${rangeLbl} · ${pct.toFixed(1)}%`;
      drawHistCanvas(meta.info, b);
    };
    $('dnaHist').onmousemove = inspectHistAt;
    $('dnaHist').onclick = inspectHistAt;
    $('dnaHist').onmouseleave = () => {
      const cv = $('dnaHist');
      cv.title = '';
      if (cv._histMeta?.info) drawHistCanvas(cv._histMeta.info, -1);
    };

    $('dnaMonthly').onclick = (e) => {
      if ($('dnaMonthly').dataset.failed && state.probe) {
        const q=state.probe;
        renderDnaCard(q.row,q.col,q.entry,q.zoneIdx,q.gazCity,q.clickLatLon,q.demElev);
        return;
      }
      stopSeasonPlayback();
      clearActivePresets();
      const rect = $('dnaMonthly').getBoundingClientRect();
      const m = clamp(Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * 12) + 1, 1, 12);
      if (state.params.start === m && state.params.end === m) {
        state.params.start = 1;
        state.params.end = 12;
      } else {
        state.params.start = m;
        state.params.end = m;
      }
      syncSlidersUI();
      recomputeAll();
    };
    $('dnaMonthly').onmousemove = (e) => {
      const cv = $('dnaMonthly');
      const rect = cv.getBoundingClientRect();
      const mi = clamp(Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * 12), 0, 11);
      const loaded = cv._monthlyLoaded && cv._monthlyLoaded[mi] === 1;
      const sc = cv._monthlyScores && loaded ? cv._monthlyScores[mi] : NaN;
      cv.title = Number.isFinite(sc) ? `${I18N.monthShort(mi + 1)}: ${sc.toFixed(1)}` : '';
    };
    $('dnaMonthly').onmouseleave = () => { $('dnaMonthly').title = ''; };

    $('dnaClose').onclick = () => {
      $('dnaCard').hidden = true;
      state.probe = null;
      overlay.setProbe(null);
      overlay.draw();
    };

    $('btnPinCompare').onclick = () => {
      cityCompare?.toggleCurrentProbe();
    };
    $('dnaCompareText').onclick = () => {
      if (state.compareList.length >= 1) cityCompare?.openModal();
    };

    $('btnMethod').onclick = () => $('methodDialog').showModal();
    $('btnCloseDialog').onclick = () => $('methodDialog').close();
    $('methodDialog')?.addEventListener('click', (e) => {
      if (e.target === $('methodDialog')) $('methodDialog').close();
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      const ae = document.activeElement;
      const tag = ae?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable;
      if (typing) return;

      if (e.key === '/') {
        e.preventDefault();
        if ($('rightDock')?.classList.contains('collapsed')) $('toggleRight')?.click();
        $('citySearch')?.focus();
        $('citySearch')?.select?.();
      } else if (e.key === 'Escape') {
        if (!$('dnaCard').hidden) {
          $('dnaClose').click();
        } else if (!$('zoneDrawer').hidden) {
          $('btnCloseZones').click();
        } else if (state.weeklyMode) {
          $('btnWeekClose').click();
        }
      } else if (e.key === ' ' && !e.target?.closest?.('button, a, summary, [role="button"]')) {
        e.preventDefault();
        $('btnPlayMonths')?.click();
      } else if (e.key === '1') {
        switchMode('thermal');
      } else if (e.key === '2') {
        switchMode('travel');
      } else if (e.key === '3') {
        switchMode('livable');
      } else if (e.key === 'c' || e.key === 'C') {
        cityCompare?.openModal();
      } else if (e.key === 'h' || e.key === 'H') {
        $('btnResetView')?.click();
      }
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  async function boot() {
    const uiReady = I18N.initLangAsync(null, { deferPlacePatch: true });
    uiReady.then(() => {
      I18N.applyDom();
      if ($('rightPanelTitle')) $('rightPanelTitle').textContent = I18N.t('right.title.' + state.params.mode);
      if ($('legendLabel')) $('legendLabel').textContent = I18N.t('legend.' + state.params.mode);
      if ($('modeHint')) $('modeHint').textContent = I18N.t('hint.' + state.params.mode);
      if ($('langSelect')) $('langSelect').value = I18N.getLang();
      document.dispatchEvent(new Event('earth:lang'));
      document.documentElement.classList.remove('i18n-pending');
    }, () => {
      document.documentElement.classList.remove('i18n-pending');
    });
    const manifest = await manifestReady;
    state.manifest = manifest;
    climate = new ClimateSource(manifest, loadGrid, comfort);
    const verTag = `?v=${manifest.data_version}`;
    I18N.setLocalesPlacesDir(manifest.files.locales_places_dir);
    I18N.setPlacesVersion(manifest.data_version);
    if (manifest.bins) {
      comfort.configureBins(manifest.bins.min_c, manifest.bins.width_c, manifest.bins.count);
    }
    // Start in parallel with the globe and resolve before the first city label.
    const placeNames = I18N.loadPlacePatch(I18N.getLang());
    const namesTag = verTag + '&names=4';

    // Request the scoring inputs together. Coastal corrections and names must
    // both be available before the first calculation and city labels.
    const projection = loadProjection();
    const dataReady = Promise.all([
      loadGrid(manifest.files.l1_annual + verTag,
        projection.then(kernel => ({buildIndex:true, keepBlocks:true, kernel}))),
      loadImage(manifest.files.land_mask + verTag),
      loadGrid(manifest.files.elev + verTag),
      loadGrid(manifest.files.pm25 + verTag),
      loadGrid(manifest.files.rain + verTag),
      shardCache.fetchGunzipJson(manifest.files.cities + namesTag),
      manifest.files.gazetteer ? shardCache.fetchGunzipJson(manifest.files.gazetteer + namesTag).catch(() => null) : null,
      manifest.files.admin_labels ? shardCache.fetchGunzipJson(manifest.files.admin_labels + verTag).catch(() => null) : null,
      manifest.files.land_polys && shardCache.fetchGunzipBuffer(manifest.files.land_polys + verTag)
        .then(r => engine3d.setLandData(r.buffer)),
      placeNames,
    ]);
    dataReady.catch(() => {}); // The await below handles errors, even if data fails before the UI loads.
    await uiReady;
    bindUI();
    engine3d.resize();
    engine3d.climateOpacity = Number($('rangeOpacity').value) / 100;
    engine3d.altStartM = state.params.altStartM;
    engine3d.showIsolines = $('btnIsolines')?.classList.contains('on') ?? false;
    engine3d.showHydro = $('btnHydro')?.classList.contains('on') ?? true;
    engine3d.showSnow = $('btnSnow')?.classList.contains('on') ?? true;
    engine3d.showAdmin0 = $('btnBorders0')?.classList.contains('on') ?? true;
    engine3d.showAdmin1 = $('btnBorders1')?.classList.contains('on') ?? true;
    overlay.setBorderVisibility(engine3d.showAdmin0, engine3d.showAdmin1);
    overlay.invalidateLayout();

    const syncHudInsets = () => {
      const stageEl = $('stage');
      if (!stageEl) return;
      const hb = $('hudBottom');
      const ht = $('hudTop');
      const sc = $('seasonClock');
      const hbH = hb ? Math.round(hb.getBoundingClientRect().height) : 44;
      const htH = (ht && sc && !sc.hidden) ? Math.round(ht.getBoundingClientRect().height) : 0;
      stageEl.style.setProperty('--hud-bottom-h', `${hbH}px`);
      stageEl.style.setProperty('--hud-top-h', `${htH}px`);
    };
    syncHudInsets();
    const roStage = new ResizeObserver(() => {
      engine3d.resize();
      overlay.invalidateLayout();
      syncHudInsets();
    });
    roStage.observe($('stage'));
    if ($('hudBottom')) roStage.observe($('hudBottom'));
    if ($('hudTop')) roStage.observe($('hudTop'));

    updateDataBadge();

    let terrainStore = null;
    if (manifest.files?.dem_packs && TerrainStore) {
      terrainStore = new TerrainStore(
        manifest.files.dem_packs,
        verTag,
        () => {
          engine3d.requestRender();
        },
        shardCache.gridBuffer
      );
      engine3d.setDemProvider(terrainStore);
      state.terrainStore = terrainStore;
    }

    const [l1Dec, maskImg, elevDec, pmDec, rainDec, citiesRes, gazRes, admRes] = await dataReady;

    engine3d.uploadImageTexture(engine3d.texLandMask, maskImg);

    const mc = document.createElement('canvas');
    mc.width = 1440; mc.height = 721;
    const mctx = mc.getContext('2d', { willReadFrequently: true }) || mc.getContext('2d');
    mctx.drawImage(maskImg, 0, 0, 1440, 721);
    const md = mctx.getImageData(0, 0, 1440, 721).data;
    const land025 = new Uint8Array(1440 * 721);
    for (let i = 0; i < 1440 * 721; i++) land025[i] = md[i * 4] > 4 ? 1 : 0;

    if (admRes?.data) {
      overlay.setAdminLabels(admRes.data);
      if (Array.isArray(admRes.data.countries) && typeof I18N.mergeCountries === 'function') {
        I18N.mergeCountries(admRes.data.countries);
      }
    }
    if (gazRes?.data) {
      overlay.setGazetteer(gazRes.data);
    }

    comfort.cells = l1Dec.cells;
    const {index} = comfort.cells;
    state.catalogCities=centres(citiesRes.data,GeoTaxonomy,gazRes?.data||{places:[]},land025,index);
    I18N.indexNames(state.catalogCities,citiesRes.data.han_search,citiesRes.data);
    comfort.annualCdf=l1Dec.blocks ?
      new TiledCdf(l1Dec,await projection,state.catalogCities) : l1Dec.data;
    Object.assign(state,cityIndex(state.catalogCities));

    for (let i = 0; i < 1440 * 721; i++) {
      if (!land025[i] && md[i * 4] > 0 && index[i]) {
        land025[i] = 1;
      }
    }
    engine3d.landTiles?.seedLandMask025?.(land025);
    comfort.setLandMaskFrom025(land025);
    comfort.setEnvironmentGrids(elevDec.data, pmDec.data, rainDec.data);
    overlay.elevLookup = elevDec.data;

    populateGeoSelectors();

    state.gridStats.ratio = +(l1Dec.rawBytes / l1Dec.compressedBytes).toFixed(1);
    state.gridStats.decodeMs = l1Dec.decodeMs;
    state.gridStats.cacheSource = l1Dec.source;

    // The first ranked overlay projects labels before the WebGL render loop.
    engine3d.updateCamera();
    const bookmark = readBookmark();
    if (bookmark?.week) {
      syncWeekButton();
      await applyWeeklyFrame(bookmark.week);
    } else {
      await recomputeAll();
    }
    engine3d.ready = true;
    document.body.dataset.ready = 'true';
    if (bookmark && !state.ranksPending) bookmark.restoreLocation();
    engine3d.requestRender();

    // The climate texture and land mask already support the first interactive
    // frame. Let each optional layer replace its fallback as soon as it arrives.
    const layers = [
      loadImage(manifest.files.blue_marble)
        .then(img => engine3d.uploadImageTexture(engine3d.texBlueMarble, img)),
      loadImage(manifest.files.base_dem + verTag)
        .then(img => engine3d.uploadImageTexture(engine3d.texBaseDem, img, engine3d.gl.NEAREST)),
    ];
    if (manifest.files.borders) {
      layers.push(shardCache.fetchGunzipBuffer(manifest.files.borders + verTag)
        .then(r => engine3d.setBorderData(r.buffer)));
    }
    if (terrainStore) {
      layers.push(terrainStore.loadL0().then(pack =>
        pack?.state !== 'error' && engine3d.demTiles.preseedBase()));
      if (manifest.files.dem_packs.v2_index) layers.push(terrainStore.loadV2Index().then(Boolean));
    }
    const results = await Promise.allSettled(layers);
    await engine3d.satTiles.baseReadyPromise;
    overlay.invalidateLayout();
    engine3d.requestRender();
    // A separate marker lets snapshot clients wait for the fully drawn base
    // without making the ranking depend on optional map downloads.
    await new Promise(requestAnimationFrame);
    document.body.dataset.visualReady = results.every(r => r.status === 'fulfilled' && r.value !== false)
      ? 'true' : 'fallback';

    shardCache.pruneOldVersions?.(manifest.data_version).catch(() => {});
  }

  window.__EARTH_V2__ = {
    state, engine3d, comfort, overlay, I18N, recomputeAll, selectCityEntry, selectCountry, rankTitle,
    switchMode, stopSeasonPlayback, startWeeklyPlayback, applyWeeklyFrame, pauseForDetails,
    applyLanguage, resetCurrentModeParams,
    get cityCompare() { return cityCompare; },
    get terrainStore() { return state.terrainStore || null; },
  };
  // Two links opened in the same tab may differ only in the fragment. Re-enter
  // through boot so unspecified settings cannot leak from the previous view.
  window.addEventListener('hashchange',({oldURL,newURL})=>{
    const shared=url=>new URLSearchParams(new URL(url).hash.slice(1)).get('v')==='1';
    if(shared(oldURL)||shared(newURL))location.reload();
  });
  installExplorer(window.__EARTH_V2__, I18N, BOOKMARKS, selectGazetteerCity);
  boot().catch((err) => {
    console.error(err);
    document.dispatchEvent(new CustomEvent('earth:error',{detail:err.message}));
    state.loadErrorMsg = err.message;
    updateDataBadge();
  });
}
