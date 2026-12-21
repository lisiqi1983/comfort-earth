/**
 * Spherical globe camera, frustum culling, terrain ray-march picking, quadtree LOD selection,
 * surface-anchored pan with release momentum, pixel-locked damped zoom, and multi-touch/orbit inputs.
 * Zero WebGL calls, zero DOM lookups.
 */
import {
  PI,
  RAD,
  DEG,
  EARTH_RADIUS_M,
  clamp,
  wrapLon,
  latLonToUnit,
  dot3,
  cross3,
  norm3,
  mat4Mul,
  mat4Perspective,
  rotateAroundAxis,
} from './math3d.js';

export class GlobeCamera {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.lat = 25.0;
    this.lon = 102.7;
    this.dist = 2.45;
    this.pitch = 10.0;
    this.heading = 0.0;

    this.exaggeration = 6.0;
    this.autoExag = true;
    this.lightPreset = 'morning';

    this.W = 800;
    this.H = 600;

    this.spin = false;
    this.spinAt = 0;
    this.animKey = 0;
    this._wheelSettleAt = 0;
    this._wheelTimer = 0;
    this._motionSettleAt = 0;
    this._motionTimer = 0;
    this._zoomAnimActive = false;
    this._zoomTargetDist = this.dist;
    this._zoomCursorXY = null;
    this._zoomAnchorUnit = null;
    this._zoomAnchorR = 1.0;
    this._zoomAnchorElevM = 0.0;
    this._zoomLastAt = 0;
    this._inertiaActive = false;
    this._angAxis = [0, 0, 1];
    this._angSpeed = 0;
    this._inertiaLastAt = 0;
    this._sampleElevFn = null;
    this._onStartFly = null;
    this._requestRender = null;
    this.dragMap = new Map();

