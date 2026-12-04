"use strict";
const {app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, screen, session, shell, Tray} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const {execFile: runFile, execFileSync: runFileSync, spawn: launch} = require("node:child_process");
const {pathToFileURL} = require("node:url");
const {createUpdateController: buildUpdateController, installExitHook: setupExitHook, resolveUpdater: deriveUpdater} = require("./update/controller");
const {githubClient} = require("./update/feed");
const {resolveRepo, releasesPage} = require("./update/config");
const hookShortcuts = require("./input/hook");
const {createLauncherTray: buildLauncherTray} = require("./ui/tray");
const {createMediaOverlays: buildMediaHuds} = require("./ui/caption/host");
const {createOverlayPlayback: buildHudPlayback} = require("./ui/caption/playback");
const joypad = require("./input/pad");
const {mergeHotkeys: blendShortcuts, prepareHotkeyUpdate: prepareShortcutUpdate} = require("./input/hotkeys");
const {DEFAULT_GAMEPAD: DEFAULT_JOYPAD, GAMEPAD_ACTION_ALLOWLIST: JOYPAD_ACTION_ALLOWLIST, L3_BUTTON_INDEX, mergeGamepadSettings: blendJoypadSettings, createChordState: buildComboState, stepChord: stepCombo, isHoldAction} = require("./input/pad-map");
const isolateFallback = require("./compat/media-fallback");
const {DEFAULT_BEARING_LAYOUTS: DEFAULT_HEADING_LAYOUTS, loadBearingLayouts: loadHeadingLayouts, activeBearingLayout: activeHeadingLayout, applyBearingLayout: attachHeadingLayout} = require("./vision/layouts");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-features", "UseEcoQoSForBackgroundProcess");
let cachedAdmin = null;
const ELEVATE_FLAG = "--elevated";

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  const v = i !== -1 ? process.argv[i + 1] : "";
  return v && !v.startsWith("--") ? v : "";
}

function attachPin() {
  if (!sheet || sheet.isDestroyed()) return;
  if (settings.pinned) {
    sheet.setAlwaysOnTop(true, "screen-saver");
    try {
      sheet.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true
      });
    } catch {}
  } else {
    sheet.setAlwaysOnTop(false);
  }
}
/* ------------------------------- 数据目录：绿色版 / 安装版 [DATA-DIR-START] */
const DATA_DIR_NAME = "data";
const INSTALLED_FLAG = "installed.flag";
const PORTABLE_FLAG = "portable.flag";
const CARRY_FROM_FILE = "migrate-from.txt";
const MIGRATED_FLAG = ".migrated";
const CARRY_FILES = ["settings.json", "bearing-dump.png", "bearing-frame.png"];
const CARRY_LOGIN_DIR = "Partitions";
const CARRY_LOGIN_FILES = ["Local State"];

function attachPlaybackPeer(peer) {
  playbackPeer = peer;
  mediaHudPlayback?.resetDocument();
  cinemaAspect = 0;
  peer.setAudioMuted(true);
  peer.on("render-process-gone", () => {
    if (playbackPeer !== peer) return;
    cinemaAspect = 0;
    mediaHudPlayback?.resetDocument();
  });
  peer.once("destroyed", () => {
    if (playbackPeer === peer) {
      playbackPeer = null;
      cinemaAspect = 0;
      mediaHudPlayback?.resetDocument();
    }
  });
}

function attachWindowPresentation() {
  if (!sheet || sheet.isDestroyed()) return;
  sheet.setIgnoreMouseEvents(cinema || settings.clickThrough, {
    forward: true
  });
  sheet.setOpacity(hoverFaded ? Math.min(settings.opacity, 0.1) : settings.opacity);
}

function biliFetch(url, extraHeaders, {signal, redirect: bounce, credentials} = {}) {
  const timeout = AbortSignal.timeout(8000);
  return biliSession().fetch(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...bounce ? {
      redirect: bounce
    } : {},
    ...credentials ? {
      credentials
    } : {},
    headers: {
      "User-Agent": UA,
      Referer: "https://www.bilibili.com/",
      Accept: "application/json, text/plain, */*",
      ...extraHeaders || ({})
    }
  });
}

function biliSession() {
  return session.fromPartition(BILI_PARTITION);
}

function bubbleState() {
  return {
    running: !!(sheet && !sheet.isDestroyed()),
    immersion: cinema,
    hoverFaded
  };
}

