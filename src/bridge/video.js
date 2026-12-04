"use strict";
const {ipcRenderer} = require("electron");
try {
  const notify = on => ipcRenderer.sendToHost("want-window-fullscreen", on);
  Element.prototype.requestFullscreen = function requestFullscreen() {
    notify(true);
    return Promise.resolve();
  };
  Element.prototype.webkitRequestFullscreen = Element.prototype.requestFullscreen;
  Element.prototype.mozRequestFullScreen = Element.prototype.requestFullscreen;
  document.exitFullscreen = function exitFullscreen() {
    notify(false);
    return Promise.resolve();
  };
  document.webkitExitFullscreen = document.exitFullscreen;
  document.mozCancelFullScreen = document.exitFullscreen;
} catch {}
let video = null;
let cleanOn = false;
let cleanStyle = null;
let videoOnly = false;
let videoOnlyStyle = null;
let cinemaSession = 0;

function addedVideo(records) {
  for (const {addedNodes} of records) {
    for (const node of addedNodes) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      if (node.matches("video") || node.firstElementChild && node.querySelector("video")) return true;
    }
  }
  return false;
}
let playbackPrefs = regularizePlaybackPrefs();
let playbackInit = {
  video: null,
  src: "",
  ready: false
};
let applyingPlaybackPrefs = 0;
let pendingPlay = false;
let lastReportedPlayback = null;
let playbackToken = 0;
let playbackGate = 0;
let projectionOptions = null;
let projectionTimer = null;
let projectionWaiting = false;
let projectionReadySource = "";
let projectionLastState = "";
const playbackUserControls = new Set();
try {
  const initial = ipcRenderer.sendSync("player:settings");
  playbackPrefs = regularizePlaybackPrefs(initial);
  playbackToken = initial && initial.token;
  videoOnly = !!(initial && initial.videoOnly);
  cinemaSession = initial?.immersionSession || 0;
  projectionOptions = initial?.projection || null;
} catch {}

function angDiff(a, b) {
  return (a - b + 540) % 360 - 180;
}

function attach(msg) {
  if (!msg || typeof msg !== "object") return;
  if (video && !video.isConnected) tie(null);
  if (msg.cmd === "preferences") {
    attachIncomingPlaybackPreferences(msg);
    return;
  }
  if (msg.cmd === "projection") {
    if (msg.token === playbackToken) setProjectionOptions(msg.options);
    return;
  }
  if (msg.cmd === "presentation") {
    if (msg.token !== playbackToken) return;
    cinemaSession = msg.immersionSession;
    setVideoOnly(!!msg.videoOnly);
    return;
  }
  if (msg.cmd === "rate" || msg.cmd === "volume" || msg.cmd === "mute") {
    let touch;
    if (msg.cmd === "rate") touch = {
      playbackRate: clamp(Number(msg.value) || 1, 0.25, 3)
    }; else if (msg.cmd === "mute") touch = {
      muted: !!msg.value
    }; else {
      const volume = clamp(Number(msg.value) || 0, 0, 1) * 100;
      touch = {
        volume,
        muted: volume === 0
      };
    }
    savePeerPlaybackPreference(touch);
    attachIncomingPlaybackPreferences(playbackPrefs);
    push(true);
    return;
  }
  if (msg.cmd === "play" && !video) pendingPlay = true;
  if (msg.cmd === "pause") pendingPlay = false;
  if (msg.cmd === "autocenter-discard") {
    if (msg.layoutId === HEADING.layoutId && msg.revision === HEADING.revision && !HEADING.auto.active) {
      resetAutoCenter("结果未保存");
    }
    return;
  }
  if (msg.cmd === "autocenter") {
    if (!video) tie(pickVideo());
    const reason = !video ? "no-video" : video.paused || video.ended ? "paused" : !HEADING.enabled ? "disabled" : !HEADING.roi ? "no-roi" : "";
    if (reason) finishAutoCenter({
      ok: false,
      reason
    }, true); else beginAutoCenter();
    return;
  }
  if (msg.cmd === "clean") {
    setClean(!!msg.on);
    return;
  }
  if (msg.cmd === "bearing") {
    setHeading(msg);
    return;
  }
  if (msg.cmd === "video-rect") {
    if (!video) tie(pickVideo());
    ipcRenderer.sendToHost("video-rect", videoRectInfo());
    return;
  }
  if (msg.cmd === "ping") {
    if (!video) tie(pickVideo());
    push(true);
    return;
  }
  if (!video) {
    tie(pickVideo());
    if (!video) return;
  }
  switch (msg.cmd) {
    case "toggle":
      if (video.paused || video.ended) safePlay(); else video.pause();
      break;
    case "play":
      safePlay();
      break;
    case "pause":
      video.pause();
      break;
    case "seek":
      {
        const t = Number(msg.value) || 0;
        video.currentTime = clamp(t, 0, video.duration || 1000000000);
        break;
      }
    case "seekBy":
      {
        const t = video.currentTime + (Number(msg.value) || 0);
        video.currentTime = clamp(t, 0, video.duration || 1000000000);
        break;
      }
    default:
      break;
  }
  push(true);
}

function attachIncomingPlaybackPreferences(raw) {
  playbackPrefs = regularizePlaybackPrefs(raw);
  if (video) {
    gatePlayback(video);
    if (!video.paused && !video.ended && video.readyState >= 3) notifyPlaybackReady(video);
    if (playbackInit.ready) {
      attachPlaybackPreferences(video);
      lastReportedPlayback = {
        volume: Math.round((Number(video.volume) || 0) * 10000) / 100,
        muted: !!video.muted,
        playbackRate: Number(video.playbackRate) || 1
      };
    }
  }
}

function attachPlaybackPreferences(v) {
  if (!v) return;
  const p = playbackPrefs;
  applyingPlaybackPrefs += 1;
  try {
    if (p.muted && !v.muted) v.muted = true;
    if (v.defaultPlaybackRate !== p.playbackRate) v.defaultPlaybackRate = p.playbackRate;
    const effectiveRate = p.temporaryPlaybackRate ?? p.playbackRate;
    if (v.playbackRate !== effectiveRate) v.playbackRate = effectiveRate;
    if (v.volume !== p.volume / 100) v.volume = p.volume / 100;
    if (v.muted !== !!p.muted) v.muted = !!p.muted;
  } catch {} finally {
    applyingPlaybackPrefs -= 1;
  }
}

function autoCenterAttempt(focus5, big, now) {
  const A = HEADING.auto;
  const g = cropCenterWindow(big, focus5, 0.62, 320, A.trim.x, A.trim.y);
  if (!g) return;
  const r0 = inspect(g.img, g.size, g.step);
  if (!r0 || !(r0.cyans >= 12)) return;
  const blob = largestBlobCenter(g.size);
  if (!blob || blob.area < CENTER_MIN_BLOB) return;
  const c0 = (g.size - 1) / 2;
  const mx = A.trim.x + (blob.x - c0);
  const my = A.trim.y + (blob.y - c0);
  const k = CENTER_KAPPA * Math.sqrt(blob.area);
  if (!(k > 0.5)) return;
  const seen = new Set();
  for (let j = 0; j < CENTER_RING; j += 1) {
    const th = j * 360 / CENTER_RING;
    const rad = th * Math.PI / 180;
    const px = Math.round(mx + k * Math.cos(rad));
    const py = Math.round(my - k * Math.sin(rad));
    const cg = cropCenterWindow(big, focus5, 0.62, 320, px, py);
    if (!cg) continue;
    const r = inspect(cg.img, cg.size, cg.step);
    if (!r.valid || Math.abs(angDiff(r.angle, th)) > CENTER_TOL) continue;
    const rad2 = r.angle * Math.PI / 180;
    const qx = Math.round(mx + k * Math.cos(rad2));
    const qy = Math.round(my - k * Math.sin(rad2));
    const key = qx + "," + qy;
    if (seen.has(key)) continue;
    seen.add(key);
    A.votes.push({
      x: qx,
      y: qy,
      at: now
    });
  }
}

function autoCenterStep(focus6, big, mapPresent, now) {
  const A = HEADING.auto;
  if (!A.active) return;
  if (now >= A.deadline) {
    finishAutoCenter({
      ok: false,
      reason: "timeout"
    });
    return;
  }
  if (!big || !mapPresent) return;
  const cadence = A.manual ? CENTER_TRY_MS : CENTER_BACKGROUND_TRY_MS;
  if (now - A.lastAttemptAt < cadence) return;
  A.lastAttemptAt = now;
  A.attempts += 1;
  autoCenterAttempt(focus6, big, now);
  const lock = judgeAutoCenter(A.votes, now);
  if (!lock) return;
  const dx = lock.x - A.trim.x;
  const dy = lock.y - A.trim.y;
  if (Math.abs(dx) <= CENTER_SNAP_PX && Math.abs(dy) <= CENTER_SNAP_PX) {
    finishAutoCenter({
      ok: true,
      applied: false,
      dx,
      dy,
      votes: lock.n,
      rival: lock.rival
    });
    return;
  }
  const vw = video ? video.videoWidth : 0;
  const vh = video ? video.videoHeight : 0;
  A.trim.x = lock.x;
  A.trim.y = lock.y;
  finishAutoCenter({
    ok: true,
    applied: true,
    dx: lock.x,
    dy: lock.y,
    dcx: vw ? lock.x / vw : 0,
    dcy: vh ? lock.y / vh : 0,
    votes: lock.n,
    rival: lock.rival
  });
}

function beginAutoCenter(now = Date.now(), manual = true) {
  const A = HEADING.auto;
  HEADING.centerPending = false;
  A.active = true;
  A.manual = manual;
  A.trim.x = 0;
  A.trim.y = 0;
  A.votes.length = 0;
  A.attempts = 0;
  A.lastAttemptAt = 0;
  A.deadline = now + CENTER_SESSION_MS;
}
let soleDocumentVideo;

function boot() {
  tie(pickVideo());
  if (projectionOptions) setProjectionOptions(projectionOptions);
  if (videoOnly) setVideoOnly(true);
  if (cleanOn) setClean(cleanOn);
  let lastHref = location.href;
  setInterval(() => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    push(true);
  }, 500);
  setInterval(() => {
    if (hasConfirmedVideo()) return;
    const v = pickVideo();
    if (v && v !== video) tie(v); else if (!v && video && !video.isConnected) tie(null);
  }, 700);
  setInterval(() => {
    if (video && !video.paused) push();
  }, 1000);
}