    this.camEye = [0, 0, 3];
    this.camTarget = [1, 0, 0];
    this.camRight = [0, 1, 0];
    this.camUp = [0, 0, 1];
    this.camFwd = [-1, 0, 0];
    this.sunDir = [0, 0, 1];
    this.near = 0.05;
    this.far = 5.6;
    this.view = new Float32Array(16);
    this.proj = new Float32Array(16);
    this.viewProj = new Float32Array(16);
    this.frustumPlanes = Array.from({ length: 6 }, () => new Float32Array(4));
  }

  isMoving(now = performance.now()) {
    return (
      this.spin ||
      this.dragMap.size > 0 ||
      this.animKey !== 0 ||
      this._zoomAnimActive ||
      this._inertiaActive ||
      now < this._motionSettleAt ||
      now < this._wheelSettleAt
    );
  }

  getEffectiveExag() {
    if (!this.autoExag) return this.exaggeration;
    const t = clamp((this.dist - 0.06) / 1.29, 0, 1);
    const s = t * t * (3 - 2 * t);
    return Math.min(32.0, this.exaggeration * (1.0 + 2.2 * s));
  }

  _tangentFrame() {
    const target = latLonToUnit(this.lat, this.lon);
    const east = norm3([-Math.sin(this.lon * RAD), Math.cos(this.lon * RAD), 0]);
    const north = cross3(target, east);
    const hRad = this.heading * RAD;
    const ch = Math.cos(hRad);
    const sh = Math.sin(hRad);
    const lookHoriz = [
      north[0] * ch + east[0] * sh,
      north[1] * ch + east[1] * sh,
      north[2] * ch + east[2] * sh,
    ];
    const rightVec = [
      east[0] * ch - north[0] * sh,
      east[1] * ch - north[1] * sh,
      east[2] * ch - north[2] * sh,
    ];
    return { target, lookHoriz, rightVec };
  }

  update() {
    const { target, lookHoriz, rightVec } = this._tangentFrame();
    const up = target;
    const pRad = clamp(this.pitch, 0, 72) * RAD;

    const d = this.dist;
    const cp = Math.cos(pRad);
    const sp = Math.sin(pRad);
    const eye = [
      target[0] + (up[0] * cp - lookHoriz[0] * sp) * d,
      target[1] + (up[1] * cp - lookHoriz[1] * sp) * d,
      target[2] + (up[2] * cp - lookHoriz[2] * sp) * d,
    ];
    const fwd = norm3([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
    const camUp = norm3(cross3(rightVec, fwd));

    const view = new Float32Array([
      rightVec[0], camUp[0], -fwd[0], 0,
      rightVec[1], camUp[1], -fwd[1], 0,
      rightVec[2], camUp[2], -fwd[2], 0,
      -dot3(rightVec, eye), -dot3(camUp, eye), dot3(fwd, eye), 1,
    ]);

    const near = clamp(d * 0.025, 0.00004, 0.25);
    const far = d + 3.2;
    const proj = mat4Perspective(42 * RAD, this.W / this.H, near, far);

    this.camEye = eye;
    if (this.lightPreset === 'afternoon') {
      this.sunDir = norm3([
        -0.34 * fwd[0] + 0.82 * rightVec[0] + 0.46 * camUp[0],
        -0.34 * fwd[1] + 0.82 * rightVec[1] + 0.46 * camUp[1],
        -0.34 * fwd[2] + 0.82 * rightVec[2] + 0.46 * camUp[2],
      ]);
    } else if (this.lightPreset === 'soft') {
      this.sunDir = norm3([
        -0.68 * fwd[0] + 0.55 * rightVec[0] + 0.48 * camUp[0],
        -0.68 * fwd[1] + 0.55 * rightVec[1] + 0.48 * camUp[1],
        -0.68 * fwd[2] + 0.55 * rightVec[2] + 0.48 * camUp[2],
      ]);
    } else {
      this.sunDir = norm3([
        -0.34 * fwd[0] - 0.82 * rightVec[0] + 0.46 * camUp[0],
        -0.34 * fwd[1] - 0.82 * rightVec[1] + 0.46 * camUp[1],
        -0.34 * fwd[2] - 0.82 * rightVec[2] + 0.46 * camUp[2],
      ]);
    }
    this.camTarget = target;
    this.camRight = rightVec;
    this.camUp = camUp;
    this.camFwd = fwd;
    this.near = near;
    this.far = far;
    this.view = view;
    this.proj = proj;
    this.viewProj = mat4Mul(proj, view);

    const m = this.viewProj;
    const fp = this.frustumPlanes;
    const setPl = (idx, a, b, c, dPl) => {
      const p = fp[idx];
      const invL = 1.0 / (Math.hypot(a, b, c) || 1.0);
      p[0] = a * invL;
      p[1] = b * invL;
      p[2] = c * invL;
      p[3] = dPl * invL;
    };
    setPl(0, m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);
    setPl(1, m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
    setPl(2, m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);
    setPl(3, m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
    setPl(4, m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);
    setPl(5, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
  }

  projectUnit(nx, ny, nz, elevM = 0) {
    const r = 1.0 + (Math.max(0, elevM) * this.getEffectiveExag()) / EARTH_RADIUS_M;
    const px = nx * r;
    const py = ny * r;
    const pz = nz * r;
    const eye = this.camEye;
    if (nx * (eye[0] - px) + ny * (eye[1] - py) + nz * (eye[2] - pz) <= -0.03) return null;

    const m = this.viewProj;
    const cx = m[0] * px + m[4] * py + m[8] * pz + m[12];
    const cy = m[1] * px + m[5] * py + m[9] * pz + m[13];
    const cw = m[3] * px + m[7] * py + m[11] * pz + m[15];
    if (cw <= 0.0001) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    if (ndcX < -1.25 || ndcX > 1.25 || ndcY < -1.25 || ndcY > 1.25) return null;
    return [(ndcX * 0.5 + 0.5) * this.W, (0.5 - ndcY * 0.5) * this.H, cw];
  }

  projectPoint(latDeg, lonDeg, elevM = 0) {
    const la = latDeg * RAD;
    const lo = lonDeg * RAD;
    const cl = Math.cos(la);
    return this.projectUnit(cl * Math.cos(lo), cl * Math.sin(lo), Math.sin(la), elevM);
  }

  screenRayToSphereUnit(sx, sy, radius = 1.0) {
    if (!this.W || !this.H) return null;
    const ndcX = (sx / this.W) * 2 - 1;
    const ndcY = 1 - (sy / this.H) * 2;
    const tanHalf = Math.tan(21 * RAD);
    const aspect = this.W / this.H;
    const rayCamX = ndcX * tanHalf * aspect;
    const rayCamY = ndcY * tanHalf;
    const dir = norm3([
      this.camFwd[0] + this.camRight[0] * rayCamX + this.camUp[0] * rayCamY,
      this.camFwd[1] + this.camRight[1] * rayCamX + this.camUp[1] * rayCamY,
      this.camFwd[2] + this.camRight[2] * rayCamX + this.camUp[2] * rayCamY,
    ]);
    const eye = this.camEye;
    const b = dot3(eye, dir);
    const ee = dot3(eye, eye);
    const disc = b * b - (ee - radius * radius);
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t <= 0) return null;
    const invR = 1.0 / radius;
    const unit = [
      (eye[0] + dir[0] * t) * invR,
      (eye[1] + dir[1] * t) * invR,
      (eye[2] + dir[2] * t) * invR,
    ];
    return { unit, grazing: -dot3(unit, dir), t };
  }

  _applySphericalRotation(axis, angle) {
    if (Math.abs(angle) < 1e-9) return;
    const { target, rightVec } = this._tangentFrame();

    const s = Math.sin(angle);
    const c = Math.cos(angle);
    let nextTarget = norm3(rotateAroundAxis(target, axis, s, c));
    const nextRightRaw = rotateAroundAxis(rightVec, axis, s, c);
    const nrDot = dot3(nextRightRaw, nextTarget);
    const nextRight = norm3([
      nextRightRaw[0] - nextTarget[0] * nrDot,
      nextRightRaw[1] - nextTarget[1] * nrDot,
      nextRightRaw[2] - nextTarget[2] * nrDot,
    ]);

    if (Math.hypot(nextTarget[0], nextTarget[1]) < 2.5e-4) {
      const nextLook = cross3(nextTarget, nextRight);
      nextTarget = norm3([
        nextTarget[0] + nextLook[0] * 2.5e-4,
        nextTarget[1] + nextLook[1] * 2.5e-4,
        nextTarget[2] + nextLook[2] * 2.5e-4,
      ]);
    }

    const nextLat = clamp(Math.asin(clamp(nextTarget[2], -1, 1)) * DEG, -89.95, 89.95);
    const nextLon = wrapLon(Math.atan2(nextTarget[1], nextTarget[0]) * DEG);
    const newEast = norm3([-Math.sin(nextLon * RAD), Math.cos(nextLon * RAD), 0]);
    const newNorth = cross3(nextTarget, newEast);
    const parallelHeading = wrapLon(Math.atan2(-dot3(nextRight, newNorth), dot3(nextRight, newEast)) * DEG);
    const maxAbsLat = Math.max(Math.abs(this.lat), Math.abs(nextLat));
    const t = clamp((maxAbsLat - 55.0) / 20.0, 0.0, 1.0);
    const w = t * t * (3.0 - 2.0 * t);
    const dHead = ((parallelHeading - this.heading + 540) % 360) - 180;
    this.lat = nextLat;
    this.lon = nextLon;
    if (w > 0) {
      this.heading = wrapLon(this.heading + w * dHead);
      if (Math.abs(w * dHead) > 1e-4 && this.callbacks.onCameraChange) {
        this.callbacks.onCameraChange();
      }
    }
  }

  solveAnchorPan(anchorUnit, anchorR, cursorX, cursorY, maxIter = 3) {
    let anyApplied = false;
    for (let it = 0; it < maxIter; it++) {
      this.update();
      const hit = this.screenRayToSphereUnit(cursorX, cursorY, anchorR);
      if (!hit || hit.grazing < 0.14) return anyApplied;
      const c = cross3(hit.unit, anchorUnit);
      const sinA = Math.hypot(c[0], c[1], c[2]);
      const cosA = clamp(dot3(hit.unit, anchorUnit), -1, 1);
      if (sinA < 1e-7 && cosA > 0) return true;
      const angle = Math.atan2(sinA, cosA);
      const stepAngle = Math.min(angle, 0.55);
      const axis = [c[0] / sinA, c[1] / sinA, c[2] / sinA];
      this._applySphericalRotation(axis, stepAngle);
      anyApplied = true;
      if (angle <= 0.55 && sinA < 2e-5) break;
    }
    return anyApplied;
  }

  applyTangentPan(dx, dy) {
    const fovScale = (2.0 * Math.tan(21 * RAD) * this.dist) / Math.max(240, this.H);
    const tiltComp = this.dist < 0.8
      ? 1.0 / Math.max(0.38, Math.cos(clamp(this.pitch, 0, 72) * RAD * 0.7))
      : 1.0;
    const angEast = -dx * fovScale;
    const angNorth = dy * tiltComp * fovScale;
    const angle = Math.hypot(angEast, angNorth);
    if (angle < 1e-9) return;
    const { target, lookHoriz, rightVec } = this._tangentFrame();
    const uE = angEast / angle;
    const uN = angNorth / angle;
    const dir = norm3([
      rightVec[0] * uE + lookHoriz[0] * uN,
      rightVec[1] * uE + lookHoriz[1] * uN,
      rightVec[2] * uE + lookHoriz[2] * uN,
    ]);
    const axis = norm3(cross3(target, dir));
    this._applySphericalRotation(axis, Math.min(angle, 0.55));
  }

  screenToLatLon(sx, sy, useTerrain = false, sampleElevFn = null) {
    const ndcX = (sx / this.W) * 2 - 1;
    const ndcY = 1 - (sy / this.H) * 2;
    const tanHalf = Math.tan(21 * RAD);
    const aspect = this.W / this.H;
    const rayCamX = ndcX * tanHalf * aspect;
    const rayCamY = ndcY * tanHalf;
    const dir = norm3([
      this.camFwd[0] + this.camRight[0] * rayCamX + this.camUp[0] * rayCamY,
      this.camFwd[1] + this.camRight[1] * rayCamX + this.camUp[1] * rayCamY,
      this.camFwd[2] + this.camRight[2] * rayCamX + this.camUp[2] * rayCamY,
    ]);
    const eye = this.camEye;
    const b = dot3(eye, dir);
    const ee = dot3(eye, eye);
    const disc0 = b * b - (ee - 1.0);

    if (useTerrain && this.dist < 0.75 && typeof sampleElevFn === 'function') {
      const exag = this.getEffectiveExag();
      const rMax = 1.0 + (9200.0 * exag) / EARTH_RADIUS_M;
      const discMax = b * b - (ee - rMax * rMax);
      if (discMax < 0) return null;
      const t0 = Math.max(0.0004, -b - Math.sqrt(discMax));
      const t1 = disc0 >= 0 ? -b - Math.sqrt(disc0) : Math.max(t0, -b);
      if (t1 > t0) {
        const STEPS = 18;
        let tPrev = t0;
        let hitLo = -1;
        let hitHi = -1;
        for (let s = 0; s <= STEPS; s++) {
          const t = t0 + ((t1 - t0) * s) / STEPS;
          const px = eye[0] + dir[0] * t;
          const py = eye[1] + dir[1] * t;
          const pz = eye[2] + dir[2] * t;
          const r = Math.hypot(px, py, pz);
          const lat = Math.asin(clamp(pz / r, -1, 1)) * DEG;
          const lon = Math.atan2(py, px) * DEG;
          const h = sampleElevFn(lat, lon);
          const surfR = 1.0 + (Math.max(0.0, Number.isFinite(h) ? h : 0.0) * exag) / EARTH_RADIUS_M;
          if (r <= surfR) {
            hitLo = s === 0 ? t : tPrev;
            hitHi = t;
            break;
          }
          tPrev = t;
        }
        if (hitHi >= 0) {
          let lo = hitLo;
          let hi = hitHi;
          for (let it = 0; it < 7; it++) {
            const mid = 0.5 * (lo + hi);
            const px = eye[0] + dir[0] * mid;
            const py = eye[1] + dir[1] * mid;
            const pz = eye[2] + dir[2] * mid;
            const r = Math.hypot(px, py, pz);
            const lat = Math.asin(clamp(pz / r, -1, 1)) * DEG;
            const lon = Math.atan2(py, px) * DEG;
            const h = sampleElevFn(lat, lon);
            const surfR = 1.0 + (Math.max(0.0, Number.isFinite(h) ? h : 0.0) * exag) / EARTH_RADIUS_M;
            if (r <= surfR) hi = mid;
            else lo = mid;
          }
          const tHit = 0.5 * (lo + hi);
          const hx = eye[0] + dir[0] * tHit;
          const hy = eye[1] + dir[1] * tHit;
          const hz = eye[2] + dir[2] * tHit;
          const hr = Math.hypot(hx, hy, hz);
          return [Math.asin(clamp(hz / hr, -1, 1)) * DEG, Math.atan2(hy, hx) * DEG];
        }
      }
    }

    if (disc0 < 0) return null;
    const t = -b - Math.sqrt(disc0);
    if (t <= 0) return null;
    const hit = [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t];
    const lat = Math.asin(clamp(hit[2], -1, 1)) * DEG;
    const lon = Math.atan2(hit[1], hit[0]) * DEG;
    return [lat, lon];
  }

  getCenterZoom(lat = this.lat, dist = this.dist) {
    const focalPx = (Math.max(this.H || 720, 480) * 0.5) / Math.tan(21 * RAD);
    const cosRef = Math.max(0.35, Math.cos(lat * RAD));
    const safeDist = Math.max(0.0018, dist);
    return clamp(Math.round(Math.log2((2.0 * PI * cosRef * focalPx) / (safeDist * 275.0))), 1, 9);
  }

  selectVisibleTiles() {
    const eye = this.camEye;
    const fwd = this.camFwd;
    const dEye = Math.hypot(eye[0], eye[1], eye[2]);
    const eyeLat = Math.asin(clamp(eye[2] / dEye, -1, 1));
    const eyeLon = Math.atan2(eye[1], eye[0]);
    const target = this.camTarget;
    const horizonCos = 1.0 / dEye - 0.16;
    const safeDist = Math.max(0.0018, this.dist);
    const cosRef = Math.max(0.35, Math.cos(this.lat * RAD));
    const zCenter = this.getCenterZoom(this.lat, this.dist);
    const obliqueRaw = clamp((this.pitch - 20.0) / 24.0, 0.0, 1.0);
    const obliqueT = obliqueRaw * obliqueRaw * (3.0 - 2.0 * obliqueRaw);
    const maxElevH = (9000.0 * this.getEffectiveExag()) / EARTH_RADIUS_M;
    const planes = this.frustumPlanes;

    const evalTile = (z, x, y) => {
      const n = 1 << z;
      const lon0 = ((x / n) * 2 - 1) * PI;
      const lon1 = (((x + 1) / n) * 2 - 1) * PI;
      const my0 = 1 - (2 * (y + 1)) / n;
      const my1 = 1 - (2 * y) / n;
      const lat0 = Math.atan(Math.sinh(PI * my0));
      const lat1 = Math.atan(Math.sinh(PI * my1));

      const clat = (lat0 + lat1) * 0.5;
      const clon = (lon0 + lon1) * 0.5;
      const cosClat = Math.cos(clat);
      const cVec = [cosClat * Math.cos(clon), cosClat * Math.sin(clon), Math.sin(clat)];

      const cLat0 = Math.cos(lat0), sLat0 = Math.sin(lat0);
      const cLat1 = Math.cos(lat1), sLat1 = Math.sin(lat1);
      const cLon0 = Math.cos(lon0), sLon0 = Math.sin(lon0);
      const cLon1 = Math.cos(lon1), sLon1 = Math.sin(lon1);
      const p00 = [cLat0 * cLon0, cLat0 * sLon0, sLat0];
      const p10 = [cLat0 * cLon1, cLat0 * sLon1, sLat0];
      const p01 = [cLat1 * cLon0, cLat1 * sLon0, sLat1];
      const p11 = [cLat1 * cLon1, cLat1 * sLon1, sLat1];
      const cornerDist = (pt) => Math.hypot(pt[0] - cVec[0], pt[1] - cVec[1], pt[2] - cVec[2]);
      const rCorner = Math.max(cornerDist(p00), cornerDist(p10), cornerDist(p01), cornerDist(p11));
      const rBound = rCorner + maxElevH + 0.015 / n + 0.002;

      if (z >= 2) {
        const tileRad = Math.max(lat1 - lat0, (lon1 - lon0) * cosClat) * 0.78;
        const dotC = dot3(cVec, eye) / dEye;
        if (dotC + Math.sin(Math.min(PI * 0.49, tileRad)) < horizonCos) return null;

        for (let i = 0; i < 6; i++) {
          const pl = planes[i];
          if (pl[0] * cVec[0] + pl[1] * cVec[1] + pl[2] * cVec[2] + pl[3] < -rBound) {
            return null;
          }
        }
      }

      const nearLat = clamp(eyeLat, lat0, lat1);
      const halfLon = (lon1 - lon0) * 0.5;
      const dEyeLon = ((((eyeLon - clon + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI;
      const nearLon = clon + clamp(dEyeLon, -halfLon, halfLon);
      const cosNearLat = Math.cos(nearLat);
      const nearPt = [cosNearLat * Math.cos(nearLon), cosNearLat * Math.sin(nearLon), Math.sin(nearLat)];
      const distToTile = Math.max(
        0.0015,
        Math.hypot(eye[0] - nearPt[0], eye[1] - nearPt[1], eye[2] - nearPt[2])
      );
      const depthOf = (pt) =>
        (pt[0] - eye[0]) * fwd[0] + (pt[1] - eye[1]) * fwd[1] + (pt[2] - eye[2]) * fwd[2];
      let zCamMin = Infinity;
      for (const pt of [cVec, nearPt, p00, p10, p01, p11]) {
        const d = depthOf(pt);
        if (d > 0.0015 && d < zCamMin) zCamMin = d;
      }
      if (!Number.isFinite(zCamMin)) zCamMin = distToTile;
      zCamMin = Math.max(Math.max(0.0015, safeDist * 0.28), zCamMin);

      const tileCos = Math.max(0.28, cosClat);
      let desiredZ;
      if (obliqueT <= 0.001) {
        if (zCamMin > safeDist * 1.5) {
          const dLimb = Math.log2((tileCos / cosRef) * (safeDist / zCamMin));
          desiredZ = clamp(zCenter + Math.round(dLimb), 1, zCenter);
        } else {
          desiredZ = zCenter;
        }
      } else {
        const effDist = safeDist + (zCamMin - safeDist) * obliqueT;
        const effCos = cosRef + (tileCos - cosRef) * obliqueT;
        const deltaZ = Math.log2((effCos / cosRef) * (safeDist / effDist));
        desiredZ = clamp(zCenter + Math.round(deltaZ), 1, Math.min(9, zCenter + 1));
      }

      const distToTarget = Math.hypot(target[0] - cVec[0], target[1] - cVec[1], target[2] - cVec[2]);
      const canSplit = z < desiredZ && z < 9;
      const prio = canSplit ? (desiredZ - z) * 10.0 + 1.0 / (distToTarget + 0.05) : -1;
      return { z, x, y, canSplit, prio, distToTile, distToTarget };
    };

    const nodes = [];
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const t = evalTile(1, x, y);
        if (t) nodes.push(t);
      }
    }

    const MAX_TILES = 220;
    while (nodes.length + 3 <= MAX_TILES) {
      let bestIdx = -1;
      let bestPrio = 0;
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].canSplit && nodes[i].prio > bestPrio) {
          bestPrio = nodes[i].prio;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      const parent = nodes[bestIdx];
      nodes[bestIdx] = nodes[nodes.length - 1];
      nodes.pop();
      const cz = parent.z + 1;
      const cx0 = parent.x * 2;
      const cy0 = parent.y * 2;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const child = evalTile(cz, cx0 + dx, cy0 + dy);
          if (child) nodes.push(child);
        }
      }
    }

    nodes.sort((a, b) => a.distToTarget - b.distToTarget);
    return nodes.map((t) => [t.z, t.x, t.y]);
  }

  stopMotion() {
    this.animKey = 0;
    this.spin = false;
    this._zoomAnimActive = false;
    this._zoomAnchorUnit = null;
    this._zoomCursorXY = null;
    this._inertiaActive = false;
    this._angSpeed = 0;
    this._wheelSettleAt = 0;
    this._motionSettleAt = 0;
    clearTimeout(this._wheelTimer);
    clearTimeout(this._motionTimer);
    if (this.callbacks.onSpinChange) this.callbacks.onSpinChange(false);
  }

  toggleSpin(requestRender) {
    if (this.spin) {
      this.stopMotion();
      requestRender();
      return;
    }
    this.stopMotion();
    this.spin = true;
    this.spinAt = performance.now();
    if (this.callbacks.onSpinChange) this.callbacks.onSpinChange(true);
    const tick = (now) => {
      if (!this.spin) return;
      const dt = Math.min(80, now - this.spinAt);
      this.spinAt = now;
      this.lon = wrapLon(this.lon + dt * 0.005 * Math.min(1, this.dist * 0.5));
      requestRender();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  _startZoomLoop(requestRender) {
    if (this._zoomAnimActive) return;
    this._zoomAnimActive = true;
    this._zoomLastAt = performance.now();
    const stepWheelZoom = (now) => {
      if (!this._zoomAnimActive) return;
      const dt = Math.min(0.05, Math.max(0.004, (now - this._zoomLastAt) * 0.001));
      this._zoomLastAt = now;
      const alpha = 1.0 - Math.exp(-16.0 * dt);
      const prevDist = this.dist;
      const curLog = Math.log(Math.max(0.0042, prevDist));
      const tgtLog = Math.log(Math.max(0.0042, this._zoomTargetDist));
      const nextLog = curLog + (tgtLog - curLog) * alpha;
      this.dist = clamp(Math.exp(nextLog), 0.0042, 8.5);

      const zoomingIn = this._zoomTargetDist < prevDist - 1e-6;
      if (!zoomingIn && this.dist > 1.25 && this.pitch > 16) {
        const maxP = clamp(72 - ((this.dist - 1.25) / 1.4) * 52, 16, 72);
        if (this.pitch > maxP) {
          this.pitch = this.pitch + (maxP - this.pitch) * Math.min(1, alpha * 1.3);
          if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
        }
      }

      if (this._zoomAnchorUnit && this._zoomCursorXY && (zoomingIn || this.dist < 1.55)) {
        const curR = 1.0 + (Math.max(0.0, this._zoomAnchorElevM) * this.getEffectiveExag()) / EARTH_RADIUS_M;
        this.solveAnchorPan(this._zoomAnchorUnit, curR, this._zoomCursorXY[0], this._zoomCursorXY[1], 2);
      }

      if (Math.abs(tgtLog - nextLog) < 0.002) {
        this.dist = this._zoomTargetDist;
        if (this._zoomAnchorUnit && this._zoomCursorXY && (zoomingIn || this.dist < 1.55)) {
          const curR = 1.0 + (Math.max(0.0, this._zoomAnchorElevM) * this.getEffectiveExag()) / EARTH_RADIUS_M;
          this.solveAnchorPan(this._zoomAnchorUnit, curR, this._zoomCursorXY[0], this._zoomCursorXY[1], 2);
        }
        this._zoomAnimActive = false;
        this._zoomAnchorUnit = null;
        this._zoomCursorXY = null;
        this._wheelSettleAt = 0;
        requestRender();
        return;
      }
      this._wheelSettleAt = now + 90;
      requestRender();
      requestAnimationFrame(stepWheelZoom);
    };
    requestAnimationFrame(stepWheelZoom);
  }

  zoomBy(factor, cursorXY = null) {
    if (this.spin || this.animKey !== 0) {
      this.animKey = 0;
      this.spin = false;
      if (this.callbacks.onSpinChange) this.callbacks.onSpinChange(false);
    }
    this._inertiaActive = false;
    const baseTarget = this._zoomAnimActive ? this._zoomTargetDist : this.dist;
    this._zoomTargetDist = clamp(baseTarget * factor, 0.0042, 8.5);
    if (!cursorXY) {
      this._zoomAnchorUnit = null;
      this._zoomCursorXY = null;
    }
    this._wheelSettleAt = performance.now() + 180;
    clearTimeout(this._wheelTimer);
    if (this._requestRender) {
      this._wheelTimer = setTimeout(() => {
        this._wheelSettleAt = 0;
        this._requestRender?.();
      }, 200);
      this._startZoomLoop(this._requestRender);
    }
  }

  flyTo(lat, lon, dist, pitch = this.pitch, heading = this.heading, ms = 720, onStartFly = null, requestRender = null) {
    this.stopMotion();
    const destZ = this.getCenterZoom(lat, dist);
    if (onStartFly) onStartFly(lat, lon, destZ, dist);
    const start = performance.now();
    const key = (this.animKey = start + Math.random());
    const a0 = this.lat;
    const a1 = clamp(lat, -89.85, 89.85);
    const startLon = wrapLon(this.lon);
    const targetLon = wrapLon(lon);
    const dLon = ((targetLon - startLon + 540) % 360) - 180;
    const d0 = Math.max(0.0042, this.dist);
    const d1 = clamp(dist, 0.0042, 8.5);
    const p0 = this.pitch;
    const p1 = clamp(pitch, 0, 72);
    const h0 = wrapLon(this.heading);
    const h1 = wrapLon(heading);
    const dHead = ((h1 - h0 + 540) % 360) - 180;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const dur = reduced ? 1 : Math.max(1, ms);
    const step = (now) => {
      if (this.animKey !== key) return;
      const t = clamp((now - start) / dur, 0, 1);
      const s = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.lat = a0 + (a1 - a0) * s;
      this.lon = wrapLon(startLon + dLon * s);
      this.dist = d0 * Math.pow(d1 / d0, s);
      this.pitch = p0 + (p1 - p0) * s;
      this.heading = wrapLon(h0 + dHead * s);
      if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
      if (requestRender) requestRender();
      if (t < 1) requestAnimationFrame(step);
      else {
        this.animKey = 0;
        if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
        if (requestRender) requestRender();
      }
    };
    requestAnimationFrame(step);
  }

  bindInputs(targetEl, stageEl, requestRender, opts = {}) {
    this._requestRender = requestRender;
    this._sampleElevFn = opts.sampleElevFn || null;
    this._onStartFly = opts.onStartFly || null;

    this.dragMap = new Map();
    let startXY = null;
    let swipe = false;
    let tiltMode = false;
    let wasMovingOnDown = false;
    let grabAnchorUnit = null;
    let grabAnchorR = 1.0;
    let multiState = null;
    let lastMoveAt = 0;
    let clickTimer = 0;

    let stageRect = stageEl.getBoundingClientRect();
    const updateStageRect = () => { stageRect = stageEl.getBoundingClientRect(); };
    window.addEventListener('resize', updateStageRect, { passive: true });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(updateStageRect).observe(stageEl);
    }
    const relXY = (e) => [e.clientX - stageRect.left, e.clientY - stageRect.top];
    const computeMulti = () => {
      const [a, b] = this.dragMap.values();
      return {
        span: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])),
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
        midX: 0.5 * (a[0] + b[0]),
        midY: 0.5 * (a[1] + b[1]),
      };
    };

    const startInertia = () => {
      const minThresh = Math.max(0.004, this.dist * 0.02);
      if (this._angSpeed < minThresh) {
        this._inertiaActive = false;
        this._angSpeed = 0;
        return;
      }
      this._inertiaActive = true;
      this._inertiaLastAt = performance.now();
      const stepInertia = (now) => {
        if (!this._inertiaActive || this.dragMap.size > 0 || this.animKey !== 0) {
          this._inertiaActive = false;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.004, (now - this._inertiaLastAt) * 0.001));
        this._inertiaLastAt = now;
        const decay = Math.exp(-8.5 * dt);
        this._applySphericalRotation(this._angAxis, Math.min(0.25, this._angSpeed * dt));
        this._angSpeed *= decay;
        if (this._angSpeed < Math.max(0.0025, this.dist * 0.01)) {
          this._inertiaActive = false;
          this._angSpeed = 0;
          requestRender();
          return;
        }
        requestRender();
        requestAnimationFrame(stepInertia);
      };
      requestAnimationFrame(stepInertia);
    };

    targetEl.addEventListener('contextmenu', (e) => e.preventDefault());
    targetEl.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });

    targetEl.addEventListener('pointerdown', (e) => {
      wasMovingOnDown = this.animKey !== 0 || this._inertiaActive;
      this.stopMotion();
      if (this.callbacks.onHoverOut) this.callbacks.onHoverOut();
      try { targetEl.setPointerCapture(e.pointerId); } catch {}
      const q = relXY(e);
      this.dragMap.set(e.pointerId, q);
      swipe = this.dragMap.size > 1;
      tiltMode = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.altKey;
      startXY = q;
      this._angSpeed = 0;
      lastMoveAt = performance.now();
      grabAnchorUnit = null;
      grabAnchorR = 1.0;

      if (this.dragMap.size === 2) {
        this._angSpeed = 0;
        multiState = computeMulti();
      } else if (this.dragMap.size === 1 && !tiltMode) {
        this.update();
        const ll = this.screenToLatLon(q[0], q[1], true, this._sampleElevFn);
        if (ll) {
          const h = typeof this._sampleElevFn === 'function' ? this._sampleElevFn(ll[0], ll[1]) : 0;
          const r = 1.0 + (Math.max(0.0, Number.isFinite(h) ? h : 0.0) * this.getEffectiveExag()) / EARTH_RADIUS_M;
          const rayCheck = this.screenRayToSphereUnit(q[0], q[1], r);
          if (rayCheck && rayCheck.grazing >= 0.16) {
            grabAnchorUnit = latLonToUnit(ll[0], ll[1]);
            grabAnchorR = r;
          }
        }
      }
    });

    targetEl.addEventListener('pointermove', (e) => {
      const [x, y] = relXY(e);
      const prevPt = this.dragMap.get(e.pointerId);
      if (!prevPt) {
        if (e.pointerType !== 'touch' && this.dragMap.size === 0 && this.callbacks.onHover) {
          this.callbacks.onHover(x, y);
        }
        return;
      }

      this.dragMap.set(e.pointerId, [x, y]);
      if (this.dragMap.size >= 2) {
        swipe = true;
        const cur = computeMulti();
        if (multiState) {
          const factor = multiState.span / cur.span;
          this.dist = clamp(this.dist * factor, 0.0042, 8.5);
          if (factor > 1.0 && this.dist > 1.25 && this.pitch > 16) {
            const maxP = clamp(72 - ((this.dist - 1.25) / 1.4) * 52, 16, 72);
            if (this.pitch > maxP) {
              this.pitch = maxP;
              if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
            }
          }
          let dAng = (cur.angle - multiState.angle) * DEG;
          if (dAng > 180) dAng -= 360;
          if (dAng < -180) dAng += 360;
          if (Math.abs(dAng) < 25) {
            this.heading = wrapLon(this.heading - dAng);
            if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
          }
          const mdx = cur.midX - multiState.midX;
          const mdy = cur.midY - multiState.midY;
          if (Math.abs(factor - 1) < 0.035 && Math.abs(dAng) < 3.0 && Math.abs(mdy) > Math.abs(mdx) * 1.4) {
            this.pitch = clamp(this.pitch - mdy * 0.28, 0, 72);
            if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
          } else if (Math.abs(mdx) + Math.abs(mdy) > 0) {
            this.applyTangentPan(mdx, mdy);
          }
        }
        multiState = cur;
        this._motionSettleAt = performance.now() + 140;
        clearTimeout(this._motionTimer);
        this._motionTimer = setTimeout(() => requestRender(), 155);
        requestRender();
        return;
      }

      const swipeThresh = e.pointerType === 'touch' ? 10 : 4;
      if (Math.hypot(x - startXY[0], y - startXY[1]) > swipeThresh) swipe = true;
      if (!swipe) return;

      const now = performance.now();
      const dtSec = Math.max(0.004, Math.min(0.08, (now - lastMoveAt) * 0.001));
      lastMoveAt = now;
      this._motionSettleAt = now + 140;
      clearTimeout(this._motionTimer);
      this._motionTimer = setTimeout(() => requestRender(), 155);
      const dx = x - prevPt[0];
      const dy = y - prevPt[1];

      if (tiltMode) {
        this.heading = wrapLon(this.heading - dx * 0.30);
        this.pitch = clamp(this.pitch - dy * 0.28, 0, 72);
        if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
      } else {
        const prevTarget = latLonToUnit(this.lat, this.lon);
        let solved = false;
        if (grabAnchorUnit) {
          solved = this.solveAnchorPan(grabAnchorUnit, grabAnchorR, x, y, 3);
          if (!solved) grabAnchorUnit = null;
        }
        if (!solved) {
          this.applyTangentPan(dx, dy);
        }
        const curTarget = latLonToUnit(this.lat, this.lon);
        const stepC = cross3(prevTarget, curTarget);
        const stepSin = Math.hypot(stepC[0], stepC[1], stepC[2]);
        const stepCos = clamp(dot3(prevTarget, curTarget), -1, 1);
        const stepAng = Math.atan2(stepSin, stepCos);
        if (stepSin > 1e-8 && stepAng > 1e-8) {
          const instSpd = Math.min(3.2, stepAng / dtSec);
          const ax = [stepC[0] / stepSin, stepC[1] / stepSin, stepC[2] / stepSin];
          const wx = this._angAxis[0] * this._angSpeed * 0.45 + ax[0] * instSpd * 0.55;
          const wy = this._angAxis[1] * this._angSpeed * 0.45 + ax[1] * instSpd * 0.55;
          const wz = this._angAxis[2] * this._angSpeed * 0.45 + ax[2] * instSpd * 0.55;
          const wNorm = Math.hypot(wx, wy, wz);
          if (wNorm > 1e-8) {
            this._angAxis = [wx / wNorm, wy / wNorm, wz / wNorm];
            this._angSpeed = Math.min(3.2, wNorm);
          }
        } else {
          this._angSpeed *= 0.45;
        }
      }
      requestRender();
    });

    const endDrag = (e) => {
      if (!this.dragMap.has(e.pointerId)) return;
      const wasSwipe = swipe;
      this.dragMap.delete(e.pointerId);
      if (this.dragMap.size === 1) {
        // Re-anchor cleanly if one of two touch fingers lifted
        const [remPt] = this.dragMap.values();
        startXY = remPt;
        grabAnchorUnit = null;
        multiState = null;
        this._angSpeed = 0;
      }
      if (this.dragMap.size === 0) {
        multiState = null;
        grabAnchorUnit = null;
        this._motionSettleAt = 0;
        clearTimeout(this._motionTimer);
      }
      if (e.type === 'pointerup' && !wasSwipe && !wasMovingOnDown && this.dragMap.size === 0 && this.callbacks.onPick && e.button === 0) {
        const [x, y] = relXY(e);
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
          clickTimer = 0;
          this.callbacks.onPick(x, y);
        }, 200);
      } else if (e.type === 'pointerup' && wasSwipe && !tiltMode && this.dragMap.size === 0 && performance.now() - lastMoveAt < 55) {
        startInertia();
      }
      requestRender();
    };
    targetEl.addEventListener('pointerup', endDrag);
    targetEl.addEventListener('pointercancel', endDrag);
    targetEl.addEventListener('pointerleave', () => {
      if (this.callbacks.onHoverOut) this.callbacks.onHoverOut();
    });

    targetEl.addEventListener('dblclick', (e) => {
      if (e.button !== 0) return;
      clearTimeout(clickTimer);
      clickTimer = 0;
      const [mx, my] = relXY(e);
      this.update();
      const ll = this.screenToLatLon(mx, my, true, this._sampleElevFn);
      if (!ll) return;
      const nextDist = clamp(this.dist * 0.45, 0.0042, 8.5);
      this.flyTo(ll[0], ll[1], nextDist, this.pitch, this.heading, 480, this._onStartFly, requestRender);
    });

    targetEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.callbacks.onHoverOut) this.callbacks.onHoverOut();
      if (this.spin || this.animKey !== 0) {
        this.animKey = 0;
        this.spin = false;
        if (this.callbacks.onSpinChange) this.callbacks.onSpinChange(false);
      }
      this._inertiaActive = false;

      const modeMult = e.deltaMode === 1 ? 28.0 : e.deltaMode === 2 ? 320.0 : 1.0;
      const dyNorm = e.deltaY * modeMult;
      const gain = e.ctrlKey ? 0.0085 : 0.00145;
      const k = Math.exp(clamp(dyNorm * gain, -0.55, 0.55));
      const [mx, my] = relXY(e);

      const movedCursor = !this._zoomCursorXY || Math.hypot(mx - this._zoomCursorXY[0], my - this._zoomCursorXY[1]) > 4;
      if (!this._zoomAnimActive || movedCursor || !this._zoomAnchorUnit) {
        this.update();
        const ll = this.screenToLatLon(mx, my, true, this._sampleElevFn);
        if (ll) {
          const h = typeof this._sampleElevFn === 'function' ? this._sampleElevFn(ll[0], ll[1]) : 0;
          const elevM = Math.max(0.0, Number.isFinite(h) ? h : 0.0);
          const r = 1.0 + (elevM * this.getEffectiveExag()) / EARTH_RADIUS_M;
          const rayCheck = this.screenRayToSphereUnit(mx, my, r);
          if (rayCheck && rayCheck.grazing >= 0.12) {
            this._zoomAnchorUnit = latLonToUnit(ll[0], ll[1]);
            this._zoomAnchorR = r;
            this._zoomAnchorElevM = elevM;
          } else {
            this._zoomAnchorUnit = null;
          }
        } else {
          this._zoomAnchorUnit = null;
        }
      }
      this._zoomCursorXY = [mx, my];
      this.zoomBy(k, this._zoomCursorXY);
    }, { passive: false });

    targetEl.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        this.stopMotion();
        if (e.key === 'ArrowLeft') this.heading = wrapLon(this.heading + 6);
        else if (e.key === 'ArrowRight') this.heading = wrapLon(this.heading - 6);
        else if (e.key === 'ArrowUp') this.pitch = clamp(this.pitch + 5, 0, 72);
        else if (e.key === 'ArrowDown') this.pitch = clamp(this.pitch - 5, 0, 72);
        if (this.callbacks.onCameraChange) this.callbacks.onCameraChange();
        requestRender();
        return;
      }
      const stepRad = clamp(this.dist * 10, 0.05, 18) * RAD;
      let moveFwd = 0;
      let moveRight = 0;
      if (e.key === 'ArrowLeft') moveRight = -1;
      else if (e.key === 'ArrowRight') moveRight = 1;
      else if (e.key === 'ArrowUp') moveFwd = 1;
      else if (e.key === 'ArrowDown') moveFwd = -1;
      if (moveFwd !== 0 || moveRight !== 0) {
        e.preventDefault();
        this.stopMotion();
        const { target, lookHoriz, rightVec } = this._tangentFrame();
        const dir = norm3([
          lookHoriz[0] * moveFwd + rightVec[0] * moveRight,
          lookHoriz[1] * moveFwd + rightVec[1] * moveRight,
          lookHoriz[2] * moveFwd + rightVec[2] * moveRight,
        ]);
        const axis = norm3(cross3(target, dir));
        this._applySphericalRotation(axis, stepRad);
        requestRender();
        return;
      }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); this.zoomBy(0.65); }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); this.zoomBy(1.54); }
    });
  }
}
