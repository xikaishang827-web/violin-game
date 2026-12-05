# 弦上 · 键盘小提琴

一个用电脑键盘演奏的小提琴模拟器。四根弦、每根弦十个半音位，按住琴键即运弓，松开即止；音色在页面启动时由 Web Audio 现场合成，不依赖任何网络请求，打开即可离线演奏。

![界面](tools/shot-hero.png)

## 打开方式

直接双击 `index.html`，用 Chrome / Edge 打开即可。也可以在仓库根目录启动一个静态服务器：

```bash
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765/
```

首次进入时点击「进入琴房」以启动浏览器的音频上下文（浏览器的自动播放策略要求一次显式点击），然后按住琴键开始演奏。建议佩戴耳机。

### 在线试玩（可选）

仓库已公开，但 GitHub Pages 需要仓库管理员手动开启一次：

1. 打开仓库 **Settings → Pages**，把 Source 设为 **GitHub Actions**；
2. 到 **Actions → Deploy Pages → Run workflow** 手动跑一次。

之后每次 push 到 `main` 都会自动更新站点，地址形如 `https://<用户名>.github.io/violin-game/`。

`Deploy Pages` 工作流只挂手动触发，是为了在 Pages 未开启时不让 CI 变红。

## 键位

四行键盘分别对应四根弦，从左到右是空弦到第九个半音：

| 弦 | 空弦 | 键位 |
| --- | --- | --- |
| E | E5 | `1 2 3 4 5 6 7 8 9 0` |
| A | A4 | `Q W E R T Y U I O P` |
| D | D4 | `A S D F G H J K L ;` |
| G | G3 | `Z X C V B N M , . /` |

- 同一根弦上换键 = 手指滑弦连奏，不会重新起弓；松开后若该弦还有键按着，会滑回剩下的音。
- 不同弦的键可以同时按下，形成双音 / 和弦。
- `Shift` 重音；`↑` / `↓` 调整力度；`` ` `` 切换连弓 / 拨弦；`Esc` 停止所有声音。
- 鼠标滚轮在指板上也可以调力度；鼠标 / 触屏点按琴键同样可以发声。

## 功能

- **现场合成音色**：弓弦音用谐波叠加（带琴体共振加权、轻微揉弦与起弓弓毛噪声），拨弦音用 Karplus-Strong。启动时生成 48 个可循环片段，全部在内存里，没有任何音频文件请求。
- **连弓与滑音**：同弦换音直接改 `playbackRate`，保留弓毛摩擦的连续性。
- **拨弦**：独立的拨弦片段，带自然衰减。
- **琴体与空间**：琴体 EQ 共振、生成的卷积混响脉冲、轻压缩。
- **力度**：滑杆 / 方向键 / Shift 实时改变音量、亮度和拨弦衰减。
- **揉弦**：滑杆给所有发声音符叠加一层 5.6 Hz 音高调制。
- **示范与录音**：内置一段短旋律；录音按钮会把演奏导出为 `audio/webm` 文件（Chrome / Edge 支持 `MediaRecorder`）。

## 目录

```
index.html                 页面结构
css/style.css              样式
js/app.js                  交互 + Web Audio 引擎 + 合成器
js/samples.js              采样包插入点（当前为 null，走合成引擎）
tools/smoke.mjs            无头浏览器冒烟测试（Playwright）
tools/check-refs.mjs       引用完整性检查
.github/workflows/verify.yml   CI：语法检查 + 无头浏览器实拉
```

## 验证

仓库带一条 CI：push 到 `main` 或手动触发 `.github/workflows/verify.yml`，它会在 ubuntu 上

1. `node --check` 全部脚本，检查 `index.html` 的本地引用是否都存在、有没有偷偷依赖 CDN；
2. 用 Playwright 的无头 Chromium 真的打开页面：等合成完成 → 点进琴房 → 按住琴键断言有 voice 发声且读数更新 → 同弦换键断言仍是同一个 voice（滑音）→ 双弦断言两个 voice → 松键断言归零 → 切拨弦断言发声 → 检查桌面与 390px 移动端都没有横向溢出，并截图归档。

本地没有 Node/Chromium 时，用它来验证比「肉眼看看代码」可靠得多。

## 想换成真实采样

当前仓库**没有**内嵌采样，也还没有把生成脚本放进仓库——`js/app.js` 会先看 `window.VIOLIN_SAMPLES`（由 `js/samples.js` 提供），取不到就用内置合成引擎。

要换成 VSCO 2 CE 的真实采样：

1. 从 <https://github.com/sgossner/VSCO-2-CE> 取 Solo Violin 的 wav；
2. 裁剪为 32 kHz 单声道，做循环接缝交叉淡化与响度归一化；
3. 按 `js/samples.js` 约定的结构，把 base64 WAV 写进 `window.VIOLIN_SAMPLES`。

`js/app.js` 里 `toneBuffer()` 就是取采样的入口，接上即可，其余逻辑不用改。

## 音色来源

- 当前版本：合成引擎，无第三方采样。
- 可选替换：**VSCO 2 Community Edition** — Solo Violin，作者 Sam Gossner & Simon Dalzell，采样制作 Elan Hickler / Soundemote，授权 **CC0 1.0 Universal（公共领域）**，项目 <https://github.com/sgossner/VSCO-2-CE>。

页面不依赖任何 CDN、字体或网络请求；`index.html`、`css/`、`js/` 三个部分即可完整运行。