function centerWindow(focus, scale, cap, offX = 0, offY = 0) {
  if (!video || !video.videoWidth || !video.videoHeight) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const mapR = Math.max(18, focus.r * vw);
  const want = Math.round(clamp(mapR * scale, 64, cap));
  const cx = focus.cx * vw + offX;
  const cy = focus.cy * vh + offY;
  const roomX = 2 * Math.min(cx, vw - cx);
  const roomY = 2 * Math.min(cy, vh - cy);
  const size = Math.max(64, Math.min(want, vw, vh, Math.floor(Math.min(roomX, roomY))));
  const sx = Math.round(cx - size / 2);
  const sy = Math.round(cy - size / 2);
  if (sx < 0 || sy < 0 || sx + size > vw || sy + size > vh) return null;
  return {
    size,
    sx,
    sy,
    step: size > 320 ? 2 : 1
  };
}

function centeredPatch(img, size, width, dx = 0, dy = 0) {
  const x = Math.round((size - width) / 2) + dx;
  const y = Math.round((size - width) / 2) + dy;
  const stride = img.stride ?? size * 4;
  const offset = (img.offset ?? 0) + y * stride + x * 4;
  return {
    data: img.data,
    width,
    height: width,
    stride,
    offset
  };
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
const EVENTS = ["play", "pause", "timeupdate", "durationchange", "loadedmetadata", "ratechange", "volumechange", "ended", "waiting", "playing", "seeking", "seeked", "error", "loadeddata", "canplay", "emptied", "resize", "stalled"];

function cropCenterWindow(big, focus3, scale = 0.62, cap = 320, offX = 0, offY = 0) {
  const w = centerWindow(focus3, scale, cap, offX, offY);
  if (!w) return null;
  const ox = w.sx - big.sx;
  const oy = w.sy - big.sy;
  if (ox < 0 || oy < 0 || ox + w.size > big.size || oy + w.size > big.size) return null;
  const stride = big.img.stride ?? big.size * 4;
  const offset = (big.img.offset ?? 0) + oy * stride + ox * 4;
  return {
    img: {
      data: big.img.data,
      width: w.size,
      height: w.size,
      stride,
      offset
    },
    size: w.size,
    step: w.step
  };
}

function currentSubtitleText() {
  const text = [];
  for (const track of video?.textTracks || []) {
    if (track.kind !== "subtitles" && track.kind !== "captions") continue;
    for (const cue of track.activeCues || []) {
      if (typeof cue.text === "string" && cue.text) text.push(cue.text.slice(0, 500));
      if (text.length >= 4) break;
    }
    if (text.length >= 4) break;
  }
  if (!text.length) {
    const rows = document.querySelectorAll([".bpx-player-subtitle-panel-text", ".bpx-player-subtitle-panel .bpx-player-subtitle-panel-item", ".bilibili-player-video-subtitle-item-text", ".bilibili-player-video-subtitle .subtitle-item-text"].join(", "));
    for (const row of rows) {
      if (!row.getClientRects().length) continue;
      const line = row.textContent.trim();
      if (line) text.push(line.slice(0, 500));
      if (text.length >= 4) break;
    }
  }
  return [...new Set(text)].join("\n").slice(0, 500);
}

function degOf(ux, uy) {
  return (Math.atan2(uy, ux) * 180 / Math.PI + 360) % 360;
}

function finishAutoCenter(result, manual = HEADING.auto.manual) {
  const A = HEADING.auto;
  const wasActive = A.active;
  A.active = false;
  if (!(result && result.ok && result.applied)) {
    A.trim.x = 0;
    A.trim.y = 0;
  }
  const envelope2 = {
    phase: "done",
    ...result,
    manual,
    layoutId: HEADING.layoutId,
    revision: HEADING.revision,
    attempts: A.attempts
  };
  try {
    ipcRenderer.sendToHost("bearing-autocenter", envelope2);
  } catch {}
  if (!wasActive) return;
  if (envelope2.ok) {
    console.log(envelope2.applied ? `[跟跑助手] 自动定心完成：圆心修正 (${envelope2.dx}, ${envelope2.dy})px，得票 ${envelope2.votes}（次优 ${envelope2.rival}）` : "[跟跑助手] 自动定心：学到的支点与当前圆心一致，保持不动");
  } else {
    console.log(`[跟跑助手] 自动定心结束：${envelope2.reason || "失败"}`);
  }
}
for (const type of ["pointerdown", "keydown"]) {
  document.addEventListener(type, notePlaybackUserControl, true);
}
for (const type of ["loadstart", "emptied", "loadedmetadata", "play", "playing"]) {
  document.addEventListener(type, grabPlaybackStart, true);
}
new MutationObserver(records => {
  if (hasConfirmedVideo() && !addedVideo(records)) return;
  const v = pickVideo();
  if (v !== video) tie(v);
}).observe(document, {
  childList: true,
  subtree: true
});

function gatePlayback(v, force = false) {
  if (!v) return;
  const src = playbackSource(v);
  if (!force && playbackInit.video === v && playbackInit.src === src) {
    attachPlaybackPreferences(v);
    return;
  }
  playbackInit = {
    video: v,
    src,
    ready: false
  };
  playbackUserControls.clear();
  lastReportedPlayback = null;
  try {
    ipcRenderer.send("player:gating", {
      token: playbackToken,
      seq: ++playbackGate
    });
  } catch {}
  attachPlaybackPreferences(v);
}

function goldP99(img, size, step, histogram) {
  histogram.fill(0);
  if (size <= 0) return -Infinity;
  const {data, stride: stride = size * 4, offset: offset = 0} = img;
  const pingStep = Math.max(step, 4);
  for (let y = 0; y < size; y += pingStep) {
    const row = offset + y * stride;
    for (let x = 0; x < size; x += pingStep) {
      const i = row + x * 4;
      histogram[goldScore(data[i], data[i + 1], data[i + 2]) + 255] += 1;
    }
  }
  const pingsPerSide = Math.ceil(size / pingStep);
  const count = pingsPerSide * pingsPerSide;
  let tierFromEnd = count - 1 - Math.floor(count * 0.99);
  let bin = 510;
  while (bin > 0 && tierFromEnd >= histogram[bin]) {
    tierFromEnd -= histogram[bin];
    bin -= 1;
  }
  return bin - 255;
}

function goldScore(r, g, b) {
  return (r < g ? r : g) - b;
}

function grabCenter(focus2, scale = 0.62, cap = 320, offX = 0, offY = 0) {
  const w = centerWindow(focus2, scale, cap, offX, offY);
  if (!w) return null;
  const ctx = headingCanvas(w.size);
  try {
    ctx.clearRect(0, 0, w.size, w.size);
    ctx.drawImage(video, w.sx, w.sy, w.size, w.size, 0, 0, w.size, w.size);
    return {
      img: ctx.getImageData(0, 0, w.size, w.size),
      size: w.size,
      step: w.step,
      sx: w.sx,
      sy: w.sy
    };
  } catch {
    return null;
  }
}

function grabFrameWithFocus() {
  if (!video || !video.videoWidth) return "";
  const w = Math.min(480, video.videoWidth);
  const h = Math.round(video.videoHeight / video.videoWidth * w);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  try {
    ctx.drawImage(video, 0, 0, w, h);
  } catch {
    return "";
  }
  const k = w / video.videoWidth;
  ctx.strokeStyle = "#ff0000";
  ctx.lineWidth = 1.5;
  const focus10 = HEADING.roi;
  if (focus10) {
    const cx = focus10.cx * video.videoWidth * k;
    const cy = focus10.cy * video.videoHeight * k;
    const r = Math.max(6, focus10.r * video.videoWidth * k);
    ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy);
    ctx.lineTo(cx + 4, cy);
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx, cy + 4);
    ctx.stroke();
  }
  return c.toDataURL("image/png");
}

function grabPlaybackStart(event) {
  const v = event.target;
  if (!v || v.tagName !== "VIDEO") return;
  if (v !== video && (!video || !video.isConnected || pickVideo() === v)) tie(v);
  if (v !== video) return;
  if (event.type === "emptied" || event.type === "loadstart") gatePlayback(v, true); else gatePlayback(v);
}

function hasConfirmedVideo() {
  return soleDocumentVideo !== undefined && soleDocumentVideo === video && (!video || document.contains(video));
}
const HEADING = {
  enabled: false,
  arrowEnabled: false,
  viewEnabled: false,
  roi: null,
  layoutId: null,
  revision: 0,
  autoCenter: false,
  centerPending: false,
  mapReportedMissing: false,
  canvas: null,
  ctx: null,
  timer: null,
  rvfc: null,
  loopKind: "",
  lastAngle: -1,
  smooth: -1,
  lastSentAt: 0,
  ab: {
    theta: -1,
    omega: 0,
    t: 0,
    suspect: 0
  },
  view: {
    theta: -1,
    conf: 0,
    src: "",
    t: 0,
    sent: -1,
    pending: -1
  },
  auto: {
    active: false,
    trim: {
      x: 0,
      y: 0
    },
    votes: [],
    attempts: 0,
    lastAttemptAt: 0,
    deadline: 0
  },
  raw: [],
  invalidSince: 0,
  reportedValid: null,
  explained: false,
  logged: false
};

function headingCanvas(size) {
  if (!HEADING.canvas) {
    HEADING.canvas = document.createElement("canvas");
    HEADING.ctx = HEADING.canvas.getContext("2d", {
      willReadFrequently: true
    });
  }
  if (HEADING.canvas.width !== size) {
    HEADING.canvas.width = size;
    HEADING.canvas.height = size;
  }
  return HEADING.ctx;
}

function idFromUrl(u) {
  const m = (/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i).exec(String(u || ""));
  return m ? m[1].toLowerCase() : "";
}

