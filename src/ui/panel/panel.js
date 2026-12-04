"use strict";
const $ = id => document.getElementById(id);
const PRESS_RATES = [1.25, 1.5, 2, 2.5, 3];
const JOYPAD_NAMES = new Map([["xinput", "Xbox / XInput"], ["dualshock4", "PS4 DualShock 4"], ["dualsense", "PS5 DualSense"], ["dualsense-edge", "PS5 DualSense Edge"]]);
const state = {
  boot: null,
  video: null,
  floatRunning: false,
  immersion: false,
  hoverFaded: false,
  placing: false,
  toastTimer: null
};
const AUTO_CENTER_FAIL = {
  paused: "请先播放一段有小地图的画面",
  timeout: "没能对准：请播放一段小地图清楚、角色有转向的画面再试",
  disabled: "先打开「显示方位箭头」",
  "no-roi": "没有可用的视频小地图布局",
  "no-video": "浮窗里还没载入视频，先启动跟跑",
  "save-failed": "布局已切换或修改，本次结果未保存"
};
const LAYOUT_FAIL = {
  name: "请填写布局名称",
  duplicate: "已有同名布局，请换个名字",
  invalid: "布局已变更，请重新选择"
};
document.addEventListener("DOMContentLoaded", prime);

function attachNav(nav) {
  const button = $("btnLogin");
  const label = $("accountLine");
  button.classList.toggle("on", !!nav?.loggedIn);
  if (nav?.loggedIn) {
    label.textContent = nav.uname || "B 站已登录";
    button.title = `已登录 ${nav.uname || "B 站"}${nav.vip ? "（大会员）" : ""} · 点击登录或切换账号`;
  } else {
    label.textContent = "登录 B 站";
    button.title = nav?.ok === false ? "暂未能确认登录状态，点击打开登录窗口" : "登录 B 站以观看完整视频和高清画质";
  }
  button.setAttribute("aria-label", nav?.loggedIn ? `切换 B 站账号，当前为${nav.uname || "已登录账号"}` : "登录 B 站");
}

function beautify(acc) {
  if (!acc) return "未设置";
  if ((/^RMB\+Mouse4$/i).test(acc)) return "右键＋侧键 ◀";
  if ((/^RMB\+Mouse5$/i).test(acc)) return "右键＋侧键 ▶";
  if ((/^Mouse4$/i).test(acc)) return "鼠标侧键 ◀";
  if ((/^Mouse5$/i).test(acc)) return "鼠标侧键 ▶";
  return String(acc).replace(/\bSuper\b/g, "Win").replace(/\bLeft\b/g, "←").replace(/\bRight\b/g, "→").replace(/\bUp\b/g, "↑").replace(/\bDown\b/g, "↓").replace(/\bSpace\b/g, "空格");
}

async function changeLayout(command, message) {
  try {
    const result = await window.api.updateBearingLayout(command);
    if (result.bearing) state.boot.settings.bearing = result.bearing;
    floodSettings(state.boot.settings);
    if (!result.ok) flash(LAYOUT_FAIL[result.reason] || "布局未保存，请重试", true); else if (message) flash(message);
    return result.ok;
  } catch {
    floodSettings(state.boot.settings);
    flash("布局未保存，请重试", true);
    return false;
  }
}