function buildConsole() {
  if (consoleSheet && !consoleSheet.isDestroyed()) {
    if (consoleSheet.isMinimized()) consoleSheet.restore();
    consoleSheet.show();
    consoleSheet.focus();
    return consoleSheet;
  }
  const work = screen.getPrimaryDisplay().workArea;
  const frame2 = consoleExtent(work);
  consoleSheet = new BrowserWindow({
    width: frame2.width,
    height: frame2.height,
    x: frame2.x,
    y: frame2.y,
    minWidth: 800,
    minHeight: 450,
    title: "鸣潮跟跑助手 · 启动器",
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    backgroundColor: "#1e1e1e",
    autoHideMenuBar: true,
    ...process.platform === "win32" ? {
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#1e1e1e",
        symbolColor: "#e6e6e6",
        height: 40
      }
    } : {},
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "bridge", "shell.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  consoleSheet.loadFile(path.join(__dirname, "ui", "panel", "index.html"));
  consoleSheet.on("minimize", () => setTimeout(() => hookShortcuts.rearm(), 1000));
  consoleSheet.on("restore", () => hookShortcuts.rearm());
  consoleSheet.once("ready-to-show", () => {
    consoleSheet.show();
    isolateGuard.startupComplete();
    notifyBubbleState();
  });
  consoleSheet.on("close", event => {
    if (updates?.isPreparing()) {
      event.preventDefault();
      return;
    }
    if (quittingFromConsole || settings.closeToTray === false || !launcherTray?.ensure()) return;
    event.preventDefault();
    consoleSheet.hide();
    typingInField = false;
    capturingShortcut = false;
    cancelTemporarySpeed();
  });
  consoleSheet.on("closed", () => {
    consoleSheet = null;
    if (quittingFromConsole) return;
    quittingFromConsole = true;
    mediaHudPlayback?.dispose();
    for (const w of [sheet, hudSheet, loginSheet, dialSheet]) {
      try {
        if (w && !w.isDestroyed()) w.destroy();
      } catch (err) {
        console.warn("[quit] 关闭窗口失败：", err.message);
      }
    }
    app.quit();
  });
  return consoleSheet;
}

function buildDial() {
  if (dialSheet && !dialSheet.isDestroyed()) return dialSheet;
  const window = new BrowserWindow({
    ...dialExtent(),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "ui", "dial", "bridge.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  dialSheet = window;
  dialReady = false;
  window.setIgnoreMouseEvents(true, {
    forward: true
  });
  window.on("closed", () => {
    if (dialSheet !== window) return;
    dialSheet = null;
    dialReady = false;
    resetJoypadSession();
  });
  window.webContents.on("render-process-gone", () => {
    if (!window.isDestroyed()) window.destroy();
  });
  window.once("ready-to-show", () => {
    if (dialSheet !== window || window.isDestroyed()) return;
    dialReady = true;
    if (dialShown) window.showInactive();
  });
  window.webContents.on("did-finish-load", () => {
    if (dialSheet === window && !window.isDestroyed()) {
      window.webContents.send("disc:ui", dialUiState(dialHighlight));
    }
  });
  window.loadFile(path.join(__dirname, "ui", "dial", "index.html")).catch(err => {
    if (window.isDestroyed()) return;
    console.warn("[gamepad] 圆盘加载失败：", err.message);
    window.destroy();
  });
  return window;
}

function buildHud() {
  if (hudSheet && !hudSheet.isDestroyed()) return hudSheet;
  hudSheet = new BrowserWindow({
    ...hudExtent(),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "ui", "compass", "bridge.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  hudSheet.setAlwaysOnTop(true, "screen-saver");
  hudSheet.setIgnoreMouseEvents(true, {
    forward: true
  });
  hudSheet.on("move", () => {
    if (!hudSheet || hudSheet.isDestroyed()) return;
    const b = hudSheet.getBounds();
    settings.bearing.x = Math.round(b.x + b.width / 2);
    settings.bearing.y = Math.round(b.y + b.height / 2);
    keep();
  });
  const hud = hudSheet;
  hud.on("closed", () => {
    if (hudSheet !== hud) return;
    clearTimeout(hudReleaseTimer);
    hudReleaseTimer = null;
    hudSheet = null;
  });
  hud.webContents.on("did-finish-load", () => {
    if (hudSheet !== hud || hud.isDestroyed()) return;
    hud.webContents.send("mode", hudPlacing ? "place" : "lock");
    if (lastHeading) hud.webContents.send("bearing", lastHeading);
    if ((hudPlacing || sheet && (settings.bearing.enabled || settings.bearing.viewEnabled)) && !hud.isVisible()) hud.showInactive();
  });
  hud.loadFile(path.join(__dirname, "ui", "compass", "index.html"));
  return hud;
}
let setupMode = "dev";

function buildUrl(id, p) {
  const page = Math.max(1, Number(p) || 1);
  const key = id.startsWith("av") ? `av${id.slice(2)}` : id;
  return `https://www.bilibili.com/video/${key}/?p=${page}&autoplay=1`;
}
const USER_DATA_DIR = deriveUserDataDir();
app.setPath("userData", USER_DATA_DIR);
app.setPath("sessionData", USER_DATA_DIR);

/* [DATA-DIR-END] */
const isolateGuard = isolateFallback.install({
  app,
  dialog,
  dataDir: USER_DATA_DIR,
  beforeExit: stopJoypadWatcher
});

function buildWindow() {
  if (sheet && !sheet.isDestroyed()) {
    sheet.showInactive();
    attachPin();
    if (settings.bearing.enabled || settings.bearing.viewEnabled) showHud();
    return sheet;
  }
  const extent = clampExtent(settings.bounds);
  if (settings.bounds.aspect !== 2) {
    settings.bounds = {
      ...extent,
      aspect: 2
    };
    keep();
  }
  sheet = new BrowserWindow({
    ...extent,
    minWidth: 240,
    minHeight: 150,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#0d0e12",
    show: false,
    resizable: true,
    maximizable: false,
    minimizable: true,
    fullscreenable: true,
    hasShadow: true,
    alwaysOnTop: settings.pinned,
    title: "鸣潮跟跑助手",
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "bridge", "shell.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  attachPin();
  sheet.loadFile(path.join(__dirname, "ui", "home", "index.html"));
  let compatibilityAvailable = false;
  sheet.webContents.on("will-attach-webview", (event, prefs, params) => {
    if (params.partition !== BILI_PARTITION || !isPlaybackPage(params.src)) {
      event.preventDefault();
      return;
    }
    Object.assign(prefs, {
      preload: path.join(__dirname, "bridge", "video.js"),
      disableHtmlFullscreen: true,
      sandbox: !compatibilityAvailable || prefs.sandbox !== false,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      webSecurity: true,
      webviewTag: false
    });
  });
  sheet.webContents.on("did-attach-webview", (_event, peer2) => {
    attachPlaybackPeer(peer2);
    let navigated = false;
    peer2.setWindowOpenHandler(() => ({
      action: "deny"
    }));
    peer2.on("will-navigate", event => {
      if (!isPlaybackPage(event.url, false)) event.preventDefault();
    });
    peer2.on("will-redirect", event => {
      if (event.isMainFrame && !isPlaybackPage(event.url, false)) event.preventDefault();
    });
    peer2.once("did-navigate", () => {
      navigated = true;
    });
    peer2.on("render-process-gone", (_gone, details) => {
      if (!isPlaybackPeer(peer2) || details.reason === "clean-exit") return;
      if (!navigated && supportsPlaybackCompatibility() && isPlaybackIsolateBreakdown(details)) compatibilityAvailable = true;
      isolateGuard.log("bili-render-gone", JSON.stringify({
        ...details,
        beforeNavigation: !navigated
      }));
    });
    peer2.on("preload-error", () => {
      if (isPlaybackPeer(peer2)) isolateGuard.log("bili-preload-error", "播放页访客脚本加载失败");
    });
  });
  sheet.webContents.on("render-process-gone", () => {
    cancelTemporarySpeed();
    if (sheet && !sheet.isDestroyed()) setCinema(false);
  });
  const sendFullscreen = on => {
    if (!sheet || sheet.isDestroyed()) return;
    sheet.webContents.send("win:state", {
      fullscreen: on
    });
  };
  sheet.on("enter-full-screen", () => sendFullscreen(true));
  sheet.on("leave-full-screen", () => sendFullscreen(false));
  const videoWindow = sheet;
  videoWindow.once("ready-to-show", () => {
    if (sheet !== videoWindow || videoWindow.isDestroyed()) return;
    videoWindow.showInactive();
    attachWindowPresentation();
    if (settings.bearing.enabled || settings.bearing.viewEnabled) showHud();
    notifyBubbleState();
  });
  sheet.on("blur", () => attachPin());
  const rememberExtent = () => {
    if (!sheet || sheet.isDestroyed() || cinemaExtent) return;
    const b = sheet.getBounds();
    if (restoredCinemaExtent && sameWindowExtent(b, restoredCinemaExtent)) return;
    restoredCinemaExtent = null;
    settings.bounds = {
      ...settings.bounds,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      aspect: 2
    };
    keep();
  };
  sheet.on("move", rememberExtent);
  sheet.on("resize", rememberExtent);
  for (const event of ["move", "resize"]) sheet.on(event, () => mediaHudPlayback?.refreshBounds());
  for (const event of ["show", "hide", "minimize", "restore"]) {
    sheet.on(event, mirrorBubbleVisibility);
  }
  sheet.on("restore", mirrorCinemaExtentAfterRestore);
  sheet.on("closed", () => {
    sheet = null;
    mirrorBubbleVisibility();
    mediaHudPlayback?.resetDocument();
    cancelTemporarySpeed();
    clearInterval(hoverTimer);
    hoverTimer = null;
    cinema = false;
    cinemaExtent = null;
    cinemaAspect = 0;
    restoredCinemaExtent = null;
    hoverFaded = false;
    hudPlacing = false;
    lastHeading = null;
    if (hudSheet && !hudSheet.isDestroyed()) hudSheet.destroy();
    notifyBubbleState();
  });
}
const OPEN_ARG = argValue("--open");
const BILI_PARTITION = "persist:bili";

function cancelTemporarySpeed() {
  holdSpeedSources.clear();
  resetJoypadSession();
  setHoldSpeed(false);
  hookShortcuts.cancelHeld();
}

function carryOldData(target) {
  const beacon = path.join(target, MIGRATED_FLAG);
  if (fs.existsSync(beacon) || fs.existsSync(path.join(target, "settings.json"))) {
    return {
      ok: false,
      reason: "already-initialized"
    };
  }
  const source = oldDataCandidates(target).find(dir => fs.existsSync(path.join(dir, "settings.json")));
  if (!source) return {
    ok: false,
    reason: "no-legacy-data"
  };
  const withLogin = carryingIncludeLogin();
  try {
    fs.mkdirSync(target, {
      recursive: true
    });
  } catch (err) {
    console.warn(`[data] 创建 ${target} 失败：${err.code || err.message}`);
    return {
      ok: false,
      reason: "target-not-writable"
    };
  }
  let copied = 0;
  for (const name of CARRY_FILES) {
    if (copyFileIfAbsent(path.join(source, name), path.join(target, name))) copied++;
  }
  if (withLogin) {
    for (const name of CARRY_LOGIN_FILES) {
      if (copyFileIfAbsent(path.join(source, name), path.join(target, name))) copied++;
    }
    copyTreeIfAbsent(path.join(source, CARRY_LOGIN_DIR), path.join(target, CARRY_LOGIN_DIR));
  }
  try {
    fs.writeFileSync(beacon, JSON.stringify({
      from: source,
      at: new Date().toISOString(),
      withLogin
    }, null, 2), "utf8");
  } catch (err) {
    console.warn(`[data] 写迁移标记失败：${err.code || err.message}`);
  }
  console.log(`[data] 已从 ${source} 迁移 ${copied} 项${withLogin ? "（含登录态）" : "（不含登录态）"}`);
  return {
    ok: true,
    from: source,
    copied,
    withLogin
  };
}
const DEFAULT_HOTKEYS = {
  togglePlay: "Alt+Space",
  seekBack: "Alt+Left",
  seekFwd: "Alt+Right",
  prevPart: "Alt+Up",
  nextPart: "Alt+Down",
  toggleVisible: "Alt+H",
  togglePass: "Alt+L",
  toggleOpacity: "Alt+O",
  toggleImmersion: "Alt+I",
  cycleSpeed: "Alt+S",
  holdSpeed: "F8"
};
const PLAYBACK_RATES = [1, 1.25, 1.5, 2];
const PRESS_PLAYBACK_RATES = [1.25, 1.5, 2, 2.5, 3];
const SHORTCUT_META = [{
  key: "togglePlay",
  label: "播放 / 暂停",
  short: "暂停"
}, {
  key: "seekBack",
  label: "后退 5 秒",
  short: "后退"
}, {
  key: "seekFwd",
  label: "前进 5 秒",
  short: "前进"
}, {
  key: "prevPart",
  label: "上一分 P",
  short: "上一P"
}, {
  key: "nextPart",
  label: "下一分 P",
  short: "下一P"
}, {
  key: "toggleVisible",
  label: "隐藏 / 显示浮窗",
  short: "显隐"
}, {
  key: "togglePass",
  label: "鼠标穿透 开 / 关",
  short: "穿透"
}, {
  key: "toggleOpacity",
  label: "半透明 开 / 关",
  short: "透明"
}, {
  key: "toggleImmersion",
  label: "纯视频沉浸 开 / 关",
  short: "沉浸"
}, {
  key: "cycleSpeed",
  label: "循环倍速 1 / 1.25 / 1.5 / 2",
  short: "倍速"
}, {
  key: "holdSpeed",
  label: "长按临时加速（松开恢复）",
  short: "加速",
  hold: true
}];
const JOYPAD_DIR_UI = [{
  key: "n",
  label: "北"
}, {
  key: "ne",
  label: "东北"
}, {
  key: "e",
  label: "东"
}, {
  key: "se",
  label: "东南"
}, {
  key: "s",
  label: "南"
}, {
  key: "sw",
  label: "西南"
}, {
  key: "w",
  label: "西"
}, {
  key: "nw",
  label: "西北"
}];
const DEFAULT_SETTINGS = {
  bounds: {
    width: 896,
    height: 568,
    x: null,
    y: null,
    aspect: 2
  },
  pinned: true,
  opacity: 1,
  clickThrough: false,
  mode: "web",
  volume: 100,
  muted: false,
  playbackRate: 1,
  holdPlaybackRate: 2,
  hoverFadeEnabled: true,
  closeToTray: true,
  enableDanmakuProjection: false,
  danmakuOpacity: 80,
  danmakuScale: 100,
  enableSubtitleSprite: false,
  muxed: false,
  lastText: "",
  lastPart: 1,
  lastTitle: "",
  lastCover: "",
  lastVideoId: "",
  lastPageCount: 0,
  lastWatchedAt: 0,
  resumeOnLaunch: true,
  hotkeys: {
    ...DEFAULT_HOTKEYS
  },
  bearing: {
    ...DEFAULT_HEADING_LAYOUTS,
    enabled: false,
    viewEnabled: false,
    radius: 110,
    x: null,
    y: null
  },
  gamepad: DEFAULT_JOYPAD
};

function carryingIncludeLogin() {
  const text = readTextSafe(path.join(programDir(), CARRY_FROM_FILE));
  return (/includeLogin\s*=\s*1/).test(text) || process.env.GRB_MIGRATE_LOGIN === "1";
}

function clampExtent(b) {
  let width = Math.max(240, Math.round(b.width || 896));
  let height = Math.max(150, Math.round(b.height || 568));
  if (b.aspect !== 2 && width < 720) {
    const maxW = Math.round(screen.getPrimaryDisplay().workArea.width * 0.8);
    width = Math.min(896, maxW);
    height = Math.round(width / 16 * 9) + 64;
  }
  const area = screen.getPrimaryDisplay().workArea;
  let x = Number.isFinite(b.x) ? Math.round(b.x) : area.x + area.width - width - 40;
  let y = Number.isFinite(b.y) ? Math.round(b.y) : area.y + 60;
  const near = screen.getDisplayNearestPoint({
    x,
    y
  }).workArea;
  if (x + width > near.x + near.width - 8) x = Math.max(near.x + 8, near.x + near.width - width - 40);
  const visible = screen.getAllDisplays().some(d => {
    const w = d.workArea;
    return x + width > w.x + 40 && x < w.x + w.width - 40 && y + height > w.y && y < w.y + w.height - 40;
  });
  if (!visible) {
    x = area.x + area.width - width - 40;
    y = area.y + 60;
  }
  return {
    x,
    y,
    width,
    height
  };
}

function clearHeadingHud() {
  lastHeading = null;
  sendTo(hudSheet, "bearing", {
    clear: true
  });
}

function consoleExtent(work) {
  const maxW = Math.max(800, work.width - 80);
  const maxH = Math.max(450, work.height - 70);
  let width = Math.min(1280, maxW);
  let height = Math.round(width * 9 / 16);
  if (height > maxH) {
    height = maxH;
    width = Math.round(height * 16 / 9);
  }
  width = Math.round(width);
  height = Math.round(height);
  return {
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + (work.height - height) / 2)
  };
}
let settings = structuredClone(DEFAULT_SETTINGS);
let sheet = null;
let consoleSheet = null;
let loginSheet = null;
let playbackPeer = null;
let playbackToken = 0;
let playbackGate = 0;
let quittingFromConsole = false;
let failedShortcuts = [];
let saveTimer = null;
let typingInField = false;
let capturingShortcut = false;
let holdSpeedActive = false;
const holdSpeedSources = new Set();
let cinema = false;
let cinemaSession = 0;
let cinemaExtent = null;
let cinemaAspect = 0;
let restoredCinemaExtent = null;
let hoverFaded = false;
let hoverTimer = null;
let hoverCandidate = false;
let hoverCandidateAt = 0;

function copyFileIfAbsent(src, dst) {
  if (!fs.existsSync(src) || fs.existsSync(dst)) return false;
  try {
    fs.mkdirSync(path.dirname(dst), {
      recursive: true
    });
    fs.copyFileSync(src, dst);
    return true;
  } catch (err) {
    console.warn(`[data] 复制 ${path.basename(src)} 失败：${err.code || err.message}`);
    return false;
  }
}

function copyTreeIfAbsent(srcDir, dstDir) {
  if (!fs.existsSync(srcDir) || fs.existsSync(dstDir)) return;
  try {
    fs.mkdirSync(dstDir, {
      recursive: true
    });
    for (const ent of fs.readdirSync(srcDir, {
      withFileTypes: true
    })) {
      const from = path.join(srcDir, ent.name);
      const to = path.join(dstDir, ent.name);
      if (ent.isDirectory()) copyTreeIfAbsent(from, to); else if (ent.isFile()) copyFileIfAbsent(from, to);
    }
  } catch (err) {
    console.warn(`[data] 复制目录 ${srcDir} 失败：${err.code || err.message}`);
  }
}

function cyclePlaybackRate() {
  const current = PLAYBACK_RATES.indexOf(settings.playbackRate);
  const playbackRate = PLAYBACK_RATES[(current + 1) % PLAYBACK_RATES.length];
  updatePlaybackSettings(settings, {
    playbackRate
  });
  keep();
  publishPlaybackSettings();
  spread("settings:changed", settings);
  showFlash(`常规倍速 ${playbackRate}×${holdSpeedActive ? `（长按中 ${settings.holdPlaybackRate}×，松开恢复）` : ""}`);
  return playbackRate;
}

async function deriveInput(text) {
  let s = String(text || "").trim();
  if (!s) return {
    ok: false,
    message: "请输入视频链接或 BV 号"
  };
  if ((/b23\.tv|bili2233\.cn/i).test(s)) {
    const direct = s.match(/https?:\/\/\S+/i);
    if (direct) s = await followBounce(direct[0]);
  }
  const id = extractId(s);
  if (!id) return {
    ok: false,
    message: "没认出 BV 号，请粘贴完整视频链接"
  };
  const pm = s.match(/[?&](?:p|page)=(\d+)/i);
  return {
    ok: true,
    id,
    p: pm ? Number(pm[1]) : 1
  };
}

function deriveUserDataDir() {
  const fallback = app.getPath("userData");
  if (!app.isPackaged) {
    setupMode = "dev";
    return fallback;
  }
  if (hasProgramFlag(INSTALLED_FLAG)) {
    setupMode = "installed";
    try {
      carryOldData(fallback);
    } catch (err) {
      console.warn(`[data] 旧数据迁移异常，继续用 ${fallback}：${err.message}`);
    }
    try {
      fs.mkdirSync(fallback, {
        recursive: true
      });
    } catch {}
    return fallback;
  }
  const dir = path.join(programDir(), DATA_DIR_NAME);
  try {
    fs.mkdirSync(dir, {
      recursive: true
    });
    const ping = path.join(dir, ".write-probe");
    fs.writeFileSync(ping, "ok");
    fs.unlinkSync(ping);
    setupMode = "portable";
    return dir;
  } catch (err) {
    console.warn(`[data] 程序目录不可写（${err.code || err.message}），回退到 ${fallback}`);
    setupMode = "fallback";
    return fallback;
  }
}

function dialExtent() {
  const size = dialSize();
  const area = screen.getPrimaryDisplay().workArea;
  const cx = Number.isFinite(settings.gamepad.disc.x) ? settings.gamepad.disc.x : area.x + area.width / 2;
  const cy = Number.isFinite(settings.gamepad.disc.y) ? settings.gamepad.disc.y : area.y + area.height / 2;
  return {
    x: Math.round(cx - size / 2),
    y: Math.round(cy - size / 2),
    width: size,
    height: size
  };
}

function dialLabels() {
  const shortByKey = new Map(SHORTCUT_META.map(meta => [meta.key, meta.short || meta.label]));
  const labels = {};
  for (const [direction, action] of Object.entries(settings.gamepad.map)) {
    labels[direction] = action ? shortByKey.get(action) || action : "未绑定";
  }
  return labels;
}

function dialSize() {
  return Math.round(Math.max(60, Number(settings.gamepad.disc.radius) || 132) * 2.24);
}

function dialUiState(highlight) {
  return {
    highlight,
    labels: dialLabels(),
    hold: isHoldAction(settings.gamepad.map[highlight] || "")
  };
}

function enrollIpc() {
  ipcMain.on("player:settings", event => {
    if (!isPlaybackPeer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      event.returnValue = null;
      return;
    }
    event.sender.setAudioMuted(true);
    playbackGate = 0;
    cinemaAspect = 0;
    mediaHudPlayback?.resetDocument();
    const projection = mediaHudPlayback?.guestOptions();
    event.returnValue = {
      ...peerPlaybackSettings(),
      token: ++playbackToken,
      ...cinema ? {
        videoOnly: true,
        immersionSession: cinemaSession
      } : {},
      ...projection?.danmaku || projection?.subtitle ? {
        projection
      } : {}
    };
  });
  ipcMain.on("player:projection", (event, message) => {
    if (!isPlaybackMessage(event, message)) return;
    mediaHudPlayback?.receive(event.senderFrame.url, message);
  });
  ipcMain.on("player:video-size", (event, message) => {
    if (!cinema || !isPlaybackMessage(event, message) || message.immersionSession !== cinemaSession) return;
    const {width, height} = message;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 0 || height < 0) return;
    const aspect = width && height ? width / height : 0;
    if (aspect === cinemaAspect) return;
    cinemaAspect = aspect;
    settleCinemaWindow();
  });
  ipcMain.on("player:gating", (event, message) => {
    if (isPlaybackMessage(event, message) && Number.isSafeInteger(message.seq) && message.seq > playbackGate) {
      playbackGate = message.seq;
      event.sender.setAudioMuted(true);
    }
  });
  ipcMain.on("player:ready", (event, message) => {
    if (isPlaybackMessage(event, message) && message.seq === playbackGate) event.sender.setAudioMuted(false);
  });
  ipcMain.on("player:changed", (event, message) => {
    if (!isPlaybackMessage(event, message)) {
      event.returnValue = null;
      return;
    }
    const revise = {
      ...message.patch || ({})
    };
    if (holdSpeedActive) delete revise.playbackRate;
    if (updatePlaybackSettings(settings, revise)) {
      keep();
      spread("settings:changed", settings);
    }
    event.returnValue = peerPlaybackSettings();
  });
  ipcMain.handle("app:boot", async () => {
    const nav = await fetchNav();
    console.log("[bili] 登录态：", nav.loggedIn ? `已登录 ${nav.uname}${nav.vip ? "（大会员）" : ""}` : "未登录", nav.ok ? "" : `接口异常 ${nav.message || ""}`);
    return {
      settings,
      floatState: bubbleState(),
      playbackState: playbackState(),
      hotkeys: SHORTCUT_META,
      gamepadDirs: JOYPAD_DIR_UI,
      gamepadActions: JOYPAD_ACTION_ALLOWLIST,
      gamepadModels: joypadDeviceModels(),
      failedHotkeys: failedShortcuts,
      initialUrl: OPEN_ARG,
      nav,
      playbackCompatibility: supportsPlaybackCompatibility(),
      version: app.getVersion(),
      hookRunning: hookShortcuts.isRunning(),
      elevated: isAdmin(),
      dataDir: app.getPath("userData"),
      portable: setupMode === "portable",
      installMode: setupMode
    };
  });
  ipcMain.handle("bili:nav", () => fetchNav());
  ipcMain.handle("app:relaunch-elevated", async () => {
    if (isAdmin()) return {
      ok: false,
      reason: "already-elevated"
    };
    if (saveTimer) flushSettings();
    const hadLock = app.hasSingleInstanceLock();
    stopJoypadWatcher();
    handleJoypadFrame(null);
    if (hadLock) app.releaseSingleInstanceLock();
    const result = await rebootAdmin();
    if (!result.ok) {
      if (hadLock) app.requestSingleInstanceLock();
      if (settings.gamepad.enabled) joypad.start(handleJoypadFrame);
    } else {
      setTimeout(() => app.exit(0), 400);
    }
    return result;
  });
  ipcMain.on("ui:typing", (_e, on) => {
    typingInField = !!on;
    if (typingInField) cancelTemporarySpeed();
  });
  ipcMain.on("ui:capture", (_e, on) => {
    capturingShortcut = !!on;
    if (capturingShortcut) cancelTemporarySpeed();
  });
  ipcMain.on("overlay:bearing", (event, envelope3) => {
    const {enabled, viewEnabled} = settings.bearing;
    if (event.sender !== sheet?.webContents || !envelope3 || !enabled && !viewEnabled) return;
    const layout = activeHeadingLayout(settings.bearing);
    if (!envelope3.clear && (envelope3.layoutId !== layout.id || envelope3.revision !== layout.revision)) return;
    lastHeading = {
      ...envelope3
    };
    if (!enabled) {
      delete lastHeading.angle;
      delete lastHeading.clearAngle;
    }
    if (!viewEnabled) {
      delete lastHeading.view;
      delete lastHeading.clearView;
    }
    sendTo(hudSheet, "bearing", lastHeading);
  });
  ipcMain.handle("overlay:enable", (_e, on, indicator) => setHeadingEnabled(on, indicator));
  ipcMain.handle("bearing:layout", (event, command) => {
    const heading = settings.bearing;
    const fromBubble = !!sheet && event.sender === sheet.webContents;
    const fromConsole = !!consoleSheet && event.sender === consoleSheet.webContents;
    const operations = fromBubble ? ["select", "create", "calibrate"] : fromConsole ? ["select", "default", "rename", "remove"] : [];
    if (!operations.includes(command?.op)) return {
      ok: false,
      reason: "invalid"
    };
    const previous = activeHeadingLayout(heading);
    const result = attachHeadingLayout(heading, command);
    if (result.ok) {
      const current = activeHeadingLayout(heading);
      if (current.id !== previous.id || current.revision !== previous.revision) clearHeadingHud();
      keep();
      spread("settings:changed", settings);
    }
    return {
      ...result,
      bearing: heading
    };
  });
  ipcMain.handle("bearing:auto-center-result", (event, result) => {
    const heading2 = settings.bearing;
    const layout = activeHeadingLayout(heading2);
    if (event.sender !== sheet?.webContents || !result || !heading2.enabled || layout.id !== result.layoutId || layout.revision !== result.revision) return {
      ok: false,
      reason: "invalid"
    };
    let out = {
      ok: false,
      reason: result.reason
    };
    if (result.ok) {
      const saved = attachHeadingLayout(heading2, {
        ...result,
        op: "center",
        id: layout.id
      });
      out = saved.ok ? {
        ok: true
      } : {
        ok: false,
        reason: "save-failed"
      };
      if (saved.ok) {
        keep();
        spread("settings:changed", settings);
      }
    }
    if (result.manual && result.reason !== "reset") sendTo(consoleSheet, "auto-center-result", out);
    return out;
  });
  ipcMain.handle("overlay:place", (_e, on) => setHudPlacing(on));
  ipcMain.handle("overlay:place-state", () => hudPlacing);
  ipcMain.handle("overlay:radius", (_e, r) => setHudRadius(r));
  ipcMain.handle("overlay:dump-save", (_e, envelope4 = {}) => {
    const dir = app.getPath("userData");
    const b64 = String(envelope4.dataUrl || "").split(",")[1] || "";
    if (!b64) return {
      ok: false,
      file: ""
    };
    const file = path.join(dir, "bearing-dump.png");
    fs.writeFileSync(file, Buffer.from(b64, "base64"));
    const fb64 = String(envelope4.frame || "").split(",")[1] || "";
    const frameFile = path.join(dir, "bearing-frame.png");
    if (fb64) fs.writeFileSync(frameFile, Buffer.from(fb64, "base64"));
    const focuses = Array.isArray(envelope4.rois) ? envelope4.rois : [];
    const focusText = focuses.map(r => `(${r.cx.toFixed(3)}, ${r.cy.toFixed(3)}) r=${r.r.toFixed(3)}`).join(" | ");
    console.log("[bearing] 识别区域已导出", `${envelope4.size}px`, `视频 ${envelope4.vw}×${envelope4.vh}`, `${focuses.length} 处：${focusText || "无"}`, `不透明 ${envelope4.opaque}/${envelope4.total}`, `→ ${frameFile}`);
    return {
      ok: true,
      file,
      frameFile: fb64 ? frameFile : "",
      dir,
      size: envelope4.size
    };
  });
  ipcMain.handle("overlay:reveal-dump", () => {
    const dir = app.getPath("userData");
    const frame = path.join(dir, "bearing-frame.png");
    if (fs.existsSync(frame)) shell.showItemInFolder(frame); else shell.openPath(dir);
    return dir;
  });
  ipcMain.handle("settings:save", (_e, touch = {}) => {
    const playbackChanged = updatePlaybackSettings(settings, touch);
    if (typeof touch.gamepadEnabled === "boolean") setJoypadEnabled(touch.gamepadEnabled);
    if (PRESS_PLAYBACK_RATES.includes(touch.holdPlaybackRate)) settings.holdPlaybackRate = touch.holdPlaybackRate;
    if (typeof touch.hoverFadeEnabled === "boolean") {
      settings.hoverFadeEnabled = touch.hoverFadeEnabled;
      mirrorHoverFade();
      notifyBubbleState();
    }
    if (typeof touch.closeToTray === "boolean") {
      settings.closeToTray = touch.closeToTray;
      if (!settings.closeToTray) launcherTray?.destroy();
    }
    let mediaOptionsChanged = false;
    for (const key of ["enableDanmakuProjection", "enableSubtitleSprite"]) {
      if (typeof touch[key] !== "boolean" || settings[key] === touch[key]) continue;
      settings[key] = touch[key];
      mediaOptionsChanged = true;
    }
    for (const [key, min, max] of [["danmakuOpacity", 10, 100], ["danmakuScale", 50, 200]]) {
      if (!Number.isFinite(touch[key])) continue;
      settings[key] = Math.min(max, Math.max(min, Math.round(touch[key])));
      mediaOptionsChanged = true;
    }
    if (mediaOptionsChanged) mediaHudPlayback?.setOptions(settings);
    if (playbackChanged || touch.holdPlaybackRate !== undefined) publishPlaybackSettings();
    if (touch.lastText !== undefined || touch.lastPart !== undefined) {
      noteWatched(settings, {
        ...touch.lastText !== undefined ? {
          text: touch.lastText
        } : {},
        ...touch.lastPart !== undefined ? {
          p: touch.lastPart
        } : {}
      });
    }
    if (touch.resumeOnLaunch !== undefined) settings.resumeOnLaunch = !!touch.resumeOnLaunch;
    if (touch.pinned !== undefined) {
      settings.pinned = !!touch.pinned;
      attachPin();
    }
    if (touch.clickThrough !== undefined) setPass(touch.clickThrough);
    if (touch.opacity !== undefined) setAlpha(touch.opacity);
    if (touch.hotkeys) settings.hotkeys = {
      ...settings.hotkeys,
      ...touch.hotkeys
    };
    keep();
    spread("settings:changed", settings);
    return settings;
  });
  ipcMain.handle("hotkeys:update", (_e, next = {}) => {
    const valid = {};
    for (const [k, v] of Object.entries(next)) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_HOTKEYS, k) && typeof v === "string" && v.trim()) {
        valid[k] = v.trim();
      }
    }
    const previous = {
      ...settings.hotkeys
    };
    const prepared = prepareShortcutUpdate(previous, valid);
    settings.hotkeys = prepared.hotkeys;
    let failed = enrollShortcuts();
    let rejected = prepared.rejected;
    const affected = new Set([...Object.keys(valid), ...prepared.swapped]);
    if (failed.some(failure => affected.has(failure.key))) {
      settings.hotkeys = previous;
      rejected = Object.keys(valid);
      failed = enrollShortcuts();
    }
    keep();
    spread("settings:changed", settings);
    return {
      hotkeys: settings.hotkeys,
      failed,
      rejected,
      swapped: rejected.length ? [] : prepared.swapped,
      hookRunning: hookShortcuts.isRunning()
    };
  });
  ipcMain.handle("hotkeys:reset", () => {
    settings.hotkeys = {
      ...DEFAULT_HOTKEYS
    };
    const failed = enrollShortcuts();
    keep();
    spread("settings:changed", settings);
    return {
      hotkeys: settings.hotkeys,
      failed,
      hookRunning: hookShortcuts.isRunning()
    };
  });
  const saveJoypadMap = map => {
    resetJoypadSession();
    settings.gamepad = blendJoypadSettings(settings.gamepad, {
      map
    });
    keep();
    spread("settings:changed", settings);
    return settings.gamepad;
  };
  ipcMain.handle("gamepad:update", (_e, map = {}) => saveJoypadMap(map));
  ipcMain.handle("gamepad:reset", () => saveJoypadMap(DEFAULT_JOYPAD.map));
  ipcMain.handle("win:action", (_e, action, envelope5) => {
    switch (action) {
      case "start-float":
        buildWindow();
        return true;
      case "stop-float":
        if (sheet && !sheet.isDestroyed()) sheet.close();
        return true;
      case "open-console":
        buildConsole();
        return true;
      case "login":
        cancelTemporarySpeed();
        openLogin();
        return true;
      case "immersion":
        return setCinema(envelope5 === undefined ? !cinema : !!envelope5);
      case "cycle-speed":
        return cyclePlaybackRate();
      case "open-data":
        shell.openPath(app.getPath("userData"));
        return true;
      case "open-license":
        return shell.openPath(app.isPackaged ? path.join(process.resourcesPath, "licenses", "NOTICE-WWA.txt") : path.join(app.getAppPath(), "build", "LICENSE.txt"));
      case "calib":
        if (!sheet || sheet.isDestroyed() || !playbackPeer || !settings.lastVideoId) return false;
        if (envelope5?.op !== "create" && envelope5?.op !== "calibrate") return false;
        if (settings.clickThrough) return "click-through";
        if (cinema) setCinema(false);
        if (sheet.isMinimized()) sheet.restore();
        sheet.show();
        sheet.focus();
        sendTo(sheet, "float:cmd", {
          cmd: "calib",
          command: envelope5
        });
        return true;
      case "autocenter":
        if (!sheet || sheet.isDestroyed() || !playbackPeer || !settings.lastVideoId) return false;
        sendTo(sheet, "float:cmd", {
          cmd: "autocenter"
        });
        return true;
      case "dump":
        if (sheet && !sheet.isDestroyed()) sendTo(sheet, "float:cmd", {
          cmd: "dump"
        });
        return true;
      case "float-load":
        if (sheet && !sheet.isDestroyed()) {
          sendTo(sheet, "float:cmd", {
            cmd: "load",
            text: envelope5 && envelope5.text,
            p: envelope5 && envelope5.p
          });
        }
        return true;
      default:
        break;
    }
    if (!sheet || sheet.isDestroyed()) return false;
    switch (action) {
      case "minimize":
        sheet.minimize();
        break;
      case "open-video-browser":
        if (_e.sender !== sheet.webContents || _e.senderFrame !== _e.sender.mainFrame || !isPlaybackPage(envelope5)) return false;
        return shell.openExternal(envelope5).then(() => true, () => false);
      case "close":
        sheet.close();
        break;
      case "hide":
        flipVisible();
        break;
      case "pin":
        settings.pinned = !!envelope5;
        attachPin();
        keep();
        break;
      case "pass":
        setPass(envelope5);
        break;
      case "opacity":
        setAlpha(envelope5);
        break;
      case "fullscreen":
        if (cinema) return false;
        sheet.setFullScreen(envelope5 === undefined ? !sheet.isFullScreen() : !!envelope5);
        break;
      case "resize":
        if (cinema) return false;
        if (envelope5 && Number.isFinite(envelope5.w) && Number.isFinite(envelope5.h)) {
          sheet.setBounds({
            x: sheet.getBounds().x,
            y: sheet.getBounds().y,
            width: Math.max(240, Math.round(envelope5.w)),
            height: Math.max(150, Math.round(envelope5.h))
          });
        }
        break;
      default:
        break;
    }
    return true;
  });
  let latestVideoLoad = 0;
  ipcMain.handle("bili:load", async (_e, envelope6 = {}) => {
    const load = ++latestVideoLoad;
    const resolved = await deriveInput(envelope6.text);
    if (load !== latestVideoLoad) return {
      ok: false,
      message: "已发出新的播放请求"
    };
    if (!resolved.ok) return {
      ok: false,
      message: resolved.message
    };
    const p = Number(envelope6.p) || resolved.p || 1;
    const info = await fetchVideoInfo(resolved.id);
    if (load !== latestVideoLoad) return {
      ok: false,
      message: "已发出新的播放请求"
    };
    const id = info.ok && info.id || resolved.id;
    const pages = info.ok ? info.pages : [];
    mediaHudPlayback?.rememberVideoInfo(resolved.id, info);
    const sameVideo = settings.lastVideoId && String(settings.lastVideoId).toLowerCase() === String(id).toLowerCase();
    const cover = info.ok && info.cover || (sameVideo ? settings.lastCover : "") || "";
    noteWatched(settings, {
      text: envelope6.text,
      p,
      id,
      title: info.ok ? info.title : sameVideo ? settings.lastTitle : "",
      cover,
      pageCount: pages.length || (sameVideo ? settings.lastPageCount : 0)
    });
    keep();
    spread("settings:changed", settings);
    return {
      ok: true,
      id,
      p,
      url: buildUrl(id, p),
      title: info.ok ? info.title : "",
      owner: info.ok ? info.owner : "",
      cover,
      pages,
      message: info.ok ? "" : `读不到分 P 信息（${info.message}），已直接载入`
    };
  });
}

function enrollShortcuts() {
  cancelTemporarySpeed();
  globalShortcut.unregisterAll();
  failedShortcuts = [];
  for (const {key} of SHORTCUT_META) {
    const acc = settings.hotkeys[key];
    if (!acc) continue;
    if (hookShortcuts.isHookAccelerator(acc, key)) continue;
    let ok = false;
    try {
      ok = globalShortcut.register(acc, () => handleShortcut(key));
    } catch {
      ok = false;
    }
    if (!ok) failedShortcuts.push({
      key,
      accelerator: acc
    });
  }
  const hookState = hookShortcuts.apply(settings.hotkeys, handleShortcut, () => {
    if (capturingShortcut) return true;
    if (typingInField) return true;
    const focused = BrowserWindow.getFocusedWindow();
    return !!focused && focused === loginSheet;
  });
  if (hookState.needed && !hookState.ok) {
    for (const {key} of SHORTCUT_META) {
      const acc = settings.hotkeys[key];
      if (hookShortcuts.isHookAccelerator(acc, key)) failedShortcuts.push({
        key,
        accelerator: acc,
        hook: true
      });
    }
  }
  for (const acc of hookState.keys) {
    const hit = SHORTCUT_META.find(m => settings.hotkeys[m.key] === acc);
    if (hit) failedShortcuts.push({
      key: hit.key,
      accelerator: acc,
      unsupported: true
    });
  }
  if (failedShortcuts.length) {
    console.warn("[hotkeys] 注册失败（可能被其他程序占用）:", failedShortcuts);
  }
  return failedShortcuts;
}

async function enrollUpdates() {
  const directory = programDir();
  const resources = process.resourcesPath;
  const updater = await deriveUpdater({
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    mode: setupMode,
    programDir: directory,
    resourcesPath: resources,
    selfExtracting: !!(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE)
  });
  const version = app.getVersion();
  const repo = resolveRepo({resourcesPath: resources});
  if (!repo) console.warn("[update] 未配置更新仓库，应用内更新不可用；请在 resources/update-config.json 填写 repo");
  updates = buildUpdateController({
    version,
    updater,
    client: githubClient({repo}),
    tempDir: app.getPath("temp"),
    updated: process.argv.includes("--wwa-updated"),
    onState: state => sendTo(consoleSheet, "update:state", state),
    async confirmInstall(targetVersion) {
      if (hudPlacing || capturingShortcut || loginSheet && !loginSheet.isDestroyed()) {
        throw new Error("请先完成登录、快捷键录制或方位标定，再安装更新。");
      }
      const result = await dialog.showMessageBox(consoleSheet, {
        type: "question",
        title: "安装 WWA 更新",
        message: `重启并更新到 v${targetVersion}？`,
        detail: "浮窗播放器将停止，更新后会重新启动 WWA。你的设置、标定和 B 站登录状态会保留。",
        buttons: ["稍后", "重启并安装"],
        cancelId: 0,
        defaultId: 0,
        noLink: true
      });
      return result.response === 1;
    },
    async prepareInstall({manifestPath: indexPath, artifactPath: bundlePath}) {
      if (!isAdmin()) throw new Error("请以管理员身份运行 WWA，再安装更新。");
      if (updater.mode === "installed" && fs.existsSync(path.join(directory, "data"))) {
        throw new Error("安装目录仍有旧绿色版的 data，请先将它备份并迁出，再安装更新。");
      }
      if (!flushSettings(true)) throw new Error("无法保存当前设置，未启动更新器。");
      try {
        await biliSession().cookies.flushStore();
      } catch {
        throw new Error("无法刷新本地登录状态，未启动更新器。");
      }
      const args = ["--apply", updater.mode, directory, String(process.pid), version, indexPath, bundlePath];
      await new Promise((infer, refuse) => {
        runFile(updater.helper, args, {
          windowsHide: true,
          timeout: 180000
        }, (error, _stdout, stderr) => {
          if (!error) return infer();
          const code = (/^WWA_UPDATE_ERROR ([A-Z_]+)$/).exec(stderr.trim())?.[1];
          const messages = {
            LEGACY_DATA: "安装目录仍有旧绿色版的 data，请先将它备份并迁出。",
            SCOPE: "无法确认原安装位置或安装范围，请到官方发布页手动升级。",
            UNSAFE_PATH: "当前目录的权限或路径不支持安全更新，请到官方发布页手动升级。",
            INTERRUPTED: "检测到上次更新留下的备份。请先保留备份和 data，再手动修复。",
            NO_KEY: "此构建未配置更新公钥，请从官方发布页获取新版。",
            NOT_ELEVATED: "请以管理员身份运行 WWA，再安装更新。",
            BUSY: "另一个更新或 WWA 实例正在运行，请关闭后重试。"
          };
          console.warn("[update] helper preflight:", error.code, code || "PREPARE_FAILED");
          refuse(new Error(messages[code] || "更新器无法准备安装，请检查文件占用和可用空间。"));
        });
      });
    },
    quit: () => app.quit()
  });
  const actions = {
    status: updates.snapshot,
    check: updates.check,
    download: updates.download,
    cancel: updates.cancel,
    install: updates.install,
    "open-releases": async () => {
      const page = releasesPage(repo);
      if (!page) throw new Error("尚未配置更新仓库，无法打开发布页");
      await shell.openExternal(page);
      return updates.snapshot();
    }
  };
  for (const [action, handle] of Object.entries(actions)) {
    ipcMain.handle("update:" + action, event => {
      if (!updateSender(event)) throw new Error("无权使用更新服务");
      return handle();
    });
  }
  setupExitHook(app, updates);
}

function extractId(text) {
  const s = String(text || "").trim();
  let m = s.match(/(BV[0-9A-Za-z]{10})/);
  if (m) return "BV" + m[0].slice(2);
  m = s.match(/[?&/]av(\d+)/i) || s.match(/^av(\d+)$/i);
  if (m) return "av" + m[1];
  return null;
}

async function fetchNav() {
  try {
    const res = await biliFetch("https://api.bilibili.com/x/web-interface/nav");
    const json = await res.json();
    const d = json.data || ({});
    return {
      ok: true,
      loggedIn: !!d.isLogin,
      uname: d.uname || "",
      mid: d.mid || 0,
      vip: d.vipStatus === 1,
      level: d.level_info ? d.level_info.current_level : 0
    };
  } catch (err) {
    return {
      ok: false,
      loggedIn: false,
      uname: "",
      message: err.message
    };
  }
}

async function fetchVideoInfo(id, options) {
  const q = id.startsWith("av") ? `aid=${id.slice(2)}` : `bvid=${id}`;
  try {
    const res = await biliFetch(`https://api.bilibili.com/x/web-interface/view?${q}`, undefined, options);
    const json = await res.json();
    if (json.code !== 0) return {
      ok: false,
      message: json.message || `接口返回 ${json.code}`
    };
    const d = json.data || ({});
    return {
      ok: true,
      id: d.bvid || id,
      title: d.title || "",
      cover: typeof d.pic === "string" ? d.pic : "",
      owner: d.owner ? d.owner.name : "",
      cid: d.cid,
      pages: (d.pages || []).map(p => ({
        page: p.page,
        part: p.part,
        duration: p.duration,
        cid: p.cid
      }))
    };
  } catch (err) {
    return {
      ok: false,
      message: "读取视频信息失败：" + err.message
    };
  }
}

function flipVisible() {
  if (!sheet || sheet.isDestroyed()) return;
  if (sheet.isMinimized()) {
    sheet.restore();
    attachPin();
  } else if (sheet.isVisible()) {
    sheet.hide();
  } else {
    sheet.showInactive();
    attachPin();
  }
}

function flushSettings(atomic = false) {
  clearTimeout(saveTimer);
  saveTimer = null;
  const file = settingsFile();
  let temporaryDir;
  try {
    fs.mkdirSync(path.dirname(file), {
      recursive: true
    });
    const contents = JSON.stringify(settings, null, 2);
    if (atomic) {
      temporaryDir = fs.mkdtempSync(path.join(path.dirname(file), ".settings-"));
      const temporary = path.join(temporaryDir, "settings.json");
      fs.writeFileSync(temporary, contents, {
        encoding: "utf8",
        flag: "wx",
        flush: true
      });
      fs.renameSync(temporary, file);
    } else {
      fs.writeFileSync(file, contents, "utf8");
    }
    return true;
  } catch (err) {
    console.error("[settings] 写入失败", err);
    return false;
  } finally {
    if (temporaryDir) {
      try {
        fs.unlinkSync(path.join(temporaryDir, "settings.json"));
      } catch {}
      try {
        fs.rmdirSync(temporaryDir);
      } catch {}
    }
  }
}

async function followBounce(url) {
  try {
    const res = await biliFetch(url, {
      Accept: "text/html"
    });
    try {
      await res.arrayBuffer();
    } catch {}
    return res.url || url;
  } catch {
    return url;
  }
}

function handleJoypadFrame(frame) {
  const slot = frame?.slot;
  if (!settings.gamepad.enabled || !frame?.connected && slot === undefined) {
    resetJoypadSession();
    if (joypadDevices.size) {
      joypadDevices.clear();
      notifyJoypadDevices();
    }
    return;
  }
  if (!frame.connected) {
    if (slot === activeJoypadSlot) resetJoypadSession();
    if (joypadDevices.delete(slot)) notifyJoypadDevices();
    return;
  }
  const pressed = !!frame.buttons[L3_BUTTON_INDEX];
  const device = joypadDevices.get(slot);
  const freshPress = device?.pressed === false && pressed;
  if (device) device.pressed = pressed; else {
    joypadDevices.set(slot, {
      model: frame.model,
      pressed
    });
    notifyJoypadDevices();
  }
  if (joypadPauses.size || typingInField || capturingShortcut || loginSheet && BrowserWindow.getFocusedWindow() === loginSheet) {
    if (activeJoypadSlot !== null) resetJoypadSession();
    return;
  }
  if (activeJoypadSlot === null && freshPress) activeJoypadSlot = slot;
  if (activeJoypadSlot !== slot) return;
  const step = stepCombo(comboState, frame, settings.gamepad);
  comboState = step.state;
  if (!step.active) {
    activeJoypadSlot = null;
    if (dialShown) hideDial();
  } else {
    if (!dialShown) showDial();
    pushDialState(step.highlighted);
  }
  if (step.release) handleShortcut(step.release, "up", "gamepad");
  if (step.press) handleShortcut(step.press, "down", "gamepad");
  if (step.fired) handleShortcut(step.fired);
}

function handleShortcut(key, phase, source = "keyboard") {
  if (key === "holdSpeed") return setHoldSpeed(phase === "down", source);
  if (capturingShortcut) return;
  if (key === "cycleSpeed" && (typingInField || loginSheet && !loginSheet.isDestroyed() && BrowserWindow.getFocusedWindow() === loginSheet)) return;
  if (key === "cycleSpeed") return cyclePlaybackRate();
  if (key === "toggleImmersion") return setCinema(!cinema);
  if (key === "toggleVisible") return flipVisible();
  if (key === "togglePass") return setPass(!settings.clickThrough);
  if (key === "toggleOpacity") return setAlpha(settings.opacity > 0.95 ? 0.65 : 1);
  sendPlayerAction(key);
}

function hasProgramFlag(name) {
  try {
    return fs.existsSync(path.join(programDir(), name));
  } catch {
    return false;
  }
}

function hideDial() {
  if (dialSheet && !dialSheet.isDestroyed()) dialSheet.hide();
  dialShown = false;
  dialHighlight = "";
}

function hudExtent() {
  const size = hudSize();
  const area = screen.getPrimaryDisplay().workArea;
  const cx = Number.isFinite(settings.bearing.x) ? settings.bearing.x : area.x + 260;
  const cy = Number.isFinite(settings.bearing.y) ? settings.bearing.y : area.y + 260;
  return {
    x: Math.round(cx - size / 2),
    y: Math.round(cy - size / 2),
    width: size,
    height: size
  };
}

function hudSize() {
  return Math.round(Math.max(60, Number(settings.bearing.radius) || 110) * 2.24);
}

function isAdmin() {
  if (cachedAdmin !== null) return cachedAdmin;
  try {
    const psExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const out = runFileSync(psExe, ["-NoProfile", "-NonInteractive", "-Command", "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000
    });
    cachedAdmin = out.trim().toLowerCase() === "true";
  } catch {
    cachedAdmin = false;
  }
  return cachedAdmin;
}

function isPlaybackIsolateBreakdown(details) {
  return (details.reason === "crashed" || details.reason === "abnormal-exit") && details.exitCode >>> 0 === 2147483651;
}

function isPlaybackMessage(event, message) {
  return isPlaybackPeer(event.sender) && event.senderFrame === event.sender.mainFrame && message && message.token === playbackToken;
}

function isPlaybackPage(value, requireVideoPath = true) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === "https://www.bilibili.com" && !url.username && !url.password && (!requireVideoPath || (/^\/video\/(?:BV[0-9A-Za-z]{10}|av\d+)\/?$/).test(url.pathname));
  } catch {
    return false;
  }
}