function inspect(img, size, step) {
  const {data: d, stride: stride = size * 4, offset: offset = 0} = img;
  const c0 = (size - 1) / 2;
  const histogram = HEADING.goldHistogram || (HEADING.goldHistogram = new Uint32Array(511));
  const p99 = goldP99(img, size, step, histogram);
  if (p99 < 60) return {
    valid: false,
    angle: 0,
    conf: 0,
    cyans: 0,
    tipFrac: 0,
    spread: 180
  };
  const thr = Math.max(76, Math.min(108, p99 * 0.62));
  const rMin = size * 0.03;
  const rMax = size * 0.52;
  const mask = HEADING.mask && HEADING.mask.length === size * size ? HEADING.mask : new Uint8Array(size * size);
  HEADING.mask = mask;
  HEADING.maskMeta = {
    size,
    step
  };
  mask.fill(0);
  let hits = 0;
  for (let y = 0; y < size; y += step) {
    const dy = c0 - y;
    const row = offset + y * stride;
    for (let x = 0; x < size; x += step) {
      const i = row + x * 4;
      if (goldScore(d[i], d[i + 1], d[i + 2]) < thr) continue;
      const dx = x - c0;
      const rho = Math.sqrt(dx * dx + dy * dy);
      if (rho < rMin || rho > rMax) continue;
      mask[y * size + x] = 1;
      hits += 1;
    }
  }
  const empty = {
    valid: false,
    angle: 0,
    conf: 0,
    cyans: hits,
    tipFrac: 0,
    spread: 180
  };
  if (hits < 40) return empty;
  const lbl = HEADING.lbl && HEADING.lbl.length === size * size ? HEADING.lbl : new Int32Array(size * size);
  HEADING.lbl = lbl;
  lbl.fill(0);
  const heap = HEADING.stack && HEADING.stack.length === size * size ? HEADING.stack : new Int32Array(size * size);
  HEADING.stack = heap;
  const cells = size * size;
  let bestId = 0;
  let bestArea = 0;
  let bestCx = 0;
  let bestCy = 0;
  let compId = 0;
  for (let origin = 0; origin < cells; origin += 1) {
    if (!mask[origin] || lbl[origin]) continue;
    compId += 1;
    lbl[origin] = compId;
    let top = 0;
    heap[top++] = origin;
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    while (top) {
      const cur = heap[--top];
      const py = cur / size | 0;
      const px = cur - py * size;
      area += 1;
      sumX += px;
      sumY += py;
      for (let k = 0; k < 4; k += 1) {
        const nx = px + (k === 0 ? step : k === 1 ? -step : 0);
        const ny = py + (k === 2 ? step : k === 3 ? -step : 0);
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const n = ny * size + nx;
        if (!mask[n] || lbl[n]) continue;
        lbl[n] = compId;
        heap[top++] = n;
      }
    }
    if (area > bestArea) {
      bestArea = area;
      bestId = compId;
      bestCx = sumX / area;
      bestCy = sumY / area;
    }
  }
  if (!bestId) return empty;
  const bcDx = bestCx - c0;
  const bcDy = c0 - bestCy;
  const bcRho = Math.sqrt(bcDx * bcDx + bcDy * bcDy);
  if (bcRho > rMax * 0.9) return empty;
  if (bestArea * step * step < 90) return empty;
  let L = 0;
  for (let i = 0; i < cells; i += 1) {
    if (lbl[i] !== bestId) continue;
    const py = i / size | 0;
    const px = i - py * size;
    const dx = px - bestCx;
    const dy = bestCy - py;
    const rr = Math.sqrt(dx * dx + dy * dy);
    if (rr > L) L = rr;
  }
  if (L < size * 0.13) return empty;
  const NB = 72;
  const hist = HEADING.histogram || (HEADING.histogram = new Uint16Array(NB));
  hist.fill(0);
  const lo = L * 0.42;
  const hi = L * 0.98;
  for (let i = 0; i < cells; i += 1) {
    if (lbl[i] !== bestId) continue;
    const py = i / size | 0;
    const px = i - py * size;
    const ddx = px - bestCx;
    const ddy = bestCy - py;
    const rr = Math.sqrt(ddx * ddx + ddy * ddy);
    if (rr < lo || rr > hi) continue;
    let a = Math.atan2(ddy, ddx) * 180 / Math.PI;
    if (a < 0) a += 360;
    hist[Math.min(NB - 1, a * NB / 360 | 0)] += 1;
  }
  let peak = 0;
  for (let i = 0; i < NB; i += 1) if (hist[i] > peak) peak = hist[i];
  if (!peak) return empty;
  const floor = Math.max(1, peak * 0.12);
  let runLen = 0;
  let runStart = 0;
  for (let i = 0; i < NB * 2; ) {
    if (hist[i % NB] > floor) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < i + NB && hist[j % NB] <= floor) j += 1;
    if (j - i > runLen) {
      runLen = j - i;
      runStart = i % NB;
    }
    i = j;
  }
  if (runLen >= NB - 2 || runLen < 5) return empty;
  const openDeg = (runStart + runLen / 2 - 0.5) * 360 / NB;
  const angle = (openDeg + 180) % 360;
  const solidAlong = deg => {
    const rad = deg * Math.PI / 180;
    const ux = Math.cos(rad);
    const uy = -Math.sin(rad);
    const nx = -uy;
    const ny = ux;
    let hit = 0;
    let tot = 0;
    for (let k = 1; k <= 10; k += 1) {
      const t = L * (0.28 + 0.068 * k);
      let ok = 0;
      for (let o = -2; o <= 2; o += 1) {
        const px = Math.round(bestCx + ux * t + nx * o * 0.06 * L);
        const py = Math.round(bestCy + uy * t + ny * o * 0.06 * L);
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        if (lbl[py * size + px] === bestId) ok = 1;
      }
      tot += 1;
      hit += ok;
    }
    return tot ? hit / tot : 0;
  };
  const tipSolid = solidAlong(angle);
  const backSolid = solidAlong(openDeg);
  const cover = bestArea * step * step / (size * size);
  const sizeConf = Math.max(0, Math.min(1, cover / 0.03));
  const runConf = Math.max(0, Math.min(1, (runLen - 5) / 8));
  const extConf = Math.max(0, Math.min(1, (L / size - 0.13) / 0.12));
  const gateConf = Math.max(0, Math.min(1, (tipSolid - backSolid - 0.2) / 0.4));
  const conf = Math.max(0, Math.min(1, runConf * 0.34 + sizeConf * 0.24 + extConf * 0.18 + gateConf * 0.24));
  const valid = runLen >= 5 && bestArea * step * step >= 90 && tipSolid >= 0.5 && tipSolid - backSolid >= 0.2;
  return {
    valid,
    angle,
    conf,
    cyans: hits,
    tipFrac: L / size,
    spread: Math.abs(angDiff(angle, degOf(bcDx, bcDy))),
    a1: degOf(bcDx, bcDy),
    a2: openDeg,
    aTip: angle,
    area: bestArea,
    corners: [{
      deg: Math.round(openDeg * 10) / 10,
      r: Math.round(L * 10) / 10,
      span: runLen
    }],
    noseDeg: Math.round(angle * 10) / 10,
    noseFlat: Math.round((backSolid - tipSolid) * 100) / 100,
    angMargin: runLen * 5,
    radMargin: Math.round((L - size * 0.13) / size * 100) / 100,
    openDeg: Math.round(openDeg * 10) / 10,
    runBins: runLen,
    tipSolid: Math.round(tipSolid * 100) / 100,
    backSolid: Math.round(backSolid * 100) / 100,
    bcX: Math.round(bestCx),
    bcY: Math.round(bestCy),
    center: Math.round(c0),
    size
  };
}

function inspectArrowWithRecovery(img, size, step) {
  const base = inspect(img, size, step);
  if (base.valid || size < 100 || base.cyans * step * step < size * size * 0.025) return base;
  const shift = Math.round(size * 0.025);
  const width = size - shift * 2;
  const candidates = [];
  for (const [dx, dy] of [[-shift, 0], [shift, 0], [0, -shift], [0, shift], [-shift, -shift], [shift, shift], [-shift, shift], [shift, -shift]]) {
    const result = inspect(centeredPatch(img, size, width, dx, dy), width, step);
    if (!result.valid || result.conf < 0.5 || result.tipFrac > 0.46 || Math.hypot(result.bcX - result.center, result.bcY - result.center) > width * 0.1 || result.area * step * step > width * width * 0.22) continue;
    candidates.push(result);
  }
  let cluster = [];
  for (const candidate of candidates) {
    const group = candidates.filter(other => Math.abs(angDiff(other.angle, candidate.angle)) <= 12);
    if (group.length > cluster.length) cluster = group;
  }
  if (cluster.length < 3 || cluster.length * 2 <= candidates.length) return base;
  const best = cluster.reduce((choice, current) => current.conf > choice.conf ? current : choice);
  const delta = cluster.reduce((sum, current) => sum + angDiff(current.angle, best.angle), 0) / cluster.length;
  return {
    ...best,
    angle: (best.angle + delta + 360) % 360,
    conf: Math.min(best.conf, 0.68)
  };
}

