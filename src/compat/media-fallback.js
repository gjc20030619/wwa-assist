"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const BEACON_FILE = "sandbox-fallback.json";
const LOG_FILE = "startup.log";
const LOG_MAX_BYTES = 128 * 1024;
const NO_ISOLATE_SWITCH = "no-sandbox";
const NO_ISOLATE_ARG = "--" + NO_ISOLATE_SWITCH;
const SBOX_ERROR_CREATE_PROCESS = 18;
const ISOLATE_ABORT_CODES = new Set([2147483651 | 0, 3221226505 | 0]);
const GPU_ABORT_LIMIT = 2;

function buildId(app) {
  return {
    appVersion: String(app.getVersion()),
    electron: String(process.versions.electron || "")
  };
}

function buildLogger(file) {
  const BOM = "﻿";
  return (tag, message) => {
    try {
      fs.mkdirSync(path.dirname(file), {
        recursive: true
      });
      let head = BOM;
      try {
        head = "";
        if (fs.statSync(file).size > LOG_MAX_BYTES) {
          const text = fs.readFileSync(file, "utf8");
          fs.writeFileSync(file, BOM + text.slice(text.indexOf("\n", Math.floor(text.length / 2)) + 1), "utf8");
        }
      } catch {
        head = BOM;
      }
      fs.appendFileSync(file, `${head}${new Date().toISOString()} [${tag}] ${message}\n`, "utf8");
    } catch {}
  };
}

function classify(details) {
  if (!details || details.type !== "GPU") return null;
  if (details.reason === "launch-failed") return "gpu-launch-failed";
  if ((details.reason === "crashed" || details.reason === "abnormal-exit") && ISOLATE_ABORT_CODES.has(details.exitCode | 0)) {
    return "gpu-sandbox-abort";
  }
  return null;
}

function failureDialog({details, logFile, exe}) {
  const code = Number(details.exitCode);
  const system = Number.isFinite(details.systemErrorCode) ? `，系统错误 ${details.systemErrorCode}` : "";
  return {
    type: "error",
    title: "鸣潮跟跑助手无法启动",
    message: "图形进程无法启动，程序即将退出。",
    detail: ["已经自动改用关闭 Chromium 沙箱的兼容模式，仍然无法创建图形进程" + `（错误码 ${code}${code === SBOX_ERROR_CREATE_PROCESS ? "：Windows 拒绝创建子进程" : ""}${system}）。`, "常见原因：安全软件拦截、AppLocker 或软件限制策略、程序放在网络共享或受限目录里。" + "可以把程序目录加入安全软件的信任区，或换到本地磁盘的普通文件夹后再试。", `程序位置：${exe}`, `诊断日志：${logFile}（反馈问题时请附上）`].join("\n\n"),
    buttons: ["退出"],
    defaultId: 0,
    noLink: true
  };
}

function readBeacon(file) {
  try {
    const beacon = JSON.parse(fs.readFileSync(file, "utf8"));
    return beacon && typeof beacon === "object" ? beacon : null;
  } catch {
    return null;
  }
}

function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch {}
}

function setup({app, dialog, dataDir, platform: platform = process.platform, argv: argv = process.argv, beforeExit}) {
  const logFile = path.join(dataDir, LOG_FILE);
  const log = buildLogger(logFile);
  if (platform !== "win32") {
    return {
      mode: "off",
      logFile,
      log,
      startupComplete() {}
    };
  }
  const beaconFile = path.join(dataDir, BEACON_FILE);
  const build = buildId(app);
  const manual = argv.includes(NO_ISOLATE_ARG) || app.commandLine.hasSwitch(NO_ISOLATE_SWITCH);
  const beacon2 = readBeacon(beaconFile);
  let mode = "normal";
  if (beacon2 && beacon2.appVersion === build.appVersion && beacon2.electron === build.electron) {
    mode = "fallback";
    if (!manual) app.commandLine.appendSwitch(NO_ISOLATE_SWITCH);
  } else if (fs.existsSync(beaconFile)) {
    removeFile(beaconFile);
  }
  if (manual && mode === "normal") mode = "manual";
  log("start", JSON.stringify({
    app: build.appVersion,
    electron: build.electron,
    chrome: process.versions.chrome || "",
    os: `${os.release()} ${os.arch()}`,
    packaged: !!app.isPackaged,
    sandbox: mode
  }));
  let started = false;
  let handled = false;
  let aborts = 0;
  function engage(kind, details) {
    if (handled) return;
    handled = true;
    try {
      beforeExit?.();
    } catch (err) {
      log("cleanup", String(err?.message || err));
    }
    if (mode === "normal") {
      try {
        fs.mkdirSync(dataDir, {
          recursive: true
        });
        fs.writeFileSync(beaconFile, JSON.stringify({
          ...build,
          reason: kind,
          exitCode: details.exitCode,
          systemErrorCode: details.systemErrorCode,
          os: os.release(),
          at: new Date().toISOString()
        }, null, 2), "utf8");
      } catch (err) {
        log("fallback", `标记写入失败：${err.code || err.message}`);
      }
      log("fallback", `${kind}，以兼容模式（${NO_ISOLATE_ARG}）重新启动`);
      app.relaunch({
        args: [...argv.slice(1).filter(a => a !== NO_ISOLATE_ARG), NO_ISOLATE_ARG]
      });
      app.exit(0);
      return;
    }
    log("fatal", `${kind}，兼容模式下仍然失败`);
    try {
      dialog.showMessageBoxSync(failureDialog({
        details,
        logFile,
        exe: app.getPath("exe")
      }));
    } catch (err) {
      log("fatal", `对话框显示失败：${err.message}`);
    }
    app.exit(1);
  }
  app.on("child-process-gone", (_event, details) => {
    if (!details || details.reason === "clean-exit") return;
    log("child-gone", JSON.stringify(details));
    const kind = classify(details);
    if (kind === "gpu-launch-failed") {
      engage(kind, details);
    } else if (kind === "gpu-sandbox-abort" && !started && mode === "normal") {
      aborts += 1;
      if (aborts >= GPU_ABORT_LIMIT) engage(kind, details);
    }
  });
  app.on("render-process-gone", (_event, _contents, details) => {
    if (!details || details.reason === "clean-exit") return;
    log("render-gone", JSON.stringify(details));
  });
  return {
    mode,
    logFile,
    log,
    startupComplete() {
      if (started) return;
      started = true;
      log("ready", "启动器窗口已显示");
    }
  };
}
module.exports = {
  install: setup,
  classify,
  MARKER_FILE: BEACON_FILE,
  LOG_FILE,
  LOG_MAX_BYTES,
  NO_SANDBOX_ARG: NO_ISOLATE_ARG,
  GPU_ABORT_LIMIT
};