function isPlaybackPeer(sender) {
  return !!(sheet && !sheet.isDestroyed() && sender === playbackPeer && sender.hostWebContents === sheet.webContents);
}

function joypadDeviceModels() {
  return Array.from(joypadDevices.values(), device => device.model);
}

function keep() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSettings, 250);
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    const rawHeading = raw.bearing || ({});
    settings = {
      ...structuredClone(DEFAULT_SETTINGS),
      ...raw,
      ...playbackSettings(raw),
      holdPlaybackRate: PRESS_PLAYBACK_RATES.includes(raw.holdPlaybackRate) ? raw.holdPlaybackRate : 2,
      hoverFadeEnabled: raw.hoverFadeEnabled !== false,
      closeToTray: raw.closeToTray !== false,
      enableDanmakuProjection: raw.enableDanmakuProjection === true,
      enableSubtitleSprite: raw.enableSubtitleSprite === true,
      danmakuOpacity: Number.isFinite(raw.danmakuOpacity) ? Math.min(100, Math.max(10, raw.danmakuOpacity)) : 80,
      danmakuScale: Number.isFinite(raw.danmakuScale) ? Math.min(200, Math.max(50, raw.danmakuScale)) : 100,
      bounds: {
        ...DEFAULT_SETTINGS.bounds,
        ...raw.bounds || ({})
      },
      hotkeys: blendShortcuts(DEFAULT_HOTKEYS, raw.hotkeys),
      bearing: {
        ...loadHeadingLayouts(rawHeading, raw.lastVideoId),
        enabled: !!rawHeading.enabled,
        viewEnabled: typeof rawHeading.viewEnabled === "boolean" ? rawHeading.viewEnabled : !!rawHeading.enabled,
        radius: Number.isFinite(rawHeading.radius) ? rawHeading.radius : DEFAULT_SETTINGS.bearing.radius,
        x: Number.isFinite(rawHeading.x) ? rawHeading.x : null,
        y: Number.isFinite(rawHeading.y) ? rawHeading.y : null
      },
      gamepad: blendJoypadSettings(DEFAULT_SETTINGS.gamepad, raw.gamepad)
    };
  } catch {
    settings = structuredClone(DEFAULT_SETTINGS);
  }
}