function inspectCone(img, size, step) {
  const {data: d, stride: stride = size * 4, offset: offset = 0} = img;
  const sampleStride = step * stride;
  const sampleBytes = step * 4;
  const c0 = (size - 1) / 2;
  const NA = 120;
  const NR = 12;
  const rIn = size * 0.16;
  const rOut = size * 0.48;
  const nx = Math.ceil(size / step);
  const NC = NA * NR;
  const cache = inspectCone.cache || (inspectCone.cache = new Map());
  const cacheKey = size * 8 + step;
  let sc = cache.get(cacheKey);
  if (!sc) {
    if (cache.size >= 6) cache.clear();
    const cell = new Int16Array(nx * nx).fill(-1);
    const inv = NR / (rOut - rIn);
    for (let gy = 0; gy < nx; gy += 1) {
      const dy = c0 - gy * step;
      for (let gx = 0; gx < nx; gx += 1) {
        const dx = gx * step - c0;
        const rho = Math.sqrt(dx * dx + dy * dy);
        if (rho < rIn || rho >= rOut) continue;
        let a = Math.atan2(dy, dx) * 180 / Math.PI;
        if (a < 0) a += 360;
        const k = Math.min(NA - 1, a * NA / 360 | 0);
        const j = Math.min(NR - 1, (rho - rIn) * inv | 0);
        cell[gy * nx + gx] = j * NA + k;
      }
    }
    sc = {
      cell,
      mask: new Uint8Array(nx * nx),
      tmp: new Uint8Array(nx * nx),
      whiteCore: new Uint8Array(nx * nx),
      whiteQueue: new Int32Array(nx * nx),
      sR: new Float32Array(NC),
      sG: new Float32Array(NC),
      sB: new Float32Array(NC),
      cnt: new Uint16Array(NC),
      all: new Uint16Array(NC),
      prof: new Float32Array(NA)
    };
    cache.set(cacheKey, sc);
  }
  const cellOf = sc.cell;
  const mask = sc.mask;
  const tmp = sc.tmp;
  const {sR, sG, sB, cnt, all, prof} = sc;
  mask.fill(0);
  tmp.fill(0);
  sR.fill(0);
  sG.fill(0);
  sB.fill(0);
  cnt.fill(0);
  all.fill(0);
  prof.fill(0);
  let markHits = 0;
  let whiteCount = 0;
  let paleCount = 0;
  for (let gy = 0; gy < nx; gy += 1) {
    const row = offset + gy * sampleStride;
    const o = gy * nx;
    for (let gx = 0; gx < nx; gx += 1) {
      const i = row + gx * sampleBytes;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if ((r < g ? r : g) - b >= 80) markHits += 1;
      if (r >= 232 && g >= 232 && b >= 232) paleCount += 1;
      if (r >= 236 && g >= 236 && b >= 236 && (r >= 244 || g >= 244 || b >= 244)) {
        tmp[o + gx] = 1;
        whiteCount += 1;
      }
    }
  }
  const markFrac = nx > 0 ? markHits / (nx * nx) : 0;
  const paleBackground = paleCount > nx * nx / 2;
  if (paleBackground) {
    whiteCount = 0;
    for (let gy = 0; gy < nx; gy += 1) {
      const row = offset + gy * sampleStride;
      for (let gx = 0; gx < nx; gx += 1) {
        const i = row + gx * sampleBytes;
        const white = d[i] >= 252 && d[i + 1] >= 252 && d[i + 2] >= 252;
        tmp[gy * nx + gx] = white ? 1 : 0;
        if (white) whiteCount += 1;
      }
    }
  }
  const {whiteCore: whiteKeep, whiteQueue} = sc;
  whiteKeep.fill(0);
  const maxWhiteArea = Math.max(12, Math.floor(nx * nx * 0.06));
  if (whiteCount <= maxWhiteArea) {
    whiteKeep.set(tmp);
  } else {
    for (let origin2 = 0; origin2 < tmp.length; origin2 += 1) {
      if (!tmp[origin2]) continue;
      tmp[origin2] = 0;
      whiteQueue[0] = origin2;
      let count = 1;
      for (let head = 0; head < count; head += 1) {
        const current = whiteQueue[head];
        const row = current / nx | 0;
        const col = current - row * nx;
        for (let yy = Math.max(0, row - 1); yy <= Math.min(nx - 1, row + 1); yy += 1) {
          for (let xx = Math.max(0, col - 1); xx <= Math.min(nx - 1, col + 1); xx += 1) {
            const neighbor = yy * nx + xx;
            if (!tmp[neighbor]) continue;
            tmp[neighbor] = 0;
            whiteQueue[count++] = neighbor;
          }
        }
      }
      if (count <= maxWhiteArea) {
        for (let index = 0; index < count; index += 1) whiteKeep[whiteQueue[index]] = 1;
      }
    }
  }
  const D = Math.max(1, Math.round(size / 90 / step));
  for (let gy = 0; gy < nx; gy += 1) {
    const o = gy * nx;
    let last = -1000000000;
    for (let gx = 0; gx < nx; gx += 1) {
      if (whiteKeep[o + gx]) last = gx;
      if (gx - last <= D) mask[o + gx] = 1;
    }
    last = 1000000000;
    for (let gx = nx - 1; gx >= 0; gx -= 1) {
      if (whiteKeep[o + gx]) last = gx;
      if (last - gx <= D) mask[o + gx] = 1;
    }
  }
  for (let gx = 0; gx < nx; gx += 1) {
    let last = -1000000000;
    for (let gy = 0; gy < nx; gy += 1) {
      if (mask[gy * nx + gx] === 1) last = gy;
      if (gy - last <= D) tmp[gy * nx + gx] = 2;
    }
    last = 1000000000;
    for (let gy = nx - 1; gy >= 0; gy -= 1) {
      if (mask[gy * nx + gx] === 1) last = gy;
      if (last - gy <= D) tmp[gy * nx + gx] = 2;
    }
  }
  for (let gy = 0; gy < nx; gy += 1) {
    const row = offset + gy * sampleStride;
    const o = gy * nx;
    for (let gx = 0; gx < nx; gx += 1) {
      const c = cellOf[o + gx];
      if (c < 0) continue;
      all[c] += 1;
      if (tmp[o + gx] === 2) continue;
      const i = row + gx * sampleBytes;
      sR[c] += d[i];
      sG[c] += d[i + 1];
      sB[c] += d[i + 2];
      cnt[c] += 1;
    }
  }
  const SIDE = 2;
  const A_MAX = 0.45;
  const MIN_SUP = 5;
  const vals = [];
  for (let k = 0; k < NA; k += 1) {
    vals.length = 0;
    for (let j = 0; j < NR; j += 1) {
      let lr = 0;
      let lg = 0;
      let lb = 0;
      let ln = 0;
      let la = 0;
      let rr = 0;
      let rg = 0;
      let rb = 0;
      let rn = 0;
      let ra = 0;
      for (let s = 1; s <= SIDE; s += 1) {
        const cl = j * NA + (k - s + NA) % NA;
        const cr = j * NA + (k + s) % NA;
        lr += sR[cl];
        lg += sG[cl];
        lb += sB[cl];
        ln += cnt[cl];
        la += all[cl];
        rr += sR[cr];
        rg += sG[cr];
        rb += sB[cr];
        rn += cnt[cr];
        ra += all[cr];
      }
      if (ln < 2 || rn < 2 || ln * 2 < la || rn * 2 < ra) continue;
      lr /= ln;
      lg /= ln;
      lb /= ln;
      rr /= rn;
      rg /= rn;
      rb /= rn;
      const sign = rr + rg + rb >= lr + lg + lb ? 1 : -1;
      const or = sign > 0 ? lr : rr;
      const og = sign > 0 ? lg : rg;
      const ob = sign > 0 ? lb : rb;
      const hr = sign > 0 ? rr : lr;
      const hg = sign > 0 ? rg : lg;
      const hb = sign > 0 ? rb : lb;
      const Hr = 255 - or;
      const Hg = 255 - og;
      const Hb = 255 - ob;
      const den = Hr * Hr + Hg * Hg + Hb * Hb;
      const nearWhite = Math.max(Hr, Hg, Hb) < 18;
      if (den < 300 && (!nearWhite || den < 108)) continue;
      const a = ((hr - or) * Hr + (hg - og) * Hg + (hb - ob) * Hb) / den;
      if (nearWhite && Math.max(Math.abs(hr - or), Math.abs(hg - og), Math.abs(hb - ob)) < 1.5) continue;
      if (a > A_MAX) continue;
      let v = 0;
      if (Math.abs(hr - or - a * Hr) <= 4 + 0.3 * a * Hr && Math.abs(hg - og - a * Hg) <= 4 + 0.3 * a * Hg && Math.abs(hb - ob - a * Hb) <= 4 + 0.3 * a * Hb) {
        v = sign * a;
      }
      vals.push(v);
    }
    const need = Math.max(MIN_SUP, (vals.length >> 1) + 1);
    if (vals.length < need) continue;
    vals.sort((x, y) => y - x);
    const up = vals[need - 1];
    const dn = vals[vals.length - need];
    prof[k] = up > 0 ? up : dn < 0 ? dn : 0;
  }
  const HALF = 15;
  const rise = k => {
    const v = prof[(k % NA + NA) % NA];
    return v > 0 ? v : 0;
  };
  const fall = k => {
    const v = prof[(k % NA + NA) % NA];
    return v < 0 ? -v : 0;
  };
  let best = null;
  for (let c2 = 0; c2 < NA * 2; c2 += 1) {
    const c = c2 / 2;
    let r1;
    let f1;
    if (c2 % 2 === 0) {
      r1 = rise(c - HALF);
      f1 = fall(c + HALF);
    } else {
      r1 = Math.max(rise(c - 0.5 - HALF), rise(c + 0.5 - HALF));
      f1 = Math.max(fall(c - 0.5 + HALF), fall(c + 0.5 + HALF));
    }
    const score = r1 + f1 + 0.5 * Math.min(r1, f1);
    if (!best || score > best.score) best = {
      c,
      score,
      rise: r1,
      fall: f1
    };
  }
  if (!best || best.score < 0.11) {
    return {
      valid: false,
      deg: 0,
      conf: 0,
      width: 90,
      markFrac,
      dbg: best
    };
  }
  const refine = (center, fn) => {
    const k0 = Math.round(center);
    let w = 0;
    let s = 0;
    for (let dd = -2; dd <= 2; dd += 1) {
      const v = fn(k0 + dd);
      w += v;
      s += v * (k0 + dd);
    }
    return w > 0.000001 ? s / w : null;
  };
  const eR = best.rise > 0.02 ? refine(best.c - HALF, rise) : null;
  const eF = best.fall > 0.02 ? refine(best.c + HALF, fall) : null;
  let axis = best.c;
  if (eR !== null && eF !== null) {
    axis = ((eR + HALF) * best.rise + (eF - HALF) * best.fall) / (best.rise + best.fall);
  } else if (eR !== null) {
    axis = eR + HALF;
  } else if (eF !== null) {
    axis = eF - HALF;
  }
  const toDeg = bin => ((bin + 0.5) * 360 / NA % 360 + 360) % 360;
  const deg = toDeg(axis);
  best.riseDeg = eR === null ? -1 : toDeg(eR);
  best.fallDeg = eF === null ? -1 : toDeg(eF);
  const conf = Math.max(0, Math.min(1, (best.score - 0.06) / 0.34));
  return {
    valid: conf > 0.12,
    deg,
    conf,
    width: 90,
    markFrac,
    dbg: best
  };
}

function inspectConeWithRecovery(img, size, step) {
  const outer = inspectCone(img, size, step);
  if (size < 380 || outer.markFrac < MINIMAP_MARK_FRAC_MIN || outer.valid && Math.min(outer.dbg.rise, outer.dbg.fall) >= 0.095) return outer;
  const width = Math.round(size * 0.64);
  const inner = inspectCone(centeredPatch(img, size, width), width, 1);
  if (!inner.valid || Math.min(inner.dbg.rise, inner.dbg.fall) < 0.14 || outer.valid && Math.abs(angDiff(inner.deg, outer.deg)) < 18) return outer;
  return {
    ...inner,
    markFrac: outer.markFrac,
    conf: Math.min(inner.conf, 0.75)
  };
}

function judgeAutoCenter(votes, now) {
  const cutoff = now - CENTER_VOTE_LIFETIME_MS;
  let kept = 0;
  for (let i = 0; i < votes.length; i += 1) {
    const v = votes[i];
    if (v.at >= cutoff) votes[kept++] = v;
  }
  votes.length = kept;
  if (!votes.length) return null;
  const counts = new Map();
  for (const v of votes) {
    const key = v.x + "," + v.y;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const around = (x, y) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const m = counts.get(x + dx + "," + (y + dy));
        if (!m) continue;
        n += m;
        sx += (x + dx) * m;
        sy += (y + dy) * m;
      }
    }
    return {
      n,
      x: sx / n,
      y: sy / n
    };
  };
  let top = null;
  for (const key of counts.keys()) {
    const [x, y] = key.split(",").map(Number);
    const c = around(x, y);
    if (!top || c.n > top.n) top = c;
  }
  if (!top) return null;
  let rival = 0;
  for (const key of counts.keys()) {
    const [x, y] = key.split(",").map(Number);
    if (Math.max(Math.abs(x - top.x), Math.abs(y - top.y)) <= CENTER_FAR_PX) continue;
    const c = around(x, y);
    if (c.n > rival) rival = c.n;
  }
  if (top.n < CENTER_LOCK_VOTES || top.n < CENTER_LOCK_RATIO * rival) return null;
  return {
    x: Math.round(top.x),
    y: Math.round(top.y),
    n: top.n,
    rival
  };
}

