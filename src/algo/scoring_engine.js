import {pointSeries} from '../data/rhythm.js';
/**
 * Client-side Thermal Comfort, Travel, Livability, and Top-30% CVaR City Ranking Engine.
 * Supports:
 *  - Mode 'thermal': 0.25-deg 48-bin UTCI on the selected global grid
 *  - Mode 'travel': Outing-window (2/3/4h consecutive x rain x daylight) & Whole-day comfort (cold-rain free/flex), F^altExp
 *  - Mode 'livable': Outing-window & Whole-day routine rain + Air PM2.5 (default 20%) + Elevation F^2 + Tough-3m/Hot-Night/Dry modifiers
 *  - Climate and outdoor scores share the same global GridFurl fields.
 */
import {
  ROWS,
  COLS,
  N_CELLS,
  COLOR_LUT,
  scoreToRGB,
  scoreToCss,
  scoreToTextCss,
  coldPenalty,
  heatPenalty,
  altitudeFactor,
  airScoreFromPM25,
} from './scoring_spec.js';

export let N_BINS = 48;
export let BIN_MIN_C = -90.0;
export let BIN_WIDTH_C = 3.0;
export let BIN_CENTERS = new Float32Array(N_BINS);
for (let b = 0; b < N_BINS; b++) {
  BIN_CENTERS[b] = BIN_MIN_C + (b + 0.5) * BIN_WIDTH_C;
}

export function getBinConfig() {
  return { N_BINS, BIN_MIN_C, BIN_WIDTH_C, BIN_CENTERS };
}

export {
  ROWS,
  COLS,
  N_CELLS,
  scoreToRGB,
  scoreToCss,
  scoreToTextCss,
  coldPenalty,
  heatPenalty,
  altitudeFactor,
  airScoreFromPM25,
};

