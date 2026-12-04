"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const {MANIFEST_NAME, HELPER_NAME, KEY_NAME, MODES, artifactName: bundleName, parseVersion, compareVersions: matchVersions, fromKeyParts: fromKeySegments, verifyManifest: verifyIndex} = require("./manifest");
const {matchArtifact: matchBundle} = require("./feed");

function buildUpdateController({version, updater, client, tempDir, confirmInstall, prepareInstall, quit, onState, updated: updated = false}) {
  const mode = updater?.mode || null;
  const supported = mode && parseVersion(version);
  const trustedKey = updater?.key;
  let state = {
    phase: supported ? updated ? "updated" : "idle" : "unsupported",
    mode,
    version,
    targetVersion: null,
    size: null,
    received: 0,
    notes: "",
    canDownload: false,
    revision: 0,
    message: supported ? updated ? `已更新到 v${version}。` : "" : "当前运行方式不支持应用内更新。"
  };
  let offer = null;
  let pending = null;
  let downloadAbort = null;
  let downloadFinished = null;
  let disposed = false;
  let handedOff = false;
  const snapshot = () => ({
    ...state
  });
  async function cancel() {
    const completion = downloadFinished;
    downloadAbort?.abort();
    await completion;
    return snapshot();
  }
  async function check() {
    if (!supported || disposed || ["checking", "downloading", "ready", "installing"].includes(state.phase)) return snapshot();
    offer = null;
    set({
      phase: "checking",
      targetVersion: null,
      size: null,
      received: 0,
      notes: "",
      message: "",
      canDownload: false
    });
    try {
      const free = await client.latest();
      if (matchVersions(free.version, version) <= 0) {
        set({
          phase: "current",
          targetVersion: free.version,
          message: "当前已是最新正式版。"
        });
        return snapshot();
      }
      const details = {
        targetVersion: free.version,
        notes: free.notes
      };
      const bytes = trustedKey ? await client.manifest(free) : null;
      if (!bytes) {
        set({
          ...details,
          phase: "available",
          message: "此版本没有可验证的应用内更新包。"
        });
        return snapshot();
      }
      const index = verifyIndex(bytes, trustedKey, free.version);
      const bundle = index.artifacts[mode];
      const remote = matchBundle(free, bundle, client.repo);
      offer = {
        artifact: bundle,
        remote,
        version: free.version,
        bytes
      };
      set({
        ...details,
        phase: "available",
        size: bundle.size,
        canDownload: true
      });
    } catch (error) {
      set({
        phase: "error",
        message: errorText(error)
      });
    }
    return snapshot();
  }
  async function download() {
    if (disposed || !offer || !["available", "error"].includes(state.phase) || !state.canDownload) return snapshot();
    const {artifact: bundle2, remote, bytes} = offer;
    const controller = new AbortController();
    downloadAbort = controller;
    let finish;
    downloadFinished = new Promise(derive => {
      finish = derive;
    });
    set({
      phase: "downloading",
      received: 0,
      message: ""
    });
    let work = null;
    let lastProgress = 0;
    try {
      const dir = await fs.mkdtemp(path.join(tempDir, "wwa-download-"));
      work = {
        dir,
        manifestPath: path.join(dir, MANIFEST_NAME),
        artifactPath: path.join(dir, bundle2.name)
      };
      await fs.writeFile(work.manifestPath, bytes, {
        flag: "wx",
        mode: 384
      });
      await client.download(remote, bundle2, work.artifactPath, controller.signal, received => {
        const now = Date.now();
        if (now - lastProgress < 150 && received !== bundle2.size) return;
        lastProgress = now;
        set({
          received
        });
      });
      controller.signal.throwIfAborted();
      pending = work;
      work = null;
      set({
        phase: "ready",
        received: bundle2.size,
        message: ""
      });
    } catch (error) {
      await removeDownload(work);
      const canceled = controller.signal.aborted;
      set({
        phase: canceled ? "available" : "error",
        received: 0,
        message: canceled ? "下载已取消。" : errorText(error)
      });
    } finally {
      downloadAbort = null;
      downloadFinished = null;
      finish();
    }
    return snapshot();
  }
  function set(amend) {
    state = {
      ...state,
      ...amend,
      revision: state.revision + 1
    };
    if (!disposed) onState(snapshot());
  }
  async function setup() {
    if (disposed || state.phase !== "ready" || !offer || !pending) return snapshot();
    set({
      phase: "installing",
      message: "正在复查发布版本并准备更新。"
    });
    try {
      if (!await confirmInstall(offer.version)) {
        set({
          phase: "ready",
          message: ""
        });
        return snapshot();
      }
      const loose = await client.latest();
      const bytes = loose.version === offer.version ? await client.manifest(loose) : null;
      if (!bytes) throw new Error("发布版本已变更，请重新检查更新。");
      const liveBundle = verifyIndex(bytes, trustedKey, loose.version).artifacts[mode];
      matchBundle(loose, liveBundle, client.repo);
      if (liveBundle.sha256 !== offer.artifact.sha256 || liveBundle.size !== offer.artifact.size) {
        throw new Error("发布文件已变更，请重新下载更新。");
      }
      await prepareInstall({
        ...pending,
        targetVersion: offer.version,
        updater
      });
      handedOff = true;
      const work = pending;
      pending = null;
      await removeDownload(work);
      set({
        message: "准备完成，正在退出并启动更新器。"
      });
      quit();
    } catch (error) {
      const work = pending;
      pending = null;
      offer = null;
      await removeDownload(work);
      set({
        phase: "error",
        received: 0,
        canDownload: false,
        message: errorText(error)
      });
    }
    return snapshot();
  }
  function teardown() {
    disposed = true;
    downloadAbort?.abort();
    const work = pending;
    pending = null;
    return Promise.all([removeDownload(work), downloadFinished]);
  }
  return {
    snapshot,
    check,
    download,
    cancel,
    install: setup,
    dispose: teardown,
    isPreparing: () => state.phase === "installing" && !handedOff
  };
}

