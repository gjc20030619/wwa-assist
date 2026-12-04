"use strict";
const cv = document.getElementById("cv");
const ctx = cv.getContext("2d");
let placing = false;
const tween = {
  arrow: {
    target: null,
    shown: null
  },
  view: {
    target: null,
    shown: null,
    conf: 0,
    width: 0,
    at: 0
  }
};
let animationFrame = 0;
const RED = "#ff2f2f";
const RED_DEEP = "#c4121d";
const RED_TIP = "#ff5a48";
const RED_SOFT = "rgba(255, 47, 47, 0.72)";
const SNOW = "rgba(255, 255, 255, 0.96)";
const GREEN = "#35d96b";
const GREEN_LIGHT = "#93f7b4";
const GREEN_DEEP = "#1fae52";
const GREEN_EDGE = "rgba(4, 36, 17, 0.8)";
const SHADE = "rgba(0, 0, 0, 0.5)";

function advance(t) {
  if (t.shown === null || t.target === null) return false;
  const d = shortAngle(t.target, t.shown);
  if (Math.abs(d) < 0.25) {
    t.shown = t.target;
    return false;
  }
  t.shown = (t.shown + d * 0.45 + 360) % 360;
  return true;
}
const SIGHT_STALE_MS = 1500;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function radius(w, h) {
  return Math.min(w, h) / 2 * 0.86;
}

function rescale() {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sketch();
}

function setTarget(key, deg) {
  const t = tween[key];
  t.target = deg;
  if (t.shown === null || Math.abs(shortAngle(deg, t.shown)) > 90) {
    t.shown = deg;
    sketch();
    return;
  }
  if (!animationFrame) animationFrame = requestAnimationFrame(step);
}

function shortAngle(a, b) {
  return (a - b + 540) % 360 - 180;
}

function sketch() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const r = radius(w, h);
  if (placing) sketchRing(cx, cy, r);
  const v = tween.view;
  if (v.shown !== null && Date.now() - v.at < SIGHT_STALE_MS) {
    sketchViewBow(cx, cy, r, v.shown, v.conf, v.width);
  }
  if (tween.arrow.shown !== null) sketchArrow(cx, cy, r, tween.arrow.shown);
}

function sketchArrow(cx, cy, r, deg) {
  const dpr = window.devicePixelRatio || 1;
  const a = (deg - 90) * Math.PI / 180;
  const tipX = r * 0.9;
  const tailX = r * 0.4;
  const headL = Math.max(13, r * 0.24);
  const headW = headL * 0.56;
  const barbX = tipX - headL;
  const neckX = tipX - headL * 0.74;
  const neckW = Math.max(2.6, headL * 0.2);
  const tailW = neckW * 0.45;
  const outline = clamp(r * 0.02, 1.5, 3.5);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(tailX, -tailW);
  ctx.lineTo(neckX, -neckW);
  ctx.lineTo(barbX, -headW);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(barbX, headW);
  ctx.lineTo(neckX, neckW);
  ctx.lineTo(tailX, tailW);
  ctx.closePath();
  ctx.shadowColor = SHADE;
  ctx.shadowBlur = clamp(r * 0.06, 3, 12) * dpr;
  ctx.shadowOffsetY = dpr;
  ctx.strokeStyle = SNOW;
  ctx.lineWidth = outline * 2;
  ctx.stroke();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  const g = ctx.createLinearGradient(tailX, 0, tipX, 0);
  g.addColorStop(0, RED_DEEP);
  g.addColorStop(0.55, RED);
  g.addColorStop(1, RED_TIP);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.17)";
  ctx.fillRect(tailX - outline, -headW - outline, tipX - tailX + outline * 2, headW + outline);
  ctx.restore();
}

function sketchRing(cx, cy, r) {
  ctx.save();
  ctx.setLineDash([6, 7]);
  ctx.strokeStyle = RED_SOFT;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = RED_SOFT;
  ctx.beginPath();
  ctx.moveTo(cx - 9, cy);
  ctx.lineTo(cx + 9, cy);
  ctx.moveTo(cx, cy - 9);
  ctx.lineTo(cx, cy + 9);
  ctx.stroke();
  ctx.restore();
}