function largestBlobCenter(size) {
  const lbl = HEADING.lbl;
  if (!lbl || lbl.length !== size * size) return null;
  const acc = new Map();
  for (let i = 0; i < lbl.length; i += 1) {
    const id = lbl[i];
    if (!id) continue;
    let a = acc.get(id);
    if (!a) acc.set(id, a = {
      n: 0,
      sx: 0,
      sy: 0
    });
    a.n += 1;
    a.sx += i % size;
    a.sy += i / size | 0;
  }
  let best = null;
  for (const a of acc.values()) if (!best || a.n > best.n) best = a;
  return best ? {
    x: best.sx / best.n,
    y: best.sy / best.n,
    area: best.n
  } : null;
}

function markInvalid(reason, extra, mapPresent = true) {
  HEADING.raw.length = 0;
  HEADING.smooth = -1;
  HEADING.ab.theta = -1;
  HEADING.ab.omega = 0;
  HEADING.ab.suspect = 0;
  HEADING.lastAngle = -1;
  const now = Date.now();
  if (!HEADING.invalidSince) HEADING.invalidSince = now;
  const arrowLost = now - HEADING.invalidSince >= 1000;
  const viewAngle = typeof extra?.view === "number" ? (90 - extra.view + 360) % 360 : -1;
  const viewChanged = viewAngle >= 0 && (HEADING.view.sent < 0 || Math.abs(angDiff(viewAngle, HEADING.view.sent)) > 1.5);
  const shouldClearArrow = arrowLost && HEADING.reportedValid !== false;
  const mapMissing = arrowLost && !mapPresent;
  const mapChanged = !!HEADING.mapReportedMissing !== mapMissing;
  if (!shouldClearArrow && !mapChanged && !viewChanged) return;
  if (!shouldClearArrow && !mapChanged && now - HEADING.lastSentAt < 250) return;
  if (arrowLost) HEADING.reportedValid = false;
  HEADING.mapReportedMissing = mapMissing;
  HEADING.lastSentAt = now;
  HEADING.view.sent = viewAngle;
  sendHeading({
    ok: false,
    reason: arrowLost ? reason : undefined,
    angle: null,
    clearAngle: shouldClearArrow,
    mapMissing,
    ...extra || ({})
  });
}

function notePlaybackUserControl(event) {
  if (!event.isTrusted) return;
  const target = event.target;
  if (!target || typeof target.closest !== "function") return;
  if (target.closest(".bpx-player-ctrl-volume, .bilibili-player-video-volume")) {
    playbackUserControls.add("volumechange");
  }
  if (target.closest(".bpx-player-ctrl-playbackrate, .bilibili-player-video-btn-speed")) {
    playbackUserControls.add("ratechange");
  }
  if (target.tagName === "VIDEO" || event.type === "keydown") {
    playbackUserControls.add("volumechange");
    playbackUserControls.add("ratechange");
  }
}

function notifyPlaybackReady(v) {
  if (!v || playbackInit.video !== v) return;
  attachPlaybackPreferences(v);
  playbackInit.ready = true;
  lastReportedPlayback = {
    volume: Math.round((Number(v.volume) || 0) * 10000) / 100,
    muted: !!v.muted,
    playbackRate: Number(v.playbackRate) || 1
  };
  try {
    ipcRenderer.send("player:ready", {
      token: playbackToken,
      seq: playbackGate
    });
  } catch {}
}
const SIGHT_GRACE_MS = 1200;
const MINIMAP_MARK_FRAC_MIN = 0.0015;
const SIGHT_JUMP_DEG = 100;
const SIGHT_PENDING_MATCH_DEG = 30;

function onEvent(event) {
  if (!video || event && event.target !== video) return;
  if (event && ["loadedmetadata", "resize", "emptied"].includes(event.type)) reportCinemaSize();
  if (playbackInit.src !== playbackSource(video)) gatePlayback(video);
  if (!playbackInit.ready) {
    if (event && playbackUserControls.has(event.type)) reportPlaybackChange(video, event.type, true);
    attachPlaybackPreferences(video);
    if (event && (event.type === "playing" || event.type === "timeupdate" && !video.paused && video.readyState >= 3)) notifyPlaybackReady(video);
  } else if (event && (event.type === "volumechange" || event.type === "ratechange")) {
    reportPlaybackChange(video, event.type);
  } else if (event && (event.type === "play" || event.type === "playing")) {
    attachPlaybackPreferences(video);
    if (event.type === "playing") notifyPlaybackReady(video);
  }
  if (event?.type === "waiting") projectionWaiting = true;
  if (event?.type === "playing" || event?.type === "emptied" || event?.type === "timeupdate" && !video.seeking && video.readyState >= 3) projectionWaiting = false;
  if (projectionOptions && event?.type !== "timeupdate") {
    reportProjection(["seeking", "seeked", "emptied", "loadedmetadata"].includes(event?.type));
  }
  push();
}

function pickVideo() {
  const list = document.querySelectorAll("video");
  soleDocumentVideo = list.length < 2 ? list[0] || null : undefined;
  if (soleDocumentVideo !== undefined) return soleDocumentVideo;
  let best = null;
  let bestArea = 0;
  for (const v of list) {
    const a = visibleArea(v);
    if (a > bestArea) {
      bestArea = a;
      best = v;
    }
  }
  return best || list[0];
}

function playbackSource(v) {
  return `${idFromUrl(location.pathname)}:${segmentFromUrl(location.href)}:${v && (v.currentSrc || v.src) || ""}`;
}

function push(force) {
  try {
    if (force && projectionOptions) reportProjection(false);
    ipcRenderer.sendToHost("state", snapshot());
  } catch {}
}

function regularizePlaybackPrefs(raw = {}) {
  raw = raw && typeof raw === "object" ? raw : {};
  const volume = Number.isFinite(raw.volume) ? clamp(raw.volume, 0, 100) : 100;
  const playbackRate = Number.isFinite(raw.playbackRate) ? clamp(raw.playbackRate, 0.25, 3) : 1;
  return {
    volume,
    muted: typeof raw.muted === "boolean" ? raw.muted : volume === 0,
    playbackRate,
    ...Number.isFinite(raw.temporaryPlaybackRate) ? {
      temporaryPlaybackRate: clamp(raw.temporaryPlaybackRate, 0.25, 3)
    } : {}
  };
}

function reportCinemaSize() {
  if (!videoOnly || !cinemaSession) return;
  const ready = video?.isConnected && video.readyState >= 1;
  ipcRenderer.send("player:video-size", {
    token: playbackToken,
    immersionSession: cinemaSession,
    width: ready ? video.videoWidth : 0,
    height: ready ? video.videoHeight : 0
  });
}

function reportPlaybackChange(v, type, fromUser = false) {
  if (!v || playbackInit.video !== v || !playbackInit.ready && !fromUser || applyingPlaybackPrefs) return;
  const actual = {
    volume: Math.round(clamp(Number(v.volume) || 0, 0, 1) * 10000) / 100,
    muted: !!v.muted,
    playbackRate: clamp(Number(v.playbackRate) || 1, 0.25, 3)
  };
  if (type === "ratechange" && Number.isFinite(playbackPrefs.temporaryPlaybackRate)) {
    attachPlaybackPreferences(v);
    return;
  }
  const keys = type === "ratechange" ? ["playbackRate"] : ["volume", "muted"];
  const revise = {};
  const baseline = lastReportedPlayback || playbackPrefs;
  for (const key of keys) {
    if (actual[key] !== baseline[key]) revise[key] = actual[key];
  }
  if (Object.keys(revise).length) {
    if (type === "volumechange") revise.muted = actual.muted;
    savePeerPlaybackPreference(revise);
  }
}

function reportProjection(hop = false) {
  if (!projectionOptions || window.top !== window) return;
  const source = video?.isConnected && !video.error ? playbackSource(video) : "";
  const ready = !!source && source === playbackInit.src && video.readyState >= 1 && (video.readyState >= 2 || projectionReadySource === source);
  projectionReadySource = ready ? source : "";
  const report = {
    token: playbackToken,
    url: location.href,
    ready,
    time: ready ? video.currentTime : 0,
    playing: ready && !video.paused && !video.ended && !video.seeking && !projectionWaiting,
    rate: ready ? video.playbackRate : 1,
    ...projectionOptions.subtitle ? {
      subtitleText: ready && !video.seeking ? currentSubtitleText() : ""
    } : {}
  };
  const state = JSON.stringify(report);
  if (!hop && projectionLastState === state) return;
  projectionLastState = state;
  ipcRenderer.send("player:projection", {
    ...report,
    seek: hop
  });
}
const CENTER_KAPPA = 0.19;
const CENTER_RING = 24;
const CENTER_TOL = 20;
const CENTER_MIN_BLOB = 40;
const CENTER_TRY_MS = 120;
const CENTER_BACKGROUND_TRY_MS = 400;
const CENTER_VOTE_LIFETIME_MS = 15000;
const CENTER_LOCK_VOTES = 6;
const CENTER_LOCK_RATIO = 2;
const CENTER_FAR_PX = 4;
const CENTER_SNAP_PX = 2;
const CENTER_SESSION_MS = 20000;

function resetAutoCenter(reason) {
  const A = HEADING.auto;
  if (!A) return;
  const active = A.active || A.trim.x !== 0 || A.trim.y !== 0;
  if (A.active) finishAutoCenter({
    ok: false,
    reason: "reset"
  });
  A.active = false;
  A.trim.x = 0;
  A.trim.y = 0;
  A.votes.length = 0;
  A.attempts = 0;
  A.lastAttemptAt = 0;
  A.deadline = 0;
  if (reason && active) console.log(`[跟跑助手] 自动定心已取消（${reason}）`);
}

