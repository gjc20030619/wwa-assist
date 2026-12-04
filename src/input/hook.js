"use strict";
const {RMB_PART: RMB_SEGMENT, RMB_SIDE_KEY} = require("./hotkeys");
const MOUSE_ACC = /^Mouse([45])$/i;
const HOOK_ACTIONS = new Set(["holdSpeed", "cycleSpeed"]);
const MODIFIER_OF = {
  ctrl: 1,
  control: 1,
  commandorcontrol: 1,
  cmdorctrl: 1,
  alt: 2,
  option: 2,
  shift: 4,
  super: 8,
  meta: 8,
  command: 8,
  cmd: 8,
  win: 8,
  windows: 8
};
const MODIFIER_KEYS = {
  1: ["Ctrl", "CtrlRight"],
  2: ["Alt", "AltRight"],
  4: ["Shift", "ShiftRight"],
  8: ["Meta", "MetaRight"]
};
const RIGHT_MOUSE_TOKEN = "mouse:2";
const KEY_ALIAS = {
  Left: "ArrowLeft",
  Right: "ArrowRight",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Esc: "Escape",
  Return: "Enter",
  Scrolllock: "ScrollLock",
  Capslock: "CapsLock",
  Numlock: "NumLock",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  ";": "Semicolon",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "`": "Backquote",
  "\\": "Backslash",
  "'": "Quote"
};
let uiohook = null;
let UiohookKey = null;
let loaded = false;
let available = false;
let running = false;
let onTrigger = null;
let shouldIgnore = null;
const bindings = new Map();
const pressed = new Set();
const blocked = new Set();
let activeHold = null;

function attach(shortcuts, trigger, ignore) {
  cancelHeld();
  pressed.clear();
  if (trigger) onTrigger = trigger;
  if (ignore) shouldIgnore = ignore;
  bindings.clear();
  const nativeAvailable = load();
  const unknown = [];
  let needHook = false;
  for (const [action, acc] of Object.entries(shortcuts || ({}))) {
    if (!isHookBinding(acc, action)) continue;
    needHook = true;
    if (!nativeAvailable) continue;
    const binding4 = acc.trim();
    const binding = bindingOf(binding4, action);
    if (!binding) {
      unknown.push(binding4);
      continue;
    }
    bindings.set(bindingKey(binding.token, binding.modifiers, binding.rmb), binding);
  }
  if (!needHook) {
    stop();
    return {
      needed: false,
      ok: true,
      keys: unknown
    };
  }
  if (!nativeAvailable) {
    stop();
    return {
      needed: true,
      ok: false,
      keys: unknown
    };
  }
  if (!bindings.size) {
    stop();
    return {
      needed: true,
      ok: true,
      keys: unknown
    };
  }
  return {
    needed: true,
    ok: start(),
    keys: unknown
  };
}

function bindingKey(token, modifiers, rmb) {
  return `${rmb ? "rmb+" : ""}${token}:${modifiers}`;
}

function bindingOf(binding3, action) {
  if (RMB_SEGMENT.test(binding3)) {
    const mouse = RMB_SIDE_KEY.exec(binding3);
    if (!mouse) return null;
    return {
      action,
      token: `mouse:${mouse[1]}`,
      modifiers: HOOK_ACTIONS.has(action) ? 0 : "any",
      rmb: true
    };
  }
  const segments = binding3.split("+").map(segment => segment.trim());
  const key = segments.pop();
  let modifiers = 0;
  for (const segment2 of segments) {
    const modifier = MODIFIER_OF[segment2.toLowerCase()];
    if (!Number.isInteger(modifier) || modifiers & modifier) return null;
    modifiers |= modifier;
  }
  const mouse = key.match(MOUSE_ACC);
  if (mouse) {
    return {
      action,
      token: `mouse:${mouse[1]}`,
      modifiers: HOOK_ACTIONS.has(action) ? modifiers : "any"
    };
  }
  const code = keycodeOf(key);
  if (!code) return null;
  if (HOOK_ACTIONS.has(action)) modifiers |= modifierOfCode(code);
  return {
    action,
    token: `key:${code}`,
    modifiers
  };
}

function cancelHeld() {
  if (!activeHold) return false;
  const held = activeHold;
  activeHold = null;
  fire(held.action, held.token, "up");
  return true;
}

function describe(acc) {
  if (typeof acc !== "string") return acc;
  const binding5 = acc.trim();
  const combo = RMB_SIDE_KEY.exec(binding5);
  const mouse = combo || MOUSE_ACC.exec(binding5);
  if (!mouse) return acc;
  return `${combo ? "右键+侧键" : "鼠标侧键"}（${mouse[1] === "4" ? "后退" : "前进"}）`;
}

function fire(action, token, phase) {
  if (!action || typeof onTrigger !== "function") return;
  console.log(`[hook] ${token} → ${action}${phase ? ` (${phase})` : ""}`);
  try {
    if (phase) onTrigger(action, phase); else onTrigger(action);
  } catch (err) {
    console.warn("[hook] 触发失败", err);
  }
}

function huntBinding(token, modifiers, rmb) {
  return bindings.get(bindingKey(token, modifiers, rmb)) || bindings.get(bindingKey(token, "any", rmb));
}

function isHookBinding(acc, action) {
  if (typeof acc !== "string") return false;
  const binding2 = acc.trim();
  if (!binding2) return false;
  return HOOK_ACTIONS.has(action) || RMB_SEGMENT.test(binding2) || !binding2.includes("+");
}