function mirrorBubbleVisibility() {
  launcherTray?.refresh();
  const visible = !!(sheet && !sheet.isDestroyed() && sheet.isVisible() && !sheet.isMinimized());
  mediaHudPlayback?.setVisible(visible);
}

function mirrorCinemaExtentAfterRestore() {
  if (cinema) return settleCinemaWindow();
  if (!cinemaExtent || !sheet || sheet.isDestroyed() || sheet.isMinimized()) return;
  restoreCinemaWindow(cinemaExtent, true);
  restoredCinemaExtent = sheet.getBounds();
  cinemaExtent = null;
}

function mirrorHoverFade() {
  clearInterval(hoverTimer);
  hoverTimer = null;
  hoverCandidate = false;
  hoverCandidateAt = Date.now();
  hoverFaded = false;
  attachWindowPresentation();
  if (cinema && settings.hoverFadeEnabled) hoverTimer = setInterval(updateHoverFade, 60);
}

function noteWatched(s, info) {
  if (!s) return s;
  const text = String(info.text || "").trim();
  if (text) s.lastText = text;
  const p = Number(info.p);
  if (Number.isFinite(p) && p > 0) s.lastPart = Math.floor(p);
  if (info.id) s.lastVideoId = String(info.id);
  if (info.title !== undefined) s.lastTitle = String(info.title || "");
  if (info.cover !== undefined) s.lastCover = typeof info.cover === "string" ? info.cover : "";
  if (info.pageCount !== undefined) {
    const n = Number(info.pageCount);
    s.lastPageCount = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  s.lastWatchedAt = Date.now();
  return s;
}
setInterval(() => {
  if (!sheet || sheet.isDestroyed() || !settings.pinned) return;
  if (!sheet.isAlwaysOnTop()) attachPin();
}, 2500);
let hudSheet = null;
let hudReleaseTimer = null;
let hudPlacing = false;
let lastHeading = null;

function notifyBubbleState() {
  spread("float:state", bubbleState());
  launcherTray?.refresh();
}

function notifyJoypadDevices() {
  sendTo(consoleSheet, "gamepad:devices", joypadDeviceModels());
}

function oldDataCandidates(target) {
  const out = [];
  const add = value => {
    if (!value) return;
    let dir = path.resolve(String(value).trim().replace(/^"|"$/g, ""));
    if (!fs.existsSync(path.join(dir, "settings.json")) && fs.existsSync(path.join(dir, DATA_DIR_NAME, "settings.json"))) {
      dir = path.join(dir, DATA_DIR_NAME);
    }
    if (dir !== path.resolve(target) && !out.includes(dir)) out.push(dir);
  };
  const lines = readTextSafe(path.join(programDir(), CARRY_FROM_FILE)).split(/\r?\n/);
  add(lines[0]);
  add(process.env.GRB_MIGRATE_FROM);
  add(path.join(programDir(), DATA_DIR_NAME));
  return out;
}

function openLogin() {
  if (loginSheet && !loginSheet.isDestroyed()) {
    if (loginSheet.isMinimized()) loginSheet.restore();
    loginSheet.show();
    loginSheet.focus();
    return;
  }
  const currentLoginWindow = new BrowserWindow({
    width: 480,
    height: 720,
    title: "登录 B 站",
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: {
      partition: BILI_PARTITION,
      sandbox: false,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      spellcheck: false
    }
  });
  loginSheet = currentLoginWindow;
  currentLoginWindow.setAlwaysOnTop(true, "screen-saver");
  currentLoginWindow.show();
  currentLoginWindow.focus();
  currentLoginWindow.loadURL("https://passport.bilibili.com/login").catch(err => {
    console.warn("[bili] 登录页面加载失败：", err.message);
  });
  let checking = false;
  let completed = false;
  const deadline = Date.now() + 5 * 60 * 1000;
  const timer = setInterval(async () => {
    if (completed || currentLoginWindow.isDestroyed() || loginSheet !== currentLoginWindow || Date.now() > deadline) {
      clearInterval(timer);
      return;
    }
    if (checking) return;
    checking = true;
    try {
      const nav = await fetchNav();
      if (completed || currentLoginWindow.isDestroyed() || loginSheet !== currentLoginWindow || !nav.loggedIn) return;
      completed = true;
      clearInterval(timer);
      console.log("[bili] 登录成功：", nav.uname, nav.vip ? "(大会员)" : "");
      spread("login:state", nav);
      currentLoginWindow.close();
    } finally {
      checking = false;
    }
  }, 2000);
  currentLoginWindow.on("closed", () => {
    completed = true;
    clearInterval(timer);
    if (loginSheet === currentLoginWindow) loginSheet = null;
  });
}

function peerPlaybackSettings() {
  return {
    ...playbackSettings(settings),
    ...holdSpeedActive ? {
      temporaryPlaybackRate: settings.holdPlaybackRate
    } : {}
  };
}

function playbackSettings(s = {}) {
  const volume = Number.isFinite(s.volume) ? Math.min(100, Math.max(0, s.volume)) : 100;
  return {
    volume,
    muted: typeof s.muted === "boolean" ? s.muted : volume === 0,
    playbackRate: Number.isFinite(s.playbackRate) ? Math.min(3, Math.max(0.25, s.playbackRate)) : 1
  };
}

function playbackState() {
  return {
    ...playbackSettings(settings),
    holdActive: holdSpeedActive,
    temporaryPlaybackRate: holdSpeedActive ? settings.holdPlaybackRate : null
  };
}

function primeCompanionWindows() {
  launcherTray = buildLauncherTray({
    Tray,
    Menu,
    nativeImage,
    iconPath: path.join(__dirname, "..", "build", "icon.ico"),
    showLauncher: buildConsole,
    toggleFloat: flipVisible,
    quit: () => app.quit(),
    getFloatState: () => {
      const available = !!(sheet && !sheet.isDestroyed());
      return {
        available,
        visible: available && sheet.isVisible() && !sheet.isMinimized()
      };
    }
  });
  const layers = buildMediaHuds({
    BrowserWindow,
    screen,
    biliFetch,
    getAnchorWindow: () => sheet,
    onDanmakuShown: () => {
      if (settings.pinned && sheet?.isVisible() && !sheet.isMinimized()) sheet.moveTop();
      for (const hud4 of [hudSheet, dialSheet]) {
        if (hud4 && !hud4.isDestroyed() && hud4.isVisible()) hud4.moveTop();
      }
    }
  });
  mediaHudPlayback = buildHudPlayback({
    layers,
    fetchVideoInfo,
    publishGuestOptions: options => {
      if (playbackPeer && !playbackPeer.isDestroyed()) {
        playbackPeer.send("player", {
          cmd: "projection",
          token: playbackToken,
          options
        });
      }
    }
  });
  mediaHudPlayback.setOptions(settings);
}
let dialSheet = null;
let dialReady = false;
let dialShown = false;
let dialHighlight = "";
let comboState = buildComboState();
let activeJoypadSlot = null;
const joypadDevices = new Map();
const joypadPauses = new Set();

function programDir() {
  return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath("exe"));
}

