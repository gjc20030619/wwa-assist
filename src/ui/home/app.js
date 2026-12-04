"use strict";
const $ = id => document.getElementById(id);
const emptyVideo = {
  found: false,
  playing: false,
  current: 0,
  duration: 0,
  rate: 1,
  muted: false,
  volume: 1
};
const state = {
  boot: null,
  id: "",
  p: 1,
  pages: [],
  guestReady: false,
  queue: [],
  video: {
    ...emptyVideo
  },
  seeking: false,
  drawer: false,
  uiTimer: null,
  toastTimer: null,
  immersiveTimer: null,
  loadIssuedAt: 0,
  load: null,
  pendingLoad: null,
  loadTimer: null,
  compatible: false
};
let wv = null;

function armPlaybackTimeout(load) {
  clearTimeout(state.loadTimer);
  state.loadTimer = setTimeout(() => {
    const message = load.documentReady ? "B 站播放页已打开，视频读取超时" : "B 站播放页打开超时";
    showLoadFailure(load, message);
  }, 22000);
}

function attachCinemaState(on) {
  $("app").classList.toggle("video-only", !!on);
  if (on) {
    closeCalib();
    state.seeking = false;
  }
}

function attachState(v) {
  if (!v) return;
  const load = state.load;
  if (!load) return;
  if (v.verification) {
    showLoadFailure(load, "B 站要求安全验证");
    return;
  }
  state.video = {
    ...emptyVideo,
    ...v
  };
  mirrorSegmentFromPeer(v, true);
  if (v.mediaError) {
    showLoadFailure(load, `视频读取失败（媒体错误 ${v.mediaError}）`);
  } else if (v.ready) {
    clearTimeout(state.loadTimer);
    load.failed = false;
    $("placeholder").classList.add("concealed");
  }
  composeVideoControls();
  if (v.title && v.title !== "哔哩哔哩") $("videoTitle").textContent = v.title;
}

function beautify(acc) {
  if (!acc) return "未设置";
  if ((/^RMB\+Mouse4$/i).test(acc)) return "右键＋侧键 ◀";
  if ((/^RMB\+Mouse5$/i).test(acc)) return "右键＋侧键 ▶";
  if ((/^Mouse4$/i).test(acc)) return "鼠标侧键 ◀";
  if ((/^Mouse5$/i).test(acc)) return "鼠标侧键 ▶";
  return String(acc).replace(/\bSuper\b/g, "Win").replace(/\bLeft\b/g, "←").replace(/\bRight\b/g, "→").replace(/\bUp\b/g, "↑").replace(/\bDown\b/g, "↓").replace(/\bSpace\b/g, "空格");
}
document.addEventListener("DOMContentLoaded", prime);

