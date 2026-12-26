/**
 * Application Composition Root (ES Module entrypoint for index.html).
 * Wires L1 Data/Workers -> L2 Algo -> L4 Render -> L3 App UI.
 */
import { SCORE_GRADIENT } from './algo/scoring_spec.js';
import { shardCache } from './data/shard_cache.js';
import { TerrainStore } from './data/codecs/terrain_store.js';

import { GpuClimateCompute } from './algo/gpu_climate.js';
import {
  ComfortEngine,
  getBinConfig,
  scoreToRGB,
  scoreToCss,
  scoreToTextCss,
  selectedMonthIndices,
  weekToMonthBracket,
} from './algo/scoring_engine.js';

import { GlobeEngine3D } from './render/globe_engine.js';
import { GlobeOverlay } from './render/overlay_2d.js';

import { GeoTaxonomy } from './app/geo_taxonomy.js';
import { EarthI18N } from './app/i18n.js?v=20261226b';
import { CityCompareController } from './app/city_compare.js?v=20261226';
import { initEarthApp } from './app/app.js?v=20261226b';

try {
  document.querySelector('.hud-legend .ramp').style.backgroundImage = SCORE_GRADIENT;
  initEarthApp({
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
  });
} catch (error) {
  document.documentElement.classList.remove('i18n-pending');
  const el=document.getElementById('waiting');
  const zh=(new URL(location.href).searchParams.get('lang')||navigator.language).startsWith('zh');
  el.textContent=zh?'无法显示地球。请用支持 WebGL 2 的浏览器打开，并开启图形加速。点击重试。':'Globe unavailable. Enable graphics acceleration in a WebGL 2 browser. Tap to retry.';
  if(!/WebGL|Shader|program/i.test(error.message)) el.textContent=zh?'页面加载失败，点击重试。':'Page unavailable. Tap to retry.';
  el.onclick=()=>location.reload();
  console.error(error);
}

import {countEvent} from './metrics.js';
for (const id of ['downloadViewer','helpViewer']) {
  document.getElementById(id)?.addEventListener('click', () => countEvent('viewer'));
}