function publishPlaybackSettings() {
  if (playbackPeer && !playbackPeer.isDestroyed()) {
    playbackPeer.send("player", {
      cmd: "preferences",
      ...peerPlaybackSettings()
    });
  }
  spread("playback:state", playbackState());
}

function pushDialState(highlight, force = false) {
  if (!force && highlight === dialHighlight) return;
  dialHighlight = highlight;
  if (dialSheet && !dialSheet.isDestroyed() && !dialSheet.webContents.isLoading()) {
    dialSheet.webContents.send("disc:ui", dialUiState(dialHighlight));
  }
}

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function rebootAdmin() {
  return new Promise(derive => {
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    const argv = process.argv.slice(1).filter(a => !a.startsWith("--inspect") && !a.startsWith("--remote-debugging") && a !== ELEVATE_FLAG);
    argv.unshift(ELEVATE_FLAG);
    const q = s => `'${String(s).replace(/'/g, "''")}'`;
    const argList = argv.length ? ` -ArgumentList @(${argv.map(q).join(",")})` : "";
    const script = `Start-Process -FilePath ${q(exePath)}${argList}` + ` -WorkingDirectory ${q(process.cwd())} -Verb RunAs -ErrorAction Stop`;
    let child;
    try {
      child = launch("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], {
        windowsHide: true,
        stdio: "ignore"
      });
    } catch (err) {
      derive({
        ok: false,
        reason: err.message
      });
      return;
    }
    child.on("error", err => derive({
      ok: false,
      reason: err.message
    }));
    child.on("exit", code => {
      derive(code === 0 ? {
        ok: true
      } : {
        ok: false,
        reason: "uac-cancelled"
      });
    });
  });
}

