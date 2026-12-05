# 弦上 · 键盘小提琴

一个用电脑键盘演奏的小提琴模拟器。**空格运弓、字母按弦**——只按弦不响，按住空格才拉出声，和真琴一样；音色来自 VSCO 2 CE 的真实独奏小提琴采样（CC0），全部内嵌在页面里，打开即可离线演奏。

![界面](tools/shot-hero.png)

## 打开方式

直接双击 `index.html`，用 Chrome / Edge 打开即可。也可以在仓库根目录启动一个静态服务器：

```bash
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765/
```

首次进入时点击「进入琴房」以启动浏览器的音频上下文（浏览器的自动播放策略要求一次显式点击），然后：按住空格运弓、按住字母键按弦。建议佩戴耳机。

### 在线试玩

https://xikaishang827-web.github.io/violin-game/

Pages 由 `Verify` 工作流自动部署：push 到 `main` 后先跑语法检查和无头浏览器冒烟，**全绿才发布线上版本**，测试挂掉就不会把一个坏版本推上去。

## 演奏模型

这是模拟真琴的核心：**按弦和运弓是两件独立的事**。

- **只按弦**（字母 / 数字）= 手指停在弦上，**不发声**，但界面会显示按到第几度
- **按住空格** = 运弓，此时所有按着的弦同时发声
- **空格 + 空弦键** = 四根空弦的音（E5 / A4 / D4 / G3）
- 一弓拉过几根按着的弦 = 双音、三音
- 松开空格 = 立即收弓静音（12 ms 落闸），按着的手指不受影响
- **拨弦例外**：某根弦设成拨弦后，按下即响，不需要空格——所以能一手拨一手拉

## 键位

四行键盘分别对应四根弦，从左到右是空弦到第九个半音（按住空格才出声）：

| 弦 | 空弦 | 键位 |
| --- | --- | --- |
| E | E5 | `1 2 3 4 5 6 7 8 9 0` |
| A | A4 | `Q W E R T Y U I O P` |
| D | D4 | `A S D F G H J K L ;` |
| G | G3 | `Z X C V B N M , . /` |

## 快捷键

| 键 | 作用 |
| --- | --- |
| `Space` | 运弓（按住） |
| `[` / `]` / `\` | 连弓 LEGATO / 分弓 DÉTACHÉ / 跳弓 SPICCATO |
| `-` / `=` | 泛音 HARMONIC / 弱音器 SORDINO |
| `←` / `→` | 揉弦 −/+ |
| `↑` / `↓` | 力度 +/− |
| `Shift` | 重音（临时加力度） |
| `` ` `` | 全部弦切换 连弓 / 拨弦 |
| `Alt` + `1`–`4` | 只切某根弦的 连弓 / 拨弦 |
| `Esc` | 全部停止 |

同一根弦上换指会滑过去（连弓时）；松开后若该弦还有手指按着，会滑回剩下的那个音。

### 一根弦拨、一根弦拉

四根弦各有自己的奏法状态（右侧「弦 · 演奏法」四个弦钮可点）。把 E 弦设成拨弦、其余保持连弓，就能一边按 `1`–`0` 拨 E 弦、一边按住空格用 `Q`–`P` 拉 A 弦——两条互不干扰的声部，和真小提琴一手拨一手拉是一个意思。

## 功能

- **真实采样**：VSCO 2 CE 独奏小提琴，11 个根音 × 强/弱两层（拨弦 10 个根音），裁剪为 32 kHz 单声道后 base64 内嵌。音高以邻近根音微调，最大移调不超过 3 个半音。
- **每根弦独立奏法**：`stringModes` 四元数组，弦与弦之间互不影响，可以同时连弓与拨弦。
- **三种弓法**：连弓 LEGATO（换音滑过去）、分弓 DÉTACHÉ（每音重新起弓）、跳弓 SPICCATO（短促，按住也只响约 0.17 s）。
- **泛音 HARMONIC**：播放速率抬高八度、压暗高频、降低音量，得到清亮的泛音色。
- **弱音器 SORDINO**：把低通压到 1.5 kHz 以内，暗而柔；可与泛音叠加。
- **合成兜底**：如果 `js/samples.js` 里没有采样（例如刚克隆时被清理），引擎会自动退回谐波合成 + Karplus-Strong，页面不会哑掉。
- **连弓与滑音**：同弦换音直接改 `playbackRate`，保留弓毛摩擦的连续性。
- **按弦与运弓分离**：手指状态（每根弦一个栈）和运弓状态（空格）互不干扰；只按弦不出声，空格按下时所有按着的弦一起发声。
- **按住才响**：起音开总线，收弓后 12 ms 内落闸，混响尾巴一并切断；另有 150 ms 看门狗，没手指或没在运弓的声部会被强制停掉。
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
js/samples.js              真实采样包（由 tools/build_samples.py 生成，约 6 MB）
tools/build_samples.py     下载/裁剪/循环化 VSCO 采样并生成 samples.js
tools/manifest.json        每份采样的来源 URL 与 SHA-256
tools/smoke.mjs            无头浏览器冒烟测试（Playwright）
tools/check-refs.mjs       引用完整性检查
.github/workflows/verify.yml  CI：语法检查 → 无头浏览器实拉 → 部署 Pages
.github/workflows/samples.yml 手动：在云端重新生成采样包并提交
```

## 验证

仓库带一条 CI：push 到 `main` 或手动触发 `.github/workflows/verify.yml`，它会在 ubuntu 上

1. `node --check` 全部脚本，检查 `index.html` 的本地引用是否都存在、有没有偷偷依赖 CDN；
2. 用 Playwright 的无头 Chromium 真的打开页面，按「空格运弓 + 字母按弦」的模型逐步断言：只按弦不出声 → 空运弓不出声 → 空格+空弦发声 → 松开空格静音 → 同弦换指仍是同一个 voice（滑音）→ 双弦两个 voice → 长按/失焦/重复按下都能复位 → 拨弦不需要空格 → 拨+拉同时发声 → 弓法快捷键与跳弓短音 → 桌面与 390px 移动端无横向溢出，并截图归档。

本地没有 Node/Chromium 时，用它来验证比「肉眼看看代码」可靠得多。

## 重新生成采样包

本机到 `raw.githubusercontent.com` 不通时，用 GitHub Actions 跑：

**Actions → Build Samples → Run workflow**

它会下载约 100 MB 原始 wav，裁剪成 1.5 s 循环片段（拨弦 1.3 s 单发），重采样到 32 kHz 单声道，写成 `js/samples.js` 并自动提交回 `main`。想本地跑就先 `pip install numpy`，再 `python tools/build_samples.py`。

## 音色来源

- 当前版本：**VSCO 2 Community Edition** — Solo Violin 真实采样，经裁剪、循环化与电平处理。
- 作者 Sam Gossner & Simon Dalzell，采样制作 Elan Hickler / Soundemote。
- 授权：**CC0 1.0 Universal（公共领域）**，项目 <https://github.com/sgossner/VSCO-2-CE>。
- 每份采样的来源 URL 与 SHA-256 记录在 `tools/manifest.json`。

页面不依赖任何 CDN、字体或网络请求；`index.html`、`css/`、`js/` 三个部分即可完整运行。