async function deriveUpdater({packaged, platform, arch, mode, selfExtracting, programDir, resourcesPath}) {
  if (!packaged || platform !== "win32" || arch !== "x64" || selfExtracting || !MODES.includes(mode)) return null;
  const installed = await plainFile(path.join(programDir, "installed.flag"));
  const portable = await plainFile(path.join(programDir, "portable.flag"));
  if (mode === "installed" && (!installed || portable) || mode === "portable" && (!portable || installed)) return null;
  const assist = path.join(resourcesPath, HELPER_NAME);
  if (!await plainFile(assist)) return {
    mode,
    helper: null,
    key: null
  };
  let key = null;
  try {
    const keyPath = path.join(resourcesPath, KEY_NAME);
    if (await plainFile(keyPath)) key = fromKeySegments(JSON.parse(await fs.readFile(keyPath, "utf8")));
  } catch {}
  return {
    mode,
    helper: assist,
    key
  };
}

function errorText(error) {
  if (error.name === "TimeoutError" || error.name === "AbortError") return "访问 GitHub 超时，请稍后重试。";
  const message = typeof error.message === "string" ? error.message : "";
  return (/^[\u3400-\u9fff]/u).test(message) ? message.slice(0, 200) : "更新失败，请检查网络或前往官方发布页。";
}

function plainFile(file) {
  return fs.lstat(file).then(stat => stat.isFile(), () => false);
}

async function removeDownload(work) {
  if (!work) return;
  try {
    if (!(await fs.lstat(work.dir)).isDirectory()) return;
    await Promise.all([work.manifestPath, work.artifactPath].map(file => fs.unlink(file).catch(() => {})));
    await fs.rmdir(work.dir);
  } catch {}
}

function setupExitHook(app, controller) {
  let shutdown = "idle";
  app.on("before-quit", event => {
    if (controller.isPreparing()) {
      event.preventDefault();
      return;
    }
    if (shutdown === "done") return;
    event.preventDefault();
    if (shutdown === "waiting") return;
    shutdown = "waiting";
    let timer;
    Promise.race([controller.dispose(), new Promise(infer => {
      timer = setTimeout(infer, 1500);
    })]).finally(() => {
      clearTimeout(timer);
      shutdown = "done";
      app.quit();
    });
  });
}
module.exports = {
  createUpdateController: buildUpdateController,
  installExitHook: setupExitHook,
  resolveUpdater: deriveUpdater
};
