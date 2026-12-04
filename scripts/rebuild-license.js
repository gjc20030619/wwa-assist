"use strict";

// 重新组装安装器许可文本：头部说明 + LICENSE / NOTICE / 历史 MIT 三份正文全文。
// NSIS 需要 UTF-8 BOM，否则中文在安装界面会乱码。

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "build", "LICENSE.txt");

const HEAD = `鸣潮跟跑助手（WWA）
SPDX-License-Identifier: GPL-3.0-only

本程序是下列项目的衍生作品，依据 GNU General Public License 第 3 版
（仅第 3 版）授权分发：

    GIFA / GI-Follow-Assist
    Copyright (c) 2026 FinalLawer
    https://github.com/FinalLawer/GIFA
    SPDX-License-Identifier: GPL-3.0-only

依据 GPLv3 第 5 条，本衍生版本同样以 GPL-3.0-only 分发，并保留上述
原始版权声明。

This program is a derivative work of GIFA (Copyright (c) 2026 FinalLawer)
and is distributed under the GNU General Public License, version 3 only.
The original copyright notice above is retained as required by GPLv3.
`;

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n").trimEnd();
}

function section(title, body) {
  const bar = "=".repeat(70);
  return `\n\n${bar}\n${title}\n${bar}\n\n${body}\n`;
}

const text =
  HEAD +
  section("一、GNU 通用公共许可证第 3 版正文（LICENSE）", read("LICENSE")) +
  section("二、版权归属与衍生说明（NOTICE）", read("NOTICE")) +
  section("三、历史 MIT 授权记录（LICENSES/MIT-legacy.txt）", read("LICENSES/MIT-legacy.txt"));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, "\uFEFF" + text, "utf8");
console.log("已重建", OUT, fs.statSync(OUT).size, "字节");