function buildWebview(load) {
  const view = document.createElement("webview");
  const active = () => wv === view && state.load === load;
  wv = view;
  view.id = "view";
  view.setAttribute("partition", "persist:bili");
  if (state.compatible) view.setAttribute("webpreferences", "sandbox=no");
  view.setAttribute("src", load.url);
  view.addEventListener("dom-ready", () => {
    if (!active()) return;
    load.documentReady = true;
    state.guestReady = true;
    sendPlayer({
      cmd: "ping"
    });
    sendPlayer({
      cmd: "clean",
      on: true
    });
    mirrorHeadingToPeer();
    if (load.autoplay) sendPlayer({
      cmd: "play"
    });
    flush();
  });
  view.addEventListener("did-finish-load", () => {
    if (active() && load.autoplay && !state.video.ready && !state.video.playing) sendPlayer({
      cmd: "play"
    });
  });
  view.addEventListener("ipc-message", event => {
    if (!active() || !state.guestReady) return;
    const envelope = event.args?.[0];
    switch (event.channel) {
      case "state":
        attachState(envelope);
        break;
      case "want-window-fullscreen":
        window.api.action("fullscreen", !!envelope);
        break;
      case "bearing":
        onPeerHeading(envelope);
        break;
      case "bearing-autocenter":
        onPeerAutoCenter(envelope);
        break;
      case "bearing-dump":
        onPeerDump(envelope);
        break;
      case "video-rect":
        {
          const finishRect = rectWaiter;
          rectWaiter = null;
          finishRect?.(envelope);
          break;
        }
      default:
        break;
    }
  });
  const onNav = event => {
    if (!active() || !event.isMainFrame) return;
    const segment = segmentFromUrl(event.url);
    const id = idFromUrl(event.url);
    if (segment && id) mirrorSegmentFromPeer({
      p: segment,
      vid: id
    }, false);
  };
  view.addEventListener("did-navigate-in-page", onNav);
  view.addEventListener("did-frame-navigate", event => {
    if (!active() || !event.isMainFrame) return;
    if (load.committed || load.documentReady) {
      state.guestReady = false;
      load.documentReady = false;
      load.failed = false;
      state.video = {
        ...emptyVideo
      };
      composeVideoControls();
      showPlaceholder("正在打开 B 站播放页…");
      armPlaybackTimeout(load);
    }
    load.committed = true;
    onNav(event);
    if (event.httpResponseCode >= 400) {
      showLoadFailure(load, `B 站页面返回 HTTP ${event.httpResponseCode}`);
    }
  });
  view.addEventListener("did-fail-load", event => {
    if (!active() || !event.isMainFrame || event.errorCode === -3) return;
    showLoadFailure(load, `B 站页面打开失败（${event.errorCode}）`);
  });
  view.addEventListener("render-process-gone", event => {
    if (!active() || event.details.reason === "clean-exit") return;
    state.guestReady = false;
    state.video = {
      ...emptyVideo
    };
    composeVideoControls();
    const {reason, exitCode} = event.details;
    const hexCode = `0x${(exitCode >>> 0).toString(16).toUpperCase()}`;
    const offerCompatibility = state.boot.playbackCompatibility && !state.compatible && !load.committed && (reason === "crashed" || reason === "abnormal-exit") && hexCode === "0x80000003";
    showLoadFailure(load, `播放页进程退出（${hexCode}）`, offerCompatibility);
  });
  $("stage").appendChild(view);
}

function changeSegment(delta) {
  if (state.pages.length < 2) {
    flash("这个视频只有一个分 P");
    return;
  }
  const next = Math.min(state.pages.length, Math.max(1, state.p + delta));
  if (next === state.p) {
    flash(delta > 0 ? "已经是最后一个分 P" : "已经是第一个分 P");
    return;
  }
  loadVideo(state.id, next, true);
}

function closeCalib() {
  calib.open = false;
  calib.target = null;
  $("calib").classList.add("concealed");
}

function composeCalib() {
  const el = $("calibBox");
  el.style.left = `${calib.cx - calib.r}px`;
  el.style.top = `${calib.cy - calib.r}px`;
  el.style.width = `${calib.r * 2}px`;
  el.style.height = `${calib.r * 2}px`;
  $("calibSize").textContent = `直径 ${Math.round(calib.r * 2)}px`;
}

function composeProgress(cur, total) {
  const pct = total > 0 ? Math.min(100, cur / total * 100) : 0;
  $("bar").style.width = pct + "%";
  $("knob").style.left = pct + "%";
}

function composeVideoControls() {
  const v = state.video;
  $("btnPlay").classList.toggle("playing", !!v.playing);
  $("btnMute").classList.toggle("muted", !!(v.muted || v.volume === 0));
  $("btnSpeed").textContent = `${(v.rate || 1).toFixed(2).replace(/0$/, "")}×`;
  if (!state.seeking) composeProgress(v.current, v.duration);
  $("timeText").textContent = `${fmt(v.current)} / ${fmt(v.duration)}`;
}

function contentFrame(info) {
  const stage = $("stage").getBoundingClientRect();
  const W = stage.width || 1;
  const H = stage.height || 1;
  const vpW = info.vpW || W;
  const vpH = info.vpH || H;
  const ex = info.x / vpW * W;
  const ey = info.y / vpH * H;
  const ew = info.w / vpW * W;
  const eh = info.h / vpH * H;
  if (info.fit === "fill") return {
    x: ex,
    y: ey,
    w: ew,
    h: eh
  };
  const scale = info.fit === "cover" ? Math.max(ew / info.vw, eh / info.vh) : Math.min(ew / info.vw, eh / info.vh);
  const w = info.vw * scale;
  const h = info.vh * scale;
  return {
    x: ex + (ew - w) / 2,
    y: ey + (eh - h) / 2,
    w,
    h
  };
}

