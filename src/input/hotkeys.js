"use strict";
const RMB_SEGMENT = /(?:^|\+)\s*RMB\s*(?:\+|$)/i;
const RMB_SIDE_KEY = /^RMB\s*\+\s*Mouse([45])$/i;
const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Super"];
const MODIFIER_ALIASES = new Map([["ctrl", "Ctrl"], ["control", "Ctrl"], ["cmdorctrl", "Ctrl"], ["commandorcontrol", "Ctrl"], ["alt", "Alt"], ["option", "Alt"], ["shift", "Shift"], ["meta", "Super"], ["super", "Super"], ["win", "Super"], ["windows", "Super"], ["command", "Super"], ["cmd", "Super"]]);
const KEY_ALIASES = new Map([["arrowleft", "Left"], ["left", "Left"], ["arrowright", "Right"], ["right", "Right"], ["arrowup", "Up"], ["up", "Up"], ["arrowdown", "Down"], ["down", "Down"], ["escape", "Esc"], ["esc", "Esc"], ["return", "Enter"], ["enter", "Enter"], ["space", "Space"], ["spacebar", "Space"], ["tab", "Tab"], ["backspace", "Backspace"], ["delete", "Delete"], ["del", "Delete"], ["insert", "Insert"], ["ins", "Insert"], ["home", "Home"], ["end", "End"], ["pageup", "PageUp"], ["pagedown", "PageDown"], ["capslock", "Capslock"], ["numlock", "Numlock"], ["scrolllock", "Scrolllock"], ["printscreen", "PrintScreen"], ["plus", "Plus"]]);

function blendShortcuts(defaults, saved) {
  const defaultEntries = Object.entries(defaults || ({}));
  const knownActions = new Set(defaultEntries.map(([action]) => action));
  const merged = new Map();
  for (const [action, binding2] of Object.entries(saved || ({}))) {
    if (!knownActions.has(action) || typeof binding2 !== "string") continue;
    merged.set(action, regularizeBinding(binding2));
  }
  const occupied = new Set([...merged.values()].filter(Boolean));
  for (const [action, binding3] of defaultEntries) {
    if (merged.has(action)) continue;
    const normalized = regularizeBinding(binding3);
    const available = normalized && !occupied.has(normalized) ? normalized : "";
    merged.set(action, available);
    if (available) occupied.add(available);
  }
  return Object.fromEntries(defaultEntries.map(([action]) => [action, merged.get(action)]));
}

function prepareShortcutUpdate(previous, amend) {
  const entries = Object.entries(previous || ({}));
  const normalizedPrevious = Object.fromEntries(entries.map(([action, binding4]) => [action, regularizeBinding(binding4)]));
  const requests = Object.fromEntries(Object.entries(amend || ({})).flatMap(([action, binding5]) => {
    if (!Object.hasOwn(normalizedPrevious, action)) return [];
    const normalized = regularizeBinding(binding5);
    return normalized ? [[action, normalized]] : [];
  }));
  const requestedActions = Object.keys(requests);
  const shortcuts = {
    ...normalizedPrevious,
    ...requests
  };
  const swappedActions = new Set();
  for (const action of requestedActions) {
    if (requests[action] === normalizedPrevious[action]) continue;
    for (const [occupiedAction, occupiedBinding] of Object.entries(normalizedPrevious)) {
      if (occupiedAction === action || occupiedBinding !== requests[action] || Object.hasOwn(requests, occupiedAction)) continue;
      shortcuts[occupiedAction] = normalizedPrevious[action];
      swappedActions.add(occupiedAction);
    }
  }
  const affectedActions = new Set([...requestedActions, ...swappedActions]);
  const occupants = new Map();
  for (const [action, binding6] of Object.entries(shortcuts)) {
    if (!binding6) continue;
    const occupiedActions = occupants.get(binding6) || [];
    occupiedActions.push(action);
    occupants.set(binding6, occupiedActions);
  }
  const conflict = [...occupants.values()].some(actions => actions.length > 1 && actions.some(action => affectedActions.has(action)));
  if (conflict) {
    return {
      hotkeys: normalizedPrevious,
      rejected: requestedActions,
      swapped: []
    };
  }
  return {
    hotkeys: shortcuts,
    rejected: [],
    swapped: [...swappedActions]
  };
}

function regularizeBinding(value) {
  if (typeof value !== "string") return "";
  const binding = value.trim();
  if (!binding) return "";
  if (RMB_SEGMENT.test(binding)) {
    const mouse = RMB_SIDE_KEY.exec(binding);
    return mouse ? `RMB+Mouse${mouse[1]}` : "";
  }
  const segments = binding === "+" ? ["Plus"] : binding.split("+").map(segment => segment.trim());
  if (segments.length > 1 && segments.at(-1) === "" && segments.at(-2) === "") {
    segments.splice(-2, 2, "Plus");
  }
  if (segments.some(segment2 => !segment2)) return "";
  const modifiers = new Set();
  let primaryKey = "";
  for (const segment3 of segments) {
    const modifier = MODIFIER_ALIASES.get(segment3.toLowerCase());
    if (modifier) {
      if (modifiers.has(modifier)) return "";
      modifiers.add(modifier);
      continue;
    }
    if (primaryKey) return "";
    primaryKey = KEY_ALIASES.get(segment3.toLowerCase()) || segment3;
    if ((/^[a-z]$/i).test(primaryKey)) primaryKey = primaryKey.toUpperCase();
    const mouseKey = (/^mouse([45])$/i).exec(primaryKey);
    if (mouseKey) primaryKey = "Mouse" + mouseKey[1];
    const functionKey = (/^f(\d{1,2})$/i).exec(primaryKey);
    if (functionKey && Number(functionKey[1]) >= 1 && Number(functionKey[1]) <= 24) {
      primaryKey = "F" + Number(functionKey[1]);
    }
  }
  const orderedModifiers = MODIFIER_ORDER.filter(modifier => modifiers.has(modifier));
  if (!primaryKey) return segments.length === 1 ? orderedModifiers[0] || "" : "";
  return [...orderedModifiers, primaryKey].join("+");
}
module.exports = {
  normalizeAccelerator: regularizeBinding,
  mergeHotkeys: blendShortcuts,
  prepareHotkeyUpdate: prepareShortcutUpdate,
  RMB_PART: RMB_SEGMENT,
  RMB_SIDE_KEY
};
