"use strict";
const DIRECTION_NAMES = ["e", "se", "s", "sw", "w", "nw", "n", "ne"];
const DEFAULT_JOYPAD_MINIMAP = {
  n: "prevPart",
  ne: "cycleSpeed",
  e: "seekFwd",
  se: "toggleOpacity",
  s: "nextPart",
  sw: "togglePass",
  w: "seekBack",
  nw: "togglePlay"
};
const JOYPAD_ACTION_ALLOWLIST = ["togglePlay", "seekBack", "seekFwd", "prevPart", "nextPart", "toggleVisible", "togglePass", "toggleOpacity", "toggleImmersion", "cycleSpeed", "holdSpeed"];
const JOYPAD_PRESS_ACTIONS = ["holdSpeed"];

function amplitudeOf(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  return Math.sqrt(x * x + y * y);
}
const DEFAULT_JOYPAD = {
  enabled: true,
  disc: {
    radius: 132,
    x: null,
    y: null
  },
  stick: {
    deadzone: 0.22
  },
  map: {
    ...DEFAULT_JOYPAD_MINIMAP
  }
};
const DIAL_RADIUS_LIMITS = {
  min: 60,
  max: 320
};
const DEADZONE_LIMITS = {
  min: 0,
  max: 0.9
};
const L3_BUTTON_INDEX = 10;
const BUTTON_COUNT = 16;
const AXIS_COUNT = 4;
const LATCH_AMPLITUDE = 0.55;
const COMMIT_AMPLITUDE = 0.35;

function axisToUnit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(1, Math.max(-1, number / 32767));
}

function blendJoypadMap(defaults, saved) {
  const base = defaults || DEFAULT_JOYPAD_MINIMAP;
  const source = saved && typeof saved === "object" ? saved : {};
  const merged = {};
  for (const direction of DIRECTION_NAMES) {
    const fallback = base[direction];
    const picked = Object.hasOwn(source, direction) ? source[direction] : fallback;
    merged[direction] = picked === "" || JOYPAD_ACTION_ALLOWLIST.includes(picked) ? picked : JOYPAD_ACTION_ALLOWLIST.includes(fallback) ? fallback : "";
  }
  return merged;
}

function blendJoypadSettings(defaults, saved) {
  const base = defaults || DEFAULT_JOYPAD;
  const source = saved && typeof saved === "object" ? saved : {};
  const baseDial = base.disc || ({});
  const savedDial = source.disc && typeof source.disc === "object" ? source.disc : {};
  const baseStick = base.stick || ({});
  const savedStick = source.stick && typeof source.stick === "object" ? source.stick : {};
  return {
    enabled: booleanOr(source.enabled, booleanOr(base.enabled, true)),
    disc: {
      radius: numberOr(savedDial.radius, numberOr(baseDial.radius, DEFAULT_JOYPAD.disc.radius, DIAL_RADIUS_LIMITS), DIAL_RADIUS_LIMITS),
      x: nullableNumberOr(savedDial.x, numberOr(baseDial.x, null)),
      y: nullableNumberOr(savedDial.y, numberOr(baseDial.y, null))
    },
    stick: {
      deadzone: numberOr(savedStick.deadzone, numberOr(baseStick.deadzone, DEFAULT_JOYPAD.stick.deadzone, DEADZONE_LIMITS), DEADZONE_LIMITS)
    },
    map: blendJoypadMap(base.map || DEFAULT_JOYPAD_MINIMAP, source.map)
  };
}

function booleanOr(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function buildComboState() {
  return {
    l3: false,
    latched: "",
    awaitingRelease: false,
    holding: ""
  };
}

function effectiveDeadband(cfg) {
  const stick = cfg && cfg.stick || DEFAULT_JOYPAD.stick;
  const deadband = numberOr(stick.deadzone, DEFAULT_JOYPAD.stick.deadzone, DEADZONE_LIMITS);
  return Math.min(deadband, COMMIT_AMPLITUDE - 0.05);
}

function isHoldAction(key) {
  return JOYPAD_PRESS_ACTIONS.includes(key);
}

function nullableNumberOr(value, fallback) {
  if (value === null) return null;
  return numberOr(value, fallback);
}

function numberOr(value, fallback, limits) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (!limits) return value;
  return Math.min(limits.max, Math.max(limits.min, value));
}

function quantizeDirection(axes, cfg) {
  const stick = cfg && cfg.stick || DEFAULT_JOYPAD.stick;
  if (!axes || !Number.isFinite(axes[2]) || !Number.isFinite(axes[3])) return "";
  if (amplitudeOf(axes[2], axes[3]) < stick.deadzone) return "";
  const degrees = Math.atan2(axes[3], axes[2]) * 180 / Math.PI;
  const wedge = Math.round((degrees + 360) % 360 / 45) % 8;
  return DIRECTION_NAMES[wedge];
}

