"use strict";

function buildLauncherTray({Tray, Menu, nativeImage, iconPath, showLauncher, toggleFloat: flipBubble, quit, getFloatState: getBubbleState}) {
  let tray = null;
  let bubbleLabel = null;
  function kill() {
    const current = tray;
    tray = null;
    bubbleLabel = null;
    if (!current) return;
    try {
      if (!current.isDestroyed()) current.destroy();
    } catch (err) {
      console.warn("[tray] 销毁托盘失败：", err.message);
    }
  }
  function refresh() {
    if (!tray) return false;
    try {
      if (tray.isDestroyed()) return false;
      updateMenu();
      return true;
    } catch (err) {
      console.warn("[tray] 更新菜单失败：", err.message);
      return false;
    }
  }
  function secure() {
    try {
      if (tray && !tray.isDestroyed()) return true;
      const icon = nativeImage.createFromPath(iconPath);
      if (icon.isEmpty()) throw new Error("托盘图标为空");
      tray = new Tray(icon);
      bubbleLabel = null;
      tray.setToolTip("鸣潮跟跑助手 · 单击显示启动器");
      updateMenu();
      tray.on("click", showLauncher);
      return true;
    } catch (err) {
      console.warn("[tray] 创建托盘失败：", err.message);
      kill();
      return false;
    }
  }
  function updateMenu() {
    const {available, visible} = getBubbleState();
    const label = !available ? "浮窗未启动" : visible ? "隐藏浮窗" : "显示浮窗";
    if (bubbleLabel === label) return;
    const menu = Menu.buildFromTemplate([{
      label: "显示启动器",
      click: showLauncher
    }, {
      label,
      enabled: available,
      click: () => {
        if (getBubbleState().available) flipBubble();
      }
    }, {
      type: "separator"
    }, {
      label: "退出软件",
      click: quit
    }]);
    tray.setContextMenu(menu);
    bubbleLabel = label;
  }
  return {
    ensure: secure,
    refresh,
    destroy: kill
  };
}
module.exports = {
  createLauncherTray: buildLauncherTray
};
