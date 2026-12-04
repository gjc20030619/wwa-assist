"use strict";
const fs = require("node:fs");
const path = require("node:path");

const CONFIG_NAME = "update-config.json";

function normalizeRepo(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const full = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(text);
  if (full) return `${full[1]}/${full[2]}`;
  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
  if (short) return `${short[1]}/${short[2]}`;
  return null;
}

function resolveRepo({resourcesPath, env = process.env} = {}) {
  const fromEnv = normalizeRepo(env.WWA_REPO);
  if (fromEnv) return fromEnv;
  const base = resourcesPath || process.resourcesPath;
  if (!base) return null;
  try {
    const file = path.join(base, CONFIG_NAME);
    if (!fs.statSync(file).isFile()) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return normalizeRepo(data.repo);
  } catch {
    return null;
  }
}

function releasesPage(repo) {
  const scoped = normalizeRepo(repo);
  return scoped ? `https://github.com/${scoped}/releases/latest` : null;
}

module.exports = {
  CONFIG_NAME,
  normalizeRepo,
  resolveRepo,
  releasesPage
};
