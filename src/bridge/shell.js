"use strict";
const {contextBridge, ipcRenderer} = require("electron");
contextBridge.exposeInMainWorld("api", {
  boot: () => ipcRenderer.invoke("app:boot"),
  save: amend => ipcRenderer.invoke("settings:save", amend),
  action: (name, envelope) => ipcRenderer.invoke("win:action", name, envelope),
  load: envelope2 => ipcRenderer.invoke("bili:load", envelope2),
  nav: () => ipcRenderer.invoke("bili:nav"),
  updateStatus: () => ipcRenderer.invoke("update:status"),
  updateCheck: () => ipcRenderer.invoke("update:check"),
  updateDownload: () => ipcRenderer.invoke("update:download"),
  updateCancel: () => ipcRenderer.invoke("update:cancel"),
  updateInstall: () => ipcRenderer.invoke("update:install"),
  updateOpenReleases: () => ipcRenderer.invoke("update:open-releases"),
  onUpdateState: callback => {
    const listener = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on("update:state", listener);
    return () => {
      ipcRenderer.removeListener("update:state", listener);
    };
  },
  relaunchElevated: () => ipcRenderer.invoke("app:relaunch-elevated"),
  updateHotkeys: shortcuts => ipcRenderer.invoke("hotkeys:update", shortcuts),
  resetHotkeys: () => ipcRenderer.invoke("hotkeys:reset"),
  updateGamepad: map => ipcRenderer.invoke("gamepad:update", map),
  resetGamepad: () => ipcRenderer.invoke("gamepad:reset"),
  onGamepadDevices: cb => ipcRenderer.on("gamepad:devices", (_e, models) => cb(models)),
  bearing: envelope3 => ipcRenderer.send("overlay:bearing", envelope3),
  overlayEnable: (on, indicator) => ipcRenderer.invoke("overlay:enable", on, indicator),
  overlayPlace: on => ipcRenderer.invoke("overlay:place", on),
  overlayPlaceState: () => ipcRenderer.invoke("overlay:place-state"),
  overlayRadius: r => ipcRenderer.invoke("overlay:radius", r),
  updateBearingLayout: command => ipcRenderer.invoke("bearing:layout", command),
  autoCenterResult: r => ipcRenderer.invoke("bearing:auto-center-result", r),
  onAutoCenterResult: cb => ipcRenderer.on("auto-center-result", (_e, r) => cb(r)),
  saveDump: p => ipcRenderer.invoke("overlay:dump-save", p),
  revealDump: () => ipcRenderer.invoke("overlay:reveal-dump"),
  typing: on => ipcRenderer.send("ui:typing", !!on),
  capturing: on => ipcRenderer.send("ui:capture", !!on),
  onHotkey: cb => ipcRenderer.on("hotkey", (_e, action) => cb(action)),
  onNotice: cb => ipcRenderer.on("app:notice", (_e, text) => cb(text)),
  onPlaybackState: cb => ipcRenderer.on("playback:state", (_e, state) => cb(state)),
  onWinState: cb => ipcRenderer.on("win:state", (_e, state) => cb(state)),
  onLogin: cb => ipcRenderer.on("login:state", (_e, nav) => cb(nav)),
  onFloatState: cb => ipcRenderer.on("float:state", (_e, s) => cb(s)),
  onFloatCmd: cb => ipcRenderer.on("float:cmd", (_e, c) => cb(c)),
  onSettingsChanged: cb => ipcRenderer.on("settings:changed", (_e, s) => cb(s))
});
