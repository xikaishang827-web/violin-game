# 弦上 · 键盘小提琴

一个用电脑键盘演奏的小提琴模拟器。四根弦、每根弦十个半音位，**按住琴键才发声，松开立即静音**；音色来自 VSCO 2 CE 的真实独奏小提琴采样（CC0），全部内嵌在页面里，打开即可离线演奏。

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

- **真实采样**：VSCO 2 CE 独奏小提琴，11 个根音 × 强/弱两层（拨弦 10 个根音），裁剪为 32 kHz 单声道后 base64 内嵌。音高以邻近根音微调，最大移调不超过 3 个半音。
- **合成兜底**：如果 `js/samples.js` 里没有采样（例如刚克隆时被清理），引擎会自动退回谐波合成 + Karplus-Strong，页面不会哑掉。
- **连弓与滑音**：同弦换音直接改 `playbackRate`，保留弓毛摩擦的连续性。
- **按住才响**：起音立即开总线，所有键松开后 12 ms 内落闸，混响尾巴一并切断；另有 150 ms 看门狗，切换窗口导致的挂音会被强制停掉。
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
.github/workflows/verify.yml  CI：语法检查 + 无头浏览器实拉
.github/workflows/samples.yml 手动：在云端重新生成采样包并提交
```

## 验证

仓库带一条 CI：push 到 `main` 或手动触发 `.github/workflows/verify.yml`，它会在 ubuntu 上

1. `node --check` 全部脚本，检查 `index.html` 的本地引用是否都存在、有没有偷偷依赖 CDN；
2. 用 Playwright 的无头 Chromium 真的打开页面：等合成完成 → 点进琴房 → 按住琴键断言有 voice 发声且读数更新 → 同弦换键断言仍是同一个 voice（滑音）→ 双弦断言两个 voice → 松键断言归零 → 切拨弦断言发声 → 检查桌面与 390px 移动端都没有横向溢出，并截图归档。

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