function composeJoypadDial() {
  const canvas = $("gpDisc");
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${PAD_DIAL_SIZE}px`;
  canvas.style.height = `${PAD_DIAL_SIZE}px`;
  canvas.width = Math.round(PAD_DIAL_SIZE * dpr);
  canvas.height = Math.round(PAD_DIAL_SIZE * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  window.GdiscDraw.drawDisc(ctx, {
    width: PAD_DIAL_SIZE,
    height: PAD_DIAL_SIZE,
    hint: "按住左摇杆"
  });
}

function composeKeys(kbd, acc) {
  kbd.textContent = "";
  kbd.title = "点击后按下新的键位";
  if (!acc) {
    kbd.textContent = "未设置";
    return;
  }
  const segments = (/^Mouse[45]$/i).test(acc) ? [acc] : String(acc).split("+");
  segments.forEach((segment2, i) => {
    if (i) {
      const plus = document.createElement("span");
      plus.className = "plus-glyph";
      plus.textContent = "+";
      kbd.appendChild(plus);
    }
    const key = document.createElement("span");
    key.className = "keycap-slot";
    key.textContent = beautify(segment2);
    kbd.appendChild(key);
  });
}

function composeRange(el) {
  const min = Number(el.min) || 0;
  const max = Number(el.max) || 100;
  const pct = max > min ? (Number(el.value) - min) / (max - min) * 100 : 0;
  el.style.setProperty("--fill", `${Math.min(100, Math.max(0, pct))}%`);
}

function coverSource(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value.startsWith("//") ? "https:" + value : value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || !(/\.(hdslb|biliimg)\.com$/i).test(url.hostname)) return "";
    url.protocol = "https:";
    return url.href;
  } catch {
    return "";
  }
}

function currentLayout() {
  const heading = state.boot.settings.bearing;
  return heading.layouts.find(layout => layout.id === heading.activeLayoutId);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[c]);
}

function flash(text, bad) {
  const el = $("toast");
  el.textContent = text;
  el.classList.toggle("bad", !!bad);
  el.classList.add("revealed");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("revealed"), 4200);
}

function floodSettings(settings) {
  $("setPin").checked = !!settings.pinned;
  $("setPass").checked = !!settings.clickThrough;
  $("setGamepadEnabled").checked = settings.gamepad?.enabled !== false;
  paintJoypadDevices(settings);
  $("setImmersion").checked = state.immersion;
  $("setHoverFade").checked = settings.hoverFadeEnabled !== false;
  $("setCloseToTray").checked = settings.closeToTray !== false;
  $("setDanmaku").checked = settings.enableDanmakuProjection === true;
  $("setSubtitle").checked = settings.enableSubtitleSprite === true;
  for (const [input, label, value] of [["setDanmakuOpacity", "danmakuOpacityVal", settings.danmakuOpacity ?? 80], ["setDanmakuScale", "danmakuScaleVal", settings.danmakuScale ?? 100]]) {
    $(input).value = String(value);
    $(input).disabled = !$("setDanmaku").checked;
    $(label).textContent = `${value}%`;
    composeRange($(input));
  }
  const holdRate = Number(settings.holdPlaybackRate);
  $("setHoldRate").value = String(PRESS_RATES.includes(holdRate) ? holdRate : 2);
  paintPlaybackHints();
  $("setResumeOnLaunch").checked = settings.resumeOnLaunch !== false;
  const op = Math.round((settings.opacity ?? 1) * 100);
  $("setOpacity").value = String(op);
  $("opacityVal").textContent = op + "%";
  const vol = settings.volume ?? 100;
  $("setVolume").value = String(vol);
  $("volumeVal").textContent = vol + "%";
  const b = settings.bearing || ({});
  $("setBearing").checked = !!b.enabled;
  $("setBearingView").checked = b.viewEnabled === true;
  $("setBearingSize").value = String(b.radius ?? 110);
  $("sizeVal").textContent = String(b.radius ?? 110);
  paintLayouts(b);
  for (const id of ["setOpacity", "setVolume", "setBearingSize"]) composeRange($(id));
}

function fmtWatchedAt(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `昨天 ${hm}`;
  if (diff > 1 && d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function grabShortcut(kbd, key) {
  if (activeCapture) activeCapture();
  window.api.capturing(true);
  kbd.classList.add("listening");
  kbd.textContent = "按键位或右键＋侧键…";
  const sweep = () => {
    window.api.capturing(false);
    kbd.classList.remove("listening");
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("mousedown", onMouse, true);
    document.removeEventListener("contextmenu", onContextMenu, true);
    window.removeEventListener("blur", cancelCapture);
    if (activeCapture === sweep) activeCapture = null;
  };
  const commit = async acc => {
    sweep();
    const res = await window.api.updateHotkeys({
      [key]: acc
    });
    state.boot.settings.hotkeys = res.hotkeys;
    state.boot.hookRunning = res.hookRunning;
    paintShortcuts();
    if (res.rejected && res.rejected.includes(key)) {
      flash(`${beautify(acc)} 被系统或其他程序占用，已保留原来的键位`, true);
      return;
    }
    if (res.swapped && res.swapped.length && !(res.failed || []).length) {
      flash(`已设置为 ${beautify(acc)}，原来占用它的动作已和它互换`);
      return;
    }
    reportFailed(res.failed, key);
  };
  const onKey = async e => {
    if ((/^(Control|Shift|Alt|Meta)(Left|Right)?$/).test(e.code || "")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      sweep();
      paintShortcuts();
      return;
    }
    const acc = toBinding(e);
    if (!acc) {
      kbd.textContent = "这个键不支持，换一个";
      return;
    }
    await commit(acc);
  };
  const onMouse = async e => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    e.stopPropagation();
    const prefix = e.buttons & 2 ? "RMB+" : "";
    await commit(`${prefix}Mouse${e.button + 1}`);
  };
  const onContextMenu = e => e.preventDefault();
  const cancelCapture = () => {
    sweep();
    paintShortcuts();
  };
  activeCapture = sweep;
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("mousedown", onMouse, true);
  document.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("blur", cancelCapture);
}

function keyName(e) {
  const code = e.code || "";
  let m;
  if (m = code.match(/^Key([A-Z])$/)) return m[1];
  if (m = code.match(/^Digit(\d)$/)) return m[1];
  if (m = code.match(/^F(\d{1,2})$/)) return "F" + m[1];
  const map = {
    Space: "Space",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ArrowUp: "Up",
    ArrowDown: "Down",
    Escape: "Esc",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Comma: ",",
    Period: ".",
    Slash: "/"
  };
  if (map[code]) return map[code];
  if (e.key && e.key.length === 1) return e.key.toUpperCase();
  return "";
}

function lastWatchedLabel(s) {
  const name = String(s && (s.lastTitle || s.lastVideoId || s.lastText) || "").trim();
  if (!name) return null;
  const p = Math.max(1, Number(s && s.lastPart) || 1);
  const total = Number(s && s.lastPageCount) || 0;
  return {
    name,
    part: `P${p}${total ? "/" + total : ""}`,
    when: fmtWatchedAt(s && s.lastWatchedAt)
  };
}

async function launch(text, segment) {
  const launchButton = $("btnLaunch");
  if (launchButton.disabled) return;
  if (!text) {
    flash("先粘一个 B 站链接", true);
    $("url").focus();
    return;
  }
  launchButton.disabled = true;
  $("btnResume").disabled = true;
  paintLaunchLabel();
  try {
    const result = await window.api.load({
      text,
      p: segment
    });
    if (!result.ok) {
      flash(result.message || "载入失败", true);
      return;
    }
    state.video = {
      text,
      id: result.id,
      title: result.title || "",
      pages: result.pages || [],
      p: result.p
    };
    const previous = state.boot.settings;
    const sameVideo = previous.lastVideoId === result.id;
    Object.assign(previous, {
      lastText: text,
      lastPart: result.p,
      lastTitle: result.title || (sameVideo ? previous.lastTitle : ""),
      lastCover: result.cover || "",
      lastVideoId: result.id,
      lastPageCount: state.video.pages.length || (sameVideo ? previous.lastPageCount : 0),
      lastWatchedAt: Date.now()
    });
    paintSegments();
    paintLastWatched(previous);
    updateVideoMeta();
    const wasRunning = state.floatRunning;
    await window.api.action("start-float");
    if (wasRunning) await window.api.action("float-load", {
      text,
      p: result.p
    });
    const hideKey = state.boot.settings.hotkeys?.toggleVisible;
    const message = wasRunning ? "视频已载入" : "浮窗已打开";
    flash(hideKey ? `${message}，${beautify(hideKey)} 可隐藏` : message);
  } catch {
    flash("没能启动播放，请重试", true);
  } finally {
    launchButton.disabled = false;
    $("btnResume").disabled = false;
    paintLaunchLabel();
  }
}

function linkHeading() {
  for (const [id, indicator] of [["setBearing", "arrow"], ["setBearingView", "view"]]) {
    $(id).addEventListener("change", async event => {
      try {
        await window.api.overlayEnable(event.target.checked, indicator);
        await mirrorPlaceButton();
      } catch {
        floodSettings(state.boot.settings);
        flash("方位开关未保存，请重试", true);
      }
    });
  }
  $("setBearingSize").addEventListener("input", e => {
    const v = Number(e.target.value);
    $("sizeVal").textContent = String(v);
    window.api.overlayRadius(v);
  });
  $("bearingLayout").addEventListener("change", event => {
    $("layoutNameForm").hidden = true;
    changeLayout({
      op: "select",
      id: event.target.value
    });
  });
  $("btnLayoutDefault").addEventListener("click", () => {
    changeLayout({
      op: "default",
      id: currentLayout().id
    }, "下次启动会使用此布局");
  });
  $("btnNewLayout").addEventListener("click", () => showLayoutNameForm("create"));
  $("btnRenameLayout").addEventListener("click", () => showLayoutNameForm("rename"));
  $("btnCancelLayoutName").addEventListener("click", () => {
    $("layoutNameForm").hidden = true;
  });
  $("layoutNameForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = $("layoutName").value.trim().replace(/\s+/g, " ");
    if (!name) return flash(LAYOUT_FAIL.name, true);
    const op = form.dataset.mode;
    const id = form.dataset.id;
    if (state.boot.settings.bearing.layouts.some(layout => (op !== "rename" || layout.id !== id) && layout.name.toLowerCase() === name.toLowerCase())) return flash(LAYOUT_FAIL.duplicate, true);
    const ok = op === "rename" ? await changeLayout({
      op,
      id,
      name
    }, "已保存布局名称") : await startLayoutCalibration({
      op: "create",
      name
    });
    if (ok) form.hidden = true;
  });
  $("btnDeleteLayout").addEventListener("click", () => {
    const layout = currentLayout();
    if (layout && window.confirm(`删除布局「${layout.name}」？`)) {
      changeLayout({
        op: "remove",
        id: layout.id
      }, "已删除布局");
    }
  });
  $("btnPickRoi").addEventListener("click", () => {
    const layout = currentLayout();
    if (layout) startLayoutCalibration({
      op: "calibrate",
      id: layout.id
    });
  });
  $("btnAutoCenter").addEventListener("click", async () => {
    if (!state.boot.settings.bearing.enabled) return flash(AUTO_CENTER_FAIL.disabled, true);
    if (!await window.api.action("autocenter")) flash(AUTO_CENTER_FAIL["no-video"], true); else flash("正在对准：请保持视频播放，有转向的画面更容易成功");
  });
  $("btnPlace").addEventListener("click", async () => {
    const {enabled, viewEnabled} = state.boot.settings.bearing;
    if (!enabled && !viewEnabled) {
      flash("先打开方位箭头或绿弧", true);
      return;
    }
    const placing = await window.api.overlayPlace();
    paintPlaceButton(placing);
    flash(placing ? "把红圈拖到游戏里的小地图上，再点一次「锁定位置」" : "已锁定位置，红圈不会再被拖动；下次启动仍在这里");
  });
  $("btnDumpRoi").addEventListener("click", () => {
    window.api.action("dump");
    flash("正在抓取识别区域…");
  });
  $("btnOpenDump").addEventListener("click", async () => {
    const dir = await window.api.revealDump();
    flash(`导出目录：${dir}`);
  });
}

function linkSettings() {
  $("setImmersion").addEventListener("change", async event => {
    try {
      await window.api.action("immersion", event.target.checked);
    } catch {
      $("setImmersion").checked = state.immersion;
      flash("切换沉浸模式失败，请重试", true);
    }
  });
  $("setHoverFade").addEventListener("change", event => {
    const enabled = event.target.checked;
    state.boot.settings.hoverFadeEnabled = enabled;
    window.api.save({
      hoverFadeEnabled: enabled
    });
  });
  for (const [id, key] of [["setCloseToTray", "closeToTray"], ["setDanmaku", "enableDanmakuProjection"], ["setSubtitle", "enableSubtitleSprite"]]) {
    $(id).addEventListener("change", async event => {
      try {
        await window.api.save({
          [key]: event.target.checked
        });
      } catch {
        floodSettings(state.boot.settings);
        flash("设置未保存，请重试", true);
      }
    });
  }
  for (const [input, label, key] of [["setDanmakuOpacity", "danmakuOpacityVal", "danmakuOpacity"], ["setDanmakuScale", "danmakuScaleVal", "danmakuScale"]]) {
    $(input).addEventListener("input", event => {
      $(label).textContent = `${event.target.value}%`;
    });
    $(input).addEventListener("change", event => {
      window.api.save({
        [key]: Number(event.target.value)
      });
    });
  }
  $("setHoldRate").addEventListener("change", event => {
    const holdRate = Number(event.target.value);
    if (!PRESS_RATES.includes(holdRate)) return;
    state.boot.settings.holdPlaybackRate = holdRate;
    window.api.save({
      holdPlaybackRate: holdRate
    });
  });
  $("setResumeOnLaunch").addEventListener("change", e => {
    state.boot.settings.resumeOnLaunch = e.target.checked;
    window.api.save({
      resumeOnLaunch: e.target.checked
    });
    updateVideoMeta();
  });
  $("setPin").addEventListener("change", e => window.api.action("pin", e.target.checked));
  $("setPass").addEventListener("change", e => {
    window.api.action("pass", e.target.checked);
    if (e.target.checked) flash("鼠标穿透已开启，按 Alt+L 关闭");
  });
  $("setOpacity").addEventListener("input", e => {
    const v = Number(e.target.value);
    $("opacityVal").textContent = v + "%";
    window.api.action("opacity", v / 100);
  });
  $("setVolume").addEventListener("input", e => {
    const v = Number(e.target.value);
    $("volumeVal").textContent = v + "%";
    state.boot.settings.volume = v;
    window.api.save({
      volume: v,
      muted: v === 0
    });
  });
  $("btnLogin").addEventListener("click", () => window.api.action("login"));
}

function linkShortcuts() {
  $("setGamepadEnabled").addEventListener("change", async event => {
    const input = event.currentTarget;
    try {
      await window.api.save({
        gamepadEnabled: input.checked
      });
    } catch {
      input.checked = state.boot.settings.gamepad?.enabled !== false;
      flash("手柄开关未保存，请重试", true);
    }
  });
  $("btnResetHk").addEventListener("click", async () => {
    const res = await window.api.resetHotkeys();
    state.boot.settings.hotkeys = res.hotkeys;
    state.boot.hookRunning = res.hookRunning;
    paintShortcuts();
    reportFailed(res.failed);
  });
  $("btnResetGp").addEventListener("click", async () => {
    state.boot.settings.gamepad = await window.api.resetGamepad();
    paintJoypad();
    flash("手柄方位已恢复出厂映射");
  });
}

function linkVideo() {
  for (const button of document.querySelectorAll("[data-open-pane]")) {
    button.addEventListener("click", () => {
      const tab = $(button.dataset.openPane);
      tab.click();
      tab.focus({
        preventScroll: true
      });
    });
  }
  $("launchForm").addEventListener("submit", event => {
    event.preventDefault();
    const text = $("url").value.trim();
    launch(text, segmentForLaunch(text, state.boot.settings, $("part").value));
  });
  $("btnResume").addEventListener("click", resumeLast);
  const cover = $("resumeCover");
  cover.addEventListener("load", () => {
    cover.hidden = false;
  });
  cover.addEventListener("error", () => {
    cover.hidden = true;
  });
  $("part").addEventListener("change", async () => {
    const p = Number($("part").value) || 1;
    if (!state.video) return;
    state.video.p = p;
    paintSegments();
    updateVideoMeta();
    await window.api.save({
      lastPart: p
    });
    await window.api.load({
      text: state.video.text,
      p
    });
    await window.api.action("float-load", {
      text: state.video.text,
      p
    });
    updateVideoMeta();
  });
  $("btnStop").addEventListener("click", () => window.api.action("stop-float"));
}

async function mirrorPlaceButton() {
  try {
    paintPlaceButton(await window.api.overlayPlaceState());
  } catch (_) {}
}

function paintHookState() {
  const el = $("hkState");
  if (!el) return;
  paintRaiseState();
  const shortcuts3 = state.boot.settings.hotkeys || ({});
  const hookActions = new Set((state.boot.hotkeys || []).filter(meta => meta.hold || meta.key === "cycleSpeed").map(meta => meta.key));
  const hookKeys = Object.entries(shortcuts3).filter(([action, binding]) => binding && (hookActions.has(action) || !String(binding).includes("+")));
  const running = !!state.boot.hookRunning;
  if (!hookKeys.length) {
    el.className = "hotkey-status";
    el.textContent = "当前没有单键、侧键、循环倍速或长按绑定，全部走系统独占组合键";
    return;
  }
  el.className = "hotkey-status " + (running ? "ok" : "bad");
  el.textContent = running ? `单键、侧键与倍速监听已启动（${hookKeys.length} 个键位）${state.boot.elevated ? "，在游戏里也能触发" : "，但游戏内需管理员身份（见上）"}` : "单键、侧键与倍速监听未启动，这些键位目前不会响应（可能被杀毒软件拦截）";
}

function paintJoypad() {
  const list = $("gpList");
  const map = (state.boot.settings.gamepad || ({})).map || ({});
  const labelByKey = new Map(state.boot.hotkeys.map(meta => [meta.key, meta.label]));
  const options = [{
    value: "",
    text: "未绑定"
  }, ...(state.boot.gamepadActions || []).map(key => ({
    value: key,
    text: labelByKey.get(key) || key
  }))];
  list.textContent = "";
  for (const dir of state.boot.gamepadDirs || []) {
    const row = document.createElement("div");
    row.className = "hotkey-row";
    const label = document.createElement("span");
    label.className = "pad-key";
    label.textContent = dir.key;
    const select = document.createElement("select");
    select.className = "dropdown";
    select.title = `${dir.label}方向绑定的动作`;
    select.setAttribute("aria-label", select.title);
    for (const option of options) {
      const item = document.createElement("option");
      item.value = option.value;
      item.textContent = option.text;
      select.appendChild(item);
    }
    select.value = map[dir.key] || "";
    select.addEventListener("change", async () => {
      state.boot.settings.gamepad = await window.api.updateGamepad({
        [dir.key]: select.value
      });
      paintJoypad();
    });
    row.append(label, select);
    list.appendChild(row);
  }
}

function paintJoypadDevices(settings) {
  const enabled = settings.gamepad?.enabled !== false;
  const models = state.boot.gamepadModels || [];
  const names = Array.from(new Set(models.map(model => JOYPAD_NAMES.get(model)).filter(Boolean)));
  const text = !enabled ? "后台手柄检测已关闭" : names.length ? `已识别 ${names.join("、")}` : "等待手柄输入。连接后动一下摇杆即可检查识别状态。";
  const status = $("gamepadStatus");
  if (status.textContent !== text) status.textContent = text;
}

function paintLastSegment(s) {
  if (state.video) return;
  const sel = $("part");
  const p = Math.max(1, Number(s.lastPart) || 1);
  const total = Number(s.lastPageCount) || 0;
  sel.textContent = "";
  const opt = document.createElement("option");
  opt.value = String(p);
  opt.textContent = `▶ P${p}${total ? "/" + total : ""}`;
  opt.title = opt.textContent;
  sel.appendChild(opt);
  sel.value = String(p);
  sel.disabled = true;
  sel.title = "载入视频后可选分 P";
}

function paintLastWatched(settings) {
  const bar = $("resumeBar");
  const info = lastWatchedLabel(settings);
  bar.hidden = !info || !settings.lastText;
  if (bar.hidden) return;
  $("resumeInfo").textContent = info.name;
  $("resumeInfo").title = [info.name, info.part, info.when].filter(Boolean).join(" · ");
  $("resumePart").textContent = info.part;
  $("resumeWhen").textContent = info.when;
  const cover = $("resumeCover");
  const src = coverSource(settings.lastCover);
  if ((cover.getAttribute("src") || "") !== src) {
    cover.hidden = true;
    if (src) cover.src = src; else cover.removeAttribute("src");
  }
}

function paintLaunchLabel() {
  const label = $("launchLabel");
  if ($("btnLaunch").disabled) label.textContent = "载入中…"; else label.textContent = state.floatRunning ? "播放此链接" : "打开浮窗";
}

function paintLayouts(heading2) {
  const select = $("bearingLayout");
  const current = currentLayout();
  const options = heading2.layouts.map(layout => {
    const option = document.createElement("option");
    option.value = layout.id;
    option.textContent = layout.name;
    return option;
  });
  select.replaceChildren(...options);
  select.value = current?.id || "";
  const defaultButton = $("btnLayoutDefault");
  defaultButton.disabled = !current || current.id === heading2.defaultLayoutId;
  defaultButton.textContent = current?.id === heading2.defaultLayoutId ? "启动默认布局" : "设为启动默认";
  const canEdit = current && !current.builtIn;
  for (const id of ["btnPickRoi", "btnRenameLayout", "btnDeleteLayout"]) $(id).disabled = !canEdit;
  $("layoutStatus").textContent = current?.centered ? "当前布局已对准圆心，可用于同布局的视频。" : "启用方位箭头后，播放含小地图的片段即可自动定心。";
}

function paintPlaceButton(placing) {
  state.placing = !!placing;
  $("btnPlace").textContent = placing ? "锁定位置" : "摆放方位标记";
  $("btnPlace").classList.toggle("active", !!placing);
}

function paintPlaybackHints() {
  const shortcuts = state.boot.settings.hotkeys || ({});
  const cinemaKey = beautify(shortcuts.toggleImmersion ?? "Alt+I");
  const holdKey = beautify(shortcuts.holdSpeed ?? "F8");
  const cycleKey = beautify(shortcuts.cycleSpeed ?? "Alt+S");
  $("homePlayKey").textContent = beautify(shortcuts.togglePlay ?? "Alt+Space");
  $("homeHideKey").textContent = beautify(shortcuts.toggleVisible ?? "Alt+H");
  $("immersionHint").textContent = `${cinemaKey} 切换。只显示视频，鼠标穿透，退出后恢复窗口。`;
  $("holdRateHint").textContent = `按住 ${holdKey} 使用这个倍速，松开恢复。`;
  $("cycleSpeedHint").textContent = `${cycleKey} 在 1、1.25、1.5 和 2 倍之间切换。常规倍速会自动保存。`;
}
const PAD_DIAL_SIZE = 232;

function paintRaiseState() {
  const el = $("elevBanner");
  if (!el) return;
  if (state.boot.elevated) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const text = $("elevBannerText");
  if (text) {
    text.textContent = "当前未以管理员身份运行，在游戏内使用全局快捷键可能不生效。";
  }
  const btn = $("btnElevate");
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.addEventListener("click", async () => {
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = "正在请求权限…";
      const r = await window.api.relaunchElevated();
      if (!r || !r.ok) {
        btn.disabled = false;
        btn.textContent = r && r.reason === "uac-cancelled" ? "已取消，重试" : label;
      }
    });
  }
}

function paintSegments() {
  const sel = $("part");
  const pages = state.video && state.video.pages || [];
  sel.textContent = "";
  if (!pages.length) {
    const opt = document.createElement("option");
    opt.textContent = "仅 1 个分 P";
    opt.value = "1";
    opt.title = "仅 1 个分 P";
    sel.appendChild(opt);
    sel.value = "1";
    sel.disabled = true;
    sel.title = "仅 1 个分 P";
    return;
  }
  sel.disabled = false;
  const total = pages.length;
  let curLabel = "";
  for (const pg of pages) {
    const opt = document.createElement("option");
    opt.value = String(pg.page);
    const label = `P${pg.page}/${total} ${pg.part || ""}`.trim();
    const cur = !!(state.video && pg.page === state.video.p);
    opt.textContent = cur ? `▶ ${label}` : label;
    opt.title = label;
    sel.appendChild(opt);
    if (cur) curLabel = label;
  }
  sel.value = String(state.video ? state.video.p : 1);
  sel.title = curLabel ? `当前 ${curLabel}` : "分 P";
}

function paintShortcuts() {
  const list = $("hkList");
  const shortcuts2 = state.boot.settings.hotkeys || ({});
  list.textContent = "";
  for (const meta of state.boot.hotkeys) {
    const row = document.createElement("div");
    row.className = "hotkey-row";
    const label = document.createElement("span");
    label.textContent = meta.label;
    const kbd = document.createElement("button");
    kbd.className = "keycap";
    kbd.setAttribute("aria-label", `${meta.label}，${beautify(shortcuts2[meta.key])}，点击改键`);
    composeKeys(kbd, shortcuts2[meta.key]);
    kbd.addEventListener("click", () => grabShortcut(kbd, meta.key));
    row.append(label, kbd);
    list.appendChild(row);
  }
  paintHookState();
  paintPlaybackHints();
}

async function prime() {
  let initialJoypadModels;
  window.api.onGamepadDevices(models => {
    if (!state.boot) initialJoypadModels = models; else {
      state.boot.gamepadModels = models;
      paintJoypadDevices(state.boot.settings);
    }
  });
  state.boot = await window.api.boot();
  if (initialJoypadModels) state.boot.gamepadModels = initialJoypadModels;
  const s = state.boot.settings;
  $("ver").textContent = "v" + (state.boot.version || "");
  document.addEventListener("input", e => {
    if (e.target && e.target.type === "range") composeRange(e.target);
  });
  setBubbleState(state.boot.floatState);
  floodSettings(s);
  paintShortcuts();
  paintJoypad();
  const shortcutsTab = $("tab-hotkeys");
  if (shortcutsTab.checked) composeJoypadDial(); else shortcutsTab.addEventListener("change", composeJoypadDial, {
    once: true
  });
  attachNav(state.boot.nav);
  paintLastSegment(s);
  paintLastWatched(s);
  updateVideoMeta();
  linkVideo();
  linkSettings();
  linkHeading();
  linkShortcuts();
  mirrorPlaceButton();
  const isField = el => !!el && (/^(INPUT|TEXTAREA)$/).test(el.tagName) && !["checkbox", "radio", "range"].includes(el.type);
  document.addEventListener("focusin", e => window.api.typing(isField(e.target)));
  document.addEventListener("focusout", () => window.api.typing(false));
  window.api.onFloatState(setBubbleState);
  window.api.onNotice(text => flash(text));
  window.api.onLogin(nav => attachNav(nav));
  window.api.onAutoCenterResult(result => {
    if (!result) return;
    if (result.ok) flash("圆心已对准，布局已更新"); else flash(AUTO_CENTER_FAIL[result.reason] || "没能对准圆心，请稍后再试", true);
  });
  window.api.onSettingsChanged(next => {
    state.boot.settings = next;
    floodSettings(next);
    paintLastWatched(next);
    if (state.video && next.lastVideoId && state.video.id && String(next.lastVideoId).toLowerCase() !== String(state.video.id).toLowerCase()) {
      state.video = null;
    }
    if (!state.video) paintLastSegment(next); else if (next.lastPart && next.lastPart !== state.video.p) {
      state.video.p = next.lastPart;
      paintSegments();
    }
    updateVideoMeta();
  });
}
let activeCapture = null;

function reportFailed(failed, focusKey) {
  if (!failed || !failed.length) return;
  const hit = focusKey ? failed.find(f => f.key === focusKey) : failed[0];
  if (!hit) return;
  if (hit.unsupported) {
    flash(`${beautify(hit.accelerator)} 这个键钩子认不出来，换成字母、数字、F 键或方向键试试`, true);
    return;
  }
  if (hit.hook) {
    flash("被动监听依赖系统钩子，当前钩子启动失败；循环倍速和长按加速即使使用组合键也需要钩子，其他动作可先改用 Alt/Ctrl 组合", true);
    return;
  }
  flash(`${beautify(hit.accelerator)} 被系统或其他程序占用，请换一个`, true);
}

function resumeLast() {
  const {lastText, lastPart: lastSegment} = state.boot.settings;
  if (!lastText) {
    flash("还没有观看记录", true);
    return;
  }
  return launch(lastText, Math.max(1, Number(lastSegment) || 1));
}

function segmentForLaunch(text, settings, selValue) {
  const link = String(text || "").trim();
  if (!link || link !== String(settings?.lastText || "").trim()) return undefined;
  const selected = Number(selValue);
  if (Number.isFinite(selected) && selected > 0) return Math.floor(selected);
  return Math.max(1, Math.floor(Number(settings?.lastPart) || 1));
}

function setBubbleState(next) {
  const current = typeof next === "boolean" ? {
    running: next
  } : next || ({});
  if (state.floatRunning && !current.running) paintPlaceButton(false);
  state.floatRunning = !!current.running;
  state.immersion = state.floatRunning && !!current.immersion;
  state.hoverFaded = state.immersion && !!current.hoverFaded;
  const badge = $("floatState");
  badge.textContent = !state.floatRunning ? "浮窗未启动" : state.immersion ? state.hoverFaded ? "沉浸中 · 已变淡" : "沉浸模式" : "浮窗运行中";
  badge.className = "chip " + (state.floatRunning ? "on" : "off");
  $("playingControls").hidden = !state.floatRunning;
  $("btnStop").disabled = !state.floatRunning;
  paintLaunchLabel();
  $("setImmersion").checked = state.immersion;
}

function showLayoutNameForm(mode) {
  const form = $("layoutNameForm");
  const layout = currentLayout();
  form.dataset.mode = mode;
  form.dataset.id = layout?.id || "";
  $("layoutName").value = mode === "rename" ? layout.name : "";
  $("btnSaveLayoutName").textContent = mode === "rename" ? "保存名称" : "去框选";
  form.hidden = false;
  $("layoutName").focus();
  $("layoutName").select();
}

async function startLayoutCalibration(command) {
  try {
    const result = await window.api.action("calib", command);
    if (result === true) return true;
    if (result === "click-through") {
      flash("请先在「浮窗」关闭鼠标穿透，再框选", true);
      return false;
    }
  } catch {
    flash("未能打开框选，请重试", true);
    return false;
  }
  flash("请先启动跟跑并找到视频里的小地图", true);
  return false;
}

function toBinding(e) {
  const mods = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");
  const k = keyName(e);
  if (!k) return "";
  return [...mods, k].join("+");
}

function updateVideoMeta() {
  const video = state.video;
  const fallback = lastWatchedLabel(state.boot.settings);
  const label = video ? video.title || video.id : fallback?.name || "等待载入视频";
  const field = $("videoMeta");
  field.hidden = !$("resumeBar").hidden && label === fallback?.name;
  field.textContent = label;
  field.title = label;
}
