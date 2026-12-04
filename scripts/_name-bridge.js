'use strict';
/**
 * 名称桥接：源码经过标识符重构后，测试里 mock 的旧名字要能对上函数体里的新名字。
 * 只做"旧名 → 新名"的取值转发，不改变 mock 的语义。
 */
const MAP = require('./_legacy-names.json');

function bridge(target) {
  if (!target || typeof target !== 'object') return target;
  for (const [oldName, newName] of Object.entries(MAP)) {
    if (typeof newName !== 'string' || newName === oldName) continue;
    if (newName in target) continue;
    if (oldName in target) target[newName] = target[oldName];
  }
  return target;
}

module.exports = { bridge, MAP };
