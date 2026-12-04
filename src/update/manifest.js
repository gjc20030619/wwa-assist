"use strict";
const {createPublicKey: buildPublicKey, verify, constants} = require("node:crypto");
const {TextDecoder} = require("node:util");
const MANIFEST_NAME = "WWA-update.json";
const KEY_NAME = "update-public-key.json";
const HELPER_NAME = "WWA-Updater.exe";
const MODES = Object.freeze(["installed", "portable"]);
const MAX_MANIFEST_SIZE = 64 * 1024;
const MAX_ARTIFACT_SIZE = 1024 ** 3;
const utf8 = new TextDecoder("utf-8", {
  fatal: true
});
const padding = constants.RSA_PKCS1_PADDING;

function bundleName(mode, version) {
  if (!parseVersion(version) || !MODES.includes(mode)) throw new Error("更新发行版无效");
  return mode === "installed" ? `WWA-${version}-Setup.exe` : `WWA-${version}-win-x64.zip`;
}

function decodeBase64(value) {
  if (typeof value !== "string" || !value.length) throw new Error("Base64 字段无效");
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.toString("base64") !== value) throw new Error("Base64 字段无效");
  return bytes;
}

function fields(value, names) {
  return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

function fromKeySegments(segments) {
  if (!fields(segments, ["modulus", "exponent"])) throw new Error("更新公钥格式无效");
  const modulus = decodeBase64(segments.modulus);
  const exponent = decodeBase64(segments.exponent);
  if (modulus.length < 256 || modulus.length > 512 || modulus[0] < 128 || segments.exponent !== "AQAB") {
    throw new Error("更新公钥必须使用 2048–4096 位 RSA 和指数 65537");
  }
  return buildPublicKey({
    key: {
      kty: "RSA",
      n: modulus.toString("base64url"),
      e: exponent.toString("base64url")
    },
    format: "jwk"
  });
}

function keySegments(key) {
  const {kty, n, e} = key.export({
    format: "jwk"
  });
  if (kty !== "RSA") throw new Error("更新公钥必须使用 RSA");
  const segments2 = {
    modulus: Buffer.from(n, "base64url").toString("base64"),
    exponent: Buffer.from(e, "base64url").toString("base64")
  };
  fromKeySegments(segments2);
  return segments2;
}

function matchVersions(left, right) {
  const aVersion = parseVersion(left);
  const bVersion = parseVersion(right);
  if (!aVersion || !bVersion) throw new Error("版本号无效");
  for (let index = 0; index < 3; index++) {
    if (aVersion[index] !== bVersion[index]) return aVersion[index] > bVersion[index] ? 1 : -1;
  }
  return 0;
}

function parseEnvelope(value) {
  if (!fields(value, ["schema", "version", "artifacts"]) || value.schema !== 1 || !parseVersion(value.version) || !fields(value.artifacts, MODES)) throw new Error("更新清单版本或格式无效");
  for (const mode of MODES) {
    const file = value.artifacts[mode];
    if (!fields(file, ["name", "size", "sha256"]) || file.name !== bundleName(mode, value.version) || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_ARTIFACT_SIZE || typeof file.sha256 !== "string" || !(/^[0-9a-f]{64}$/).test(file.sha256)) {
      throw new Error("更新清单的下载文件信息无效");
    }
  }
  return value;
}

function parseVersion(value) {
  if (typeof value !== "string" || !(/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/).test(value)) return null;
  const version = value.split(".").map(Number);
  return version.every(segment => segment <= 65535) ? version : null;
}

function verifyIndex(bytes, key, expectedVersion) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > MAX_MANIFEST_SIZE || !key) throw new Error("更新清单或公钥无效");
  const envelope = JSON.parse(utf8.decode(bytes));
  if (!fields(envelope, ["payload", "signature"])) throw new Error("更新签名格式无效");
  const envelope2 = decodeBase64(envelope.payload);
  const signature = decodeBase64(envelope.signature);
  if (!verify("sha256", envelope2, {
    key,
    padding
  }, signature)) throw new Error("更新清单签名无效");
  const index2 = parseEnvelope(JSON.parse(utf8.decode(envelope2)));
  if (expectedVersion !== undefined && index2.version !== expectedVersion) throw new Error("更新清单与发行标签版本不符");
  return index2;
}
module.exports = {
  MANIFEST_NAME,
  KEY_NAME,
  HELPER_NAME,
  MODES,
  MAX_MANIFEST_SIZE,
  MAX_ARTIFACT_SIZE,
  artifactName: bundleName,
  parseVersion,
  compareVersions: matchVersions,
  parsePayload: parseEnvelope,
  fromKeyParts: fromKeySegments,
  keyParts: keySegments,
  verifyManifest: verifyIndex
};