function currentLayout() {
  const heading = state.boot.settings.bearing;
  return heading.layouts.find(layout => layout.id === heading.activeLayoutId);
}

function discardWebview() {
  const previous = wv;
  wv = null;
  previous?.remove();
  state.guestReady = false;
  state.queue = [];
  state.video = {
    ...emptyVideo
  };
  state.seeking = false;
  $("progress").classList.remove("moving");
  composeVideoControls();
  const finishRect = rectWaiter;
  rectWaiter = null;
  finishRect?.(null);
}
let layoutHintTimer = null;
let layoutHinted = false;

function flash(text, ms = 2400) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("revealed");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("revealed"), ms);
}

function flipUrlbar(show) {
  $("urlbar").classList.toggle("hidden", !show);
}

function flush() {
  const q = state.queue.splice(0);
  for (const m of q) sendPlayer(m);
}

function fmt(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const ss = s % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}
const calib = {
  open: false,
  target: null,
  box: null,
  cx: 0,
  cy: 0,
  r: 60
};
let rectWaiter = null;

function idFromUrl(u) {
  const m = (/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i).exec(String(u || ""));
  return m ? m[1].toLowerCase() : "";
}

function linkAutoHide() {
  document.addEventListener("mousemove", wakeUi);
  document.addEventListener("mouseenter", wakeUi);
  wakeUi();
}

function linkCalib() {
  const frame2 = $("calibBox");
  let drag = null;
  const stageOrigin = () => $("stage").getBoundingClientRect();
  frame2.addEventListener("pointerdown", e => {
    if (!calib.open) return;
    e.preventDefault();
    const o = stageOrigin();
    drag = {
      ox: calib.cx - (e.clientX - o.left),
      oy: calib.cy - (e.clientY - o.top)
    };
    frame2.setPointerCapture(e.pointerId);
  });
  frame2.addEventListener("pointermove", e => {
    if (!calib.open || !drag) return;
    const o = stageOrigin();
    calib.cx = e.clientX - o.left + drag.ox;
    calib.cy = e.clientY - o.top + drag.oy;
    composeCalib();
  });
  const stop = () => {
    drag = null;
  };
  frame2.addEventListener("pointerup", stop);
  frame2.addEventListener("pointercancel", stop);
  frame2.addEventListener("wheel", e => {
    if (!calib.open) return;
    e.preventDefault();
    const max = calib.box ? calib.box.w * 0.45 : 400;
    calib.r = Math.min(max, Math.max(10, calib.r * (e.deltaY < 0 ? 1.08 : 0.926)));
    composeCalib();
  }, {
    passive: false
  });
  $("calib").addEventListener("pointerdown", e => {
    if (!calib.open || e.target !== $("calib")) return;
    const o = stageOrigin();
    calib.cx = e.clientX - o.left;
    calib.cy = e.clientY - o.top;
    composeCalib();
  });
  $("calibOk").addEventListener("click", saveCalib);
  $("calibCancel").addEventListener("click", closeCalib);
}