function resetJoypadSession() {
  activeJoypadSlot = null;
  comboState = buildComboState();
  if (dialShown) hideDial();
  setHoldSpeed(false, "gamepad");
}

function restoreCinemaWindow(extent4, correctRounding) {
  if (sheet.isFullScreen() || sameWindowExtent(sheet.getBounds(), extent4)) return;
  let requested = extent4;
  sheet.setBounds(requested);
  if (!correctRounding) return;
  const keys = ["x", "y", "width", "height"];
  for (let retry = 0; retry < 2; retry += 1) {
    const applied = sheet.getBounds();
    if (sameWindowExtent(applied, extent4) || keys.some(key => Math.abs(extent4[key] - applied[key]) > 2)) return;
    requested = Object.fromEntries(keys.map(key => [key, requested[key] + extent4[key] - applied[key]]));
    if (requested.width <= 0 || requested.height <= 0) return;
    sheet.setBounds(requested);
  }
}

function sameWindowExtent(first, second) {
  return first.x === second.x && first.y === second.y && first.width === second.width && first.height === second.height;
}

function sendPlayerAction(action) {
  if (!sheet || sheet.isDestroyed()) {
    buildWindow();
    if (sheet && !sheet.isDestroyed()) {
      sheet.webContents.once("did-finish-load", () => {
        if (sheet && !sheet.isDestroyed()) sheet.webContents.send("hotkey", action);
      });
    }
    return;
  }
  sheet.webContents.send("hotkey", action);
}

