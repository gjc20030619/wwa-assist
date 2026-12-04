"use strict";
const {randomUUID} = require("node:crypto");
const BUILTIN_LAYOUT_ID = "builtin";
const BUILTIN_LAYOUT = Object.freeze({
  id: BUILTIN_LAYOUT_ID,
  name: "默认（左上小地图）",
  roi: Object.freeze({
    cx: 129 / 1920,
    cy: 121.5 / 1080,
    r: 94 / 1920
  }),
  builtIn: true,
  centered: true,
  revision: 0
});
const COMPACT_LAYOUT = Object.freeze({
  id: "compact",
  name: "小地图（缩小档）",
  roi: Object.freeze({
    cx: 106 / 1920,
    cy: 100 / 1080,
    r: 76 / 1920
  }),
  builtIn: true,
  centered: true,
  revision: 0
});
const DEFAULT_HEADING_LAYOUTS = Object.freeze({
  layouts: Object.freeze([BUILTIN_LAYOUT, COMPACT_LAYOUT]),
  defaultLayoutId: BUILTIN_LAYOUT_ID,
  activeLayoutId: BUILTIN_LAYOUT_ID
});
const OLD_ORIGIN_ROIS = [{
  cx: 0.0875,
  cy: 0.122,
  r: 0.046
}, {
  cx: 0.148,
  cy: 0.222,
  r: 0.163
}];

function activeHeadingLayout(heading) {
  return heading.layouts.find(layout => layout.id === heading.activeLayoutId) || heading.layouts[0] || BUILTIN_LAYOUT;
}

function attachHeadingLayout(heading2, command = {}) {
  if (!command || typeof command !== "object") return {
    ok: false,
    reason: "invalid"
  };
  const index = heading2.layouts.findIndex(layout => layout.id === command.id);
  const entry = heading2.layouts[index];
  const uniqueName = (name, self) => !heading2.layouts.some(layout => layout.id !== self && layout.name.toLowerCase() === name.toLowerCase());
  switch (command.op) {
    case "select":
      if (!entry) break;
      heading2.activeLayoutId = entry.id;
      return {
        ok: true
      };
    case "default":
      if (!entry) break;
      heading2.defaultLayoutId = entry.id;
      return {
        ok: true
      };
    case "remove":
      if (!entry || entry.builtIn) break;
      heading2.layouts.splice(index, 1);
      if (heading2.defaultLayoutId === entry.id) heading2.defaultLayoutId = BUILTIN_LAYOUT_ID;
      if (heading2.activeLayoutId === entry.id) heading2.activeLayoutId = heading2.defaultLayoutId;
      return {
        ok: true
      };
    case "rename":
      {
        if (!entry || entry.builtIn) break;
        const name = layoutName(command.name);
        if (!name) return {
          ok: false,
          reason: "name"
        };
        if (!uniqueName(name, entry.id)) return {
          ok: false,
          reason: "duplicate"
        };
        heading2.layouts[index] = {
          ...entry,
          name
        };
        return {
          ok: true
        };
      }
    case "create":
      {
        const name = layoutName(command.name);
        const focus3 = layoutFocus(command.roi);
        if (!name) return {
          ok: false,
          reason: "name"
        };
        if (!uniqueName(name)) return {
          ok: false,
          reason: "duplicate"
        };
        if (!focus3) return {
          ok: false,
          reason: "roi"
        };
        const id = randomUUID();
        heading2.layouts.push({
          id,
          name,
          roi: focus3,
          centered: false,
          revision: 0
        });
        heading2.activeLayoutId = id;
        return {
          ok: true,
          id
        };
      }
    case "calibrate":
      {
        if (!entry || entry.builtIn || heading2.activeLayoutId !== entry.id) break;
        const focus4 = layoutFocus(command.roi);
        if (!focus4) return {
          ok: false,
          reason: "roi"
        };
        heading2.layouts[index] = {
          ...entry,
          roi: focus4,
          centered: false,
          revision: entry.revision + 1
        };
        return {
          ok: true
        };
      }
    case "center":
      {
        if (!entry || entry.revision !== command.revision || heading2.activeLayoutId !== entry.id) break;
        const dcx = command.applied ? command.dcx : 0;
        const dcy = command.applied ? command.dcy : 0;
        if (!Number.isFinite(dcx) || !Number.isFinite(dcy) || Math.abs(dcx) > entry.roi.r / 2 || Math.abs(dcy) > entry.roi.r) break;
        const focus5 = layoutFocus({
          ...entry.roi,
          cx: entry.roi.cx + dcx,
          cy: entry.roi.cy + dcy
        });
        if (!focus5) break;
        heading2.layouts[index] = {
          ...entry,
          roi: focus5,
          centered: true,
          revision: entry.revision + 1
        };
        return {
          ok: true
        };
      }
    default:
      break;
  }
  return {
    ok: false,
    reason: "invalid"
  };
}

