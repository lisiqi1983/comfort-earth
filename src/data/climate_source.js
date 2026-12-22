import {TiledCdf} from '../../grid/tiled_cdf.mjs';
import { WORKER_COUNT } from './shard_cache.js';
import { selectedMonthIndices, windowChannels } from '../algo/scoring_engine.js';

// Share a single small kernel for the annual tiles and the quarter. A missing accelerator
// uses the same block reduction in JavaScript.
let projection;
export function loadProjection() {
  return projection ??= fetch(new URL('../../grid/quarter.wasm',import.meta.url))
    .then(async r=>r.ok ? WebAssembly.compile(await r.arrayBuffer()) : null).catch(()=>null);
}

// Keep a single active period. Each request owns its result until the app
// commits it, so a slow response cannot replace a more recent selection.
export class ClimateSource {
  constructor(manifest, decode, engine) {
    this.files = manifest.files;
    this.version = manifest.data_version;
    this.decode = decode;
    this.engine = engine;
    this.pending = new Map();
    this.period = null;
    this.tough = null;
    this.revision = 0;
  }

  read(path, channels = null, packed = true, keepBlocks = false) {
    if (!path) throw Error('Missing climate field');
    const key = keepBlocks ? path+'#blocks' : channels ? path+'#'+channels.join(',') : path;
    if (!this.pending.has(key)) {
      const load=async () => {
        const job=packed ? {cells:this.engine.cells,channels,kernel:await projection,keepBlocks} : null;
        const field=await this.decode(path+'?v='+this.version,job);
        if (field.blocks) {
          field.cells=this.engine.cells;
          field.data=new TiledCdf(field,job.kernel,null,this.engine.annualCdf.urban);
        }
        return field;
      };
      const result=load().finally(() => this.pending.delete(key));
      this.pending.set(key, result);
    }
    return this.pending.get(key);
  }

  async fields(cdf,winPath,comfPath,channels,m=null) {
    if (!channels) return {cdf:await cdf,win:null,comf:null};
    const c=this.engine;
    const annual=m===null && c.activeCdf===c.annualCdf;
    const win=annual ? c.activeWin : c.outWinMonthly[m];
    const comf=annual ? c.activeComf : c.outComfMonthly[m];
    const [distribution,windows,outdoor]=await Promise.all([
      cdf,
      win && c.windowKey===channels.join(',') ? win : this.read(winPath,channels).then(r=>r.data),
      comf || this.read(comfPath,[0,1,2,3,6,7,8,11]).then(r=>r.data),
    ]);
    return {cdf:distribution, win:windows, comf:outdoor};
  }

  month(m, method, tiles=true) {
    const { monthly, outdoor: out } = this.files;
    const cached=this.engine.monthlyCdfs[m];
    const cdf=cached && (tiles || !cached.profile) ? cached : this.read(monthly[m],null,true,tiles).then(r=>r.data);
    return this.fields(cdf,out.win_monthly[m],out.comfort_monthly[m],method,m);
  }

  async lattice(p) {
    if (p.mode === 'thermal' || p.method !== 'windows' || this.engine.outBandLattice ||
        (Math.abs(p.loC - 13) < .05 && Math.abs(p.hiC - 26) < .05)) return;
    const data = await this.read(this.files.outdoor.band_lattice_annual,null,false);
    if (!this.engine.outBandLattice) this.engine.setOutdoorBandLattice(data);
  }

  async annual(years, method) {
    const out = this.files.outdoor;
    if (method) return this.fields(this.engine.annualCdf,out.win_annual,out.comfort_annual,method);
    if (years === '2006-2025') return {cdf:this.engine.annualCdf};
    const [a,b] = years.split('-').map(Number);
    const fields = this.files.years;
    if (fields[years]) return {cdf:(await this.read(fields[years],null,true,true)).data};
    if (b-a !== 9) throw Error('Unknown year interval');
    // The two consecutive five-year fields have identical weights.
    const first = (await this.read(fields[a+'-'+(a+4)])).data;
    const last = (await this.read(fields[(b-4)+'-'+b])).data;
    const cdf = new Float32Array(first.length);
    for (let i=0; i<cdf.length; i++) cdf[i] = .5*(first[i]+last[i]);
    return {cdf};
  }

  async collect(job, p, months) {
    const outdoor = windowChannels(p);
    if (months.length === 12) return this.annual(p.years, outdoor);
    if (months.length === 1) return this.month(months[0], outdoor);
    const totals = {};
    const scale = 1 / months.length;
    for (const m of months) {
      const fields = await this.month(m, outdoor, false);
      if (this.period !== job) return null;
      for (const [key, src] of Object.entries(fields)) {
        if (!src) continue;
        const dst = totals[key] ??= new Float32Array(src.length);
        for (let i=0; i<src.length; i++) dst[i] += src[i]*scale;
      }
    }
    return totals;
  }