function sendTo(w, channel, envelope) {
  if (w && !w.isDestroyed()) w.webContents.send(channel, envelope);
}

function setAlpha(v) {
  settings.opacity = Math.min(1, Math.max(0.3, Number(v) || 1));
  attachWindowPresentation();
  keep();
  if (sheet && !sheet.isDestroyed()) sheet.webContents.send("win:state", {
    opacity: settings.opacity
  });
}

function setCinema(on) {
  const next = !!on;
  if (next && (!sheet || sheet.isDestroyed())) buildWindow();
  if (!sheet || sheet.isDestroyed()) return false;
  if (next) {
    if (sheet.isMinimized()) sheet.restore();
    if (!sheet.isVisible()) sheet.showInactive();
  }
  if (cinema === next) return cinema;
  if (next) {
    cinemaExtent ||= sheet.getBounds();
    cinemaAspect = 0;
    cinemaSession += 1;
    cinema = true;
  }
  sheet.setResizable(!next);
  sheet.setMovable(!next);
  if (next) {
    restoreCinemaWindow(cinemaExtent, false);
  } else {
    cinemaAspect = 0;
    cinema = false;
    mirrorCinemaExtentAfterRestore();
  }
  mirrorHoverFade();
  sendTo(sheet, "win:state", {
    immersion: cinema
  });
  if (playbackPeer && !playbackPeer.isDestroyed()) {
    playbackPeer.send("player", {
      cmd: "presentation",
      videoOnly: cinema,
      token: playbackToken,
      immersionSession: cinemaSession
    });
  }
  notifyBubbleState();
  showFlash(cinema ? `已进入纯视频沉浸 · ${settings.hotkeys.toggleImmersion || "启动器开关"} 退出` : "已退出纯视频沉浸");
  return cinema;
}