function regularizeFrame(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rawButtons = Array.isArray(value.buttons) ? value.buttons : [];
  const rawAxes = Array.isArray(value.axes) ? value.axes : [];
  const buttons = new Array(BUTTON_COUNT).fill(0);
  const axes = new Array(AXIS_COUNT).fill(0);
  for (let i = 0; i < BUTTON_COUNT; i += 1) buttons[i] = rawButtons[i] ? 1 : 0;
  for (let i = 0; i < AXIS_COUNT; i += 1) {
    const axis = Number(rawAxes[i]);
    axes[i] = Number.isFinite(axis) ? Math.min(1, Math.max(-1, axis)) : 0;
  }
  const timestamp = Number(value.timestamp);
  return {
    timestamp: Number.isFinite(timestamp) ? timestamp : 0,
    connected: !!value.connected,
    buttons,
    axes
  };
}
const XPAD_BIT_TO_JOYPAD_BUTTON = [[4096, 0], [8192, 1], [16384, 2], [32768, 3], [256, 4], [512, 5], [32, 8], [16, 9], [64, L3_BUTTON_INDEX], [128, 11], [1, 12], [2, 13], [4, 14], [8, 15]];

function stepCombo(state, frame, cfg) {
  const previous = state || buildComboState();
  const map = cfg && cfg.map || DEFAULT_JOYPAD_MINIMAP;
  const deadband2 = effectiveDeadband(cfg);
  const pressed = !!(frame && frame.buttons && frame.buttons[L3_BUTTON_INDEX]);
  const axes = frame && frame.axes || [];
  const amplitude = amplitudeOf(Number(axes[2]), Number(axes[3]));
  const preview = amplitude >= deadband2 ? quantizeDirection(axes, {
    stick: {
      deadzone: deadband2
    }
  }) : "";
  const idle = {
    active: false,
    highlighted: "",
    fired: "",
    press: "",
    release: ""
  };
  if (!previous.l3 && !pressed) return {
    state: previous,
    ...idle
  };
  if (!pressed) {
    return {
      state: buildComboState(),
      ...idle,
      release: previous.holding
    };
  }
  if (!previous.l3) {
    return {
      state: {
        l3: true,
        latched: "",
        awaitingRelease: amplitude >= COMMIT_AMPLITUDE,
        holding: ""
      },
      active: true,
      highlighted: "",
      fired: "",
      press: "",
      release: ""
    };
  }
  if (previous.awaitingRelease) {
    if (amplitude >= COMMIT_AMPLITUDE) return {
      state: previous,
      active: true,
      highlighted: "",
      fired: "",
      press: "",
      release: ""
    };
    return {
      state: {
        ...previous,
        awaitingRelease: false
      },
      active: true,
      highlighted: "",
      fired: "",
      press: "",
      release: ""
    };
  }
  const latched = amplitude >= LATCH_AMPLITUDE && preview ? preview : previous.latched;
  if (amplitude < COMMIT_AMPLITUDE) {
    const action = latched ? map[latched] || "" : "";
    return {
      state: {
        l3: true,
        latched: "",
        awaitingRelease: false,
        holding: ""
      },
      active: true,
      highlighted: "",
      fired: isHoldAction(action) ? "" : action,
      press: "",
      release: previous.holding
    };
  }
  const holding = isHoldAction(map[latched]) ? map[latched] : "";
  return {
    state: {
      ...previous,
      latched,
      awaitingRelease: false,
      holding
    },
    active: true,
    highlighted: latched,
    fired: "",
    press: holding && holding !== previous.holding ? holding : "",
    release: previous.holding && previous.holding !== holding ? previous.holding : ""
  };
}

function xinputToFrame(raw) {
  const buttons = new Array(BUTTON_COUNT).fill(0);
  const axes = new Array(AXIS_COUNT).fill(0);
  const connected = !!raw && Number.isFinite(raw.b);
  if (connected) {
    for (const [bit, index] of XPAD_BIT_TO_JOYPAD_BUTTON) {
      if (raw.b & bit) buttons[index] = 1;
    }
    buttons[6] = Number(raw.lt) > 0 ? 1 : 0;
    buttons[7] = Number(raw.rt) > 0 ? 1 : 0;
    axes[0] = axisToUnit(raw.lx);
    axes[1] = -axisToUnit(raw.ly);
    axes[2] = axisToUnit(raw.rx);
    axes[3] = -axisToUnit(raw.ry);
  }
  return regularizeFrame({
    timestamp: Date.now(),
    connected,
    buttons,
    axes
  });
}
module.exports = {
  DEFAULT_GAMEPAD: DEFAULT_JOYPAD,
  DEFAULT_GAMEPAD_MAP: DEFAULT_JOYPAD_MINIMAP,
  GAMEPAD_ACTION_ALLOWLIST: JOYPAD_ACTION_ALLOWLIST,
  DIRECTION_NAMES,
  L3_BUTTON_INDEX,
  BUTTON_COUNT,
  AXIS_COUNT,
  mergeGamepadSettings: blendJoypadSettings,
  mergeGamepadMap: blendJoypadMap,
  normalizeFrame: regularizeFrame,
  xinputToFrame,
  amplitudeOf,
  quantizeDirection,
  createChordState: buildComboState,
  stepChord: stepCombo,
  isHoldAction
};
