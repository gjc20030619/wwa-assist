'use strict';

// 从源码文本里按名字抠出函数或对象字面量，不再依赖行号与相邻注释。
// 重构会改变文件的物理顺序，按位置切片的做法很容易失效。

/** 从 marker 命中处开始，按花括号配平截取一段代码。 */
function sliceBlock(code, marker, fromIndex = 0) {
  const start = code.indexOf(marker, fromIndex);
  if (start < 0) throw new Error('源码锚点没找到: ' + marker);
  const open = code.indexOf('{', start);
  if (open < 0) throw new Error('锚点后面没有花括号: ' + marker);
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return '\n' + code.slice(start, i + 1);
    }
  }
  throw new Error('花括号不配平: ' + marker);
}

/** 抠出 `function name(...) { ... }` 的完整文本。 */
function sliceFunction(code, name) {
  // 参数列表里可能有默认值（如 now = Date.now()），不能用 [^)]* 匹配。
  // 先定位函数名，再逐字符配平圆括号，从函数体 `{` 开始配平花括号。
  const head = new RegExp('function\\s+' + name + '\\s*\\(').exec(code);
  if (!head) throw new Error('找不到函数: ' + name);
  const start = head.index;
  let parens = 0;
  let i = start + head[0].length - 1;
  for (; i < code.length; i += 1) {
    if (code[i] === '(') parens += 1;
    else if (code[i] === ')') {
      parens -= 1;
      if (parens === 0) break;
    }
  }
  while (i < code.length && /\s/.test(code[i + 1])) i += 1;
  if (code[i + 1] !== '{') throw new Error('函数体不是花括号: ' + name);
  i += 1;
  let depth = 0;
  for (; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return '\n' + code.slice(start, i + 1);
    }
  }
  throw new Error('花括号不配平: ' + name);
}

/** 抠出 `const name = { ... };` 或 `const name = ...;` 的完整文本。 */
function sliceConst(code, name) {
  const marker = 'const ' + name + ' =';
  const start = code.indexOf(marker);
  if (start < 0) throw new Error('找不到常量: ' + name);
  const semi = code.indexOf(';', start);
  const brace = code.indexOf('{', start);
  if (brace >= 0 && brace < semi) {
    return sliceBlock(code, marker, 0);
  }
  return '\n' + code.slice(start, semi + 1);
}

/**
 * 抠出以 marker 开头的一条完整语句。
 * 形如 `foo.on("x", () => { ... });` 的调用，花括号配平只能截到 `}`，
 * 这里在配平位置之后继续找到收尾的 `)` 和 `;`。
 */
function sliceStatement(code, marker) {
  const start = code.indexOf(marker);
  if (start < 0) throw new Error('源码锚点没找到: ' + marker);
  const open = code.indexOf('{', start);
  if (open < 0) throw new Error('锚点后面没有花括号: ' + marker);
  let depth = 0;
  let close = -1;
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  if (close < 0) throw new Error('花括号不配平: ' + marker);
  const tail = code.indexOf(')', close);
  if (tail < 0) throw new Error('语句没有收尾括号: ' + marker);
  const semi = code.indexOf(';', tail);
  return '\n' + code.slice(start, semi >= 0 ? semi + 1 : tail + 1);
}

/** 截取从 startMarker 到 endMarker（不含）之间的源码区间。 */
function sliceRegion(code, startMarker, endMarker) {
  const start = code.indexOf(startMarker);
  if (start < 0) throw new Error('源码锚点没找到: ' + startMarker);
  const end = code.indexOf(endMarker, start + startMarker.length);
  if (end < 0) throw new Error('区间终点没找到: ' + endMarker);
  return '\n' + code.slice(start, end);
}

module.exports = { sliceBlock, sliceFunction, sliceConst, sliceStatement, sliceRegion };
