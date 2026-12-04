"use strict";
const path = require("node:path");
const {mediaId, partId: segmentId, mediaTime, subtitleText, loadDanmaku: loadBarrage, loadSubtitle} = require("./data");
const SAMPLE_LIFETIME_MS = 1500;
const CHUNK_SECONDS = 8;
const CHUNK_INTERVAL = 2.5;
const CHUNK_LIMIT = 240;

function barrageSlice(items, time) {
  const start = Math.max(lowerBound(items, time - CHUNK_SECONDS), lowerBound(items, time) - CHUNK_LIMIT / 2);
  return items.slice(start, Math.min(start + CHUNK_LIMIT, lowerBound(items, time + CHUNK_SECONDS)));
}

function buildMediaHuds({BrowserWindow, screen, biliFetch, getAnchorWindow, onDanmakuShown: onBarrageShown}) {
  const barrage = newLayer("danmaku", loadBarrage);
  const subtitle = newLayer("subtitle", loadSubtitle);
  const options = {
    enableDanmakuProjection: false,
    danmakuOpacity: 80,
    danmakuScale: 100,
    enableSubtitleSprite: false
  };
  let disposed = false;
  let visible = false;
  let media = null;
  let clock = null;
  let domText = "";
  let cueTimer = null;
  function closeView(layer) {
    const view = layer.view;
    layer.view = null;
    if (view && !view.window.isDestroyed()) view.window.destroy();
  }
  function getExtent(layer) {
    const anchor = getAnchorWindow();
    if (!anchor || anchor.isDestroyed() || anchor.isMinimized()) return null;
    const extent = screen.getDisplayMatching(anchor.getBounds()).bounds;
    if (layer === barrage) return {
      ...extent
    };
    const height = Math.min(extent.height, Math.max(120, Math.round(extent.height / 4)));
    return {
      x: extent.x,
      y: extent.y + extent.height - height,
      width: extent.width,
      height
    };
  }
  function mirror() {
    for (const layer of [barrage, subtitle]) {
      if (wants(layer)) startRequest(layer); else stop(layer);
    }
    sketchBarrage();
    sketchSubtitle();
  }
  function position(at = performance.now()) {
    const elapsed = Math.min(SAMPLE_LIFETIME_MS, Math.max(0, at - clock.at));
    return {
      time: clock.time + (clock.playing ? elapsed * clock.rate / 1000 : 0),
      playing: clock.playing && elapsed < SAMPLE_LIFETIME_MS,
      rate: clock.rate,
      freshMs: SAMPLE_LIFETIME_MS - elapsed
    };
  }
  function refreshExtent() {
    if (disposed || !visible) return;
    for (const layer of [barrage, subtitle]) {
      const view = layer.view;
      if (!view) continue;
      const extent3 = getExtent(layer);
      if (extent3 && Object.keys(extent3).some(key => extent3[key] !== view.bounds[key])) {
        view.window.setBounds(extent3);
        view.bounds = extent3;
      }
    }
  }
  function secureView(layer) {
    if (layer.view || layer.failedWindow) return layer.view;
    const extent2 = getExtent(layer);
    if (!extent2) return null;
    const isBarrage = layer === barrage;
    const folder = __dirname;
    try {
      const window = new BrowserWindow({
        ...extent2,
        title: isBarrage ? "鸣潮跟跑助手 弹幕层" : "鸣潮跟跑助手 字幕层",
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: "#00000000",
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        webPreferences: {
          preload: path.join(folder, "bridge.js"),
          sandbox: true,
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: true,
          webviewTag: false,
          devTools: false,
          spellcheck: false,
          partition: "wwa-caption"
        }
      });
      const view = {
        window,
        bounds: extent2,
        ready: false,
        sliceAt: null,
        text: ""
      };
      layer.view = view;
      const contents = window.webContents;
      const flop = () => {
        if (layer.view !== view) return;
        layer.failedWindow = true;
        closeView(layer);
      };
      window.once("closed", flop);
      contents.once("render-process-gone", flop);
      contents.once("preload-error", flop);
      for (const event of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) {
        contents.on(event, e => e.preventDefault());
      }
      contents.setWindowOpenHandler(() => ({
        action: "deny"
      }));
      window.setIgnoreMouseEvents(true);
      window.setAlwaysOnTop(true, "floating");
      window.loadFile(path.join(folder, `${layer.kind}.html`)).then(() => {
        if (layer.view !== view) return;
        view.ready = true;
        if (isBarrage) sketchBarrage(true); else sketchSubtitle();
      }).catch(flop);
      return view;
    } catch {
      layer.failedWindow = true;
      closeView(layer);
      return null;
    }
  }
  function setMedia(value) {
    if (disposed) return;
    const id = mediaId(value?.id);
    const cid = segmentId(value?.cid);
    if (!media && !id || media?.id === id && media.cid === cid) return;
    stop(barrage);
    stop(subtitle);
    barrage.items = subtitle.items = null;
    media = id ? {
      id,
      cid
    } : null;
    clock = null;
    domText = "";
    mirror();
  }
  function setOptions(amend = {}) {
    if (disposed) return;
    if (typeof amend.enableDanmakuProjection === "boolean") options.enableDanmakuProjection = amend.enableDanmakuProjection;
    if (typeof amend.enableSubtitleSprite === "boolean") options.enableSubtitleSprite = amend.enableSubtitleSprite;
    options.danmakuOpacity = clamp(amend.danmakuOpacity, 0, 100, options.danmakuOpacity);
    options.danmakuScale = clamp(amend.danmakuScale, 50, 200, options.danmakuScale);
    mirror();
  }
  function setVisible(value) {
    if (disposed || visible === (value === true)) return;
    visible = value === true;
    mirror();
  }
  function sketchBarrage(hop = false) {
    if (!wants(barrage) || !clock || !barrage.items?.length) return;
    const {time, playing, rate, freshMs} = position();
    const current = barrage.view;
    const needsSlice = hop || current?.sliceAt == null || Math.abs(time - current.sliceAt) >= CHUNK_INTERVAL;
    const items = needsSlice ? barrageSlice(barrage.items, time) : undefined;
    if (items && !items.length) {
      if (current?.ready && current.window.isVisible()) {
        current.window.webContents.send("media-overlay:danmaku", {
          time,
          playing: false,
          rate,
          seek: true,
          items
        });
        current.window.hide();
        current.sliceAt = null;
      }
      return;
    }
    const view = secureView(barrage);
    if (!view?.ready) return;
    view.window.webContents.send("media-overlay:danmaku", {
      time,
      playing,
      rate,
      freshMs,
      seek: hop || view.sliceAt === null,
      opacity: options.danmakuOpacity,
      scale: options.danmakuScale,
      ...items ? {
        items
      } : {}
    });
    if (items) view.sliceAt = time;
    if (!view.window.isVisible()) {
      view.window.showInactive();
      onBarrageShown?.();
    }
  }
  function sketchSubtitle() {
    clearTimeout(cueTimer);
    cueTimer = null;
    if (!wants(subtitle) || !clock) return;
    const {time, playing, rate, freshMs} = position();
    const {text, next} = subtitle.items?.length ? subtitleAt(subtitle.items, time) : {
      text: domText,
      next: Infinity
    };
    const view = text ? secureView(subtitle) : subtitle.view;
    if (view?.ready) {
      if (view.text !== text) {
        view.window.webContents.send("media-overlay:subtitle", text);
        view.text = text;
      }
      if (text && !view.window.isVisible()) view.window.showInactive();
      if (!text && view.window.isVisible()) view.window.hide();
    }
    const delay = (next - time) * 1000 / rate;
    if (playing && delay < freshMs && !subtitle.failedWindow) {
      cueTimer = setTimeout(sketchSubtitle, Math.ceil(delay) + 1);
      cueTimer.unref();
    }
  }
  function startRequest(layer) {
    if (!media.cid || layer.request || layer.failedRequest || layer.items !== null) return;
    const request = new AbortController();
    layer.request = request;
    layer.load(biliFetch, media, request.signal).then(items => {
      if (layer.request !== request) return;
      layer.request = null;
      layer.items = items;
      if (layer === barrage) sketchBarrage(true); else sketchSubtitle();
    }, () => {
      if (layer.request !== request) return;
      layer.request = null;
      layer.failedRequest = true;
    });
  }
  function stop(layer) {
    const request = layer.request;
    layer.request = null;
    request?.abort();
    layer.failedRequest = false;
    layer.failedWindow = false;
    closeView(layer);
    if (layer === subtitle) {
      clearTimeout(cueTimer);
      cueTimer = null;
    }
  }
  function teardown() {
    if (disposed) return;
    disposed = true;
    stop(barrage);
    stop(subtitle);
    barrage.items = subtitle.items = null;
    media = clock = null;
    domText = "";
  }
  function updatePlayback(revise = {}) {
    if (disposed || !media) return;
    const hasTime = mediaTime(revise.time);
    const at = performance.now();
    const prior = clock && position(at);
    const playing = typeof revise.playing === "boolean" ? revise.playing : !!clock?.playing;
    const rate = clamp(revise.rate, 0.1, 16, clock?.rate ?? 1);
    const time = hasTime ? revise.time : prior?.time;
    const tolerance = !playing && !prior?.playing ? 0.08 : 1.25;
    const skip = revise.seek === true || hasTime && prior && Math.abs(time - prior.time) > tolerance;
    if (typeof revise.subtitleText === "string") domText = subtitleText(revise.subtitleText); else if (skip) domText = "";
    if (time !== undefined && (hasTime || skip || playing !== clock?.playing || rate !== clock?.rate)) {
      clock = {
        time,
        playing,
        rate,
        at
      };
      sketchBarrage(skip);
    }
    sketchSubtitle();
  }
  function wants(layer) {
    return !disposed && visible && !!media && (layer === barrage ? options.enableDanmakuProjection && options.danmakuOpacity > 0 : options.enableSubtitleSprite);
  }
  return {
    setOptions,
    setMedia,
    updatePlayback,
    setVisible,
    refreshBounds: refreshExtent,
    dispose: teardown
  };
}

function clamp(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function lowerBound(items, time) {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = lo + hi >>> 1;
    if (items[mid].t < time) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function newLayer(kind, load) {
  return {
    kind,
    load,
    request: null,
    failedRequest: false,
    items: null,
    view: null,
    failedWindow: false
  };
}

function subtitleAt(cues, time) {
  const lines = new Set();
  let next = Infinity;
  for (const cue of cues) {
    if (cue.from > time) {
      next = Math.min(next, cue.from);
      break;
    }
    if (cue.to > time) {
      if (lines.size < 3) lines.add(cue.text);
      next = Math.min(next, cue.to);
    }
  }
  return {
    text: subtitleText([...lines].join("\n")),
    next
  };
}
module.exports = {
  createMediaOverlays: buildMediaHuds
};