function resetHeadingArrow() {
  HEADING.raw.length = 0;
  HEADING.smooth = -1;
  Object.assign(HEADING.ab, {
    theta: -1,
    omega: 0,
    t: 0,
    suspect: 0
  });
  HEADING.lastAngle = -1;
  HEADING.logged = false;
  HEADING.invalidSince = 0;
  HEADING.reportedValid = null;
  HEADING.explained = false;
  resetAutoCenter("识别状态变化");
  if (!HEADING.arrowEnabled) {
    HEADING.mask = null;
    HEADING.lbl = null;
    HEADING.stack = null;
  }
}

function resetHeadingView() {
  Object.assign(HEADING.view, {
    theta: -1,
    sent: -1,
    conf: 0,
    src: "",
    pending: -1,
    t: 0
  });
}

function safePlay() {
  if (!video) {
    pendingPlay = true;
    return;
  }
  attachPlaybackPreferences(video);
  const alreadyPlaying = !video.paused && video.readyState >= 3;
  const p = video.play();
  if (alreadyPlaying) notifyPlaybackReady(video);
  if (p && typeof p.catch === "function") p.catch(() => {});
}

function savePeerPlaybackPreference(amend) {
  playbackPrefs = regularizePlaybackPrefs({
    ...playbackPrefs,
    ...amend
  });
  lastReportedPlayback = {
    ...playbackPrefs
  };
  try {
    const saved = ipcRenderer.sendSync("player:changed", {
      token: playbackToken,
      patch: amend
    });
    if (saved) playbackPrefs = regularizePlaybackPrefs(saved);
  } catch {}
}