function linkHandle() {
  const handle = $("grip");
  handle.addEventListener("pointerdown", e => {
    e.preventDefault();
    const startW = window.innerWidth;
    const startH = window.innerHeight;
    const sx = e.screenX;
    const sy = e.screenY;
    handle.setPointerCapture(e.pointerId);
    const move = ev => {
      window.api.action("resize", {
        w: Math.max(240, startW + (ev.screenX - sx)),
        h: Math.max(150, startH + (ev.screenY - sy))
      });
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

function linkProgress() {
  const el = $("progress");
  const ratio = e => {
    const r = el.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const hopTo = e => {
    const d = state.video.duration;
    if (!d) return;
    const t = ratio(e) * d;
    composeProgress(t, d);
    $("timeText").textContent = `${fmt(t)} / ${fmt(d)}`;
    sendPlayer({
      cmd: "seek",
      value: t
    });
  };
  el.addEventListener("pointerdown", e => {
    if (!state.video.duration) {
      flash("视频还没准备好");
      return;
    }
    state.seeking = true;
    el.classList.add("moving");
    el.setPointerCapture(e.pointerId);
    hopTo(e);
  });
  el.addEventListener("pointermove", e => {
    if (!state.seeking) return;
    const d = state.video.duration;
    if (!d) return;
    const t = ratio(e) * d;
    composeProgress(t, d);
    $("timeText").textContent = `${fmt(t)} / ${fmt(d)}`;
  });
  el.addEventListener("pointerup", e => {
    if (!state.seeking) return;
    state.seeking = false;
    el.classList.remove("moving");
    hopTo(e);
  });
  el.addEventListener("pointercancel", () => {
    state.seeking = false;
    el.classList.remove("moving");
  });
}

function linkShortcuts() {
  const isField = el => !!el && (/^(INPUT|TEXTAREA|SELECT)$/).test(el.tagName) && el.type !== "checkbox" && el.type !== "range";
  document.addEventListener("focusin", e => window.api.typing(isField(e.target)));
  document.addEventListener("focusout", () => window.api.typing(false));
  window.api.onHotkey(action => {
    switch (action) {
      case "togglePlay":
        sendPlayer({
          cmd: "toggle"
        });
        break;
      case "seekBack":
        sendPlayer({
          cmd: "seekBy",
          value: -5
        });
        break;
      case "seekFwd":
        sendPlayer({
          cmd: "seekBy",
          value: 5
        });
        break;
      case "prevPart":
        changeSegment(-1);
        break;
      case "nextPart":
        changeSegment(1);
        break;
      default:
        break;
    }
  });
  window.addEventListener("keydown", e => {
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.target && e.target.tagName === "SELECT") return;
    if (e.key === "Escape") {
      if ($("app").classList.contains("fullscreen-mode")) window.api.action("fullscreen", false);
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      sendPlayer({
        cmd: "toggle"
      });
    } else if (e.code === "ArrowLeft") {
      sendPlayer({
        cmd: "seekBy",
        value: -5
      });
    } else if (e.code === "ArrowRight") {
      sendPlayer({
        cmd: "seekBy",
        value: 5
      });
    }
  });
}

function linkUi() {
  const loadInput = () => loadVideo($("urlInput").value, undefined, true);
  $("btnLoad").addEventListener("click", loadInput);
  $("urlInput").addEventListener("keydown", e => {
    if (e.key === "Enter") loadInput();
    e.stopPropagation();
  });
  $("btnRetry").addEventListener("click", retryPlayback);
  $("btnBrowser").addEventListener("click", async () => {
    if (!state.load?.url) return;
    const opened = await window.api.action("open-video-browser", playbackUrl(state.load)).catch(() => false);
    if (!opened) flash("无法打开默认浏览器");
  });
  $("btnLink").addEventListener("click", () => {
    const bar = $("urlbar");
    const willHide = !bar.classList.contains("concealed");
    flipUrlbar(!willHide);
    if (!willHide) $("urlInput").focus();
  });
  $("btnPlay").addEventListener("click", () => sendPlayer({
    cmd: "toggle"
  }));
  $("btnMute").addEventListener("click", () => {
    savePlaybackPreference({
      muted: !state.boot.settings.muted
    });
  });
  $("btnSpeed").addEventListener("click", () => window.api.action("cycle-speed"));
  window.api.onNotice(text => {
    if (text) flash(text);
  });
  window.api.onPlaybackState(next => {
    if (!next) return;
    $("btnSpeed").classList.toggle("temporary", !!next.holdActive);
    $("btnSpeed").title = next.holdActive ? `临时 ${next.temporaryPlaybackRate}× · 松开恢复 ${next.playbackRate}×` : "循环倍速：1 → 1.25 → 1.5 → 2";
  });
  $("layoutSelect").addEventListener("change", async event => {
    const result = await window.api.updateBearingLayout({
      op: "select",
      id: event.target.value
    }).catch(() => null);
    if (result?.ok) return;
    paintLayoutSelect();
    flash("无法切换布局，请重试");
  });
  $("partSelect").addEventListener("change", e => {
    loadVideo(state.id, Number(e.target.value), true);
  });
  $("btnMin").addEventListener("click", () => window.api.action("minimize"));
  $("btnClose").addEventListener("click", () => window.api.action("close"));
  $("btnSettings").addEventListener("click", () => window.api.action("open-console"));
  window.api.onLogin(async nav => {
    if (!nav) return null;
    flash(`已登录：${nav.uname}，正在按高清重载`, 3600);
    if (state.id) loadVideo(state.id, state.p, true);
    return null;
  });
  window.api.onFloatCmd(c => {
    if (!c) return;
    if (c.cmd === "calib" && c.command) openCalib(c.command); else if (c.cmd === "autocenter") sendPlayer({
      cmd: "autocenter"
    }); else if (c.cmd === "dump") sendPlayer({
      cmd: "bearing",
      dump: true
    }); else if (c.cmd === "load" && c.text) loadVideo(c.text, Number(c.p) || 1, true);
  });
  window.api.onSettingsChanged(next => {
    if (!next) return;
    const previous = state.boot.settings.bearing;
    state.boot.settings = next;
    if (previous.activeLayoutId !== next.bearing.activeLayoutId || !(next.bearing.enabled || next.bearing.viewEnabled)) resetLayoutHint();
    if (calib.target?.op === "calibrate" && calib.target.id !== next.bearing.activeLayoutId) closeCalib();
    if (previous.activeLayoutId !== next.bearing.activeLayoutId || previous.enabled !== next.bearing.enabled || previous.viewEnabled !== next.bearing.viewEnabled || JSON.stringify(previous.layouts) !== JSON.stringify(next.bearing.layouts)) paintLayoutSelect();
    mirrorHeadingToPeer();
  });
  window.api.onWinState(s => {
    if (!s) return;
    if (s.fullscreen !== undefined) setImmersive(s.fullscreen);
    if (s.immersion !== undefined) attachCinemaState(s.immersion);
  });
  window.api.onFloatState(next => {
    if (next && next.immersion !== undefined) attachCinemaState(next.immersion);
  });
  linkProgress();
  linkHandle();
  linkCalib();
  linkAutoHide();
}

async function loadVideo(text, segment3, autoplay) {
  const t = String(text || "").trim();
  if (!t) {
    flash("先粘贴一个视频链接");
    return;
  }
  const load = {
    text: t,
    part: segment3,
    autoplay
  };
  state.pendingLoad = load;
  if (!wv) showPlaceholder("正在读取视频信息…");
  let res;
  try {
    res = await window.api.load({
      text: t,
      p: segment3
    });
  } catch {
    res = {
      ok: false,
      message: "未能读取视频信息"
    };
  }
  if (state.pendingLoad !== load) return;
  state.pendingLoad = null;
  if (!res?.ok) {
    const message = res?.message || "未能读取视频信息";
    if (wv) {
      flash(message, 4000);
    } else {
      state.load = load;
      showLoadFailure(load, message);
    }
    return;
  }
  load.url = res.url;
  state.id = res.id;
  state.p = res.p;
  state.pages = res.pages || [];
  $("urlInput").value = t;
  $("videoTitle").textContent = res.title || res.id;
  $("videoTitle").title = res.owner ? `${res.title} · UP：${res.owner}` : res.title || "";
  $("partSelect").value = String(res.p);
  paintSegments();
  flipUrlbar(false);
  startPlayback(load);
  if (res.message) flash(res.message, 3500);
}

function matchesCurrentLayout(envelope2) {
  const layout = currentLayout();
  return layout && envelope2 && envelope2.layoutId === layout.id && envelope2.revision === layout.revision;
}

function mirrorHeadingToPeer() {
  const heading3 = state.boot.settings.bearing;
  const layout = currentLayout();
  sendPlayer({
    cmd: "bearing",
    on: !!(heading3.enabled || heading3.viewEnabled),
    arrowEnabled: !!heading3.enabled,
    viewEnabled: heading3.viewEnabled === true,
    roi: layout?.roi || null,
    layoutId: layout?.id,
    revision: layout?.revision,
    autoCenter: !!layout && !layout.centered
  });
}

function mirrorSegmentFromPeer(v, fromPeer) {
  const n = Number(v && v.p);
  if (!Number.isFinite(n) || n < 1 || n === state.p) return;
  if (!state.pages.length || n > state.pages.length) return;
  const vid = String(v && v.vid || "").toLowerCase();
  if (vid && state.id && vid !== String(state.id).toLowerCase()) return;
  if (fromPeer && Date.now() - state.loadIssuedAt < 1500) return;
  setCurrentSegment(n, true);
}

async function onPeerAutoCenter(envelope4) {
  if (!state.guestReady || envelope4?.phase !== "done" || !matchesCurrentLayout(envelope4)) return;
  const result = await window.api.autoCenterResult(envelope4).catch(() => null);
  if (!result?.ok && envelope4.applied && matchesCurrentLayout(envelope4)) {
    sendPlayer({
      cmd: "autocenter-discard",
      layoutId: envelope4.layoutId,
      revision: envelope4.revision
    });
  }
  if (!result && envelope4.manual) flash("圆心结果未保存，请重试");
}

async function onPeerDump(p) {
  if (!p) return;
  if (!p.dataUrl) {
    flash(`抓帧失败：${p.error || "未知原因"}`, 5000);
    console.warn("[bearing-dump]", p);
    return;
  }
  const res = await window.api.saveDump(p);
  console.log("[bearing-dump]", {
    ...p,
    dataUrl: "(略)",
    file: res.file
  });
  flash(`已存 bearing-frame.png（${res.dir}），${p.size}px / 不透明 ${p.opaque}/${p.total}`, 8000);
}

function onPeerHeading(envelope3) {
  const heading4 = state.boot.settings.bearing;
  if (!state.guestReady || !(heading4.enabled || heading4.viewEnabled) || !matchesCurrentLayout(envelope3)) return;
  const hasAngle = typeof envelope3.angle === "number";
  const hasView = typeof envelope3.view === "number";
  if (envelope3.clear || hasAngle || hasView || envelope3.mapMissing === false) {
    resetLayoutHint();
  } else if (envelope3.mapMissing && !layoutHinted && !layoutHintTimer) {
    layoutHintTimer = setTimeout(() => {
      layoutHintTimer = null;
      if (!state.video.playing || !matchesCurrentLayout(envelope3)) return;
      layoutHinted = true;
      flash("当前布局找不到小地图，可到「方位标定」切换或新增布局", 6500);
    }, 7000);
  }
  window.api.bearing({
    layoutId: envelope3.layoutId,
    revision: envelope3.revision,
    angle: hasAngle ? envelope3.angle : null,
    confidence: envelope3.confidence || 0,
    view: hasView ? envelope3.view : null,
    viewConfidence: envelope3.viewConfidence || 0,
    viewSource: envelope3.viewSource || "",
    viewWidth: envelope3.viewWidth || 0,
    hold: !!envelope3.hold,
    clear: !!envelope3.clear,
    clearAngle: !!envelope3.clearAngle
  });
}

async function openCalib(command) {
  if (!state.id) return flash("请先载入一个视频，再框选小地图", 3200);
  if (rectWaiter || $("calibOk").disabled) return;
  const videoId = state.id;
  const segment2 = state.p;
  const info = await requestVideoRect();
  if (videoId !== state.id || segment2 !== state.p) return;
  if (!info?.ok) return flash("视频画面还没准备好，请稍后再试", 4000);
  const layout = currentLayout();
  if (!layout || command.op === "calibrate" && command.id !== layout.id) return;
  calib.box = contentFrame(info);
  calib.target = command.op === "create" ? {
    op: "create",
    name: command.name
  } : {
    op: "calibrate",
    id: layout.id
  };
  const base = layout.roi;
  calib.cx = calib.box.x + base.cx * calib.box.w;
  calib.cy = calib.box.y + base.cy * calib.box.h;
  calib.r = base.r * calib.box.w;
  calib.open = true;
  $("calib").classList.remove("concealed");
  $("calibHint").textContent = `「${command.name || layout.name}」 · 拖动圆环、滚轮调大小，套住视频小地图即可`;
  composeCalib();
}

function paintLayoutSelect() {
  const heading2 = state.boot.settings.bearing;
  const select = $("layoutSelect");
  select.replaceChildren(...heading2.layouts.map(layout => {
    const option = document.createElement("option");
    option.value = layout.id;
    option.textContent = layout.name;
    return option;
  }));
  select.value = heading2.activeLayoutId;
  select.title = `视频小地图布局：${currentLayout().name}`;
  select.classList.toggle("hidden", !heading2.enabled && !heading2.viewEnabled || heading2.layouts.length < 2);
}

function paintSegments() {
  const sel = $("partSelect");
  sel.textContent = "";
  if (!state.pages.length) {
    sel.classList.add("concealed");
    return;
  }
  const total = state.pages.length;
  let curLabel = "";
  for (const pg of state.pages) {
    const opt = document.createElement("option");
    opt.value = String(pg.page);
    const label = `P${pg.page}/${total} ${pg.part || ""}`.trim();
    const cur = pg.page === state.p;
    opt.textContent = cur ? `▶ ${label}` : label;
    opt.title = label;
    sel.appendChild(opt);
    if (cur) curLabel = label;
  }
  sel.value = String(state.p);
  sel.title = curLabel ? `当前 ${curLabel}` : "分 P";
  sel.classList.toggle("hidden", total < 2);
}

function playbackUrl(load) {
  const url = new URL(load.url);
  url.searchParams.set("p", String(state.p));
  return url.href;
}

async function prime() {
  state.boot = await window.api.boot();
  const s = state.boot.settings;
  state.pages = [];
  attachCinemaState(!!(state.boot.floatState && state.boot.floatState.immersion));
  paintLayoutSelect();
  linkUi();
  linkShortcuts();
  document.body.classList.add("ui-layer");
  if (state.boot.nav?.ok && !state.boot.nav.loggedIn) {
    setTimeout(() => flash("未登录：部分视频只能看预览。点 ⚙ 打开启动器，在那边登录即可", 5200), 1200);
  }
  if (state.boot.failedHotkeys && state.boot.failedHotkeys.length) {
    const names = state.boot.failedHotkeys.map(f => beautify(f.accelerator)).join("、");
    flash(`快捷键被占用，已失效：${names}`, 4200);
  }
  if (state.boot.initialUrl) {
    loadVideo(state.boot.initialUrl, undefined, true);
  } else if (s.lastText) {
    const p = Number(s.lastPart) || 1;
    const total = Number(s.lastPageCount) || 0;
    loadVideo(s.lastText, p, true);
    const name = s.lastTitle || s.lastVideoId || s.lastText;
    flash(`继续上次观看：${name} · P${p}${total ? "/" + total : ""}`, 4200);
  } else {
    $("urlInput").focus();
  }
}

function requestVideoRect() {
  return new Promise(derive => {
    if (!wv || !state.guestReady) {
      derive(null);
      return;
    }
    rectWaiter = derive;
    try {
      wv.send("player", {
        cmd: "video-rect"
      });
    } catch {
      rectWaiter = null;
      derive(null);
      return;
    }
    setTimeout(() => {
      if (rectWaiter === derive) {
        rectWaiter = null;
        derive(null);
      }
    }, 1500);
  });
}

function resetLayoutHint() {
  clearTimeout(layoutHintTimer);
  layoutHintTimer = null;
  layoutHinted = false;
}

function retryPlayback() {
  const load = state.load;
  if (!load?.failed || state.pendingLoad) return;
  if (!load.url) {
    loadVideo(load.text, load.part, load.autoplay);
    return;
  }
  if (load.offerCompatibility) state.compatible = true;
  startPlayback({
    text: load.text,
    url: playbackUrl(load),
    autoplay: load.autoplay
  });
}

async function saveCalib() {
  const {box: frame, target} = calib;
  const button = $("calibOk");
  if (!calib.open || !target || !frame?.w || button.disabled) return;
  const focus2 = {
    cx: (calib.cx - frame.x) / frame.w,
    cy: (calib.cy - frame.y) / frame.h,
    r: calib.r / frame.w
  };
  button.disabled = true;
  try {
    const result = await window.api.updateBearingLayout({
      ...target,
      roi: focus2
    });
    if (!result.ok) {
      const messages = {
        duplicate: "已有同名布局，请返回「方位标定」换个名字",
        roi: "请把圆心放在视频画面内，并让圆环套住小地图"
      };
      flash(messages[result.reason] || "布局未保存，请重新框选");
      return;
    }
    if (calib.target === target) closeCalib();
    flash(state.boot.settings.bearing.enabled ? "布局已保存，播放时自动对准圆心" : "布局已保存，开启方位箭头后生效");
  } catch {
    flash("布局未保存，请重试");
  } finally {
    button.disabled = false;
  }
}

function savePlaybackPreference(amend) {
  Object.assign(state.boot.settings, amend);
  try {
    const result = window.api.save(amend);
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {}
}

function segmentFromUrl(u) {
  const m = (/[?&](?:p|page)=(\d+)/).exec(String(u || ""));
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sendPlayer(msg) {
  if (!wv) return;
  if (!state.guestReady) {
    state.queue.push(msg);
    return;
  }
  wv.send("player", msg).catch(() => {});
}

function setCurrentSegment(n, auto) {
  if (!Number.isFinite(n) || n < 1) return;
  state.p = n;
  closeCalib();
  resetLayoutHint();
  paintSegments();
  if (!auto) return;
  try {
    const r = window.api.save({
      lastPart: n
    });
    if (r && typeof r.catch === "function") r.catch(() => {});
  } catch {}
  flash(`已切到 P${n}${state.pages.length ? "/" + state.pages.length : ""}`, 1600);
}

function setImmersive(on) {
  const app = $("app");
  app.classList.toggle("immersive", !!on);
  if (!on) return;
  const bar = $("titlebar");
  bar.classList.add("revealed");
  clearTimeout(state.immersiveTimer);
  state.immersiveTimer = setTimeout(() => bar.classList.remove("revealed"), 3000);
}

function showLoadFailure(load, message, offerCompatibility = false) {
  if (state.load !== load || load.failed && !offerCompatibility) return;
  clearTimeout(state.loadTimer);
  load.failed = true;
  load.offerCompatibility = offerCompatibility;
  $("btnRetry").textContent = offerCompatibility ? "兼容重试" : "重试";
  $("btnBrowser").hidden = !load.url;
  const hint = offerCompatibility ? "兼容重试会关闭本浮窗的播放页沙箱" : "";
  showPlaceholder(message, hint, true);
}

function showPlaceholder(text, hint = "", failed = false) {
  const ph = $("placeholder");
  ph.classList.remove("concealed");
  ph.classList.toggle("failed", failed);
  ph.querySelector("p").textContent = text;
  $("placeholderHint").textContent = hint;
  $("placeholderHint").hidden = !hint;
  $("loadActions").hidden = !failed;
}

function startPlayback(load) {
  state.load = load;
  discardWebview();
  closeCalib();
  resetLayoutHint();
  window.api.bearing({
    clear: true
  });
  state.loadIssuedAt = Date.now();
  showPlaceholder("正在打开 B 站播放页…");
  armPlaybackTimeout(load);
  buildWebview(load);
}

function wakeUi() {
  document.body.classList.add("ui-layer");
  clearTimeout(state.uiTimer);
  state.uiTimer = setTimeout(() => {
    if (!state.video.playing || state.seeking || state.drawer) return;
    if ($("urlbar").matches(":hover") || $("titlebar").matches(":hover")) return;
    document.body.classList.remove("ui-layer");
  }, 2600);
}
