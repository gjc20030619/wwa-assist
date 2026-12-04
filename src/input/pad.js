"use strict";
const {spawn: launch} = require("node:child_process");
const path = require("node:path");
const {xinputToFrame} = require("./pad-map");
const joypadAssistPath = require("./pad-helper");
const XPAD_SLOT_COUNT = 4;
const SONY_MODELS = new Set(["dualshock4", "dualsense", "dualsense-edge"]);
const RESTART_DELAY_MS = 1000;
const RESTART_LIMIT = 3;
let run = null;
let watcher = null;

function consumeStdout(current, chunk) {
  const isCurrent = () => watcher === current && run === current.owner && !current.failed;
  if (!isCurrent()) return;
  const lines = (current.pendingLine + chunk.toString("utf8")).split("\n");
  current.pendingLine = lines.pop();
  for (const line of lines) {
    if (!isCurrent()) return;
    const text = line.trim();
    if (text) handleLine(current, text);
  }
}

function flopWatcher(current, ...warning) {
  if (run !== current.owner || current.failed) return;
  current.failed = true;
  current.pendingLine = "";
  console.warn(...warning);
  current.owner.onFrame?.(xinputToFrame(null));
}

function handleLine(current, line) {
  let raw;
  try {
    raw = JSON.parse(line);
  } catch {
    return;
  }
  if (!raw || typeof raw !== "object") return;
  if (raw.error === "gamepad-backends-unavailable" || raw.error === "xinput-missing") {
    current.owner.unavailable = true;
    flopWatcher(current, "[gamepad] Windows 手柄输入后端不可用");
    killWatcher(current);
    return;
  }
  const slot = raw.slot;
  const validSlot = Number.isInteger(slot) && slot >= 0 && slot <= 2147483647;
  if (raw.none === 1) {
    if (validSlot) current.owner.onFrame?.({
      ...xinputToFrame(null),
      slot
    }); else if (slot === undefined) current.owner.onFrame?.(xinputToFrame(null));
    return;
  }
  if (!validSlot || !Number.isInteger(raw.b) || raw.b < 0 || raw.b > 65535) return;
  const model = slot < XPAD_SLOT_COUNT && raw.model === undefined ? "xinput" : raw.model;
  if (slot < XPAD_SLOT_COUNT ? model !== "xinput" : !SONY_MODELS.has(model)) return;
  current.owner.onFrame?.({
    ...xinputToFrame(raw),
    slot,
    model
  });
}

function killWatcher(current) {
  if (watcher !== current || current.killRequested) return;
  current.killRequested = true;
  try {
    current.child.kill();
  } catch (err) {
    console.warn("[gamepad] 停止轮询进程失败：", err.message);
  } finally {
    current.child.stdin.destroy();
  }
}

function queueRestart(owner) {
  if (run !== owner || owner.unavailable || owner.restartTimer) return;
  if (owner.restarts >= RESTART_LIMIT) {
    console.warn("[gamepad] 手柄轮询已用完 " + RESTART_LIMIT + " 次重试，本次运行不再重试");
    return;
  }
  owner.restarts += 1;
  owner.restartTimer = setTimeout(() => {
    owner.restartTimer = null;
    startWatcher(owner);
  }, RESTART_DELAY_MS);
}

function start(onFrame) {
  if (run) {
    run.onFrame = typeof onFrame === "function" ? onFrame : null;
    return;
  }
  run = {
    onFrame: typeof onFrame === "function" ? onFrame : null,
    restartTimer: null,
    restarts: 0,
    unavailable: false
  };
  startWatcher(run);
}

function startWatcher(owner) {
  if (run !== owner || watcher || owner.unavailable) return;
  let child;
  try {
    const packaged = process.versions.electron && require("electron").app.isPackaged;
    const binary = joypadAssistPath(packaged ? process.resourcesPath : undefined);
    child = launch(binary, [], {
      cwd: path.dirname(binary),
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"]
    });
  } catch (err) {
    console.warn("[gamepad] 轮询进程起不来：", err.message);
    try {
      owner.onFrame?.(xinputToFrame(null));
    } finally {
      queueRestart(owner);
    }
    return;
  }
  const current = {
    child,
    owner,
    pendingLine: "",
    failed: false,
    killRequested: false
  };
  watcher = current;
  const finish = (...warning) => {
    if (watcher !== current) return;
    watcher = null;
    if (run !== owner) {
      if (run) startWatcher(run);
      return;
    }
    try {
      flopWatcher(current, ...warning);
    } finally {
      queueRestart(owner);
    }
  };
  const onExit = (code, signal) => {
    const reason = signal ? "信号 " + signal : "退出码 " + code;
    finish("[gamepad] 轮询进程退出（" + reason + "）");
  };
  child.stdout.on("data", chunk => consumeStdout(current, chunk));
  child.on("error", err => {
    if (watcher !== current) return;
    const warning = ["[gamepad] 轮询进程异常：", err.message];
    if (!child.pid) {
      finish(...warning);
      return;
    }
    try {
      flopWatcher(current, ...warning);
    } finally {
      killWatcher(current);
    }
  });
  child.once("close", onExit);
}

function stop() {
  if (!run) return;
  if (run.restartTimer) clearTimeout(run.restartTimer);
  run = null;
  if (watcher) {
    watcher.pendingLine = "";
    killWatcher(watcher);
  }
}
module.exports = {
  start,
  stop
};
