# 弦上 · 键盘小提琴

一个用电脑键盘演奏的小提琴模拟器。四根弦、每根弦十个半音位，按住琴键即运弓，松开即止；音色来自真实独奏小提琴的多重采样，全部内嵌在网页里，打开即可离线演奏。

![界面](tools/shot-hero.png)

## 打开方式

直接双击 `index.html`，用 Chrome / Edge 打开即可。也可以在当前目录启动一个静态服务器：

```bash
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765/
```

首次进入时点击「进入琴房」以启动浏览器的音频上下文，然后按住琴键开始演奏。建议佩戴耳机。

## 键位

四行键盘分别对应四根弦，从左到右是空弦到第九个半音：

| 弦 | 空弦 | 键位 |
| --- | --- | --- |
| E | E5 | `1 2 3 4 5 6 7 8 9 0` |
| A | A4 | `Q W E R T Y U I O P` |
| D | D4 | `A S D F G H J K L ;` |
| G | G3 | `Z X C V B N M , . /` |

- 同一根弦上换键 = 手指滑弦连奏，不会重新起弓。
- 不同弦的键可以同时按下，形成双音 / 和弦。
- `Shift` 重音；`↑` / `↓` 调整力度；`` ` `` 切换连弓 / 拨弦；`Esc` 停止所有声音。
- 鼠标滚轮在指板上也可以调力度；鼠标 / 触屏点按琴键同样可以发声。

## 功能

- **真实采样**：14 个音高根音 × 强 / 弱两个力度层，加上 13 个拨弦采样。音高以邻近根音微调，最大移调不超过 3 个半音。
- **连弓与滑音**：同弦换音使用 `playbackRate` 平滑滑音，保留弓毛摩擦的连续性。
- **拨弦**：独立的 pizzicato 采样，带自然衰减。
- **琴体与空间**：琴体 EQ 共振、卷积混响、轻压缩，以及起弓时的弓毛噪声。
- **力度**：滑杆 / 方向键 / Shift 实时改变音量、亮度和强弱采样层。
- **揉弦**：采样本身带有自然揉弦，滑杆可再叠加一层轻微的音高调制。
- **示范与录音**：内置一段短旋律；录音按钮会把演奏导出为 `audio/webm` 文件（Chrome / Edge 支持）。

## 目录

```
index.html            页面
css/style.css         样式
js/app.js             交互与 Web Audio 引擎
js/samples.js         生成的音色数据（约 6.4 MB，请勿手改）
tools/build_samples.py  下载 / 修剪 / 循环化 / 内嵌采样
tools/manifest.json   采样清单
tools/raw/            原始 wav（仅构建时需要，可删除）
```

## 重新生成音色

需要 Python 3 与 numpy：

```bash
python tools/build_samples.py
```

脚本会从 jsDelivr 下载 VSCO 2 CE 的独奏小提琴 wav，裁剪为 32 kHz 单声道，做循环接缝交叉淡化、响度归一化，然后生成 `js/samples.js`。原始 wav 约 70 MB，只用于构建，运行时不需要。

## 音色来源

- **VSCO 2 Community Edition** — Solo Violin，作者 Sam Gossner & Simon Dalzell，采样制作 Elan Hickler / Soundemote。
- 授权：**CC0 1.0 Universal（公共领域）**。
- 项目：<https://github.com/sgossner/VSCO-2-CE>
- 本应用内嵌的是经过裁剪、循环化和电平处理的衍生采样。

页面不依赖任何 CDN、字体或网络请求；`index.html`、`css/`、`js/` 三个部分即可完整运行。
