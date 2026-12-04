"use strict";

function buildHudPlayback({layers, fetchVideoInfo, publishGuestOptions: publishPeerOptions}) {
  const metadata = new Map();
  let options = {
    danmaku: false,
    subtitle: false
  };
  let visible = false;
  let ready = false;
  let page = null;
  let hunt = null;
  let attemptedId = "";
  let mediaKey = "";
  let lastPlayback = null;
  function abortLookup() {
    hunt?.abort();
    hunt = null;
    attemptedId = "";
  }
  function huntMetadata() {
    const id = page?.id;
    if (!id || !ready || metadata.has(id) || attemptedId === id) return;
    abortLookup();
    attemptedId = id;
    const request = new AbortController();
    hunt = request;
    fetchVideoInfo(id, {
      signal: request.signal
    }).then(info => {
      if (hunt === request && !request.signal.aborted) rememberVideoInfo(id, info);
    }).catch(() => {}).finally(() => {
      if (hunt === request) hunt = null;
    });
  }
  function memoize(id, info) {
    if (!info?.ok || !Array.isArray(info.pages)) return;
    for (const key of new Set([id, info.id].filter(Boolean))) {
      metadata.delete(key);
      metadata.set(key, info);
    }
    while (metadata.size > 8) metadata.delete(metadata.keys().next().value);
  }
  function mirrorMedia() {
    if (!page) return;
    const info = metadata.get(page.id);
    const segmentCid = info?.pages.find(item => item.page === page.part)?.cid;
    const value = segmentCid ?? (page.part === 1 ? info?.cid : null);
    const cid = Number.isSafeInteger(value) && value > 0 ? value : null;
    const id = info?.id || page.id;
    const key = `${id}:${page.part}:${cid ?? ""}`;
    if (key === mediaKey) return;
    mediaKey = key;
    layers.setMedia({
      id,
      cid
    });
    if (lastPlayback) layers.updatePlayback({
      ...lastPlayback,
      seek: true
    });
  }
  function peerOptions() {
    return {
      danmaku: visible && options.danmaku,
      subtitle: visible && options.subtitle
    };
  }
  function receive(frameUrl, report) {
    const active = peerOptions();
    if (!active.danmaku && !active.subtitle) return;
    const current = videoPage(frameUrl);
    if (!current) {
      resetDocument();
      return;
    }
    if (!samePage(current, videoPage(report?.url))) return;
    if (!samePage(current, page)) {
      if (page?.id !== current.id) abortLookup();
      ready = false;
      updateVisibility();
      page = current;
      lastPlayback = null;
      mediaKey = "";
      layers.setMedia(null);
      mirrorMedia();
    }
    const time = report.time;
    ready = report.ready === true && Number.isFinite(time) && time >= 0 && time < 7 * 86400;
    if (!ready) {
      lastPlayback = null;
      updateVisibility();
      return;
    }
    const rate = Number.isFinite(report.rate) ? Math.max(0.25, Math.min(3, report.rate)) : 1;
    lastPlayback = {
      time,
      rate,
      playing: report.playing === true,
      seek: report.seek === true,
      ...active.subtitle && typeof report.subtitleText === "string" ? {
        subtitleText: report.subtitleText.slice(0, 500)
      } : {}
    };
    layers.updatePlayback(lastPlayback);
    updateVisibility();
    huntMetadata();
  }
  function rememberVideoInfo(id, info) {
    memoize(id, info);
    if (page && (page.id === id || page.id === info?.id)) mirrorMedia();
  }
  function resetDocument() {
    abortLookup();
    ready = false;
    page = null;
    mediaKey = "";
    lastPlayback = null;
    layers.setMedia(null);
    updateVisibility();
  }
  function setOptions(settings) {
    const next = {
      danmaku: settings.enableDanmakuProjection === true,
      subtitle: settings.enableSubtitleSprite === true
    };
    const changed = next.danmaku !== options.danmaku || next.subtitle !== options.subtitle;
    options = next;
    layers.setOptions(settings);
    if (changed) {
      if (!next.danmaku && !next.subtitle) abortLookup();
      updateVisibility();
      publishPeerOptions(peerOptions());
    }
  }
  function setVisible(on) {
    if (visible === on) return;
    visible = on;
    if (!on) abortLookup();
    ready = false;
    lastPlayback = null;
    updateVisibility();
    publishPeerOptions(peerOptions());
  }
  function teardown() {
    abortLookup();
    layers.dispose();
  }
  function updateVisibility() {
    const active = peerOptions();
    layers.setVisible(ready && (active.danmaku || active.subtitle));
  }
  return {
    guestOptions: peerOptions,
    rememberVideoInfo,
    resetDocument,
    setOptions,
    setVisible,
    receive,
    refreshBounds: layers.refreshBounds,
    dispose: teardown
  };
}

function samePage(a, b) {
  return !!a && !!b && a.id === b.id && a.part === b.part;
}

function videoPage(value) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.origin !== "https://www.bilibili.com" || url.username || url.password) return null;
    const id = (/^\/video\/(BV[0-9A-Za-z]{10}|av\d{1,20})\/?$/).exec(url.pathname)?.[1];
    if (!id) return null;
    const segment = Number((url.searchParams.get("p") ?? url.searchParams.get("page")) ?? 1);
    return Number.isSafeInteger(segment) && segment > 0 ? {
      id,
      part: segment
    } : null;
  } catch {
    return null;
  }
}
module.exports = {
  createOverlayPlayback: buildHudPlayback
};