function setHeadingEnabled(on, indicator = "arrow") {
  const key = indicator === "view" ? "viewEnabled" : "enabled";
  if (indicator !== "arrow" && indicator !== "view") return settings.bearing;
  settings.bearing[key] = !!on;
  if (settings.bearing.enabled || settings.bearing.viewEnabled) {
    if (!on) {
      const clear = indicator === "view" ? {
        clearView: true
      } : {
        clearAngle: true
      };
      if (lastHeading) {
        lastHeading = {
          ...lastHeading,
          ...clear,
          ...indicator === "view" ? {
            view: null
          } : {
            angle: null
          }
        };
      }
      sendTo(hudSheet, "bearing", clear);
    }
    if (sheet && !sheet.isDestroyed()) showHud();
  } else {
    hudPlacing = false;
    clearHeadingHud();
    const hud3 = hudSheet;
    if (hud3 && !hud3.isDestroyed()) {
      hud3.setIgnoreMouseEvents(true, {
        forward: true
      });
      hud3.setFocusable(false);
      hud3.hide();
      clearTimeout(hudReleaseTimer);
      hudReleaseTimer = setTimeout(() => {
        hudReleaseTimer = null;
        if (hudSheet === hud3 && !hud3.isDestroyed() && !hud3.isVisible()) hud3.destroy();
      }, 3000);
    }
  }
  keep();
  spread("settings:changed", settings);
  return settings.bearing;
}

function setHoldSpeed(on, source = "keyboard") {
  if (on && sheet && !sheet.isDestroyed()) holdSpeedSources.add(source); else holdSpeedSources.delete(source);
  const next = holdSpeedSources.size > 0;
  if (next === holdSpeedActive) return;
  holdSpeedActive = next;
  publishPlaybackSettings();
  showFlash(next ? `临时 ${settings.holdPlaybackRate}× · 松开恢复 ${settings.playbackRate}×` : `已恢复 ${settings.playbackRate}×`);
}

function setHudPlacing(placing) {
  hudPlacing = placing === undefined || placing === null ? !hudPlacing : !!placing;
  const w = showHud();
  if (hudPlacing) {
    w.setIgnoreMouseEvents(false);
    w.setFocusable(true);
    w.showInactive();
  } else {
    w.setIgnoreMouseEvents(true, {
      forward: true
    });
    w.setFocusable(false);
  }
  if (!w.webContents.isLoading()) w.webContents.send("mode", hudPlacing ? "place" : "lock");
  return hudPlacing;
}

function setHudRadius(r) {
  settings.bearing.radius = Math.min(400, Math.max(50, Math.round(Number(r) || 110)));
  if (hudSheet && !hudSheet.isDestroyed()) {
    hudSheet.setBounds(hudExtent());
  }
  keep();
  return settings.bearing.radius;
}

function setJoypadEnabled(enabled) {
  if (settings.gamepad.enabled === enabled) return;
  settings.gamepad.enabled = enabled;
  if (enabled) {
    joypad.start(handleJoypadFrame);
  } else {
    stopJoypadWatcher();
    handleJoypadFrame(null);
    if (dialSheet && !dialSheet.isDestroyed()) dialSheet.destroy();
  }
}

function setPass(on) {
  settings.clickThrough = !!on;
  attachWindowPresentation();
  keep();
  if (sheet && !sheet.isDestroyed()) sheet.webContents.send("win:state", {
    clickThrough: settings.clickThrough
  });
}

function settingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function settleCinemaPosition(start, size, fittedSize, workStart, workSize) {
  const workEnd = workStart + workSize;
  const atStart = Math.abs(start - workStart) <= 2;
  const atEnd = Math.abs(start + size - workEnd) <= 2;
  if (atStart && !atEnd) return workStart;
  if (atEnd && !atStart) return workEnd - fittedSize;
  const centered = start + Math.round((size - fittedSize) / 2);
  return Math.max(workStart, Math.min(workEnd - fittedSize, centered));
}

function settleCinemaWindow() {
  if (!cinema || !cinemaExtent || !cinemaAspect || !sheet || sheet.isDestroyed() || sheet.isFullScreen() || sheet.isMinimized()) return;
  const original = cinemaExtent;
  const {workArea} = screen.getDisplayMatching(original);
  const current = sheet.getBounds();
  const content = sheet.getContentBounds();
  const frameW = Math.max(0, current.width - content.width);
  const frameH = Math.max(0, current.height - content.height);
  const maxW = Math.max(1, Math.min(original.width, workArea.width) - frameW);
  const maxH = Math.max(1, Math.min(original.height, workArea.height) - frameH);
  const width = Math.max(1, Math.min(maxW, Math.round(maxH * cinemaAspect))) + frameW;
  const height = Math.max(1, Math.min(maxH, Math.round(maxW / cinemaAspect))) + frameH;
  const x = settleCinemaPosition(original.x, original.width, width, workArea.x, workArea.width);
  const y = settleCinemaPosition(original.y, original.height, height, workArea.y, workArea.height);
  const extent3 = {
    x,
    y,
    width,
    height
  };
  if (!sameWindowExtent(current, extent3)) sheet.setBounds(extent3);
}

function shouldResumeOnLaunch(s, openArg) {
  if (openArg) return false;
  return !!(s && s.resumeOnLaunch !== false && s.lastText);
}

function showDial() {
  const window = buildDial();
  window.setAlwaysOnTop(true, "screen-saver");
  window.setBounds(dialExtent());
  dialShown = true;
  pushDialState("", true);
  if (dialReady) window.showInactive();
}

function showFlash(text) {
  spread("app:notice", text);
}

function showHud() {
  clearTimeout(hudReleaseTimer);
  hudReleaseTimer = null;
  const hud2 = buildHud();
  if (!hud2.isVisible() && !hud2.webContents.isLoading()) hud2.showInactive();
  return hud2;
}

function spread(channel, envelope2) {
  sendTo(sheet, channel, envelope2);
  sendTo(consoleSheet, channel, envelope2);
}

function stopJoypadWatcher() {
  try {
    joypad.stop();
  } catch (err) {
    console.warn("[gamepad] 停止轮询失败：", err.message);
  }
}

function supportsPlaybackCompatibility() {
  return process.platform === "win32" && isolateGuard.mode === "normal";
}
let updates;
let launcherTray;
let mediaHudPlayback;

function updateHoverFade() {
  if (!sheet || sheet.isDestroyed()) return;
  const point = screen.getCursorScreenPoint();
  const extent2 = sheet.getBounds();
  const inside = cinema && settings.hoverFadeEnabled && sheet.isVisible() && !sheet.isMinimized() && point.x >= extent2.x && point.x < extent2.x + extent2.width && point.y >= extent2.y && point.y < extent2.y + extent2.height;
  if (inside !== hoverCandidate) {
    hoverCandidate = inside;
    hoverCandidateAt = Date.now();
  }
  if (inside === hoverFaded || Date.now() - hoverCandidateAt < 120) return;
  hoverFaded = inside;
  attachWindowPresentation();
  notifyBubbleState();
}

function updatePlaybackSettings(s, amend = {}) {
  const next = playbackSettings(s);
  if (Number.isFinite(amend.volume)) {
    next.volume = Math.min(100, Math.max(0, amend.volume));
    next.muted = next.volume === 0;
  }
  if (typeof amend.muted === "boolean") next.muted = amend.muted;
  if (Number.isFinite(amend.playbackRate)) next.playbackRate = Math.min(3, Math.max(0.25, amend.playbackRate));
  const changed = Object.keys(next).some(key => s[key] !== next[key]);
  Object.assign(s, next);
  return changed;
}

function updateSender(event) {
  return consoleSheet && !consoleSheet.isDestroyed() && event.sender === consoleSheet.webContents && event.senderFrame && event.senderFrame === consoleSheet.webContents.mainFrame && event.senderFrame.url === pathToFileURL(path.join(__dirname, "ui", "panel", "index.html")).href;
}
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("before-quit", () => {
    if (!updates?.isPreparing()) quittingFromConsole = true;
  });
  app.on("second-instance", () => {
    if (consoleSheet && !consoleSheet.isDestroyed()) {
      if (consoleSheet.isMinimized()) consoleSheet.restore();
      consoleSheet.show();
      consoleSheet.focus();
    } else {
      buildConsole();
    }
  });
  app.whenReady().then(async () => {
    powerSaveBlocker.start("prevent-app-suspension");
    if (process.platform === "win32") app.setAppUserModelId("com.frostlab.wuwa-route-buddy");
    powerMonitor.on("suspend", () => {
      joypadPauses.add("suspend");
      cancelTemporarySpeed();
    });
    powerMonitor.on("lock-screen", () => {
      joypadPauses.add("lock");
      cancelTemporarySpeed();
    });
    powerMonitor.on("unlock-screen", () => joypadPauses.delete("lock"));
    powerMonitor.on("resume", () => {
      joypadPauses.delete("suspend");
      cancelTemporarySpeed();
      hookShortcuts.rearm();
    });
    loadSettings();
    if (process.argv.includes("--bearing")) settings.bearing.enabled = true;
    try {
      session.defaultSession.setUserAgent(UA);
    } catch {}
    primeCompanionWindows();
    enrollIpc();
    await enrollUpdates().catch(error => console.warn("[update] initialization failed:", error.message));
    for (const event of ["display-added", "display-removed", "display-metrics-changed"]) {
      screen.on(event, () => {
        settleCinemaWindow();
        mediaHudPlayback?.refreshBounds();
      });
    }
    buildConsole();
    enrollShortcuts();
    if (settings.gamepad.enabled) joypad.start(handleJoypadFrame);
    if (OPEN_ARG) buildWindow(); else if (shouldResumeOnLaunch(settings, OPEN_ARG)) {
      console.log("[resume] 继续上次观看", settings.lastTitle || settings.lastText, `P${settings.lastPart}`);
      buildWindow();
    }
    app.on("web-contents-created", (_e, contents) => {
      contents.setWindowOpenHandler(({url}) => {
        const isBili = (/^https?:\/\/([a-z0-9-]+\.)*bilibili\.com([/?#:]|$)/i).test(url);
        const fromLogin = loginSheet && !loginSheet.isDestroyed() && contents === loginSheet.webContents;
        if (fromLogin && isBili) {
          return {
            action: "allow",
            overrideBrowserWindowOptions: {
              autoHideMenuBar: true
            }
          };
        }
        return {
          action: "deny"
        };
      });
    });
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    launcherTray?.destroy();
    mediaHudPlayback?.dispose();
    clearInterval(hoverTimer);
    cancelTemporarySpeed();
    if (saveTimer) flushSettings();
    globalShortcut.unregisterAll();
    stopJoypadWatcher();
    try {
      hookShortcuts.apply({}, null);
    } catch (err) {
      console.warn("[hook] 退出前停止钩子失败：", err.message);
    }
  });
}
