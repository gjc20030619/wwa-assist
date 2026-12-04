# 开发约定

## 目录

```
src/
  bootstrap.js        进程入口，窗口与 IPC 装配
  bridge/             预加载桥：shell.js 主窗口，video.js 视频页注入
  input/              全局钩子、快捷键映射、手柄
  ui/                 各窗口前端：home 浮窗、panel 启动器、compass 方位层、
                      dial 圆盘、caption 弹幕字幕、tray 托盘
  update/             更新清单、发布源、流程控制
  vision/             小地图标定
  compat/             沙箱与媒体兜底
scripts/              构建与离线回归，不进发行包
native/               手柄与更新器的 C# 源码
build/                安装器资源与图标
```

只在本目录维护源码。截图、实拍样本、标注数据、实验输出放仓库外，
用 `WWA_MATERIALS_DIR` 指向外部素材目录。

## 依赖边界

- `src/ui/*` 里的渲染代码不直接 `require('electron')`，一律走预加载桥。
- 纯逻辑（`vision/layouts.js`、`input/pad-map.js`、`update/manifest.js`）
  不依赖 Electron，保证能被 `node` 直接加载做回归。
- 新增模块先想清楚它属于哪一层，不要往 `bootstrap.js` 里堆。

## 视觉算法

方位识别不接受「看起来差不多」。改动后至少验证：

- 实机截图原尺寸
- 0.667× 与 1.333× 缩放
- 圆心偏移 ±6 px
- 8 个旋转角度

误差超过 2° 视为回归。测试样本放仓库外，不进版本库。

## 提交

- 提交前过一遍 `git status` 与完整 diff，按路径暂存。
- 不提交素材、个人配置、账号数据、`node_modules`、发行产物。
- 不改写历史提交来掩盖已公开内容。

## 许可

本项目 GPL-3.0-only。衍生自 GIFA（Copyright (c) 2026 FinalLawer），
授权事实见 `NOTICE`。第三方许可以各自文件为准。

修改源码分发时必须保留 `LICENSE`、`NOTICE` 与 `LICENSES/` 下的第三方
声明，并提供对应源码。不要把这些文件从发行包里裁掉。