function sketchViewBow(cx, cy, r, deg, conf, width) {
  const dpr = window.devicePixelRatio || 1;
  const half = Math.max(18, Math.min(34, (width > 0 ? width : 60) * 0.45));
  const halfRad = half * Math.PI / 180;
  const mid = (deg - 90) * Math.PI / 180;
  const lw = Math.max(4.5, r * 0.085);
  const edge = clamp(r * 0.013, 1.25, 2.5);
  const alpha = 0.5 + 0.5 * clamp(conf, 0, 1);
  const tickH = Math.max(0, Math.min(lw * 0.85, r * 0.15 - lw / 2 - edge));
  const tickHalf = lw * 1.5 / r;
  const thick = t => {
    const k = clamp((Math.abs(t) / halfRad - 0.4) / 0.6, 0, 1);
    return lw * (1 - 0.55 * k * k * (3 - 2 * k));
  };
  const outerR = t => {
    const u = Math.max(0, 1 - Math.abs(t) / tickHalf);
    return r + thick(t) / 2 + tickH * u * u;
  };
  const innerR = t => r - thick(t) / 2;
  const n = Math.ceil(half);
  const ts = [];
  for (let i = 0; i <= n; i += 1) ts.push(-halfRad + 2 * halfRad * i / n);
  for (let i = -8; i <= 8; i += 1) ts.push(tickHalf * i / 8);
  ts.sort((p, q) => p - q);
  const capR = thick(halfRad) / 2;
  const a0 = mid - halfRad;
  const a1 = mid + halfRad;
  ctx.beginPath();
  for (let i = 0; i < ts.length; i += 1) {
    const ro = outerR(ts[i]);
    const x = cx + Math.cos(mid + ts[i]) * ro;
    const y = cy + Math.sin(mid + ts[i]) * ro;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.arc(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, capR, a1, a1 + Math.PI);
  for (let i = ts.length - 1; i >= 0; i -= 1) {
    const ri = innerR(ts[i]);
    ctx.lineTo(cx + Math.cos(mid + ts[i]) * ri, cy + Math.sin(mid + ts[i]) * ri);
  }
  ctx.arc(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, capR, a0 + Math.PI, a0 + Math.PI * 2);
  ctx.closePath();
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineJoin = "round";
  ctx.shadowColor = SHADE;
  ctx.shadowBlur = clamp(r * 0.05, 3, 10) * dpr;
  ctx.strokeStyle = GREEN_EDGE;
  ctx.lineWidth = edge * 2;
  ctx.stroke();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  const g = ctx.createRadialGradient(cx, cy, r - lw / 2, cx, cy, r + lw / 2 + tickH);
  g.addColorStop(0, GREEN_LIGHT);
  g.addColorStop(0.45, GREEN);
  g.addColorStop(1, GREEN_DEEP);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

function step() {
  const arrowMoving = advance(tween.arrow);
  const viewMoving = advance(tween.view);
  sketch();
  animationFrame = arrowMoving || viewMoving ? requestAnimationFrame(step) : 0;
}
let viewExpireTimer = 0;

function touchView() {
  tween.view.at = Date.now();
  clearTimeout(viewExpireTimer);
  viewExpireTimer = setTimeout(sketch, SIGHT_STALE_MS + 50);
}
window.addEventListener("resize", rescale);
window.overlayApi.onBearing(envelope => {
  if (!envelope) return;
  if (envelope.clear || envelope.clearAngle) {
    Object.assign(tween.arrow, {
      target: null,
      shown: null
    });
  }
  if (envelope.clear || envelope.clearView) {
    clearTimeout(viewExpireTimer);
    Object.assign(tween.view, {
      target: null,
      shown: null,
      at: 0
    });
  }
  if (envelope.clear || envelope.clearAngle || envelope.clearView) {
    if (tween.arrow.target === null && tween.view.target === null) {
      cancelAnimationFrame(animationFrame);
      animationFrame = 0;
    }
    sketch();
  }
  if (!envelope.hold && typeof envelope.angle === "number") {
    setTarget("arrow", envelope.angle);
  }
  if (typeof envelope.view === "number") {
    tween.view.conf = envelope.viewConfidence || 0;
    tween.view.width = envelope.viewWidth || 0;
    setTarget("view", envelope.view);
    touchView();
  }
});
window.overlayApi.onMode(mode => {
  placing = mode === "place";
  document.body.classList.toggle("repositioning", placing);
  sketch();
});
rescale();