function segmentFromUrl(u) {
  const m = (/[?&](?:p|page)=(\d+)/).exec(String(u || ""));
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sendHeading(envelope) {
  ipcRenderer.sendToHost("bearing", {
    ...envelope,
    layoutId: HEADING.layoutId,
    revision: HEADING.revision
  });
}

function setClean(on) {
  cleanOn = on;
  if (!(/^www\.bilibili\.com$/).test(location.hostname)) return;
  if (on && !cleanStyle) {
    cleanStyle = document.createElement("style");
    cleanStyle.id = "route-buddy-clean";
    cleanStyle.textContent = CLEAN_CSS;
    (document.head || document.documentElement).appendChild(cleanStyle);
    unfoldPlayer();
  } else if (!on && cleanStyle) {
    cleanStyle.remove();
    cleanStyle = null;
  }
}

function setHeading(config = {}) {
  if (config.on !== undefined) {
    const arrowEnabled = !!config.on && config.arrowEnabled !== false;
    const viewEnabled = !!config.on && config.viewEnabled !== false;
    const enabled = arrowEnabled || viewEnabled;
    const modeChanged = HEADING.enabled !== enabled;
    const layoutChanged = HEADING.layoutId !== config.layoutId || HEADING.revision !== config.revision;
    const arrowChanged = HEADING.arrowEnabled !== arrowEnabled;
    const viewChanged = HEADING.viewEnabled !== viewEnabled;
    const focus11 = config.roi;
    HEADING.roi = focus11 && [focus11.cx, focus11.cy, focus11.r].every(Number.isFinite) ? focus11 : null;
    HEADING.layoutId = config.layoutId;
    HEADING.revision = config.revision;
    HEADING.autoCenter = !!config.autoCenter;
    HEADING.enabled = enabled;
    HEADING.arrowEnabled = arrowEnabled;
    HEADING.viewEnabled = viewEnabled;
    if (!enabled && (modeChanged || arrowChanged || viewChanged)) {
      stopHeadingLoop();
      resetHeadingArrow();
      resetHeadingView();
      HEADING.centerPending = false;
      HEADING.canvas = null;
      HEADING.ctx = null;
    } else if (enabled && (modeChanged || layoutChanged)) {
      if (video) startHeadingLoop(); else tie(pickVideo());
    } else if (enabled) {
      if (arrowChanged) {
        resetHeadingArrow();
        HEADING.centerPending = !!HEADING.roi && arrowEnabled && HEADING.autoCenter;
      }
      if (viewChanged) resetHeadingView();
    }
    if (enabled && (modeChanged || layoutChanged || arrowChanged || viewChanged) && video?.paused && video.readyState >= 2) {
      tickHeading();
    }
  }
  if (config.dump) {
    const sample = HEADING.roi ? grabCenter(HEADING.roi) : null;
    if (!sample) {
      ipcRenderer.sendToHost("bearing-dump", {
        dataUrl: "",
        error: video ? "坐标越界或像素读取被拒" : "还没找到 video 元素"
      });
      return;
    }
    let opaque = 0;
    const pixels = sample.img.data;
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) opaque += 1;
    try {
      ipcRenderer.sendToHost("bearing-dump", {
        dataUrl: HEADING.canvas.toDataURL("image/png"),
        frame: grabFrameWithFocus(),
        size: sample.size,
        vw: video.videoWidth,
        vh: video.videoHeight,
        opaque,
        total: sample.size * sample.size,
        rois: [HEADING.roi]
      });
    } catch (error) {
      console.warn("[跟跑助手] 导出小地图截图失败", error.message);
    }
  }
}
try {
  globalThis.__bearing = {
    state: () => ({
      enabled: HEADING.enabled,
      arrowEnabled: HEADING.arrowEnabled,
      viewEnabled: HEADING.viewEnabled,
      loopKind: HEADING.loopKind,
      roi: HEADING.roi,
      layoutId: HEADING.layoutId,
      raw: HEADING.raw.slice(),
      smooth: HEADING.smooth,
      lastAngle: HEADING.lastAngle,
      ticks: HEADING.ticks || 0,
      reportedValid: HEADING.reportedValid,
      ab: {
        ...HEADING.ab
      },
      auto: {
        active: HEADING.auto.active,
        trim: {
          ...HEADING.auto.trim
        },
        attempts: HEADING.auto.attempts,
        votes: HEADING.auto.votes.length
      }
    }),
    frame: () => grabFrameWithFocus(),
    window: () => HEADING.canvas ? HEADING.canvas.toDataURL("image/png") : "",
    maskAscii: () => {
      const m = HEADING.mask;
      const meta = HEADING.maskMeta;
      if (!m || !meta) return "";
      const n = 44;
      const cells = [];
      for (let ry = 0; ry < n; ry += 1) {
        let line = "";
        for (let rx = 0; rx < n; rx += 1) {
          const x = Math.floor(rx * meta.size / n);
          const y = Math.floor(ry * meta.size / n);
          line += m[y * meta.size + x] ? "#" : ".";
        }
        cells.push(line);
      }
      return cells.join("\n");
    },
    grab: focus7 => {
      const g = grabCenter(focus7 || HEADING.roi);
      if (!g) return {
        ok: false
      };
      const r = inspect(g.img, g.size, g.step);
      const gc = grabCenter(focus7 || HEADING.roi, 1.5, 512);
      const c = gc ? inspectCone(gc.img, gc.size, gc.step) : null;
      return {
        ok: true,
        size: g.size,
        step: g.step,
        ...r,
        cone: c,
        ab: {
          ...HEADING.ab
        }
      };
    },
    windowZoom: k => {
      const s = HEADING.canvas;
      if (!s) return "";
      const z = Math.max(1, Math.min(8, Math.round(k || 4)));
      const c = document.createElement("canvas");
      c.width = s.width * z;
      c.height = s.height * z;
      const cx2 = c.getContext("2d");
      cx2.imageSmoothingEnabled = false;
      cx2.drawImage(s, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    },
    cropZoom: (x0, y0, w, h, k) => {
      const s = HEADING.canvas;
      if (!s) return "";
      const z = Math.max(1, Math.min(8, Math.round(k || 6)));
      const c = document.createElement("canvas");
      c.width = w * z;
      c.height = h * z;
      const cx2 = c.getContext("2d");
      cx2.imageSmoothingEnabled = false;
      cx2.drawImage(s, x0, y0, w, h, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    },
    asciiBbox: cell => {
      const m = HEADING.mask;
      const meta = HEADING.maskMeta;
      if (!m || !meta) return "";
      const size = meta.size;
      const lbl = new Int32Array(size * size);
      const heap2 = new Int32Array(size * size);
      let bestId = 0;
      let bestArea = 0;
      let compId = 0;
      for (let origin3 = 0; origin3 < size * size; origin3 += 1) {
        if (!m[origin3] || lbl[origin3]) continue;
        compId += 1;
        lbl[origin3] = compId;
        let top = 0;
        heap2[top++] = origin3;
        let area = 0;
        while (top) {
          const cur = heap2[--top];
          const py = cur / size | 0;
          const px = cur - py * size;
          area += 1;
          for (let k = 0; k < 4; k += 1) {
            const nx = px + (k === 0 ? 1 : k === 1 ? -1 : 0);
            const ny = py + (k === 2 ? 1 : k === 3 ? -1 : 0);
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const n = ny * size + nx;
            if (!m[n] || lbl[n]) continue;
            lbl[n] = compId;
            heap2[top++] = n;
          }
        }
        if (area > bestArea) {
          bestArea = area;
          bestId = compId;
        }
      }
      if (!bestId) return "";
      let x0 = size;
      let x1 = 0;
      let y0 = size;
      let y1 = 0;
      for (let i3 = 0; i3 < size * size; i3 += 1) {
        if (lbl[i3] !== bestId) continue;
        const py = i3 / size | 0;
        const px = i3 - py * size;
        if (px < x0) x0 = px;
        if (px > x1) x1 = px;
        if (py < y0) y0 = py;
        if (py > y1) y1 = py;
      }
      const st = Math.max(1, Math.round(cell || 1));
      const c0 = Math.floor((size - 1) / 2);
      const rows = ["bbox x " + x0 + ".." + x1 + "  y " + y0 + ".." + y1 + "  center " + c0 + "  area " + bestArea];
      for (let y = y0; y <= y1; y += st) {
        let line = String(y).padStart(4) + " ";
        for (let x = x0; x <= x1; x += st) {
          line += lbl[y * size + x] === bestId ? "#" : ".";
        }
        rows.push(line);
      }
      rows.push("     " + (" ").repeat(Math.floor((c0 - x0) / st)) + "^ center x " + c0);
      return rows.join("\n");
    },
    enable: () => {
      if (!video) tie(pickVideo());
      HEADING.enabled = true;
      startHeadingLoop();
      return HEADING.loopKind;
    },
    ping: () => {
      const list = Array.from(document.querySelectorAll("video"));
      return {
        bound: !!video,
        connected: !!(video && video.isConnected),
        same: !!(video && list[0] === video),
        n: list.length,
        t: video ? Math.round(video.currentTime * 100) / 100 : -1,
        rs: video ? video.readyState : -1,
        dur: video ? Math.round((video.duration || 0) * 100) / 100 : -1,
        vw: video ? video.videoWidth : 0
      };
    },
    rebind: () => {
      video = null;
      tie(pickVideo());
      return !!(video && video.isConnected);
    },
    seekTo: (t, playMs) => {
      const v = video;
      if (!v) return false;
      try {
        v.currentTime = t;
        v.play().catch(() => {});
      } catch {
        return false;
      }
      clearTimeout(HEADING.seekTimer);
      HEADING.seekTimer = setTimeout(() => {
        try {
          v.pause();
        } catch {}
      }, Math.max(120, playMs || 320));
      return true;
    },
    pauseNow: () => {
      if (video) {
        try {
          video.pause();
        } catch {}
      }
      return true;
    },
    shot: (t, x0, y0, w, h, k) => {
      const v = video;
      if (!v) return "";
      v.currentTime = t;
      v.play().catch(() => {});
      return new Promise(res => {
        setTimeout(() => {
          try {
            v.pause();
          } catch {}
          res(globalThis.__bearing.cropZoom(x0, y0, w, h, k) || "");
        }, 700);
      });
    },
    markPrev: focus8 => {
      const g = grabCenter(focus8 || HEADING.roi);
      if (!g) return false;
      HEADING.prev = {
        data: new Uint8ClampedArray(g.img.data),
        size: g.size
      };
      return true;
    },
    flow: focus9 => {
      const g = grabCenter(focus9 || HEADING.roi);
      const A = HEADING.prev;
      if (!g || !A || A.size !== g.size) return {
        ok: false,
        why: "no baseline"
      };
      const size = g.size;
      const st = 2;
      const pad = Math.round(size * 0.08);
      const lo = -pad;
      let bestSx = 0;
      let bestSy = 0;
      let bestCost = Infinity;
      for (let sy = lo; sy <= pad; sy += 1) {
        for (let sx = lo; sx <= pad; sx += 1) {
          let cost = 0;
          let n = 0;
          for (let y = pad; y < size - pad; y += st) {
            const by = y + sy;
            if (by < 0 || by >= size) continue;
            for (let x = pad; x < size - pad; x += st) {
              const bx = x + sx;
              if (bx < 0 || bx >= size) continue;
              const ia = (y * size + x) * 4;
              const ib = (by * size + bx) * 4;
              cost += Math.abs(A.data[ia] - g.img.data[ib]);
              n += 1;
            }
          }
          if (!n) continue;
          cost /= n;
          if (cost < bestCost) {
            bestCost = cost;
            bestSx = sx;
            bestSy = sy;
          }
        }
      }
      const moveDx = -bestSx;
      const moveDy = bestSy;
      return {
        ok: true,
        shift: {
          sx: bestSx,
          sy: bestSy
        },
        cost: Math.round(bestCost * 100) / 100,
        travelAngle: Math.round(degOf(moveDx, moveDy) * 10) / 10,
        travelRho: Math.round(Math.sqrt(moveDx * moveDx + moveDy * moveDy) * 10) / 10
      };
    },
    radial: bins => {
      const m = HEADING.mask;
      const meta = HEADING.maskMeta;
      if (!m || !meta) return [];
      const N = Math.max(8, Math.min(120, Math.round(bins || 36)));
      const size = meta.size;
      const c0 = (size - 1) / 2;
      const lbl = new Int32Array(size * size);
      const heap3 = new Int32Array(size * size);
      let bestId = 0;
      let bestArea = 0;
      let compId = 0;
      for (let origin4 = 0; origin4 < size * size; origin4 += 1) {
        if (!m[origin4] || lbl[origin4]) continue;
        compId += 1;
        lbl[origin4] = compId;
        let top = 0;
        heap3[top++] = origin4;
        let area = 0;
        while (top) {
          const cur = heap3[--top];
          const py = cur / size | 0;
          const px = cur - py * size;
          area += 1;
          for (let k = 0; k < 4; k += 1) {
            const nx = px + (k === 0 ? 1 : k === 1 ? -1 : 0);
            const ny = py + (k === 2 ? 1 : k === 3 ? -1 : 0);
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const n = ny * size + nx;
            if (!m[n] || lbl[n]) continue;
            lbl[n] = compId;
            heap3[top++] = n;
          }
        }
        if (area > bestArea) {
          bestArea = area;
          bestId = compId;
        }
      }
      if (!bestId) return [];
      const out = [];
      for (let b = 0; b < N; b += 1) {
        out.push({
          deg: Math.round(b * 360 / N),
          far: 0,
          n: 0,
          sum: 0
        });
      }
      for (let i3 = 0; i3 < size * size; i3 += 1) {
        if (lbl[i3] !== bestId) continue;
        const py = i3 / size | 0;
        const px = i3 - py * size;
        const ddx = px - c0;
        const ddy = c0 - py;
        const rr = Math.sqrt(ddx * ddx + ddy * ddy);
        let a = Math.atan2(ddy, ddx) * 180 / Math.PI;
        if (a < 0) a += 360;
        const b = Math.min(N - 1, Math.floor(a * N / 360));
        if (rr > out[b].far) out[b].far = Math.round(rr * 10) / 10;
        out[b].n += 1;
        out[b].sum += rr;
      }
      for (const o of out) o.mean = o.n ? Math.round(o.sum / o.n * 10) / 10 : 0;
      return out;
    }
  };
} catch {}

function setProjectionOptions(options) {
  clearInterval(projectionTimer);
  projectionTimer = null;
  projectionLastState = "";
  projectionOptions = options?.subtitle || options?.danmaku ? options : null;
  if (!projectionOptions || window.top !== window) return;
  reportProjection();
  projectionTimer = setInterval(reportProjection, 250);
}

function setVideoOnly(on) {
  videoOnly = !!on;
  for (const element of document.querySelectorAll("[data-wwa-video-path]")) element.removeAttribute("data-wwa-video-path");
  if (!on) {
    if (videoOnlyStyle) videoOnlyStyle.remove();
    videoOnlyStyle = null;
    return;
  }
  if (!videoOnlyStyle && document.documentElement) {
    videoOnlyStyle = document.createElement("style");
    videoOnlyStyle.textContent = `
      html, body { background: #000 !important; overflow: hidden !important; }
      body * { visibility: hidden !important; }
      [data-wwa-video-path] { transform: none !important; contain: none !important; overflow: visible !important; }
      video[data-wwa-video] { visibility: visible !important; position: fixed !important; inset: 0 !important;
        width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important;
        margin: 0 !important; object-fit: contain !important; z-index: 2147483647 !important; }
    `;
    (document.head || document.documentElement).appendChild(videoOnlyStyle);
  }
  for (let parent = video && video.parentElement; parent; parent = parent.parentElement) {
    parent.setAttribute("data-wwa-video-path", "");
  }
  reportCinemaSize();
}

function smoothHeading(obs, conf, now, coneDeg = -1, coneConf = 0) {
  const st = HEADING.ab;
  if (st.theta < 0) {
    st.theta = obs;
    st.omega = 0;
    st.t = now;
    st.suspect = 0;
    return obs;
  }
  const dt = Math.min(0.4, Math.max(0.008, (now - st.t) / 1000));
  const pred = (st.theta + st.omega * dt + 360) % 360;
  const res = angDiff(obs, pred);
  if (Math.abs(res) > 130) {
    let voteNew = 0;
    let voteOld = 0;
    if (coneConf > 0.3) {
      const dn = Math.abs(angDiff(obs, coneDeg));
      const d0 = Math.abs(angDiff(st.theta, coneDeg));
      if (dn + 15 < d0) voteNew += 1; else if (d0 + 15 < dn) voteOld += 1;
    }
    st.suspect += 1;
    const confirmed = voteNew > voteOld || st.suspect >= 2 && conf >= 0.5;
    if (!confirmed) {
      st.t = now;
      return null;
    }
    st.theta = obs;
    st.omega = 0;
    st.suspect = 0;
    st.t = now;
    return obs;
  }
  st.suspect = 0;
  const a = 0.32 + 0.3 * conf;
  const b = 0.06 + 0.1 * conf;
  st.theta = (pred + a * res + 360) % 360;
  st.omega = Math.max(-540, Math.min(540, st.omega + b * res / dt));
  st.t = now;
  return st.theta;
}

function snapshot() {
  const p = segmentFromUrl(location.href);
  const vid = idFromUrl(location.pathname);
  if (!video || !video.isConnected) {
    const verification = (/^(验证码|安全验证)\s*[_-]\s*(哔哩哔哩|bilibili)/i).test(document.title);
    return {
      found: false,
      p,
      vid,
      verification
    };
  }
  const d = video.duration;
  return {
    found: true,
    p,
    vid,
    playing: !video.paused && !video.ended,
    current: video.currentTime || 0,
    duration: Number.isFinite(d) && d > 0 ? d : 0,
    rate: video.playbackRate || 1,
    muted: video.muted || video.volume === 0,
    volume: video.muted ? 0 : video.volume,
    ready: video.readyState >= 2,
    mediaError: video.error?.code || 0,
    title: document.title.replace(/\s*[-_]\s*bilibili.*$/i, "").trim()
  };
}

function startHeadingLoop() {
  stopHeadingLoop();
  resetHeadingArrow();
  resetHeadingView();
  HEADING.mapReportedMissing = false;
  HEADING.lastSentAt = 0;
  HEADING.centerPending = !!HEADING.roi && HEADING.arrowEnabled && HEADING.autoCenter;
  sendHeading({
    clear: true
  });
  const v = video;
  if (!v) return;
  if (typeof v.requestVideoFrameCallback === "function") {
    HEADING.loopKind = "rvfc";
    const cb = () => {
      if (!HEADING.enabled || video !== v) return;
      try {
        tickHeading();
      } catch (err) {
        console.warn("[跟跑助手] 朝向识别异常：", err.message);
      }
      if (HEADING.enabled && video === v) {
        HEADING.rvfc = v.requestVideoFrameCallback(cb);
      }
    };
    HEADING.rvfc = v.requestVideoFrameCallback(cb);
  } else {
    HEADING.loopKind = "timer";
    HEADING.timer = setInterval(tickHeading, 50);
  }
}

function stopHeadingLoop() {
  if (HEADING.rvfc && video && typeof video.cancelVideoFrameCallback === "function") {
    try {
      video.cancelVideoFrameCallback(HEADING.rvfc);
    } catch {}
  }
  HEADING.rvfc = null;
  if (HEADING.timer) clearInterval(HEADING.timer);
  HEADING.timer = null;
  HEADING.loopKind = "";
}

function tickHeading() {
  if (!HEADING.enabled) return;
  HEADING.ticks = (HEADING.ticks || 0) + 1;
  const focus4 = HEADING.roi;
  if (!focus4) {
    markInvalid("没有视频小地图布局", null, false);
    return;
  }
  const {arrowEnabled, viewEnabled, auto} = HEADING;
  const {x: trimX, y: trimY} = auto.trim;
  const now = Date.now();
  const playing = video && !video.paused && !video.ended;
  const centerSampling = arrowEnabled && auto.active && playing && now < auto.deadline && now - auto.lastAttemptAt >= (auto.manual ? CENTER_TRY_MS : CENTER_BACKGROUND_TRY_MS);
  let large = null;
  if (viewEnabled || centerSampling) {
    large = grabCenter(focus4, 1.5, 512, trimX, trimY);
    if (!large && (trimX || trimY)) large = grabCenter(focus4, 1.5, 512);
  }
  let small = null;
  if (arrowEnabled) {
    small = large && cropCenterWindow(large, focus4, 0.62, 320, trimX, trimY);
    if (!small) small = grabCenter(focus4, 0.62, 320, trimX, trimY);
    if (!small && (trimX || trimY)) small = grabCenter(focus4);
  }
  const seen = small && inspectArrowWithRecovery(small.img, small.size, small.step);
  const best = seen?.valid ? {
    ...seen,
    size: small.size
  } : null;
  const candidate = viewEnabled && large && inspectConeWithRecovery(large.img, large.size, large.step);
  const mapPresent = !!best || (candidate?.markFrac || 0) >= MINIMAP_MARK_FRAC_MIN;
  const cone = mapPresent && candidate?.valid ? {
    ...candidate,
    size: large.size
  } : null;
  const canCenter = playing && (mapPresent || seen?.cyans >= 12);
  if (arrowEnabled && HEADING.centerPending && canCenter) beginAutoCenter(now, false);
  if (arrowEnabled && HEADING.auto.active) autoCenterStep(focus4, large, canCenter, now);
  const view = viewEnabled ? updateView(cone, now, mapPresent) : null;
  if (!arrowEnabled) {
    const moved = view && (HEADING.view.sent < 0 || Math.abs(angDiff(view.deg, HEADING.view.sent)) > 1.5);
    if (HEADING.mapReportedMissing === !mapPresent && !moved && (!view || now - HEADING.lastSentAt < 250)) return;
    HEADING.mapReportedMissing = !mapPresent;
    HEADING.lastSentAt = now;
    HEADING.view.sent = view ? view.deg : -1;
    sendHeading({
      ok: !!view,
      mapMissing: !mapPresent,
      ...viewEnvelope(view, cone)
    });
    return;
  }
  if (!best) {
    if (!HEADING.explained) {
      HEADING.explained = true;
      console.log(`[跟跑助手] 画面里没有小地图（金色 ${seen ? seen.cyans : 0} 像素，` + `伸展 ${seen ? (seen.tipFrac * 100).toFixed(0) : 0}%） · 转场 / 特写 / 对话时属正常`);
    }
    markInvalid(mapPresent ? "暂未识别到玩家箭头" : "画面里没有小地图", view ? viewEnvelope(view, cone) : null, mapPresent);
    return;
  }
  HEADING.explained = false;
  HEADING.invalidSince = 0;
  HEADING.mapReportedMissing = false;
  let conf = best.conf;
  if (cone && cone.valid && cone.conf > 0.12 && !best.fromCone) {
    const d = Math.abs(angDiff(cone.deg, best.angle));
    if (d < 25) conf = Math.min(1, conf + 0.12); else if (d > 60 && conf < 0.55) conf *= 0.7;
  }
  if (!HEADING.logged) {
    HEADING.logged = true;
    console.log(`[跟跑助手] 首次识别到朝向 ${best.angle.toFixed(1)}°（置信 ${(conf * 100).toFixed(0)}%，` + `金色 ${best.cyans} 像素，开口 ${best.openDeg}°（空段 ${best.runBins} 格），` + `指向 ${best.noseDeg}°，实心 ${best.tipSolid}/${best.backSolid}，` + `扇形 ${cone ? `${cone.deg.toFixed(0)}°/${(cone.conf * 100).toFixed(0)}%` : "无"}，` + `采样 ${best.size}px）`);
  }
  const out = smoothHeading(best.angle, conf, now, cone && cone.valid && cone.conf > 0.12 ? cone.deg : -1, cone && cone.valid && cone.conf > 0.12 ? cone.conf : 0);
  HEADING.raw.push(best.angle);
  if (HEADING.raw.length > 5) HEADING.raw.shift();
  if (out === null) {
    sendHeading({
      ok: true,
      angle: HEADING.lastAngle < 0 ? (90 - best.angle + 720) % 360 : (90 - HEADING.lastAngle + 720) % 360,
      confidence: conf,
      source: "arrow",
      hold: true,
      ...viewEnvelope(view, cone)
    });
    return;
  }
  HEADING.smooth = out;
  const moved = HEADING.lastAngle < 0 ? 999 : Math.abs(angDiff(out, HEADING.lastAngle));
  const viewMoved = view ? Math.abs(angDiff(view.deg, HEADING.view.sent)) : 0;
  if (HEADING.reportedValid === true && moved <= 0.6 && viewMoved <= 1.5 && now - HEADING.lastSentAt < 250) {
    return;
  }
  HEADING.reportedValid = true;
  HEADING.lastAngle = out;
  HEADING.lastSentAt = now;
  HEADING.view.sent = view ? view.deg : -1;
  const compass = (90 - out + 720) % 360;
  sendHeading({
    ok: true,
    angle: compass,
    confidence: conf,
    source: "arrow",
    ...viewEnvelope(view, cone)
  });
}

function tie(v) {
  if (v === video) return;
  if (HEADING.enabled) stopHeadingLoop();
  if (video) {
    for (const ev of EVENTS) video.removeEventListener(ev, onEvent, true);
  }
  if (video) video.removeAttribute("data-wwa-video");
  video = v;
  projectionWaiting = false;
  if (!v) {
    if (HEADING.enabled) startHeadingLoop();
    reportCinemaSize();
    push(true);
    return;
  }
  v.setAttribute("data-wwa-video", "");
  setVideoOnly(videoOnly);
  gatePlayback(v);
  if (HEADING.enabled) startHeadingLoop();
  for (const ev of EVENTS) v.addEventListener(ev, onEvent, true);
  if (!v.paused && !v.ended && v.readyState >= 3) notifyPlaybackReady(v);
  if (pendingPlay) {
    pendingPlay = false;
    safePlay();
  }
  console.log("[跟跑助手] 已接管视频元素", v.currentSrc || v.src || "");
  push(true);
}

function unfoldPlayer() {
  if (fullscreenTried) return;
  fullscreenTried = true;
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (tries > 12 || !document.body) {
      clearInterval(timer);
      return;
    }
    const btn = document.querySelector(".bpx-player-ctrl-web");
    if (!btn) return;
    btn.click();
    clearInterval(timer);
    console.log("[跟跑助手] 已切到播放器网页全屏");
  }, 1000);
}