// 32-node temperature band lattice constants (matching global_outdoor_precompute.c)
export const LAT_LO = [6, 9, 11, 13, 15, 18, 22];
export const LAT_HI = [18, 22, 26, 28, 30];
const LAT_START_HI = [0, 0, 0, 0, 0, 1, 2];
const LAT_OFFSET = [0, 5, 10, 15, 20, 25, 29];
const N_LAT_PAIRS = 32;
const REF13_26_PID = 15 + 2; // lo=13 (a=3, off=15), hi=26 (b=2 - 0 = 2) -> pid=17

  // Decoded window frequencies can be slightly outside the probability range.
  function windowPercent(values, offset, duration) {
    const frequency = duration === 0
      ? (values[offset] + values[offset + 1] + values[offset + 2]) / 3
      : values[offset + duration - 2];
    return Math.max(0, Math.min(1, frequency)) * 100;
  }

  function adjustedWindow(percent, custom, reference) {
    const value = reference > 2 ? percent * (custom / reference) : percent + (custom - reference);
    return Math.max(0, Math.min(100, value));
  }

  const RAW_COMFORT = {stride:16, dry:6, hot:7, blocked:8, thermal:11};
  const PACKED_COMFORT = {stride:8, dry:4, hot:5, blocked:6, thermal:7};
  const WIN_PREFIX_BASE = {
    activity_dry: 0,
    activity_shower: 3,
    activity_light: 6,
    activity_off: 9,
    daylight_dry: 12,
    daylight_shower: 15,
    daylight_light: 18,
    daylight_off: 21,
  };

  // Selected 2/3/4-hour window, rain-free reference and detail indicators.
  export function windowChannels(p) {
    if (p.mode==='thermal') return null;
    if (p.method!=='windows') return [3,15];
    const start=WIN_PREFIX_BASE[p.clock+'_'+p.rainRule] ?? 3;
    const off=WIN_PREFIX_BASE[p.clock+'_off'] ?? 9;
    return [start,start+1,start+2,off,off+1,off+2,3,15];
  }

  // Scoring primitives & colormaps imported from ./scoring_spec.js

  const MONTH_MID_DOY = [15.5, 45.0, 74.5, 105.0, 135.5, 166.0, 196.5, 227.5, 258.0, 288.5, 319.0, 349.5];
  const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  function selectedMonthIndices(startM, endM) {
    const span = (endM - startM + 12) % 12;
    const list = [];
    for (let m = 0; m < 12; m++) {
      if (((m + 1) - startM + 12) % 12 <= span) list.push(m);
    }
    return list;
  }

  function dayOfYearToMD(doyIdx) {
    let rem = Math.min(364, Math.max(0, doyIdx));
    let month = 1;
    for (let mi = 0; mi < 12; mi++) {
      if (rem < MONTH_DAYS[mi]) {
        month = mi + 1;
        break;
      }
      rem -= MONTH_DAYS[mi];
    }
    return [month, rem + 1];
  }

  function weekToMonthBracket(week) {
    const w = Math.min(52, Math.max(1, Math.round(week || 1)));
    const doy = (w - 0.5) * (365.0 / 52.0);
    const [calMonth, calDay] = dayOfYearToMD(Math.floor(doy));
    const d0 = Math.floor(((w - 1) * 365.0) / 52.0);
    const d1 = w === 52 ? 364 : Math.max(d0, Math.floor((w * 365.0) / 52.0) - 1);
    const [startMonth, startDay] = dayOfYearToMD(d0);
    const [endMonth, endDay] = dayOfYearToMD(d1);

    let m0 = 11, m1 = 0, u = 0;
    if (doy < MONTH_MID_DOY[0]) {
      m0 = 11;
      m1 = 0;
      u = (doy + 365.0 - MONTH_MID_DOY[11]) / (MONTH_MID_DOY[0] + 365.0 - MONTH_MID_DOY[11]);
    } else if (doy >= MONTH_MID_DOY[11]) {
      m0 = 11;
      m1 = 0;
      u = (doy - MONTH_MID_DOY[11]) / (MONTH_MID_DOY[0] + 365.0 - MONTH_MID_DOY[11]);
    } else {
      for (let mi = 0; mi < 11; mi++) {
        if (doy >= MONTH_MID_DOY[mi] && doy < MONTH_MID_DOY[mi + 1]) {
          m0 = mi;
          m1 = mi + 1;
          u = (doy - MONTH_MID_DOY[mi]) / (MONTH_MID_DOY[mi + 1] - MONTH_MID_DOY[mi]);
          break;
        }
      }
    }
    return {
      week: w,
      doy,
      calMonth,
      calDay,
      startMonth,
      startDay,
      endMonth,
      endDay,
      m0,
      m1,
      mPrev: (m0 + 11) % 12,
      mNext: (m1 + 1) % 12,
      u: Math.max(0, Math.min(1, u)),
    };
  }

  function findBracket(arr, val) {
    if (val <= arr[0]) return [0, 0, 0];
    const last = arr.length - 1;
    if (val >= arr[last]) return [last, last, 0];
    for (let i = 0; i < last; i++) {
      if (val <= arr[i + 1]) {
        return [i, i + 1, (val - arr[i]) / (arr[i + 1] - arr[i])];
      }
    }
    return [last, last, 0];
  }

  function latticePid(a, b) {
    const h0 = LAT_START_HI[a];
    const bc = Math.max(h0, Math.min(4, b));
    return LAT_OFFSET[a] + (bc - h0);
  }

  function normalizeParams(raw) {
    const mode = raw.mode || 'thermal';
    return {
      mode,
      outdoor: mode !== 'thermal',
      method: raw.method || 'comfort', // 'comfort' | 'windows'
      loC: raw.loC ?? (mode === 'thermal' ? 9 : 13),
      hiC: raw.hiC ?? 26,
      start: raw.start ?? 1,
      end: raw.end ?? 12,
      years: raw.years || '2006-2025',
      slope: raw.slope || (mode === 'thermal' ? 'standard' : 'steep'),
      cw: raw.cw ?? 1.0,
      hw: raw.hw ?? 1.0,
      duration: raw.duration ?? 0, // 0=mean(2,3,4), 2, 3, 4
      rainRule: raw.rainRule || 'shower', // 'shower' | 'dry' | 'light' | 'off'
      clock: raw.clock || 'activity', // 'activity' | 'daylight'
      timing: mode === 'livable' ? 'routine' : (raw.timing || 'free'), // 'free' | 'flex' | 'routine'
      rainWeight: raw.rainWeight ?? 1.0,
      airWeight: raw.airWeight ?? (mode === 'livable' ? 0.20 : 0.0),
      altExp: raw.altExp ?? (mode === 'livable' ? 2 : mode === 'travel' ? 1 : 0),
      altStartM: raw.altStartM ?? 2000,
      toughWeight: raw.toughWeight ?? 0.0,
      hotNightWeight: raw.hotNightWeight ?? 0.0,
      dryWeight: raw.dryWeight ?? 0.0,
    };
  }

  export class ComfortEngine {
    constructor(deps = {}) {
      this.landMask025 = new Uint8Array(N_CELLS);
      // Climate fields use a single packed cell index. Map pixels, terrain,
      // environment grids and scalar map scores retain geographic indices.
      this.cells = null;
      this.annualCdf = null;
      this.activeCdf = null;
      this.monthlyCdfs = new Array(12).fill(null);

      // Env grids
      this.elevGrid = null;
      this.pm25Grid = null;
      this.rainGrid = null;

      // Option 2 global 0.25-deg outdoor grids
      this.outWinMonthly = new Array(12).fill(null);
      this.outComfMonthly = new Array(12).fill(null);
      this.outBandLattice = null;   // Float32Array(N_CELLS * 64)
      this.activeWin = null;
      this.activeComf = null;

      // Computed global textures & grid outputs
      this.gridScores = new Float32Array(N_CELLS);
      this.texRGBA = new Uint8Array(1440 * 720 * 4);
      this._landIndices = new Int32Array(0);

      // Cached precomputed coastal apron pairs & 12-month weekly interpolation cache
      this._apronP1 = new Int32Array(0);
      this._apronP2 = new Int32Array(0);
      this._weeklyCacheKey = '';
      this._weeklyMonthScores = new Array(12).fill(null);
      this._weeklyMonthMeta = new Array(12).fill('');
      this._paramVecCache = null;
      this.toughMin = null;
      this.quarterRain = [];

      // Monotonic buffer content/version keys for GPU texture cache invalidation
      this.activeCdfVersion = 0;
      this.activeWinVersion = 0;
      this.activeComfVersion = 0;
      this.landMaskVersion = 0;
      this.latVersion = 0;
    }

    configureBins(minC, widthC, count) {
      BIN_MIN_C = minC;
      BIN_WIDTH_C = widthC;
      N_BINS = count;
      BIN_CENTERS = new Float32Array(N_BINS);
      for (let b = 0; b < N_BINS; b++) {
        BIN_CENTERS[b] = BIN_MIN_C + (b + 0.5) * BIN_WIDTH_C;
      }
      this._paramVecCache = null;
    }

    _getParamVectors(p) {
      const key = `${p.loC}|${p.hiC}|${p.slope}|${p.cw}|${p.hw}|${p.start}|${p.end}|${N_BINS}`;
      if (this._paramVecCache && this._paramVecCache.key === key) {
        return this._paramVecCache;
      }
      const penVec = new Float32Array(N_BINS);
      const comfVec = new Float32Array(N_BINS);
      for (let b = 0; b < N_BINS; b++) {
        const u = BIN_CENTERS[b];
        penVec[b] = p.cw * coldPenalty(u, p.loC, p.slope) + p.hw * heatPenalty(u, p.hiC);
        const bLo = BIN_MIN_C + b * BIN_WIDTH_C;
        const bHi = bLo + BIN_WIDTH_C;
        comfVec[b] = Math.max(0, Math.min(bHi, p.hiC) - Math.max(bLo, p.loC)) / BIN_WIDTH_C;
      }
      const selLen = selectedMonthIndices(p.start, p.end).length;
      const isDefaultBand = Math.abs(p.loC - 13) < 0.05 && Math.abs(p.hiC - 26) < 0.05;
      const isDefaultTherm = isDefaultBand && p.slope === 'steep' && Math.abs(p.cw - 1.0) < 0.02 && Math.abs(p.hw - 1.0) < 0.02;
      this._paramVecCache = { key, penVec, comfVec, selLen, isDefaultBand, isDefaultTherm };
      return this._paramVecCache;
    }

    _evalCellThermFromCdf(i, cdf, penVec, comfVec) {
      const off = i * N_BINS;
      let prev = 0, penSum = 0, cSum = 0;
      for (let b = 0; b < N_BINS; b++) {
        const cur = cdf[off + b];
        if (cur > prev) {
          const w = cur - prev;
          prev = cur;
          const pv = penVec[b];
          if (pv > 0) penSum += w * pv;
          const cv = comfVec[b];
          if (cv > 0) cSum += w * cv;
        }
      }
      return {
        valid: prev > 0.5,
        thermH: prev > 0.5 ? Math.max(0, 100.0 * (1.0 - (penSum / prev) / 3.0)) : 0.0,
        comfPct: prev > 0.5 ? Math.min(100, Math.max(0, 100.0 * (cSum / prev))) : 0.0,
      };
    }

    quarterPlan(raw) {
      const p = normalizeParams(raw);
      const vectors = this._getParamVectors(p);
      const windows = p.method === 'windows';
      const key = windows
        ? [p.method, p.loC, p.hiC, p.clock, p.rainRule, p.duration]
        : [p.method, p.loC, p.hiC, p.slope, p.cw, p.hw, p.timing, p.rainWeight];
      const base = WIN_PREFIX_BASE[p.clock+'_'+p.rainRule] ?? 3;
      // Keep only the three durations, or routine rain and the default thermal score.
      const channels = windows ? [base,base+1,base+2] : [2,11];
      return {key:key.join('|'), windows, channels, needsCdf:!windows && !vectors.isDefaultTherm, vectors};
    }

    quarterMonth(plan, raw, month, input, thermal) {
      const p = normalizeParams(raw);
      const {isDefaultBand} = plan.vectors;
      const result = new Float32Array(this._landIndices.length);
      // Livability always uses the routine rain channel, independent of band.
      let rain = this.quarterRain[month];
      if (!plan.windows && !rain) {
        rain = this.quarterRain[month] = new Float32Array(result.length);
        for (let j=0; j<rain.length; j++) rain[j]=input[this._landIndices[j]*2];
      }
      for (let j=0; j<result.length; j++) {
        const i = this._landIndices[j];
        if (plan.windows) {
          const value = windowPercent(input, i*3, p.duration);
          const lat = isDefaultBand ? null : this.evalLatticePct(i, p.loC, p.hiC, p.rainRule);
          result[j] = lat ? adjustedWindow(value,lat.custom,lat.ref) : value;
        } else {
          const value = thermal ? thermal[i] : input[i*2+1]*100;
          result[j] = Math.max(0, Math.min(100, value - rain[j]*100*p.rainWeight));
        }
      }
      return result;
    }

    minimumQuarter(months) {
      const values = new Float64Array(this.cells.count);
      for (let j=0; j<this._landIndices.length; j++) {
        let low = Infinity;
        for (let m=0; m<12; m++) {
          const sum = months[m][j] + months[(m+1)%12][j] + months[(m+2)%12][j];
          if (sum < low) low = sum;
        }
        values[this.cells.index[this._landIndices[j]]] = low / 3;
      }
      values[0] = 0;
      return values;
    }

    setLandMaskFrom025(boolOrByteArr) {
      const landList = [], missing = [];
      const rgba = this.texRGBA;
      for (let i = 0; i < N_CELLS; i++) {
        const isL = boolOrByteArr[i] ? 1 : 0;
        this.landMask025[i] = isL;
        if (isL) {
          if (this.cells.index[i]) landList.push(i);
          else missing.push(i);
        } else {
          this.gridScores[i] = 0;
          if (i < 720 * COLS) {
            const pIdx = i * 4;
            rgba[pIdx] = 20; rgba[pIdx + 1] = 40; rgba[pIdx + 2] = 65; rgba[pIdx + 3] = 0;
          }
        }
      }
      // One common coverage map means the same coastal repairs apply to
      // all months. Keep valid cells first, so the hot loop needs no filter.
      this._landIndices = new Int32Array(landList.length+missing.length);
      this._landIndices.set(landList);
      this._landIndices.set(missing,landList.length);
      this.validLand = this._landIndices.subarray(0,landList.length);
      this.fixPairs = new Int32Array(missing.length*2);
      for (let j=0; j<missing.length; j++) {
        const i=missing[j];
        const fb=this.nearestValidDataCell((i/COLS)|0,i%COLS,6);
        this.fixPairs[j*2]=i;
        this.fixPairs[j*2+1]=fb.valid ? fb.idx : -1;
      }
      this.quarterRain = [];
      this._buildApronPairs();
      this.landMaskVersion++;
    }

    _buildApronPairs() {
      const land = this.landMask025;
      const filled = new Uint8Array(720 * COLS);
      for (let i = 0; i < 720 * COLS; i++) {
        if (land[i]) filled[i] = 1;
      }
      const dirs8 = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];
      const passes = [];
      for (let pass = 0; pass < 2; pass++) {
        const pairs = [];
        const mark = [];
        for (let y = 0; y < 720; y++) {
          const rowOff = y * COLS;
          for (let x = 0; x < COLS; x++) {
            const i = rowOff + x;
            if (filled[i]) continue;
            for (let d = 0; d < 8; d++) {
              const ny = y + dirs8[d][0];
              if (ny < 0 || ny >= 720) continue;
              const nx = (x + dirs8[d][1] + COLS) % COLS;
              const ni = ny * COLS + nx;
              if (filled[ni]) {
                pairs.push(i, ni);
                mark.push(i);
                break;
              }
            }
          }
        }
        for (let k = 0; k < mark.length; k++) filled[mark[k]] = 1;
        passes.push(new Int32Array(pairs));
      }
      this._apronP1 = passes[0];
      this._apronP2 = passes[1];
    }

    _applyCoastalApron(rgba) {
      for (let pass = 0; pass < 2; pass++) {
        const pairs = pass === 0 ? this._apronP1 : this._apronP2;
        for (let k = 0; k < pairs.length; k += 2) {
          const dst = pairs[k] * 4;
          const src = pairs[k + 1] * 4;
          if (rgba[src + 3] > 0) {
            rgba[dst] = rgba[src];
            rgba[dst + 1] = rgba[src + 1];
            rgba[dst + 2] = rgba[src + 2];
            rgba[dst + 3] = rgba[src + 3];
          }
        }
      }
    }

    invalidateWeeklyCache(mIdx = -1) {
      if (mIdx >= 0 && mIdx < 12) {
        this._weeklyMonthScores[mIdx] = null;
        this._weeklyMonthMeta[mIdx] = '';
      } else {
        this._weeklyMonthScores.fill(null);
        this._weeklyMonthMeta.fill('');
      }
    }

    activate({fields, months, minimum, windowKey}) {
      this.windowKey=windowKey;
      const weekly = Array.isArray(fields);
      this.toughMin = minimum;
      for (let m=0; m<12; m++) {
        const index = months.indexOf(m);
        const record = weekly ? fields[index] : months.length===1 && index===0 ? fields : null;
        const cdf = record?.cdf ?? null;
        const win = record?.win ?? null;
        const comf = record?.comf ?? null;
        if (this.monthlyCdfs[m]!==cdf || this.outWinMonthly[m]!==win || this.outComfMonthly[m]!==comf) {
          this.invalidateWeeklyCache(m);
          this.monthlyCdfs[m]=cdf;
          this.outWinMonthly[m]=win;
          this.outComfMonthly[m]=comf;
        }
      }
      const active = weekly ? fields[1] : fields;
      for (const [field, prop] of [['cdf','activeCdf'],['win','activeWin'],['comf','activeComf']]) {
        if (this[prop] !== (active[field] ?? null)) {
          this[prop] = active[field] ?? null;
          this[prop+'Version']++;
        }
      }
    }

    setEnvironmentGrids(elev, pm25, rain) {
      this.elevGrid = elev;
      this.pm25Grid = pm25;
      this.rainGrid = rain;
      this.invalidateWeeklyCache(-1);
    }

    setOutdoorBandLattice({data, rows, cols}) {
      this.outBandLattice = data;
      this.latRows = rows;
      this.latCols = cols;
      this.latVersion++;
      this.invalidateWeeklyCache();
    }

    /**
     * Evaluate custom (loC, hiC) 2/3/4h outing opportunity adjustment ratio against (13, 26)
     * from the exact 32-node Option 2 lattice shard.
     */
    evalLatticePct(cellIdx, loC, hiC, rainRule) {
      if (!this.outBandLattice) return null;
      const y = (cellIdx / COLS) | 0;
      const x = cellIdx % COLS;
      const ly = this.latRows === ROWS ? y : Math.min(this.latRows - 1, y >> 1);
      const lx = this.latCols === COLS ? x : Math.min(this.latCols - 1, x >> 1);
      const baseOff = (ly * this.latCols + lx) * 64 + (rainRule === 'off' ? 32 : 0);
      const [a0, a1, ta] = findBracket(LAT_LO, loC);
      const [b0, b1, tb] = findBracket(LAT_HI, hiC);
      const v00 = this.outBandLattice[baseOff + latticePid(a0, b0)];
      const v01 = this.outBandLattice[baseOff + latticePid(a0, b1)];
      const v10 = this.outBandLattice[baseOff + latticePid(a1, b0)];
      const v11 = this.outBandLattice[baseOff + latticePid(a1, b1)];
      const custom01 = (1 - ta) * ((1 - tb) * v00 + tb * v01) + ta * ((1 - tb) * v10 + tb * v11);
      const ref01 = this.outBandLattice[baseOff + REF13_26_PID];
      return { custom: custom01 * 100.0, ref: ref01 * 100.0 };
    }

    /**
     * Single-cell scoring helper returning full decomposition (thermal, rain, air, alt, score, diagnostics).
     */
    scoreCellFull(i, p, winArr = this.activeWin, comfArr = this.activeComf, cdf = this.activeCdf, elevOverrideM = null, pointIndex = null) {
      // Point charts are local 16×16 blocks with all original channels.
      const local = pointIndex != null;
      const cellOffset = local ? pointIndex : this.cells.index[i];
      const channels = local ? RAW_COMFORT : PACKED_COMFORT;
      const cOff = cellOffset * channels.stride;
      const brief = !local && p.method !== 'windows';
      const wOff = cellOffset * (local ? 24 : brief ? 2 : 8);
      const vecs = this._getParamVectors(p);
      let thermH = 0, comfPct = 0;
      if (cdf) {
        const res = cdf.profile
          ? this._evalCellThermFromCdf(0,cdf.profile(i),vecs.penVec,vecs.comfVec)
          : this._evalCellThermFromCdf(cellOffset,cdf,vecs.penVec,vecs.comfVec);
        thermH = res.thermH;
        comfPct = res.comfPct;
      }

      const elevM = Number.isFinite(elevOverrideM) ? elevOverrideM : (this.elevGrid ? this.elevGrid[i] : 0);
      const fAlt = p.altExp > 0 ? altitudeFactor(elevM, p.altStartM) : 1.0;
      const altMult = !Number.isFinite(fAlt) ? 0.0 : (p.altExp === 0 ? 1.0 : Math.pow(fAlt, p.altExp));

      const pmVal = this.pm25Grid ? this.pm25Grid[i] : NaN;
      const aScore = airScoreFromPM25(pmVal);
      const hasAir = p.airWeight > 0 && Number.isFinite(aScore);

      if (p.mode === 'thermal') {
        return {
          score: thermH,
          comfPct,
          baseThermalH: thermH,
          outdoorO: thermH,
          airScore: aScore,
          altFactor: Number.isFinite(fAlt) ? fAlt : 0,
          lossThermal: Math.max(0, 100 - thermH),
          lossRain: 0,
          lossAir: 0,
          lossAlt: 0,
          hotNights: comfArr ? Math.max(0, comfArr[cOff + channels.hot] * 365.25) : 0,
          rhBelow30: comfArr ? Math.max(0, comfArr[cOff + channels.dry]) : 0,
          days2: winArr ? Math.max(0, winArr[wOff + (brief ? 0 : 3)] * 365.25) : 0,
          trip2plus: comfArr ? Math.max(0, comfArr[cOff + 3] * 100) : 0,
          rainBlocked: comfArr ? Math.max(0, comfArr[cOff + channels.blocked] * 365.25) : 0,
        };
      }

      const isDefaultBand = vecs.isDefaultBand;
      const isDefaultTherm = vecs.isDefaultTherm;

      let baseTherm = thermH;
      let outO = 0;
      let days2 = 0;

      if (winArr && comfArr) {
        const hour = p.clock === 'daylight' ? 1 : 0;
        days2 = winArr[wOff + (local ? 3+12*hour : brief ? hour : 6+hour)] * 365.25;
        if (p.method === 'windows') {
          const baseCh = local ? WIN_PREFIX_BASE[p.clock+'_'+p.rainRule] ?? 3 : 0;
          const thermCh = local ? WIN_PREFIX_BASE[p.clock+'_off'] ?? 9 : 3;
          let t13 = windowPercent(winArr, wOff + thermCh, p.duration);
          let o13 = windowPercent(winArr, wOff + baseCh, p.duration);
          days2 = windowPercent(winArr, wOff + baseCh, 2) * 3.6525;
          if (!isDefaultBand && this.outBandLattice) {
            const latObj = this.evalLatticePct(i, p.loC, p.hiC, p.rainRule);
            if (latObj) {
              o13 = adjustedWindow(o13, latObj.custom, latObj.ref);
              const latT = this.evalLatticePct(i, p.loC, p.hiC, 'off');
              t13 = adjustedWindow(t13, latT.custom, latT.ref);
            }
          }
          baseTherm = t13;
          outO = o13;
        } else {
          // Whole-day comfort method
          const useExactLi = isDefaultTherm && (vecs.selLen === 1 || vecs.selLen === 12);
          baseTherm = useExactLi ? comfArr[cOff + channels.thermal] * 100 : thermH;
          const rIdx = p.timing === 'flex' ? 1 : p.timing === 'routine' ? 2 : 0;
          const rainPenaltyPts = comfArr[cOff + rIdx] * 100 * p.rainWeight;
          outO = Math.max(0, Math.min(100, baseTherm - rainPenaltyPts));
        }
        if (p.mode === 'livable' && p.toughWeight > 0 && winArr === this.activeWin && comfArr === this.activeComf) {
          const min3 = this.toughMin?.[this.cells.index[i]];
          if (Number.isFinite(min3)) {
            outO = (1 - p.toughWeight) * outO + p.toughWeight * min3;
          }
        }
      } else {
        // Fallback before Option 2 shards are loaded
        baseTherm = p.method === 'windows' ? comfPct : thermH;
        const durF = p.duration === 2 ? 0.96 : p.duration === 3 ? 0.90 : p.duration === 4 ? 0.84 : 0.90;
        const rFrac = this.rainGrid ? this.rainGrid[i] : 0;
        outO = p.rainRule === 'off' ? baseTherm * durF : Math.max(0, Math.min(100, baseTherm * durF * (1 - rFrac * (p.rainRule === 'dry' ? 1.35 : 1.0) * p.rainWeight)));
      }

      const mixedEnv = hasAir ? ((1 - p.airWeight) * outO + p.airWeight * aScore) : outO;
      let sc = mixedEnv * altMult;

      const hotNights = comfArr ? Math.max(0, comfArr[cOff + channels.hot] * 365.25) : 0;
      const rhBelow30 = comfArr ? Math.max(0, comfArr[cOff + channels.dry]) : 0;
      if (p.hotNightWeight > 0 && hotNights > 0) {
        sc = Math.max(0, sc - p.hotNightWeight * Math.min(35, hotNights * 0.25));
      }
      if (p.dryWeight > 0 && rhBelow30 > 0.20) {
        sc = Math.max(0, sc - p.dryWeight * Math.min(25, (rhBelow30 - 0.20) * 40));
      }

      const lossThermal = Math.max(0, 100 - baseTherm);
      const lossRain = Math.max(0, baseTherm - outO);
      const airDelta = hasAir ? p.airWeight * (aScore - outO) : 0;
      const lossAir = hasAir ? Math.max(0, p.airWeight * (outO - aScore)) : 0;
      const lossAlt = Math.max(0, mixedEnv - sc);

      return {
        score: sc,
        comfPct,
        baseThermalH: baseTherm,
        outdoorO: outO,
        airScore: aScore,
        airDelta,
        altFactor: Number.isFinite(fAlt) ? fAlt : 0,
        lossThermal,
        lossRain,
        lossAir,
        lossAlt,
        hotNights,
        rhBelow30,
        days2: Math.max(0, days2),
        trip2plus: comfArr ? Math.max(0, comfArr[cOff + 3] * 100) : 0,
        rainBlocked: comfArr ? Math.max(0, comfArr[cOff + channels.blocked] * 365.25) : 0,
      };
    }

    /**
     * Build GPU uniform payload matching exact CPU scoring parameters.
     */
    getGpuComputePayload(rawParams, opts = null) {
      const p = normalizeParams(rawParams);
      const skipAlt = Boolean(opts && opts.skipAltitude);
      const penVec = new Float32Array(N_BINS);
      const comfVec = new Float32Array(N_BINS);
      for (let b = 0; b < N_BINS; b++) {
        const u = BIN_CENTERS[b];
        penVec[b] = p.cw * coldPenalty(u, p.loC, p.slope) + p.hw * heatPenalty(u, p.hiC);
        const bLo = BIN_MIN_C + b * BIN_WIDTH_C;
        const bHi = bLo + BIN_WIDTH_C;
        comfVec[b] = Math.max(0, Math.min(bHi, p.hiC) - Math.max(bLo, p.loC)) / BIN_WIDTH_C;
      }
      const winArr = this.activeWin;
      const comfArr = this.activeComf;
      const hasOpt2 = !!(winArr && comfArr);
      const isDefaultBand = Math.abs(p.loC - 13) < 0.05 && Math.abs(p.hiC - 26) < 0.05;
      const isDefaultTherm = isDefaultBand && p.slope === 'steep' && Math.abs(p.cw - 1.0) < 0.02 && Math.abs(p.hw - 1.0) < 0.02;
      const selLen = selectedMonthIndices(p.start, p.end).length;
      const isExactLiPeriod = selLen === 1 || selLen === 12;
      const [a0, a1, ta] = findBracket(LAT_LO, p.loC);
      const [b0, b1, tb] = findBracket(LAT_HI, p.hiC);
      return {
        penVec,
        comfVec,
        outdoor: p.outdoor,
        methodWin: p.method === 'windows',
        duration: p.duration,
        baseCh: 0,
        rIdx: p.timing === 'flex' ? 1 : p.timing === 'routine' ? 2 : 0,
        hasOpt2,
        useExactLi: isDefaultTherm && isExactLiPeriod,
        useLattice: !isDefaultBand && p.outdoor && p.method === 'windows' && !!this.outBandLattice,
        p00: latticePid(a0, b0),
        p01: latticePid(a0, b1),
        p10: latticePid(a1, b0),
        p11: latticePid(a1, b1),
        ta,
        tb,
        latBaseShift: p.rainRule === 'off' ? 32 : 0,
        durF: p.duration === 2 ? 0.96 : p.duration === 3 ? 0.90 : p.duration === 4 ? 0.84 : 0.90,
        rainFactor: p.rainRule === 'dry' ? 1.35 : 1.0,
        rainOff: p.rainRule === 'off',
        rainWeight: p.rainWeight,
        airWeight: p.airWeight,
        altExp: skipAlt ? 0 : p.altExp,
        altStartM: p.altStartM,
        hotNightWeight: p.hotNightWeight,
        dryWeight: p.dryWeight,
      };
    }

    /**
     * Recompute all active land grid cells (~295k instead of 1.038M ocean+land) and update RGBA8 climate texture.
     * Supports { outScores, outComf, skipTexture } to compute score grids cleanly.
     */
    computeGlobalGrid(rawParams, opts = null) {
      const t0 = performance.now();
      const p = normalizeParams(rawParams);
      const cdf = this.activeCdf;
      if (!cdf && !this.activeWin) return { ms: 0 };

      const penVec = new Float32Array(N_BINS);
      let firstZeroPen = N_BINS;
      let lastZeroPen = -1;
      for (let b = 0; b < N_BINS; b++) {
        const u = BIN_CENTERS[b];
        const pv = p.cw * coldPenalty(u, p.loC, p.slope) + p.hw * heatPenalty(u, p.hiC);
        penVec[b] = pv;
        if (pv === 0) {
          if (firstZeroPen === N_BINS) firstZeroPen = b;
          lastZeroPen = b;
        }
      }

      const skipTexture = Boolean(opts && opts.skipTexture);
      const skipAltInTex = Boolean(opts && opts.skipAltitudeInTexture);
      const wantComf = Boolean(opts && opts.outComf) || (p.outdoor && !this.activeWin && p.method === 'windows');
      let comfVec = null;
      if (wantComf) {
        comfVec = new Float32Array(N_BINS);
        for (let b = 0; b < N_BINS; b++) {
          const bLo = BIN_MIN_C + b * BIN_WIDTH_C;
          const bHi = bLo + BIN_WIDTH_C;
          comfVec[b] = Math.max(0, Math.min(bHi, p.hiC) - Math.max(bLo, p.loC)) / BIN_WIDTH_C;
        }
      }

      const scores = (opts && opts.outScores) ? opts.outScores : this.gridScores;
      if (opts && opts.outScores) scores.fill(0);
      const comfs = (opts && opts.outComf) ? opts.outComf : null;
      if (comfs) comfs.fill(0);
      const rgba = this.texRGBA;
      const elev = this.elevGrid;
      const pm25 = this.pm25Grid;
      const rain = this.rainGrid;

      const winArr = this.activeWin;
      const comfArr = this.activeComf;
      const hasOpt2 = !!(winArr && comfArr);
      const isDefaultBand = Math.abs(p.loC - 13) < 0.05 && Math.abs(p.hiC - 26) < 0.05;
      const isDefaultTherm = isDefaultBand && p.slope === 'steep' && Math.abs(p.cw - 1.0) < 0.02 && Math.abs(p.hw - 1.0) < 0.02;
      const selLen = selectedMonthIndices(p.start, p.end).length;
      const isExactLiPeriod = selLen === 1 || selLen === 12;

      const rIdx = p.timing === 'flex' ? 1 : p.timing === 'routine' ? 2 : 0;
      const durF = p.duration === 2 ? 0.96 : p.duration === 3 ? 0.90 : p.duration === 4 ? 0.84 : 0.90;

      const [a0, a1, ta] = findBracket(LAT_LO, p.loC);
      const [b0, b1, tb] = findBracket(LAT_HI, p.hiC);
      const p00 = latticePid(a0, b0), p01 = latticePid(a0, b1), p10 = latticePid(a1, b0), p11 = latticePid(a1, b1);
      const latBaseShift = p.rainRule === 'off' ? 32 : 0;
      const useLattice = !isDefaultBand && p.outdoor && p.method === 'windows' && !!this.outBandLattice;

      const vecs = this._getParamVectors(p);
      const useTough = p.mode === 'livable' && p.toughWeight > 0 && hasOpt2 && this.toughMin;

      const {validLand:validIdx, fixPairs} = this;

      if (!p.outdoor && cdf && !cdf.profile && !comfs) {
        // Fast thermal path over valid land cells only (split into cold / zero-pen / heat loops when contiguous)
        const canSplit = p.cw > 0 && p.hw > 0 && firstZeroPen <= lastZeroPen && lastZeroPen < N_BINS;
        if (canSplit) {
          for (let k = 0; k < validIdx.length; k++) {
            const i = validIdx[k];
            const off = this.cells.index[i] * N_BINS;
            let prev = 0, penSum = 0;
            for (let b = 0; b < firstZeroPen; b++) {
              const cur = cdf[off + b];
              if (cur > prev) {
                penSum += (cur - prev) * penVec[b];
                prev = cur;
              }
            }
            for (let b = firstZeroPen; b <= lastZeroPen; b++) {
              const cur = cdf[off + b];
              if (cur > prev) prev = cur;
            }
            for (let b = lastZeroPen + 1; b < N_BINS; b++) {
              const cur = cdf[off + b];
              if (cur > prev) {
                penSum += (cur - prev) * penVec[b];
                prev = cur;
              }
            }
            const rawTherm = 100.0 * (1.0 - (penSum / prev) / 3.0);
            const sc = rawTherm > 0 ? rawTherm : 0;
            scores[i] = sc;
            if (!skipTexture && i < 720 * COLS) {
              const pIdx = i * 4;
              const lutIdx = ((sc * 10 + 0.5) | 0);
              const cOff3 = (lutIdx > 1000 ? 1000 : lutIdx) * 3;
              rgba[pIdx] = COLOR_LUT[cOff3];
              rgba[pIdx + 1] = COLOR_LUT[cOff3 + 1];
              rgba[pIdx + 2] = COLOR_LUT[cOff3 + 2];
              const aB = (sc * 2.55 + 0.5) | 0;
              rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
            }
          }
        } else {
          for (let k = 0; k < validIdx.length; k++) {
            const i = validIdx[k];
            const off = this.cells.index[i] * N_BINS;
            let prev = 0, penSum = 0;
            for (let b = 0; b < N_BINS; b++) {
              const cur = cdf[off + b];
              if (cur > prev) {
                const pv = penVec[b];
                if (pv > 0) penSum += (cur - prev) * pv;
                prev = cur;
              }
            }
            const rawTherm = 100.0 * (1.0 - (penSum / prev) / 3.0);
            const sc = rawTherm > 0 ? rawTherm : 0;
            scores[i] = sc;
            if (!skipTexture && i < 720 * COLS) {
              const pIdx = i * 4;
              const lutIdx = ((sc * 10 + 0.5) | 0);
              const cOff3 = (lutIdx > 1000 ? 1000 : lutIdx) * 3;
              rgba[pIdx] = COLOR_LUT[cOff3];
              rgba[pIdx + 1] = COLOR_LUT[cOff3 + 1];
              rgba[pIdx + 2] = COLOR_LUT[cOff3 + 2];
              const aB = (sc * 2.55 + 0.5) | 0;
              rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
            }
          }
        }
      } else {
        const needCdfLoop = Boolean(cdf && (comfs || !p.outdoor || !hasOpt2 || (p.method !== 'windows' && !(isDefaultTherm && isExactLiPeriod))));
        for (let k = 0; k < validIdx.length; k++) {
          const i = validIdx[k];
          const y = (i / COLS) | 0;
          const x = i - y * COLS;

          let thermH = 0, comfPct = 0;
          if (needCdfLoop && cdf.profile) {
            thermH = cdf.scores[this.cells.index[i]];
          } else if (needCdfLoop) {
            const off = this.cells.index[i] * N_BINS;
            let prev = 0, penSum = 0, cSum = 0;
            for (let b = 0; b < N_BINS; b++) {
              const cur = cdf[off + b];
              if (cur > prev) {
                const w = cur - prev;
                prev = cur;
                const pv = penVec[b];
                if (pv > 0) penSum += w * pv;
                if (comfVec && comfVec[b] > 0) cSum += w * comfVec[b];
              }
            }
            if (prev <= 0.5) continue;
            thermH = Math.max(0, 100.0 * (1.0 - (penSum / prev) / 3.0));
            if (comfVec) comfPct = Math.min(100, Math.max(0, 100.0 * (cSum / prev)));
          }
          if (comfs) comfs[i] = comfPct;

          let sc = thermH;
          let scTex = sc;
          if (p.outdoor) {
            const slot = this.cells.index[i];
            const wOff = slot * 8;
            const cOff = slot * PACKED_COMFORT.stride;
            let outO = 0;

            if (hasOpt2) {
              if (p.method === 'windows') {
                outO = windowPercent(winArr, wOff, p.duration);
                if (useLattice) {
                  const ly = this.latRows === ROWS ? y : Math.min(this.latRows - 1, y >> 1);
                  const lx = this.latCols === COLS ? x : Math.min(this.latCols - 1, x >> 1);
                  const lOff = (ly * this.latCols + lx) * 64 + latBaseShift;
                  const cVal = ((1 - ta) * ((1 - tb) * this.outBandLattice[lOff + p00] + tb * this.outBandLattice[lOff + p01])
                              + ta * ((1 - tb) * this.outBandLattice[lOff + p10] + tb * this.outBandLattice[lOff + p11])) * 100;
                  const rVal = this.outBandLattice[lOff + REF13_26_PID] * 100;
                  outO = adjustedWindow(outO, cVal, rVal);
                }
              } else {
                const useExactLi = isDefaultTherm && isExactLiPeriod;
                const hBase = useExactLi ? comfArr[cOff + PACKED_COMFORT.thermal] * 100 : thermH;
                outO = Math.max(0, Math.min(100, hBase - comfArr[cOff + rIdx] * 100 * p.rainWeight));
              }
            } else {
              const rFrac = rain ? rain[i] : 0;
              const baseTherm = p.method === 'windows' ? comfPct : thermH;
              const rFac = p.rainRule === 'dry' ? 1.35 : 1.0;
              outO = p.rainRule === 'off' ? baseTherm * durF : Math.max(0, Math.min(100, baseTherm * durF * (1 - rFrac * rFac * p.rainWeight)));
            }

            if (useTough) {
              const min3 = this.toughMin?.[this.cells.index[i]];
              if (Number.isFinite(min3)) {
                outO = (1 - p.toughWeight) * outO + p.toughWeight * min3;
              }
            }

            sc = outO;
            if (p.airWeight > 0 && pm25) {
              const a = airScoreFromPM25(pm25[i]);
              if (Number.isFinite(a)) sc = (1 - p.airWeight) * sc + p.airWeight * a;
            }
            const preAltSc = sc;
            if (p.altExp > 0 && elev) {
              const f = altitudeFactor(elev[i], p.altStartM);
              if (!Number.isFinite(f)) sc = 0;
              else if (p.altExp === 1) sc *= f;
              else if (p.altExp === 2) sc *= f * f;
              else sc *= Math.pow(f, p.altExp);
            }
            scTex = (skipAltInTex && p.altExp > 0) ? preAltSc : sc;
            if (hasOpt2) {
              if (p.hotNightWeight > 0) {
                const hn = comfArr[cOff + PACKED_COMFORT.hot] * 365.25;
                if (hn > 0) {
                  const dp = p.hotNightWeight * Math.min(35, hn * 0.25);
                  sc = Math.max(0, sc - dp);
                  scTex = Math.max(0, scTex - dp);
                }
              }
              if (p.dryWeight > 0) {
                const dr = comfArr[cOff + PACKED_COMFORT.dry];
                if (dr > 0.20) {
                  const dp = p.dryWeight * Math.min(25, (dr - 0.20) * 40);
                  sc = Math.max(0, sc - dp);
                  scTex = Math.max(0, scTex - dp);
                }
              }
            }
          }
          scores[i] = sc;

          if (!skipTexture && y < 720) {
            const pIdx = i * 4;
            const lutIdx = ((scTex * 10 + 0.5) | 0);
            const cOff3 = (lutIdx > 1000 ? 1000 : lutIdx < 0 ? 0 : lutIdx) * 3;
            rgba[pIdx] = COLOR_LUT[cOff3];
            rgba[pIdx + 1] = COLOR_LUT[cOff3 + 1];
            rgba[pIdx + 2] = COLOR_LUT[cOff3 + 2];
            const aB = (scTex * 2.55 + 0.5) | 0;
            rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
          }
        }
      }

      // Apply cached coastal atoll/island fixes
      for (let k = 0; k < fixPairs.length; k += 2) {
        const dst = fixPairs[k];
        const src = fixPairs[k + 1];
        if (src < 0) {
          scores[dst] = NaN;
          if (comfs) comfs[dst] = NaN;
          if (!skipTexture && dst < 720 * COLS) {
            const pIdx = dst * 4;
            rgba[pIdx] = 20; rgba[pIdx + 1] = 40; rgba[pIdx + 2] = 65; rgba[pIdx + 3] = 0;
          }
          continue;
        }
        const full = this.scoreCellFull(src, p);
        const sc = full.score;
        scores[dst] = sc;
        if (comfs) comfs[dst] = full.comfPct;
        if (!skipTexture && dst < 720 * COLS) {
          const scTex = (skipAltInTex && p.outdoor && p.altExp > 0)
            ? this.scoreCellFull(src, { ...p, altExp: 0 }).score
            : sc;
          const pIdx = dst * 4;
          const lutIdx = ((scTex * 10 + 0.5) | 0);
          const cOff3 = (lutIdx > 1000 ? 1000 : lutIdx < 0 ? 0 : lutIdx) * 3;
          rgba[pIdx] = COLOR_LUT[cOff3];
          rgba[pIdx + 1] = COLOR_LUT[cOff3 + 1];
          rgba[pIdx + 2] = COLOR_LUT[cOff3 + 2];
          const aB = (scTex * 2.55 + 0.5) | 0;
          rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
        }
      }

      if (!skipTexture) this._applyCoastalApron(rgba);

      return { ms: performance.now() - t0 };
    }

    _weeklyParamKey(p) {
      return [
        p.mode, p.method, p.loC.toFixed(2), p.hiC.toFixed(2), p.slope,
        p.cw.toFixed(2), p.hw.toFixed(2), p.duration, p.rainRule, p.clock, p.timing,
        p.rainWeight.toFixed(2), p.airWeight.toFixed(2), p.altExp, p.altStartM,
        p.hotNightWeight.toFixed(2), p.dryWeight.toFixed(2),
      ].join('|');
    }

    seasonKey(raw) {
      return this._weeklyParamKey(normalizeParams(raw));
    }

    // Render a month into a scratch grid without switching the active period.
    // Don't hold the temporary inputs across an await.
    scoreMonth(mIdx, raw, {cdf,win,comf}, buf) {
      const p = {...normalizeParams(raw), start:mIdx+1, end:mIdx+1, toughWeight:0};
      const {activeCdf,activeWin,activeComf} = this;
      try {
        this.activeCdf = cdf;
        this.activeWin = win;
        this.activeComf = comf;
        this.computeGlobalGrid(p, {outScores:buf, skipTexture:true});
      } finally {
        Object.assign(this,{activeCdf,activeWin,activeComf});
      }
    }

    // Store just one scalar per land cell. Elevated city zones and the
    // high mountain shader need scores evaluated at a different altitude.
    packSeasonMonth(m, raw, fields, grid, cities) {
      const p = {...normalizeParams(raw), start:m+1, end:m+1, toughWeight:0};
      const land = this._landIndices;
      const scores = new Float32Array(land.length);
      const zones = new Map(), peaks = new Map();
      if (fields) {
        this.scoreMonth(m,p,fields,grid);
        if (p.altExp>0) {
          const {win,comf,cdf} = fields;
          for (const city of cities) for (const z of city.zones) {
            const i = z[0]*COLS+z[1];
            if (Number.isFinite(z[7]) && (z[7]>p.altStartM || this.elevGrid[i]>p.altStartM)) {
              zones.set(z,this.scoreCellFull(i,p,win,comf,cdf,z[7]).score);
            }
          }
          const seaLevel = {...p,altExp:0};
          for (const i of land) if (this.elevGrid[i]>5100) {
            peaks.set(i,this.scoreCellFull(i,seaLevel,win,comf,cdf).score);
          }
        }
      } else {
        // The worker has already projected the thermal CDF onto the full
        // geographic grid. Apply the same island repairs as computeGlobalGrid.
        const pairs = this.fixPairs;
        for (let j=0;j<pairs.length;j+=2) {
          const src = pairs[j+1];
          grid[pairs[j]] = src<0 ? NaN : grid[src];
        }
      }
      for (let k=0;k<land.length;k++) scores[k]=grid[land[k]];
      return {scores,zones,peaks};
    }

    ensureMonthlyScoresCached(mIdx, rawParams) {
      const p = normalizeParams(rawParams);
      const key = this._weeklyParamKey(p);
      if (key !== this._weeklyCacheKey) {
        this.invalidateWeeklyCache(-1);
        this._weeklyCacheKey = key;
      }
      if (p.outdoor && (!this.outWinMonthly[mIdx] || !this.outComfMonthly[mIdx])) {
        return null;
      }
      const hasOutM = (p.outdoor && this.outWinMonthly[mIdx] && this.outComfMonthly[mIdx]) ? 1 : 0;
      const hasLat = (p.outdoor && p.method === 'windows' && this.outBandLattice) ? 1 : 0;
      const metaTag = `${hasOutM}|${hasLat}`;
      if (this._weeklyMonthScores[mIdx] && this._weeklyMonthMeta[mIdx] === metaTag) {
        return this._weeklyMonthScores[mIdx];
      }
      const mcdf = this.monthlyCdfs[mIdx];
      if (!mcdf) return null;

      const buf = new Float32Array(N_CELLS);
      this.scoreMonth(mIdx,p,{cdf:mcdf,win:this.outWinMonthly[mIdx],comf:this.outComfMonthly[mIdx]},buf);
      this._weeklyMonthScores[mIdx] = buf;
      this._weeklyMonthMeta[mIdx] = metaTag;
      return buf;
    }

    /**
     * Render a smooth 52-week global climate frame using periodic 4-point Catmull-Rom cubic interpolation across cached monthly grids.
     */
    computeWeeklyFrame(week, rawParams, opts = null) {
      const t0 = performance.now();
      const p = normalizeParams(rawParams);
      const skipAltInTex = Boolean(opts && opts.skipAltitudeInTexture && p.outdoor && p.altExp > 0);
      const br = weekToMonthBracket(week);
      const season = opts?.season;
      const month = m => season ? season[m].scores : this.ensureMonthlyScoresCached(m,p);
      const s0 = month(br.m0);
      const s1 = month(br.m1);
      if (!s0 || !s1) return { ok: false, ms: 0, ...br };

      const sPrev = month(br.mPrev);
      const sNext = month(br.mNext);
      const useCubic = !!(sPrev && sNext);

      const scores = this.gridScores;
      const rgba = this.texRGBA;
      const landIdx = this._landIndices;
      const elev = this.elevGrid;
      const u = br.u;

      const toTexScore = (cellIdx, scVal) => {
        if (!skipAltInTex || !elev) return scVal;
        const h = elev[cellIdx];
        if (!Number.isFinite(h) || h <= p.altStartM) return scVal;
        if (h > 5100) {
          if (season) return (1-u)*season[br.m0].peaks.get(cellIdx)+u*season[br.m1].peaks.get(cellIdx);
          const cdf0 = this.monthlyCdfs[br.m0] || this.activeCdf;
          const cdf1 = this.monthlyCdfs[br.m1] || this.activeCdf;
          const f0 = this.scoreCellFull(cellIdx, { ...p, start: br.m0 + 1, end: br.m0 + 1, toughWeight: 0, altExp: 0 }, this.outWinMonthly[br.m0] || null, this.outComfMonthly[br.m0] || null, cdf0).score;
          const f1 = this.scoreCellFull(cellIdx, { ...p, start: br.m1 + 1, end: br.m1 + 1, toughWeight: 0, altExp: 0 }, this.outWinMonthly[br.m1] || null, this.outComfMonthly[br.m1] || null, cdf1).score;
          return (1 - u) * f0 + u * f1;
        }
        const f = altitudeFactor(h, p.altStartM);
        const mult = !Number.isFinite(f) ? 0 : (p.altExp === 1 ? f : p.altExp === 2 ? f * f : Math.pow(f, p.altExp));
        return mult > 1e-4 ? Math.min(100, Math.max(0, scVal / mult)) : scVal;
      };

      if (useCubic) {
        const u2 = u * u;
        const u3 = u2 * u;
        const wM1 = 0.5 * (-u + 2 * u2 - u3);
        const w0 = 0.5 * (2 - 5 * u2 + 3 * u3);
        const w1 = 0.5 * (u + 4 * u2 - 3 * u3);
        const w2 = 0.5 * (-u2 + u3);

        for (let k = 0; k < landIdx.length; k++) {
          const i = landIdx[k];
          const slot = season ? k : i;
          const v0 = s0[slot];
          const v1 = s1[slot];
          if (!Number.isFinite(v0) || !Number.isFinite(v1)) {
            scores[i] = NaN;
            if (i < 720 * COLS) {
              const pIdx = i * 4;
              rgba[pIdx] = 20; rgba[pIdx + 1] = 40; rgba[pIdx + 2] = 65; rgba[pIdx + 3] = 0;
            }
            continue;
          }
          const vp = sPrev[slot];
          const vn = sNext[slot];
          const raw = (Number.isFinite(vp) && Number.isFinite(vn))
            ? (wM1 * vp + w0 * v0 + w1 * v1 + w2 * vn)
            : ((1 - u) * v0 + u * v1);
          const sc = raw < 0 ? 0 : raw > 100 ? 100 : raw;
          scores[i] = sc;
          if (i < 720 * COLS) {
            const scTex = toTexScore(i, sc);
            const pIdx = i * 4;
            const lutIdx = ((scTex * 10 + 0.5) | 0) * 3;
            rgba[pIdx] = COLOR_LUT[lutIdx];
            rgba[pIdx + 1] = COLOR_LUT[lutIdx + 1];
            rgba[pIdx + 2] = COLOR_LUT[lutIdx + 2];
            const aB = (scTex * 2.55 + 0.5) | 0;
            rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
          }
        }
      } else {
        const w0 = 1 - u;
        for (let k = 0; k < landIdx.length; k++) {
          const i = landIdx[k];
          const v0 = s0[i], v1 = s1[i];
          if (!Number.isFinite(v0) || !Number.isFinite(v1)) {
            scores[i] = NaN;
            if (i < 720 * COLS) {
              const pIdx = i * 4;
              rgba[pIdx] = 20; rgba[pIdx + 1] = 40; rgba[pIdx + 2] = 65; rgba[pIdx + 3] = 0;
            }
            continue;
          }
          const raw = w0 * v0 + u * v1;
          const sc = raw < 0 ? 0 : raw > 100 ? 100 : raw;
          scores[i] = sc;
          if (i < 720 * COLS) {
            const scTex = toTexScore(i, sc);
            const pIdx = i * 4;
            const lutIdx = ((scTex * 10 + 0.5) | 0) * 3;
            rgba[pIdx] = COLOR_LUT[lutIdx];
            rgba[pIdx + 1] = COLOR_LUT[lutIdx + 1];
            rgba[pIdx + 2] = COLOR_LUT[lutIdx + 2];
            const aB = (scTex * 2.55 + 0.5) | 0;
            rgba[pIdx + 3] = aB < 1 ? 1 : aB > 255 ? 255 : aB;
          }
        }
      }

      this._applyCoastalApron(rgba);
      return { ok: true, ms: performance.now() - t0, cubic: useCubic, ...br };
    }

    /**
     * Resolve nearest cell within maxRad having valid CDF coverage (> 0.5 cumulative density).
     */
    nearestValidDataCell(row, col, maxRad = 4) {
      const r = Math.min(ROWS - 1, Math.max(0, row));
      const c = ((col % COLS) + COLS) % COLS;
      const baseIdx = r * COLS + c;
      if (!this.cells) return { row: r, col: c, idx: baseIdx, valid: true };
      if (this.cells.index[baseIdx]) {
        return { row: r, col: c, idx: baseIdx, valid: true };
      }
      for (let rad = 1; rad <= maxRad; rad++) {
        let best = null;
        let bestD2 = Infinity;
        for (let dr = -rad; dr <= rad; dr++) {
          const rr = Math.min(ROWS - 1, Math.max(0, r + dr));
          for (let dc = -rad; dc <= rad; dc++) {
            const cc = ((c + dc) % COLS + COLS) % COLS;
            const nIdx = rr * COLS + cc;
            if (this.cells.index[nIdx]) {
              const d2 = dr * dr + dc * dc + (this.landMask025 && this.landMask025[nIdx] ? 0 : 0.25);
              if (d2 < bestD2) {
                bestD2 = d2;
                best = { row: rr, col: cc, idx: nIdx, valid: true };
              }
            }
          }
        }
        if (best) return best;
      }
      return { row: r, col: c, idx: baseIdx, valid: false };
    }

    /**
     * Sample grid cell details (histogram PDF, 12-month rhythm, 4-factor deductions, diagnostics).
     * When weeklyWeek is supplied, blends monthly PDFs & scoreCellFull outputs consistently with weekly frame.
     */
    inspectPoint(row, col, rawParams, weeklyWeek = null, opts = null) {
      const p = normalizeParams(rawParams);
      const r = Math.min(ROWS - 1, Math.max(0, row));
      const c = ((col % COLS) + COLS) % COLS;
      const rawIdx = r * COLS + c;
      const resolved = this.nearestValidDataCell(r, c, 6);
      const idx = resolved.idx;
      const off = this.cells.index[idx] * N_BINS;
      const elevOverrideM = opts && Number.isFinite(opts.elevOverrideM) ? opts.elevOverrideM : null;
      const cdf = this.activeCdf || this.annualCdf;
      const pdf = new Float32Array(N_BINS);

      const extractPdf = (cdfArr, outPdf) => {
        const buf = cdfArr?.profile ? cdfArr.profile(idx) : cdfArr;
        const base = cdfArr?.profile ? 0 : off;
        let prev = 0;
        for (let b = 0; b < N_BINS; b++) {
          const cur = buf ? buf[base + b] : 0;
          outPdf[b] = cur > prev ? cur - prev : 0;
          if (cur > prev) prev = cur;
        }
        if (prev > 1e-6) {
          for (let b = 0; b < N_BINS; b++) outPdf[b] /= prev;
        }
      };

      let full;
      if (weeklyWeek != null) {
        const br = weekToMonthBracket(weeklyWeek);
        const u = br.u;
        const w0 = 1 - u;
        const cdf0 = this.monthlyCdfs[br.m0] || cdf;
        const cdf1 = this.monthlyCdfs[br.m1] || cdf;
        const pdf0 = new Float32Array(N_BINS);
        const pdf1 = new Float32Array(N_BINS);
        extractPdf(cdf0, pdf0);
        extractPdf(cdf1, pdf1);
        for (let b = 0; b < N_BINS; b++) pdf[b] = w0 * pdf0[b] + u * pdf1[b];

        const f0 = this.scoreCellFull(idx, { ...p, start: br.m0 + 1, end: br.m0 + 1, toughWeight: 0 }, this.outWinMonthly[br.m0] || null, this.outComfMonthly[br.m0] || null, cdf0, elevOverrideM);
        const f1 = this.scoreCellFull(idx, { ...p, start: br.m1 + 1, end: br.m1 + 1, toughWeight: 0 }, this.outWinMonthly[br.m1] || null, this.outComfMonthly[br.m1] || null, cdf1, elevOverrideM);
        const cdfPrev = this.monthlyCdfs[br.mPrev];
        const cdfNext = this.monthlyCdfs[br.mNext];
        const hasOptCube = !p.outdoor || (this.outWinMonthly[br.mPrev] && this.outComfMonthly[br.mPrev] && this.outWinMonthly[br.mNext] && this.outComfMonthly[br.mNext]);
        const useCubic = Boolean(cdfPrev && cdfNext && hasOptCube);
        if (useCubic) {
          const fPrev = this.scoreCellFull(idx, { ...p, start: br.mPrev + 1, end: br.mPrev + 1, toughWeight: 0 }, this.outWinMonthly[br.mPrev] || null, this.outComfMonthly[br.mPrev] || null, cdfPrev, elevOverrideM);
          const fNext = this.scoreCellFull(idx, { ...p, start: br.mNext + 1, end: br.mNext + 1, toughWeight: 0 }, this.outWinMonthly[br.mNext] || null, this.outComfMonthly[br.mNext] || null, cdfNext, elevOverrideM);
          const u2 = u * u, u3 = u2 * u;
          const wM1 = 0.5 * (-u + 2 * u2 - u3);
          const wc0 = 0.5 * (2 - 5 * u2 + 3 * u3);
          const wc1 = 0.5 * (u + 4 * u2 - 3 * u3);
          const w2 = 0.5 * (-u2 + u3);
          const cr = (k, maxV = Infinity) => {
            const v = wM1 * (fPrev[k] || 0) + wc0 * (f0[k] || 0) + wc1 * (f1[k] || 0) + w2 * (fNext[k] || 0);
            return Math.min(maxV, Math.max(0, v));
          };
          full = {
            score: cr('score', 100),
            comfPct: cr('comfPct', 100),
            baseThermalH: cr('baseThermalH', 100),
            outdoorO: cr('outdoorO', 100),
            airScore: f0.airScore,
            airDelta: wM1 * (fPrev.airDelta || 0) + wc0 * (f0.airDelta || 0) + wc1 * (f1.airDelta || 0) + w2 * (fNext.airDelta || 0),
            altFactor: f0.altFactor,
            lossThermal: cr('lossThermal', 100),
            lossRain: cr('lossRain', 100),
            lossAir: cr('lossAir', 100),
            lossAlt: cr('lossAlt', 100),
            hotNights: cr('hotNights'),
            rhBelow30: cr('rhBelow30', 1),
            days2: cr('days2'),
            trip2plus: cr('trip2plus', 100),
            rainBlocked: cr('rainBlocked'),
          };
        } else {
          const lin = (k) => w0 * (f0[k] || 0) + u * (f1[k] || 0);
          full = {
            score: lin('score'),
            comfPct: lin('comfPct'),
            baseThermalH: lin('baseThermalH'),
            outdoorO: lin('outdoorO'),
            airScore: f0.airScore,
            airDelta: lin('airDelta'),
            altFactor: f0.altFactor,
            lossThermal: lin('lossThermal'),
            lossRain: lin('lossRain'),
            lossAir: lin('lossAir'),
            lossAlt: lin('lossAlt'),
            hotNights: lin('hotNights'),
            rhBelow30: lin('rhBelow30'),
            days2: lin('days2'),
            trip2plus: lin('trip2plus'),
            rainBlocked: lin('rainBlocked'),
          };
        }
      } else {
        extractPdf(cdf, pdf);
        full = this.scoreCellFull(idx, p, this.activeWin, this.activeComf, this.activeCdf, elevOverrideM);
      }

      const vecs = this._getParamVectors(p);
      let coldLoss = 0, heatLoss = 0, comfPct = 0, hotPct = 0, coldPct = 0;
      for (let b = 0; b < N_BINS; b++) {
        const u = BIN_CENTERS[b];
        const prob = pdf[b];
        if (prob <= 0) continue;
        coldLoss += prob * p.cw * coldPenalty(u, p.loC, p.slope) * 100 / 3;
        heatLoss += prob * p.hw * heatPenalty(u, p.hiC) * 100 / 3;
        const cf = vecs.comfVec[b];
        if (cf > 0) comfPct += prob * cf * 100;
        // Weight by overlap, just like the comfort vector. The center of
        // a 3°C bin can be comfortable even if either tail is outside.
        const lo = BIN_MIN_C + b * BIN_WIDTH_C;
        coldPct += prob * Math.max(0,Math.min(1,(p.loC-lo)/BIN_WIDTH_C)) * 100;
        hotPct += prob * Math.max(0,Math.min(1,(lo+BIN_WIDTH_C-p.hiC)/BIN_WIDTH_C)) * 100;
      }

      // 12-month rhythm using actual monthly shards (never masking unloaded months as identical annual score)
      const monthlyScores = new Float32Array(12);
      const monthlyLoaded = new Uint8Array(12);
      let monthlyLoadedCount = 0;
      const series = pointSeries(idx, p.outdoor);
      for (let m = 0; m < 12; m++) {
        const complete = this.monthlyCdfs[m] && (!p.outdoor || (this.outWinMonthly[m] && this.outComfMonthly[m]));
        if (!complete && !series) { monthlyScores[m] = NaN; continue; }
        monthlyScores[m] = this.scoreCellFull(
          idx, { ...p, start:m+1, end:m+1, toughWeight:0 },
          complete ? this.outWinMonthly[m] : series.out?.[m*2],
          complete ? this.outComfMonthly[m] : series.out?.[m*2+1],
          complete ? this.monthlyCdfs[m] : series.cdf[m], elevOverrideM, complete ? null : series.index
        ).score;
        monthlyLoaded[m] = 1;
        monthlyLoadedCount++;
      }

      return {
        lat: 90.0 - r * 0.25,
        lon: -180.0 + c * 0.25,
        score: resolved.valid ? (elevOverrideM != null ? full.score : (Number.isFinite(this.gridScores[rawIdx]) ? this.gridScores[rawIdx] : full.score)) : NaN,
        comfPct,
        coldPct,
        hotPct,
        coldLoss,
        heatLoss,
        baseThermalH: full.baseThermalH,
        outdoorO: full.outdoorO,
        lossThermal: full.lossThermal,
        lossRain: full.lossRain,
        lossAir: full.lossAir,
        airDelta: full.airDelta || 0,
        lossAlt: full.lossAlt,
        elevM: elevOverrideM != null ? elevOverrideM : (this.elevGrid ? this.elevGrid[idx] : 0),
        altFactor: full.altFactor,
        pm25: this.pm25Grid ? this.pm25Grid[idx] : NaN,
        airScore: full.airScore,
        rainFrac: this.rainGrid ? this.rainGrid[idx] : 0,
        days2: full.days2,
        trip2plus: full.trip2plus,
        hotNights: full.hotNights,
        rhBelow30: full.rhBelow30,
        rainBlocked: full.rainBlocked,
        pdf,
        monthlyScores,
        monthlyLoaded,
        monthlyLoadedCount,
      };
    }

    _evalWeeklyDetail(idx, scOverride, br, p, elevOverrideM = null) {
      const u = br.u;
      const w0 = 1 - u;
      const fallback = this.activeCdf || this.annualCdf;
      const cdf0 = this.monthlyCdfs[br.m0] || fallback;
      const cdf1 = this.monthlyCdfs[br.m1] || fallback;
      const f0 = this.scoreCellFull(idx, { ...p, start: br.m0 + 1, end: br.m0 + 1, toughWeight: 0 }, this.outWinMonthly[br.m0] || null, this.outComfMonthly[br.m0] || null, cdf0, elevOverrideM);
      const f1 = this.scoreCellFull(idx, { ...p, start: br.m1 + 1, end: br.m1 + 1, toughWeight: 0 }, this.outWinMonthly[br.m1] || null, this.outComfMonthly[br.m1] || null, cdf1, elevOverrideM);

      const cdfPrev = this.monthlyCdfs[br.mPrev];
      const cdfNext = this.monthlyCdfs[br.mNext];
      const hasOptCube = !p.outdoor || (this.outWinMonthly[br.mPrev] && this.outComfMonthly[br.mPrev] && this.outWinMonthly[br.mNext] && this.outComfMonthly[br.mNext]);
      if (cdfPrev && cdfNext && hasOptCube) {
        const fPrev = this.scoreCellFull(idx, { ...p, start: br.mPrev + 1, end: br.mPrev + 1, toughWeight: 0 }, this.outWinMonthly[br.mPrev] || null, this.outComfMonthly[br.mPrev] || null, cdfPrev, elevOverrideM);
        const fNext = this.scoreCellFull(idx, { ...p, start: br.mNext + 1, end: br.mNext + 1, toughWeight: 0 }, this.outWinMonthly[br.mNext] || null, this.outComfMonthly[br.mNext] || null, cdfNext, elevOverrideM);
        const u2 = u * u, u3 = u2 * u;
        const wM1 = 0.5 * (-u + 2 * u2 - u3);
        const wc0 = 0.5 * (2 - 5 * u2 + 3 * u3);
        const wc1 = 0.5 * (u + 4 * u2 - 3 * u3);
        const w2 = 0.5 * (-u2 + u3);
        const cr = (k, maxV = Infinity) => {
          const v = wM1 * (fPrev[k] || 0) + wc0 * (f0[k] || 0) + wc1 * (f1[k] || 0) + w2 * (fNext[k] || 0);
          return Math.min(maxV, Math.max(0, v));
        };
        return {
          score: scOverride != null ? scOverride : cr('score', 100),
          comfPct: cr('comfPct', 100),
          baseThermalH: cr('baseThermalH', 100),
          outdoorO: cr('outdoorO', 100),
          airScore: f0.airScore,
          airDelta: wM1 * (fPrev.airDelta || 0) + wc0 * (f0.airDelta || 0) + wc1 * (f1.airDelta || 0) + w2 * (fNext.airDelta || 0),
          altFactor: f0.altFactor,
          lossThermal: cr('lossThermal', 100),
          lossRain: cr('lossRain', 100),
          lossAir: cr('lossAir', 100),
          lossAlt: cr('lossAlt', 100),
          hotNights: cr('hotNights'),
          rhBelow30: cr('rhBelow30', 1),
          days2: cr('days2'),
          trip2plus: cr('trip2plus', 100),
          rainBlocked: cr('rainBlocked'),
        };
      }
      const lin = (k) => w0 * (f0[k] || 0) + u * (f1[k] || 0);
      return {
        score: scOverride != null ? scOverride : lin('score'),
        comfPct: lin('comfPct'),
        baseThermalH: lin('baseThermalH'),
        outdoorO: lin('outdoorO'),
        airScore: f0.airScore,
        airDelta: lin('airDelta'),
        altFactor: f0.altFactor,
        lossThermal: lin('lossThermal'),
        lossRain: lin('lossRain'),
        lossAir: lin('lossAir'),
        lossAlt: lin('lossAlt'),
        hotNights: lin('hotNights'),
        rhBelow30: lin('rhBelow30'),
        days2: lin('days2'),
        trip2plus: lin('trip2plus'),
        rainBlocked: lin('rainBlocked'),
      };
    }

    scorePointWithElev(row, col, rawParams, weeklyWeek = null, elevOverrideM = null) {
      const p = normalizeParams(rawParams);
      const r = Math.min(ROWS - 1, Math.max(0, row));
      const c = ((col % COLS) + COLS) % COLS;
      const resolved = this.nearestValidDataCell(r, c, 6);
      if (!resolved.valid) return NaN;
      const idx = resolved.idx;
      if (weeklyWeek != null) {
        const br = weekToMonthBracket(weeklyWeek);
        return this._evalWeeklyDetail(idx, null, br, p, elevOverrideM).score;
      }
      return this.scoreCellFull(idx, p, this.activeWin, this.activeComf, this.activeCdf, elevOverrideM).score;
    }

    // The same population-weighted zones are used in yearly, monthly and weekly rankings.
    rankCities(cities, cityRule, rawParams, opts = null) {
      const p = normalizeParams(rawParams);
      const weeklyWeek = opts && opts.weeklyWeek != null ? opts.weeklyWeek : null;
      const useDirect = weeklyWeek == null && Boolean(opts && opts.useDirectEval);
      const season = opts?.season;
      const liteDiag = Boolean(season || opts?.liteDiag);
      const sortAsc = Boolean(opts && opts.sortAsc);
      const focusCityId = opts && opts.focusCityId != null ? opts.focusCityId : null;
      const cellMap = useDirect ? new Map() : null;
      const scores = this.gridScores;
      const results = new Array(cities.length);

      const weeklyBr = weeklyWeek != null ? weekToMonthBracket(weeklyWeek) : null;

      const emptyDetail = (sc) => ({
        score: sc, comfPct: 0, baseThermalH: sc, outdoorO: sc, airScore: NaN, airDelta: 0,
        altFactor: 1, lossThermal: Math.max(0, 100 - sc), lossRain: 0, lossAir: 0, lossAlt: 0,
        hotNights: 0, rhBelow30: 0, days2: 0, trip2plus: 0, rainBlocked: 0,
      });

      const getWeeklyDetail = (gIdx, sc, elevOv = null) => this._evalWeeklyDetail(gIdx, elevOv != null ? null : sc, weeklyBr, p, elevOv);

      const altPowOf = (det) => (p.altExp === 0 ? 1.0 : (det.altFactor > 0 ? Math.pow(det.altFactor, p.altExp) : 0));

      const hydrateWeeklyEntry = (entry) => {
        const szList = entry.scoredZones;
        let aggLT = 0, aggLR = 0, aggLA = 0, aggLE = 0, aggDays2 = 0, aggTrip2 = 0, aggHN = 0, aggPM = 0, pmW = 0, all100Den = 0;
        let aggAltPow = 0, aggElev = 0;
        let tLT = 0, tLR = 0, tLA = 0, tLE = 0, tDays2 = 0, tTrip2 = 0, tHN = 0, tPM = 0, tPmW = 0, usedPop = 0;
        let tAltPow = 0, tElev = 0;
        for (let zi = 0; zi < szList.length; zi++) {
          const z = szList[zi];
          const gIdx = z.row * COLS + z.col;
          const gridEl = this.elevGrid ? this.elevGrid[gIdx] : 0;
          const zElevOv = Number.isFinite(z.zElev) ? z.zElev : null;
          const el = zElevOv != null ? zElevOv : gridEl;
          const needElevRescore = p.altExp > 0 && zElevOv != null && (zElevOv > p.altStartM || gridEl > p.altStartM);
          const det = getWeeklyDetail(gIdx, z.score, needElevRescore ? zElevOv : null);
          z.detail = det;
          const wPct = z.popPct;
          const ap = altPowOf(det);
          all100Den += wPct;
          aggLT += det.lossThermal * wPct;
          aggLR += det.lossRain * wPct;
          aggLA += det.lossAir * wPct;
          aggLE += det.lossAlt * wPct;
          aggAltPow += ap * wPct;
          aggElev += el * wPct;
          aggDays2 += det.days2 * wPct;
          aggTrip2 += det.trip2plus * wPct;
          aggHN += det.hotNights * wPct;
          if (Number.isFinite(det.airScore) && this.pm25Grid) {
            aggPM += this.pm25Grid[gIdx] * wPct;
            pmW += wPct;
          }
          if (z.inTop30 && z.top30Share > 0) {
            const take = z.top30Share * 30.0;
            usedPop += take;
            tLT += take * det.lossThermal;
            tLR += take * det.lossRain;
            tLA += take * det.lossAir;
            tLE += take * det.lossAlt;
            tAltPow += take * ap;
            tElev += take * el;
            tDays2 += take * det.days2;
            tTrip2 += take * det.trip2plus;
            tHN += take * det.hotNights;
            if (this.pm25Grid && Number.isFinite(this.pm25Grid[gIdx])) {
              tPM += take * this.pm25Grid[gIdx];
              tPmW += take;
            }
          }
        }
        const bz = szList[0].detail;
        const bzIdx = szList[0].row * COLS + szList[0].col;
        const bzElev = Number.isFinite(szList[0].elevM) ? szList[0].elevM : (this.elevGrid ? this.elevGrid[bzIdx] : 0);
        entry.losses = cityRule === 'top30' && usedPop > 0
          ? { thermal: tLT / usedPop, rain: tLR / usedPop, air: tLA / usedPop, alt: tLE / usedPop }
          : cityRule === 'max'
          ? { thermal: bz.lossThermal, rain: bz.lossRain, air: bz.lossAir, alt: bz.lossAlt }
          : all100Den > 0
          ? { thermal: aggLT / all100Den, rain: aggLR / all100Den, air: aggLA / all100Den, alt: aggLE / all100Den }
          : { thermal: 0, rain: 0, air: 0, alt: 0 };
        entry.diag = {
          days2: (cityRule === 'top30' && usedPop > 0) ? tDays2 / usedPop : (all100Den > 0 ? aggDays2 / all100Den : bz.days2),
          trip2plus: (cityRule === 'top30' && usedPop > 0) ? tTrip2 / usedPop : (all100Den > 0 ? aggTrip2 / all100Den : bz.trip2plus),
          hotNights: (cityRule === 'top30' && usedPop > 0) ? tHN / usedPop : (all100Den > 0 ? aggHN / all100Den : bz.hotNights),
          pm25: (cityRule === 'top30' && tPmW > 0) ? tPM / tPmW : (pmW > 0 ? aggPM / pmW : NaN),
          altPow: (cityRule === 'top30' && usedPop > 0) ? tAltPow / usedPop : (cityRule === 'max' ? altPowOf(bz) : (all100Den > 0 ? aggAltPow / all100Den : altPowOf(bz))),
          elevM: (cityRule === 'top30' && usedPop > 0) ? tElev / usedPop : (cityRule === 'max' ? bzElev : (all100Den > 0 ? aggElev / all100Den : bzElev)),
          toughStart: null,
          toughOutdoor: null,
        };
      };

      const getDetail = (gIdx, elevOv = null) => {
        if (!useDirect && elevOv == null) return this.scoreCellFull(gIdx, p);
        const cacheKey = elevOv != null ? `${gIdx}|${elevOv}` : gIdx;
        let d = cellMap ? cellMap.get(cacheKey) : null;
        if (!d) {
          d = this.scoreCellFull(gIdx, p, this.activeWin, this.activeComf, this.activeCdf, elevOv);
          if (cellMap) cellMap.set(cacheKey, d);
        }
        return d;
      };

      for (let ci = 0; ci < cities.length; ci++) {
        const city = cities[ci];
        const zList = city.zones;
        // Animated ranks need scores and population shares only. Reuse the
        // city/zone records to avoid tens of thousands of objects per frame.
        const prior = season && opts.previous?.get(city.id);
        const scoredZones = prior ? prior.scoredZones : new Array(zList.length);
        let all100Num = 0, all100Den = 0;
        let aggLT = 0, aggLR = 0, aggLA = 0, aggLE = 0, aggDays2 = 0, aggTrip2 = 0, aggHN = 0, aggPM = 0, pmW = 0;
        let aggAltPow = 0, aggElev = 0;

        for (let zi = 0; zi < zList.length; zi++) {
          const z = zList[prior ? scoredZones[zi].zi : zi];
          const gIdx = z[0] * COLS + z[1];
          const zElev = Number.isFinite(z[7]) ? z[7] : null;
          const gridEl = this.elevGrid ? this.elevGrid[gIdx] : 0;
          const el = zElev != null ? zElev : gridEl;
          const needElevRescore = p.altExp > 0 && zElev != null && (zElev > p.altStartM || gridEl > p.altStartM);
          let f = null;
          let sc;
          if (weeklyWeek != null) {
            const gridSc = Number.isFinite(scores[gIdx]) ? scores[gIdx] : 0;
            if (season) {
              sc = gridSc;
              if (needElevRescore && season[weeklyBr.m0].zones.has(z)) {
                const {mPrev,m0,m1,mNext,u} = weeklyBr;
                const u2=u*u, u3=u2*u;
                sc = Math.max(0,Math.min(100,.5*((-u+2*u2-u3)*season[mPrev].zones.get(z)
                  +(2-5*u2+3*u3)*season[m0].zones.get(z)+(u+4*u2-3*u3)*season[m1].zones.get(z)
                  +(-u2+u3)*season[mNext].zones.get(z))));
              }
            } else if (!liteDiag) {
              f = getWeeklyDetail(gIdx, gridSc, needElevRescore ? zElev : null);
              sc = (needElevRescore || !Number.isFinite(scores[gIdx])) ? f.score : gridSc;
            } else if (needElevRescore) {
              if (Number.isFinite(scores[gIdx]) && p.hotNightWeight <= 0 && p.dryWeight <= 0) {
                const fG = altitudeFactor(gridEl, p.altStartM);
                const fZ = altitudeFactor(zElev, p.altStartM);
                if (Number.isFinite(fG) && fG > 1e-4 && Number.isFinite(fZ)) {
                  sc = Math.min(100, Math.max(0, scores[gIdx] * Math.pow(fZ / fG, p.altExp)));
                } else {
                  sc = getWeeklyDetail(gIdx, null, zElev).score;
                }
              } else {
                sc = getWeeklyDetail(gIdx, null, zElev).score;
              }
            } else {
              sc = gridSc;
            }
          } else {
            if (needElevRescore) {
              f = getDetail(gIdx, zElev);
              sc = f.score;
            } else {
              f = (useDirect || !liteDiag || p.outdoor || zList.length > 1) ? getDetail(gIdx, null) : null;
              sc = useDirect ? f.score : (Number.isFinite(scores[gIdx]) ? scores[gIdx] : (f ? f.score : 0));
            }
          }
          const wPct = z[2];
          all100Num += sc * wPct;
          all100Den += wPct;
          if (season) {
            const item = scoredZones[zi] ??= {zi,row:z[0],col:z[1],popPct:wPct,largestKm2:z[3],
              nCells:z[4],waterPct:z[5],tz:z[6],elevM:el,zElev};
            item.score = sc;
            item.inTop30 = false;
            item.top30Share = 0;
            aggElev += el*wPct;
            continue;
          }

          const det = f || emptyDetail(sc);
          const ap = altPowOf(det);
          aggLT += det.lossThermal * wPct;
          aggLR += det.lossRain * wPct;
          aggLA += det.lossAir * wPct;
          aggLE += det.lossAlt * wPct;
          aggAltPow += ap * wPct;
          aggElev += el * wPct;
          aggDays2 += det.days2 * wPct;
          aggTrip2 += det.trip2plus * wPct;
          aggHN += det.hotNights * wPct;
          if (Number.isFinite(det.airScore) && this.pm25Grid) {
            aggPM += this.pm25Grid[gIdx] * wPct;
            pmW += wPct;
          }

          scoredZones[zi] = {
            zi,
            row: z[0],
            col: z[1],
            popPct: wPct,
            largestKm2: z[3],
            nCells: z[4],
            waterPct: z[5],
            tz: z[6],
            elevM: el,
            zElev,
            score: sc,
            inTop30: false,
            top30Share: 0,
            detail: det,
          };
        }

        if (scoredZones.length > 1) {
          scoredZones.sort((a, b) => b.score - a.score || b.popPct - a.popPct || a.zi - b.zi);
        }

        let rem = 30.0, top30Acc = 0.0, usedPop = 0.0;
        let tLT = 0, tLR = 0, tLA = 0, tLE = 0, tDays2 = 0, tTrip2 = 0, tHN = 0, tPM = 0, tPmW = 0;
        let tAltPow = 0, tElev = 0;
        for (let zi = 0; zi < scoredZones.length; zi++) {
          const z = scoredZones[zi];
          if (rem <= 1e-9) break;
          const take = Math.min(rem, z.popPct);
          if (take > 0) {
            top30Acc += take * z.score;
            rem -= take;
            usedPop += take;
            z.inTop30 = true;
            z.top30Share = take / 30.0;
            if (season) {
              tElev += take*z.elevM;
              continue;
            }
            const gIdx = z.row * COLS + z.col;
            tLT += take * z.detail.lossThermal;
            tLR += take * z.detail.lossRain;
            tLA += take * z.detail.lossAir;
            tLE += take * z.detail.lossAlt;
            tAltPow += take * altPowOf(z.detail);
            tElev += take * (Number.isFinite(z.elevM) ? z.elevM : (this.elevGrid ? this.elevGrid[gIdx] : 0));
            tDays2 += take * z.detail.days2;
            tTrip2 += take * z.detail.trip2plus;
            tHN += take * z.detail.hotNights;
            if (this.pm25Grid && Number.isFinite(this.pm25Grid[gIdx])) {
              tPM += take * this.pm25Grid[gIdx];
              tPmW += take;
            }
          }
        }

        const top30Score = usedPop > 0 ? top30Acc / usedPop : scoredZones[0].score;
        const all100Score = all100Den > 0 ? all100Num / all100Den : scoredZones[0].score;
        const maxZoneScore = scoredZones[0].score;
        const displayScore = cityRule === 'top30' ? top30Score : cityRule === 'max' ? maxZoneScore : all100Score;
        if (season) {
          const entry = prior || {city,scoredZones,diag:{}};
          entry.bestZone = scoredZones[0];
          entry.score = displayScore;
          entry.top30Score = top30Score;
          entry.all100Score = all100Score;
          entry.maxZoneScore = maxZoneScore;
          entry.diag.elevM = cityRule==='top30' && usedPop>0 ? tElev/usedPop :
            cityRule==='max' || !all100Den ? entry.bestZone.elevM : aggElev/all100Den;
          results[ci] = entry;
          continue;
        }
        const bz = scoredZones[0].detail;
        const bzIdx = scoredZones[0].row * COLS + scoredZones[0].col;
        const bzElev = Number.isFinite(scoredZones[0].elevM) ? scoredZones[0].elevM : (this.elevGrid ? this.elevGrid[bzIdx] : 0);
        const losses =
          cityRule === 'top30' && usedPop > 0
            ? { thermal: tLT / usedPop, rain: tLR / usedPop, air: tLA / usedPop, alt: tLE / usedPop }
            : cityRule === 'max'
            ? { thermal: bz.lossThermal, rain: bz.lossRain, air: bz.lossAir, alt: bz.lossAlt }
            : all100Den > 0
            ? { thermal: aggLT / all100Den, rain: aggLR / all100Den, air: aggLA / all100Den, alt: aggLE / all100Den }
            : { thermal: 0, rain: 0, air: 0, alt: 0 };

        const diag = {
          days2: (cityRule === 'top30' && usedPop > 0) ? tDays2 / usedPop : (all100Den > 0 ? aggDays2 / all100Den : bz.days2),
          trip2plus: (cityRule === 'top30' && usedPop > 0) ? tTrip2 / usedPop : (all100Den > 0 ? aggTrip2 / all100Den : bz.trip2plus),
          hotNights: (cityRule === 'top30' && usedPop > 0) ? tHN / usedPop : (all100Den > 0 ? aggHN / all100Den : bz.hotNights),
          pm25: (cityRule === 'top30' && tPmW > 0) ? tPM / tPmW : (pmW > 0 ? aggPM / pmW : NaN),
          altPow: (cityRule === 'top30' && usedPop > 0) ? tAltPow / usedPop : (cityRule === 'max' ? altPowOf(bz) : (all100Den > 0 ? aggAltPow / all100Den : altPowOf(bz))),
          elevM: (cityRule === 'top30' && usedPop > 0) ? tElev / usedPop : (cityRule === 'max' ? bzElev : (all100Den > 0 ? aggElev / all100Den : bzElev)),
          toughStart: null,
          toughOutdoor: null,
        };

        results[ci] = {
          city,
          score: displayScore,
          top30Score,
          all100Score,
          maxZoneScore,
          scoredZones,
          bestZone: scoredZones[0],
          losses,
          diag,
          rank: 0,
        };
      }

      if (sortAsc) {
        results.sort((a, b) => a.score - b.score || b.city.pop_k - a.city.pop_k || a.city.id - b.city.id);
      } else {
        results.sort((a, b) => b.score - a.score || b.city.pop_k - a.city.pop_k || a.city.id - b.city.id);
      }
      let prev = -1, rnk = 1;
      for (let i = 0; i < results.length; i++) {
        const s = Math.round(results[i].score * 1e6);
        if (s !== prev) {
          rnk = i + 1;
          prev = s;
        }
        results[i].rank = rnk;
        if (weeklyWeek != null && liteDiag) {
          if (!season && (i < 40 || (focusCityId != null && results[i].city.id === focusCityId))) {
            hydrateWeeklyEntry(results[i]);
          }
        } else if (focusCityId != null && results[i].city.id === focusCityId && results[i].diag && !Number.isFinite(results[i].diag.pm25)) {
          const bz = results[i].bestZone;
          const full = getDetail(bz.row * COLS + bz.col);
          results[i].diag.days2 = full.days2;
          results[i].diag.trip2plus = full.trip2plus;
          results[i].diag.hotNights = full.hotNights;
        }
      }
      return results;
    }

    /**
     * Aggregate filtered ranked city entries into Country / Territory rankings using Top-30%
     * urban-population-weighted CVaR mean (preventing huge multi-climate countries from being
     * unfairly dragged down by sparse extreme zones).
     */
    rankCountries(rankedEntries, sortAsc = false) {
      const groups = new Map();
      for (let i = 0; i < rankedEntries.length; i++) {
        const e = rankedEntries[i];
        const rawIso = String(e.city.iso3 || '').trim().toUpperCase();
        const iso3 = (rawIso === 'TWN' || rawIso === 'HKG' || rawIso === 'MAC') ? 'CHN' : rawIso;
        if (!iso3) continue;
        let g = groups.get(iso3);
        if (!g) {
          g = {
            iso3,
            continent: e.city.continent,
            subregion: e.city.subregion,
            items: [],
            totalPopK: 0,
            bestCity: e,
            sampleCity: e.city,
          };
          groups.set(iso3, g);
        }
        g.items.push(e);
        g.totalPopK += Math.max(20, e.city.pop_k || 0);
        if (e.score > g.bestCity.score) g.bestCity = e;
      }

      const out = [];
      for (const g of groups.values()) {
        const arr = g.items.slice().sort((a, b) => b.score - a.score);
        let allNum = 0, allDen = 0;
        for (let i = 0; i < arr.length; i++) {
          const w = Math.max(20, arr[i].city.pop_k || 0);
          allNum += arr[i].score * w;
          allDen += w;
        }
        const allMean = allDen > 0 ? allNum / allDen : arr[0].score;
        const targetCap = Math.max(allDen * 0.30, Math.max(20, arr[0].city.pop_k || 0));
        let rem = targetCap, topNum = 0, topDen = 0;
        for (let i = 0; i < arr.length && rem > 1e-6; i++) {
          const w = Math.min(rem, Math.max(20, arr[i].city.pop_k || 0));
          topNum += arr[i].score * w;
          topDen += w;
          rem -= w;
        }
        const score = topDen > 0 ? topNum / topDen : allMean;
        out.push({
          iso3: g.iso3,
          continent: g.continent,
          subregion: g.subregion,
          sampleCity: g.sampleCity,
          bestCity: g.bestCity,
          cityCount: arr.length,
          totalPopK: g.totalPopK,
          score,
          allMean,
          maxCityScore: arr[0].score,
          rank: 0,
        });
      }

      if (sortAsc) {
        out.sort((a, b) => a.score - b.score || b.totalPopK - a.totalPopK);
      } else {
        out.sort((a, b) => b.score - a.score || b.totalPopK - a.totalPopK);
      }
      let prev = -1, rnk = 1;
      for (let i = 0; i < out.length; i++) {
        const s = Math.round(out[i].score * 1e6);
        if (s !== prev) {
          rnk = i + 1;
          prev = s;
        }
        out[i].rank = rnk;
      }
      return out;
    }
  }

export {
  selectedMonthIndices,
  weekToMonthBracket,
  normalizeParams,
};