  // For the least comfortable quarter, each month contributes one scalar
  // per land cell. Never hold a year of hourly distributions in memory.
  async minimum(job, p, plan) {
    const out = this.files.outdoor, c = this.engine;
    const months = new Array(12);
    // Overlap decoder work, but never queue a full year of decoded grids.
    const kernel = await loadProjection();
    const outdoor = {kernel,channels:plan.channels};
    const thermal = plan.needsCdf ? {kernel,penalty:plan.vectors.penVec} : null;
    const read = (path, projection) => this.decode(path+'?v='+this.version, projection);
    let next=0, done=0;
    const lane = async () => {
      while (next<12 && this.tough===job) {
        const m=next++;
        const field = plan.windows ? out.win_monthly[m] : out.comfort_monthly[m];
        const [input, reduced] = await Promise.all([
          thermal && c.quarterRain[m] ? null : read(field,outdoor),
          thermal ? read(this.files.monthly[m],thermal) : null,
        ]);
        if (this.tough !== job) return;
        months[m] = c.quarterMonth(plan, p, m, input?.data, reduced?.data);
        job.progress(++done/12);
      }
    };
    await Promise.all(Array.from({length:WORKER_COUNT},lane));
    if (this.tough !== job) return null;
    const result = c.minimumQuarter(months);
    job.ready = true;
    return result;
  }

  cancelPendingQuarter() {
    this.revision++;
    if (!this.tough?.ready) this.tough = null;
  }

  // Download and reduce months before starting the clock. Keep just one
  // season, including any months completed before a pause or network error.
  async prepareSeason(raw, cities, current, progress) {
    this.cancelPendingQuarter();
    const p = {...raw}, c = this.engine, key = c.seasonKey(p);
    if (this.season?.key !== key) this.season = {key, months:Array(12).fill(null)};
    const {months} = this.season;
    let done = months.filter(Boolean).length;
    if (done===12) return months;
    progress(done);
    const outdoor = windowChannels(p);
    const plan = c.quarterPlan(p);
    const kernel = await loadProjection();
    if (!current()) return null;
    await this.lattice(p);
    // Outdoor fields use larger temporary arrays. Reuse one scratch grid
    // across lanes and release each month's distributions after reduction.
    const grid = outdoor && new Float32Array(c.gridScores.length);
    let next=0;
    const lane = async () => {
      while (current() && next<12) {
        const m = next++;
        if (months[m]) continue;
        if (outdoor) {
          const fields = await this.month(m,outdoor);
          if (!current()) return;
          if (plan.needsCdf && fields.cdf.profile &&
              !await fields.cdf.score(plan.vectors.penVec,()=>{},current)) return;
          if (!current()) return;
          months[m] = c.packSeasonMonth(m,p,fields,grid,cities);
        } else {
          const url = this.files.monthly[m]+'?v='+this.version;
          const field = await this.decode(url,{kernel,penalty:plan.vectors.penVec});
          if (!current()) return;
          months[m] = c.packSeasonMonth(m,p,null,field.data,cities);
        }
        progress(++done);
      }
    };
    await Promise.all(Array.from({length:outdoor ? 2 : WORKER_COUNT},lane));
    return current() && done===12 ? months : null;
  }

  readySeason(raw) {
    if (this.season?.key !== this.engine.seasonKey(raw)) return null;
    return this.season.months.every(Boolean) ? this.season.months : null;
  }

  async prepare(raw, bracket = null, progress = ()=>{}) {
    if (this.season && this.season.key !== this.engine.seasonKey(raw)) this.season = null;
    const revision = ++this.revision;
    const p = {...raw}, outdoor = windowChannels(p);
    const needQuarter = !bracket && p.mode === 'livable' && p.toughWeight > 0;
    const plan = needQuarter ? this.engine.quarterPlan(p) : null;
    // Retire old work before awaiting the new period or the window lattice.
    if (this.tough?.key !== plan?.key) this.tough = null;
    if (!plan || plan.windows) this.engine.quarterRain = [];
    if (plan) loadProjection();
    const months = bracket ? [bracket.mPrev,bracket.m0,bracket.m1,bracket.mNext] : selectedMonthIndices(p.start,p.end);
    const key = [bracket?'week':p.mode==='thermal' && months.length===12?p.years:'period', outdoor, ...months].join(':');
    if (this.period?.key !== key) {
      const job = this.period = {key};
      job.result = (bracket ? Promise.all(months.map(m=>this.month(m,outdoor))) : this.collect(job,p,months))
        .catch(error=>{ if (this.period === job) this.period = null; throw error; });
    }
    const job = this.period;
    const [fields] = await Promise.all([job.result, this.lattice(p)]);
    if (revision !== this.revision || !fields) return null;
    progress(plan ? .1 : .25,plan ? 1 : 2);
    if (bracket && !this.readySeason(p) && fields[0].cdf.profile && (!outdoor || p.method!=='windows')) {
      const vectors=this.engine.quarterPlan(p).vectors;
      const current=()=>revision===this.revision;
      for (let i=0;i<fields.length;i++) {
        const done=await fields[i].cdf.score(vectors.penVec,f=>progress(.25+.61*(i+f)/fields.length,2),current);
        if (!done || !current()) return null;
      }
    }
    let minimum = null;
    if (plan) {
      if (this.tough?.key !== plan.key) {
        const task = this.tough = {key:plan.key, progress:f=>progress(.1+.57*f,1)};
        task.result = this.minimum(task,p,plan)
          .catch(error=>{ if (this.tough === task) this.tough = null; throw error; });
      }
      this.tough.progress=f=>progress(.1+.57*f,1);
      minimum = await this.tough.result;
      if (!minimum || revision !== this.revision) return null;
    }
    if (plan) progress(.67);
    return {fields, months, minimum, windowKey:outdoor?.join(',')};
  }
}