function updateView(cone, now, mapPresent = true) {
  const V = HEADING.view;
  if (!mapPresent) {
    V.theta = -1;
    V.conf = 0;
    V.src = "";
    V.t = now;
    V.pending = -1;
    return null;
  }
  const ok = !!cone && cone.valid && cone.conf > 0.12;
  if (!ok) {
    if (V.theta < 0 || now - V.t > SIGHT_GRACE_MS) {
      V.pending = -1;
      return null;
    }
    V.conf = Math.max(0, V.conf * 0.85);
    V.src = "hold";
    return {
      deg: V.theta,
      conf: V.conf,
      src: "hold"
    };
  }
  const deg = cone.deg;
  const conf = cone.conf;
  if (V.pending >= 0) {
    const p = V.pending;
    V.pending = -1;
    if (Math.abs(angDiff(deg, p)) < SIGHT_PENDING_MATCH_DEG) {
      V.theta = deg;
    }
  }
  const jump = V.theta < 0 ? 999 : Math.abs(angDiff(deg, V.theta));
  if (V.theta < 0) {
    V.theta = deg;
  } else if (jump > SIGHT_JUMP_DEG) {
    V.pending = deg;
    V.conf = conf;
    V.src = "pending";
    V.t = now;
    return {
      deg: V.theta,
      conf,
      src: "pending"
    };
  } else {
    const k = 0.1 + 0.62 * conf;
    V.theta = (V.theta + angDiff(deg, V.theta) * k + 360) % 360;
  }
  V.conf = conf;
  V.src = "cone";
  V.t = now;
  return {
    deg: V.theta,
    conf,
    src: "cone"
  };
}
const CLEAN_CSS = `
  .bili-header, #biliMainHeader, .international-header,
  .right-container, #reco_list, .recommend-list-v1,
  .video-toolbar-container, .video-toolbar-left, .video-toolbar-right,
  #commentapp, .bili-comments, .comment-container,
  .video-sections-container, .bili-video-card, .pop-live-small-mode,
  .fixed-sidenav-storage-component, .ad-report { display: none !important; }
  .left-container { width: 100% !important; max-width: 100% !important; padding: 0 !important; margin: 0 !important; }
  html, body { background: #000 !important; }
`;

function videoRectInfo() {
  if (!video || !video.isConnected) return {
    ok: false,
    error: "no-video"
  };
  if (!video.videoWidth || !video.videoHeight) return {
    ok: false,
    error: "no-frame"
  };
  const r = video.getBoundingClientRect();
  let settle = "contain";
  try {
    settle = getComputedStyle(video).objectFit || "contain";
  } catch {}
  return {
    ok: true,
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
    vw: video.videoWidth,
    vh: video.videoHeight,
    fit: settle,
    vpW: window.innerWidth,
    vpH: window.innerHeight
  };
}
let fullscreenTried = false;

function viewEnvelope(view, cone) {
  if (!view) return {
    view: null,
    viewConfidence: 0,
    viewSource: "",
    viewWidth: 0
  };
  return {
    view: (90 - view.deg + 720) % 360,
    viewConfidence: Math.round(view.conf * 100) / 100,
    viewSource: view.src,
    viewWidth: view ? Math.round(cone && cone.width || 90) : 0
  };
}

function visibleArea(v) {
  const r = v.getBoundingClientRect();
  if (r.width < 80 || r.height < 60) return 0;
  const st = getComputedStyle(v);
  if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return 0;
  return r.width * r.height;
}
ipcRenderer.on("player", (_e, msg) => attach(msg));
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, {
    once: true
  });
} else {
  boot();
}