function isRunning() {
  return running;
}

function keycodeOf(acc) {
  const raw = String(acc || "").trim();
  if (!raw || !UiohookKey) return 0;
  const modifier = MODIFIER_OF[raw.toLowerCase()];
  const name = Object.hasOwn(KEY_ALIAS, raw) && KEY_ALIAS[raw] || Number.isInteger(modifier) && MODIFIER_KEYS[modifier][0] || raw;
  const norm = name.length === 1 ? name.toUpperCase() : name;
  const code = UiohookKey[norm];
  return Number.isFinite(code) ? code : 0;
}

function load() {
  if (loaded) return available;
  loaded = true;
  try {
    const mod = require("uiohook-napi");
    uiohook = mod.uIOhook || null;
    UiohookKey = mod.UiohookKey || null;
    available = !!uiohook && !!UiohookKey && ["on", "off", "start", "stop"].every(method => typeof uiohook[method] === "function");
  } catch (err) {
    console.warn("[hook] 全局钩子不可用：", err.message);
    available = false;
    uiohook = null;
    UiohookKey = null;
  }
  return available;
}

function modifierOfCode(code) {
  for (const [modifier, names] of Object.entries(MODIFIER_KEYS)) {
    if (names.some(name => UiohookKey[name] === code)) return Number(modifier);
  }
  return 0;
}

function modifiersOf(event) {
  return (event.ctrlKey ? 1 : 0) | (event.altKey ? 2 : 0) | (event.shiftKey ? 4 : 0) | (event.metaKey ? 8 : 0);
}

function onDown(token, event, withRightButton = false) {
  if (blocked.has(token) || pressed.has(token)) return;
  pressed.add(token);
  const modifiers = modifiersOf(event);
  const binding = withRightButton && huntBinding(token, modifiers, true) || huntBinding(token, modifiers);
  if (!binding || shouldIgnore && shouldIgnore()) return;
  if (binding.action === "holdSpeed") {
    if (activeHold) return;
    activeHold = binding;
    fire(binding.action, token, "down");
  } else {
    fire(binding.action, token);
  }
}

function onKeyDown(event) {
  onDown(`key:${event.keycode}`, event);
}
const HOOK_LISTENERS = {
  mousedown: onMouseDown,
  mouseup: onMouseUp,
  keydown: onKeyDown,
  keyup: onKeyUp
};

function onKeyUp(event) {
  const token = `key:${event.keycode}`;
  pressed.delete(token);
  blocked.delete(token);
  if (!activeHold) return;
  if (activeHold.token === token) {
    cancelHeld();
    return;
  }
  const modifier = modifierOfCode(event.keycode);
  if (!(activeHold.modifiers & modifier)) return;
  const stillPressed = MODIFIER_KEYS[modifier].some(name => {
    const modifierToken = `key:${UiohookKey[name]}`;
    return pressed.has(modifierToken) || blocked.has(modifierToken);
  });
  if (!stillPressed && !(modifiersOf(event) & modifier)) cancelHeld();
}

function onMouseDown(event) {
  const {button} = event;
  const withRightButton = (button === 4 || button === 5) && pressed.has(RIGHT_MOUSE_TOKEN);
  onDown(`mouse:${button}`, event, withRightButton);
}

function onMouseUp(event) {
  const token = `mouse:${event.button}`;
  pressed.delete(token);
  blocked.delete(token);
  if (!activeHold) return;
  if (activeHold.token === token || activeHold.rmb && token === RIGHT_MOUSE_TOKEN) cancelHeld();
}

function rearm() {
  const shouldRestart = running && available;
  const blockedTokens = new Set([...blocked, ...pressed]);
  if (activeHold) blockedTokens.add(activeHold.token);
  stop();
  for (const token of blockedTokens) blocked.add(token);
  if (!shouldRestart) return false;
  const restarted = start();
  if (restarted) console.log("[hook] 全局钩子已重新挂载");
  return restarted;
}

function start() {
  if (running) return true;
  if (!available) return false;
  try {
    for (const [event, listener] of Object.entries(HOOK_LISTENERS)) uiohook.on(event, listener);
    if (uiohook.start() === false) throw new Error("原生钩子未启动");
    running = true;
    console.log("[hook] 全局钩子已启动，已绑定：", [...bindings.values()].map(binding => `${binding.token}→${binding.action}`).join(" ") || "（无）");
    return true;
  } catch (err) {
    console.warn("[hook] 启动钩子失败", err.message);
    unhookListeners();
    try {
      uiohook.stop();
    } catch (stopError) {
      console.warn("[hook] 停止钩子出错", stopError);
    }
    cancelHeld();
    pressed.clear();
    running = false;
    return false;
  }
}

function stop() {
  cancelHeld();
  pressed.clear();
  blocked.clear();
  if (!running) return;
  running = false;
  unhookListeners();
  try {
    uiohook.stop();
  } catch (err) {
    console.warn("[hook] 停止钩子出错", err);
  }
}

function unhookListeners() {
  for (const [event, listener] of Object.entries(HOOK_LISTENERS)) {
    try {
      uiohook.off(event, listener);
    } catch (err) {
      console.warn("[hook] 移除监听失败", err);
    }
  }
}
module.exports = {
  apply: attach,
  isHookAccelerator: isHookBinding,
  describe,
  isRunning,
  rearm,
  cancelHeld
};