function layoutFocus(raw) {
  if (!raw || !Number.isFinite(raw.cx) || !Number.isFinite(raw.cy) || !Number.isFinite(raw.r)) return null;
  if (raw.cx <= 0 || raw.cx >= 1 || raw.cy <= 0 || raw.cy >= 1 || raw.r < 0.01 || raw.r > 0.5) return null;
  return {
    cx: raw.cx,
    cy: raw.cy,
    r: raw.r
  };
}

function layoutName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 40) : "";
}

function loadHeadingLayouts(raw, lastVideoId) {
  const presets = DEFAULT_HEADING_LAYOUTS.layouts;
  const layouts = presets.map(preset => ({
    ...preset
  }));
  if (Array.isArray(raw.layouts)) {
    const ids = new Set(presets.map(preset => preset.id));
    let startupId = raw.defaultLayoutId;
    for (const entry of raw.layouts) {
      const focus = layoutFocus(entry?.roi);
      if (!focus || typeof entry.id !== "string" || !(/^[a-z\d-]{1,64}$/i).test(entry.id)) continue;
      const revision = Number.isSafeInteger(entry.revision) && entry.revision >= 0 ? entry.revision : 0;
      const presetIndex = presets.findIndex(preset => preset.id === entry.id);
      if (presetIndex !== -1) {
        const preset = presets[presetIndex];
        if (focus.r === preset.roi.r) {
          layouts[presetIndex] = {
            ...preset,
            roi: focus,
            centered: entry.centered === true,
            revision
          };
        }
        continue;
      }
      const name = layoutName(entry.name);
      if (!name || ids.has(entry.id)) continue;
      if (name === COMPACT_LAYOUT.name && ["cx", "cy", "r"].every(key => focus[key] === COMPACT_LAYOUT.roi[key])) {
        if (startupId === entry.id) startupId = COMPACT_LAYOUT.id;
        continue;
      }
      ids.add(entry.id);
      layouts.push({
        id: entry.id,
        name,
        roi: focus,
        centered: entry.centered === true,
        revision
      });
    }
    const defaultLayoutId = ids.has(startupId) ? startupId : BUILTIN_LAYOUT_ID;
    return {
      layouts,
      defaultLayoutId,
      activeLayoutId: defaultLayoutId
    };
  }
  const used = new Map();
  const importList = (list, label) => {
    let first = "";
    (Array.isArray(list) ? list : []).forEach((entry, index) => {
      const focus2 = layoutFocus(entry);
      if (!focus2 || OLD_ORIGIN_ROIS.some(origin => ["cx", "cy", "r"].every(key => Math.abs(origin[key] - focus2[key]) < 0.0001))) return;
      const key = JSON.stringify(focus2);
      if (!used.has(key)) {
        const id = `legacy-${layouts.length}`;
        const name = layoutName(`${label} · 原标定 ${index + 1}`);
        layouts.push({
          id,
          name,
          roi: focus2,
          centered: false,
          revision: 0
        });
        used.set(key, id);
      }
      first ||= used.get(key);
    });
    return first;
  };
  const byVideo = raw.roiBy && typeof raw.roiBy === "object" ? Object.entries(raw.roiBy) : [];
  const last = typeof lastVideoId === "string" && lastVideoId ? byVideo.find(([id]) => id.toLowerCase() === lastVideoId.toLowerCase()) : null;
  const lastLayout = last ? importList(last[1], last[0]) : "";
  const globalLayout = importList(raw.rois, "旧版");
  for (const [id, list] of byVideo) importList(list, id);
  const defaultLayoutId = lastLayout || globalLayout || BUILTIN_LAYOUT_ID;
  return {
    layouts,
    defaultLayoutId,
    activeLayoutId: defaultLayoutId
  };
}
module.exports = {
  BUILTIN_LAYOUT_ID,
  DEFAULT_BEARING_LAYOUTS: DEFAULT_HEADING_LAYOUTS,
  loadBearingLayouts: loadHeadingLayouts,
  activeBearingLayout: activeHeadingLayout,
  applyBearingLayout: attachHeadingLayout
};
