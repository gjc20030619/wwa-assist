"use strict";
const path = require("node:path");
module.exports = function joypadAssistPath(resourcesDir = path.resolve(__dirname, "..", "..", "dist-gamepad-dev")) {
  return path.join(resourcesDir, "WWA.Gamepad.exe");
};
