/* 弦上 · 键盘小提琴
 *
 * 四根弦 × 十个半音位；空格运弓、字母按弦，只按弦不发声。
 * 音色由内置合成引擎在启动时生成：弓弦音用谐波叠加 + 弓毛噪声，
 * 拨弦音用 Karplus-Strong。若页面加载到真实的采样包
 * （window.VIOLIN_SAMPLES，由 tools/build_samples.py 生成），则优先使用采样。
 */

(() => {
  'use strict';

  /* ---------------------------------------------------------------- 常量 */

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const STRINGS = [
    { id: 'E', midi: 76, openHz: 659.255, keys: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'], labels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] },
    { id: 'A', midi: 69, openHz: 440.0, keys: ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'], labels: ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'] },
    { id: 'D', midi: 62, openHz: 293.665, keys: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'], labels: ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';'] },
    { id: 'G', midi: 55, openHz: 196.0, keys: ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'], labels: ['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/'] }
  ];

  const KEY_TO_NOTE = new Map();
  STRINGS.forEach((s, si) => s.keys.forEach((code, ki) => KEY_TO_NOTE.set(code, [si, ki])));

  const ANCHORS = [0, 3, 6, 9];   // 每根弦的采样锚点（半音）
  const SYNTH_RATE = 32000;
  const BOWED_DUR = 0.95;
  const PIZZ_DUR = 0.85;

  /* ---------------------------------------------------------------- 工具 */

  const $ = (sel) => document.querySelector(sel);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const noteName = (midi) => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

  const els = {
    fingerboard: $('#fingerboard'),
    legend: $('#stringLegend'),
    noteName: $('#noteName'),
    noteFreq: $('#noteFreq'),
    stringName: $('#stringName'),
    bowArrow: $('#bowArrow'),
    bowState: $('#bowState'),
    bowText: $('#bowText'),
    dynFill: $('#dynFill'),
    dynValue: $('#dynValue'),
    dynOut: $('#dynOut'),
    vibOut: $('#vibOut'),
    revOut: $('#revOut'),
    dynamics: $('#dynamics'),
    vibrato: $('#vibrato'),
    reverb: $('#reverb'),
    articulation: $('#articulation'),
    inputMode: $('#inputMode'),
    stringChips: $('#stringChips'),
    bowing: $('#bowing'),
    harmonicBtn: $('#harmonicBtn'),
    sordinoBtn: $('#sordinoBtn'),
    splash: $('#splash'),
    loadFill: $('#loadFill'),
    loadText: $('#loadText'),
    startBtn: $('#startBtn'),
    helpBtn: $('#helpBtn'),
    helpModal: $('#helpModal'),
    helpClose: $('#helpClose'),
    demoBtn: $('#demoBtn'),
    demoLabel: $('#demoLabel'),
    recordBtn: $('#recordBtn'),
    recordLabel: $('#recordLabel'),
    toast: $('#toast')
  };

  /* ---------------------------------------------------------------- 状态 */

  let ctx = null;
  let bus = null;
  let comp = null;
  let convolver = null;
  let wetGain = null;
  let dryGain = null;
  let recorderDest = null;
  let vibratoLfo = null;

  const voices = new Map();       // stringIndex -> voice
  // 手指状态：每根弦一个栈（同一根弦上后按的覆盖先按的，松开回到上一个）
  // 按键只决定音高，不发声；发声由"是否正在运弓"决定。
  const fingers = new Map();
  let bowingActive = false;   // 空格按住 = 正在运弓
  let bowStroke = 0;
  // bow：空格运弓 + 字母按弦（拟真）；hold：按住琴键即发声（上一版手感）
  let inputMode = 'bow';
  const INPUT_KEY = 'violin.inputMode';
  const buffers = new Map();      // 合成：`stringId:anchor:layer:kind`；采样：`kind|note|layer`
  const samplePacks = new Map();  // 真实采样：`kind|layer` -> [{ midi, hz, buffer }]
  let usingSamples = false;

  let ready = false;
  let started = false;
  const stringModes = ['arco', 'arco', 'arco', 'arco'];  // 每根弦单独：arco / pizz
  let bowing = 'legato';   // legato 连弓 / detache 分弓 / spiccato 跳弓
  let harmonic = false;
  let sordino = false;
  let dynamics = 68;
  let vibratoAmount = 0;
  let reverbAmount = 30;
  let bowDown = false;
  let demoTimers = [];
  let mediaRecorder = null;
  let recordedChunks = [];
  let toastTimer = 0;

  /* ---------------------------------------------------------------- 合成 */

  function makeNoise(len, sr) {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = Math.random() * 2 - 1;
    return out;
  }

  /** 弓弦音：谐波叠加（含琴体共振加权）+ 起弓噪声 + 轻微揉弦，尾首交叉淡化成可循环片段。 */
  function synthBowed(f0, layer) {
    const sr = SYNTH_RATE;
    const xf = Math.floor(sr * 0.05);
    const len = Math.floor(sr * BOWED_DUR);
    const total = len + xf;
    const signal = new Float32Array(total);

    const bright = layer === 'f' ? 1 : 0.62;
    const maxHarm = Math.max(3, Math.min(18, Math.floor((sr * 0.42) / f0)));
    const phases = new Float32Array(maxHarm + 1);
    for (let h = 1; h <= maxHarm; h++) phases[h] = Math.random() * Math.PI * 2;

    const vibRate = 5.4;
    const vibDepth = 0.0022 * (layer === 'f' ? 1 : 0.6);
    const noise = makeNoise(total, sr);
    let hp = 0;

    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const vib = 1 + vibDepth * Math.sin(2 * Math.PI * vibRate * t);
      let sample = 0;

      for (let h = 1; h <= maxHarm; h++) {
        const fh = f0 * h;
        let amp = Math.pow(h, -1.22);
        if (fh > 2200 && fh < 3600) amp *= 1.4;    // 琴体主共振
        else if (fh > 800 && fh < 1250) amp *= 1.16;
        amp *= bright < 0.8 ? Math.max(0.12, 1 - (h - 1) * 0.07) : 1;
        phases[h] += (2 * Math.PI * fh * vib) / sr;
        sample += amp * Math.sin(phases[h]);
      }

      // 起弓的弓毛摩擦噪声，迅速衰减
      hp = 0.72 * hp + 0.28 * noise[i];
      const bowNoise = (noise[i] - hp) * Math.exp(-t * 4.2) * 0.5 * (layer === 'f' ? 1 : 0.6);
      sample += bowNoise;

      const attack = 1 - Math.exp(-t * 70);
      const settle = 0.92 + 0.08 * Math.sin(2 * Math.PI * 0.9 * t);
      signal[i] = sample * 0.05 * attack * settle;
    }

    // 循环接缝：末段与开头交叉淡化
    for (let i = 0; i < xf; i++) {
      const w = i / xf;
      signal[i] = signal[i] * w + signal[len + i] * (1 - w);
    }

    const out = new Float32Array(len);
    out.set(signal.subarray(0, len));
    return out;
  }

  /** 拨弦音：Karplus-Strong 噪声延迟线，二点平均低通衰减。 */
  function synthPizz(f0, layer) {
    const sr = SYNTH_RATE;
    const len = Math.floor(sr * PIZZ_DUR);
    const out = new Float32Array(len);
    const delayLen = Math.max(3, Math.round(sr / f0));
    const delay = new Float32Array(delayLen);
    for (let i = 0; i < delayLen; i++) delay[i] = Math.random() * 2 - 1;

    const damp = layer === 'f' ? 0.9965 : 0.9985;
    const bright = layer === 'f' ? 0.62 : 0.45;
    let idx = 0;

    for (let i = 0; i < len; i++) {
      const cur = delay[idx];
      const nxt = delay[(idx + 1) % delayLen];
      const filtered = damp * (bright * cur + (1 - bright) * nxt);
      delay[idx] = filtered;
      out[i] = cur;
      idx = (idx + 1) % delayLen;
    }

    // 整体包络：极短起音 + 自然衰减
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = (1 - Math.exp(-t * 190)) * Math.exp(-t * 3.1);
      out[i] *= env * 0.5;
    }
    return out;
  }

  const NOTE_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  /** "G3" -> 55 */
  function noteToMidi(name) {
    const m = /^([A-G])(#|b)?(-?\d+)$/.exec(name);
    if (!m) return null;
    let semi = NOTE_SEMITONE[m[1]];
    if (m[2] === '#') semi += 1;
    if (m[2] === 'b') semi -= 1;
    return 12 * (Number(m[3]) + 1) + semi;
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /** 解码 tools/build_samples.py 生成的采样包 */
  async function loadSamplePack(onProgress) {
    const pack = window.VIOLIN_SAMPLES;
    const jobs = [];
    for (const kind of Object.keys(pack.roots)) {
      for (const layer of Object.keys(pack.roots[kind])) {
        for (const note of Object.keys(pack.roots[kind][layer])) {
          jobs.push({ kind, layer, note, b64: pack.roots[kind][layer][note] });
        }
      }
    }
    let done = 0;
    for (const job of jobs) {
      try {
        const buf = await ctx.decodeAudioData(base64ToArrayBuffer(job.b64));
        const midi = noteToMidi(job.note);
        const list = samplePacks.get(job.kind + '|' + job.layer) || [];
        list.push({ midi, hz: midiToHz(midi), note: job.note, buffer: buf });
        list.sort((a, b) => a.midi - b.midi);
        samplePacks.set(job.kind + '|' + job.layer, list);
      } catch (err) {
        console.warn('采样解码失败', job.kind, job.layer, job.note, err);
      }
      done += 1;
      onProgress(done / jobs.length);
    }
    usingSamples = samplePacks.size > 0;
    return usingSamples;
  }

  /** 找到同一音色/力度层里最近的根音 */
  function nearestRoot(kind, layer, midi) {
    let list = samplePacks.get(kind + '|' + layer);
    if (!list || !list.length) list = samplePacks.get(kind + '|' + (layer === 'f' ? 'p' : 'f'));
    if (!list || !list.length) return null;
    let best = list[0];
    for (const item of list) {
      if (Math.abs(item.midi - midi) < Math.abs(best.midi - midi)) best = item;
    }
    return best;
  }

  function bufferKey(stringId, anchor, layer, kind) {
    return stringId + ':' + anchor + ':' + layer + ':' + kind;
  }

  function anchorFreq(stringIdx, anchor) {
    return STRINGS[stringIdx].openHz * Math.pow(2, anchor / 12);
  }

  function nearestAnchor(keyIdx) {
    let best = ANCHORS[0];
    for (const a of ANCHORS) {
      if (Math.abs(a - keyIdx) < Math.abs(best - keyIdx)) best = a;
    }
    return best;
  }

  function layerFor(dyn) {
    return dyn >= 55 ? 'f' : 'p';
  }

  function freqOf(stringIdx, keyIdx) {
    return midiToHz(STRINGS[stringIdx].midi + keyIdx);
  }

  /* ---------------------------------------------------------------- 构建 */

  async function buildSamples(onProgress) {
    const jobs = [];
    STRINGS.forEach((s, si) => {
      ANCHORS.forEach((anchor) => {
        jobs.push({ si, anchor, layer: 'f', kind: 'bow' });
        jobs.push({ si, anchor, layer: 'p', kind: 'bow' });
        jobs.push({ si, anchor, layer: 'f', kind: 'pizz' });
      });
    });

    let done = 0;
    for (const job of jobs) {
      const f = anchorFreq(job.si, job.anchor);
      const data = job.kind === 'bow' ? synthBowed(f, job.layer) : synthPizz(f, job.layer);
      const buf = ctx.createBuffer(1, data.length, SYNTH_RATE);
      buf.copyToChannel(data, 0);
      buffers.set(bufferKey(STRINGS[job.si].id, job.anchor, job.layer, job.kind), buf);
      done += 1;
      onProgress(done / jobs.length);
      // 让出主线程，让进度条真实刷新
      if (done % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }

  function makeImpulse(seconds, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  function buildGraph() {
    bus = ctx.createGain();
    bus.gain.value = 0.85;

    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 320;
    body.Q.value = 1.1;
    body.gain.value = 4.5;

    const body2 = ctx.createBiquadFilter();
    body2.type = 'peaking';
    body2.frequency.value = 2400;
    body2.Q.value = 1.3;
    body2.gain.value = 3.2;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 18;
    comp.ratio.value = 3;
    comp.attack.value = 0.008;
    comp.release.value = 0.24;

    dryGain = ctx.createGain();
    dryGain.gain.value = 0.86;

    wetGain = ctx.createGain();
    wetGain.gain.value = (reverbAmount / 100) * 0.34;

    convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(1.4, 2.4);

    recorderDest = ctx.createMediaStreamDestination();

    vibratoLfo = ctx.createOscillator();
    vibratoLfo.frequency.value = 5.6;
    vibratoLfo.start();

    bus.connect(body).connect(body2).connect(comp);
    comp.connect(dryGain).connect(ctx.destination);
    comp.connect(convolver).connect(wetGain).connect(ctx.destination);
    comp.connect(recorderDest);
  }

  /* ---------------------------------------------------------------- 发声 */

  /** 有键按下时开闸 */
  function openBus() {
    if (!bus) return;
    const t = now();
    bus.gain.cancelScheduledValues(t);
    bus.gain.setTargetAtTime(0.85, t, 0.008);
  }

  /** 所有键都松开后落闸：12ms 内静音，混响尾巴一并切断 */
  function silenceBus() {
    if (!bus) return;
    const t = now();
    bus.gain.cancelScheduledValues(t);
    bus.gain.setTargetAtTime(0.0001, t, 0.012);
  }

  function velocityGain() {
    const n = clamp(dynamics, 0, 100) / 100;
    return 0.1 + 0.8 * Math.pow(n, 1.25);
  }

  function cutoffFor() {
    return 1500 + (clamp(dynamics, 0, 100) / 100) * 6500;
  }

  function now() { return ctx.currentTime; }

  function toneBuffer(stringIdx, keyIdx, mode) {
    const layer = layerFor(dynamics);
    const kind = mode === 'pizz' ? 'pizz' : 'bow';
    const midi = STRINGS[stringIdx].midi + keyIdx;

    if (usingSamples) {
      const root = nearestRoot(kind, layer, midi);
      if (root) return { buf: root.buffer, anchorFreq: root.hz, layer };
      return null;
    }

    const anchor = nearestAnchor(keyIdx);
    const id = STRINGS[stringIdx].id;
    const buf = buffers.get(bufferKey(id, anchor, layer, kind));
    if (buf) return { buf, anchorFreq: anchorFreq(stringIdx, anchor), layer };
    // 力度层缺失时退到另一层，音色类型不能串
    const alt = buffers.get(bufferKey(id, anchor, layer === 'f' ? 'p' : 'f', kind));
    if (alt) return { buf: alt, anchorFreq: anchorFreq(stringIdx, anchor), layer };
    return null;
  }

  function startArco(stringIdx, keyIdx) {
    const tone = toneBuffer(stringIdx, keyIdx, 'arco');
    if (!tone) return;

    const targetHz = freqOf(stringIdx, keyIdx);
    const src = ctx.createBufferSource();
    src.buffer = tone.buf;
    src.loop = true;
    // 泛音：抬高八度并压暗，得到清亮的泛音色
    const octave = harmonic ? 2 : 1;
    src.playbackRate.value = clamp((targetHz * octave) / tone.anchorFreq, 0.5, 2);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const baseCut = harmonic ? Math.min(cutoffFor() * 1.8, 12000) : cutoffFor();
    lp.frequency.value = sordino ? Math.min(baseCut, 1500) : baseCut;
    lp.Q.value = 0.6;

    openBus();
    const gain = ctx.createGain();
    // 弱奏层采样已被归一化到接近满幅，这里按力度层压回去，保留强弱对比
    const layerScale = tone.layer === 'f' ? 1 : 0.6;
    const timbreScale = (harmonic ? 0.55 : 1) * (sordino ? 0.85 : 1);
    const peak = velocityGain() * 0.45 * layerScale * timbreScale;
    const t = now();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.05);

    const vib = ctx.createGain();
    vib.gain.value = vibratoAmount * 0.22;
    vibratoLfo.connect(vib);
    vib.connect(src.detune);

    src.connect(lp).connect(gain).connect(bus);
    src.start(t);

    bowDown = !bowDown;
    paintBow();

    voices.set(stringIdx, {
      mode: 'arco',
      src, lp, gain, vib,
      keyIdx,
      stringIdx,
      anchorHz: tone.anchorFreq,
      startedAt: t
    });
  }

  function startPizz(stringIdx, keyIdx) {
    const tone = toneBuffer(stringIdx, keyIdx, 'pizz');
    if (!tone) return;

    const targetHz = freqOf(stringIdx, keyIdx) * (harmonic ? 2 : 1);
    const src = ctx.createBufferSource();
    src.buffer = tone.buf;
    src.playbackRate.value = clamp(targetHz / tone.anchorFreq, 0.5, 2);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = sordino ? Math.min(cutoffFor(), 1500) : cutoffFor();

    openBus();
    const gain = ctx.createGain();
    gain.gain.value = velocityGain() * 0.6 * (tone.layer === 'f' ? 1 : 0.62)
      * (harmonic ? 0.6 : 1) * (sordino ? 0.85 : 1);

    src.connect(lp).connect(gain).connect(bus);
    const t = now();
    src.start(t);
    src.stop(t + PIZZ_DUR + 0.1);

    bowDown = !bowDown;
    paintBow();

    const prev = voices.get(stringIdx);
    const voice = { mode: 'pizz', src, lp, gain, keyIdx, stringIdx, startedAt: t };
    voices.set(stringIdx, voice);
    src.onended = () => {
      const cur = voices.get(stringIdx);
      if (cur && cur.src === src) voices.delete(stringIdx);
    };
    if (prev && prev !== voice) {
      try {
        prev.gain.gain.cancelScheduledValues(t);
        prev.gain.gain.setTargetAtTime(0.0001, t, 0.02);
      } catch (e) { /* 已结束 */ }
    }
  }

  function attack(stringIdx, keyIdx) {
    const mode = stringModes[stringIdx];

    if (mode === 'pizz') {
      startPizz(stringIdx, keyIdx);
      paintKey(stringIdx, keyIdx, true);
      paintReadout(stringIdx, keyIdx);
      return;
    }

    // 运弓模式下没在拉就不发声；按键即响模式下直接出声
    if (inputMode === 'bow' && !bowingActive) return;

    const current = voices.get(stringIdx);
    const canGlide = bowing === 'legato' && current && current.mode === 'arco' && current.src;

    if (canGlide) {
      const targetHz = freqOf(stringIdx, keyIdx) * (harmonic ? 2 : 1);
      const rate = clamp(targetHz / current.anchorHz, 0.5, 2);
      const t = now();
      current.src.playbackRate.cancelScheduledValues(t);
      current.src.playbackRate.setTargetAtTime(rate, t, 0.045);
      current.lp.frequency.cancelScheduledValues(t);
      current.lp.frequency.setTargetAtTime(cutoffFor(), t, 0.05);
      current.keyIdx = keyIdx;
    } else {
      if (current) stopString(stringIdx);
      startArco(stringIdx, keyIdx);
      if (bowing === 'spiccato') scheduleShortNote(stringIdx, 0.17);
    }

    paintKey(stringIdx, keyIdx, true);
    paintReadout(stringIdx, keyIdx);
  }

  /** 跳弓：不管按多久，音只存在一小段 */
  function scheduleShortNote(stringIdx, seconds) {
    const voice = voices.get(stringIdx);
    if (!voice) return;
    voice.shortTimer = setTimeout(() => {
      if (voices.get(stringIdx) === voice) stopString(stringIdx);
    }, seconds * 1000);
  }

  /** 手指按到弦上：只决定音高。拨弦按下即响，连弓要等运弓 */
  function fingerDown(id, stringIdx, keyIdx) {
    let entry = fingers.get(stringIdx);
    if (!entry) {
      entry = { stack: [] };
      fingers.set(stringIdx, entry);
    }
    // 同一个键再次按下 = 上一次的松开丢了，就地重置这条记录
    entry.stack = entry.stack.filter((f) => f.id !== id);
    entry.stack.push({ id, ki: keyIdx });

    paintKey(stringIdx, keyIdx, true);
    paintReadout(stringIdx, keyIdx);

    if (stringModes[stringIdx] === 'pizz') {
      startPizz(stringIdx, keyIdx);
      return;
    }
    // 运弓模式要等空格；按键即响模式按下就起音
    if (bowingActive || inputMode === 'hold') attack(stringIdx, keyIdx);
  }

  /** 松指：仍有别的指头按着就滑回那个音，否则这根弦停下来 */
  function fingerUp(id) {
    for (const [stringIdx, entry] of fingers) {
      const idx = entry.stack.findIndex((f) => f.id === id);
      if (idx < 0) continue;

      const removed = entry.stack.splice(idx, 1)[0];
      paintKey(stringIdx, removed.ki, false);

      if (entry.stack.length) {
        const top = entry.stack[entry.stack.length - 1];
        paintReadout(stringIdx, top.ki);
        if ((bowingActive || inputMode === 'hold') && stringModes[stringIdx] === 'arco') {
          const voice = voices.get(stringIdx);
          if (voice && voice.mode === 'arco' && bowing === 'legato' && voice.anchorHz) {
            const hz = freqOf(stringIdx, top.ki) * (harmonic ? 2 : 1);
            voice.src.playbackRate.setTargetAtTime(clamp(hz / voice.anchorHz, 0.5, 2), now(), 0.045);
            voice.keyIdx = top.ki;
          } else if (voice) {
            stopString(stringIdx);
            attack(stringIdx, top.ki);
          }
        }
        return;
      }

      fingers.delete(stringIdx);
      stopString(stringIdx);
      if (!voices.size) clearReadout();
      return;
    }
  }

  /** 起弓：空格按下。所有"按着弦"的音同时发声，就像一弓拉过几根弦 */
  function bowStart() {
    if (inputMode !== 'bow' || bowingActive) return;
    bowingActive = true;
    bowStroke += 1;
    bowDown = bowStroke % 2 === 1;
    paintBow();
    paintBowState();
    fingers.forEach((entry, stringIdx) => {
      if (stringModes[stringIdx] !== 'arco') return;
      const top = entry.stack[entry.stack.length - 1];
      if (top) attack(stringIdx, top.ki);
    });
  }

  /** 收弓：空格松开，所有连弓声部立即停止 */
  function bowStop() {
    if (inputMode !== 'bow' || !bowingActive) return;
    bowingActive = false;
    paintBowState();
    [...voices.keys()].forEach((stringIdx) => {
      const voice = voices.get(stringIdx);
      if (voice && voice.mode === 'arco') stopString(stringIdx);
    });
  }

  /** 兜底：某根弦没有手指、或没在运弓却还在响/还亮着，强制清干净 */
  function forceReleaseString(stringIdx) {
    stopString(stringIdx);
    document
      .querySelectorAll('.fkey[data-si="' + stringIdx + '"].is-on')
      .forEach((el) => el.classList.remove('is-on'));
    if (!voices.size) clearReadout();
  }

  function stopString(stringIdx) {
    const voice = voices.get(stringIdx);
    if (!voice) return;
    const t = now();
    try {
      voice.gain.gain.cancelScheduledValues(t);
      voice.gain.gain.setTargetAtTime(0.0001, t, 0.03);
      if (voice.mode === 'pizz') voice.src.stop(t + 0.06);
      else voice.src.stop(t + 0.3);
    } catch (e) { /* 已经停止 */ }
    if (voice.shortTimer) clearTimeout(voice.shortTimer);
    if (voice.vib) {
      try { voice.vib.disconnect(); } catch (e) { /* noop */ }
    }
    voices.delete(stringIdx);
    if (!voices.size) silenceBus();
  }

  function stopAll() {
    fingers.clear();
    bowingActive = false;
    [...voices.keys()].forEach(stopString);
    silenceBus();
    paintBowState();
    document.querySelectorAll('.fkey.is-on').forEach((el) => el.classList.remove('is-on'));
    clearReadout();
  }

  /* ---------------------------------------------------------------- 界面 */

  function paintKey(stringIdx, keyIdx, on) {
    const el = els.fingerboard.querySelector(
      '.fkey[data-si="' + stringIdx + '"][data-ki="' + keyIdx + '"]'
    );
    if (el) el.classList.toggle('is-on', on);
  }

  function paintBowState() {
    if (!els.bowState) return;
    if (inputMode === 'hold') {
      els.bowState.textContent = '按键即响';
      els.bowState.classList.add('is-bowing');
      els.bowState.classList.remove('is-idle');
      return;
    }
    els.bowState.textContent = bowingActive ? '运弓中' : '待运弓';
    els.bowState.classList.toggle('is-bowing', bowingActive);
    els.bowState.classList.toggle('is-idle', !bowingActive);
  }

  /** 切换输入模式（两种手感都在，随时可切） */
  function setInputMode(mode) {
    if (mode !== 'bow' && mode !== 'hold') return;
    inputMode = mode;
    try { localStorage.setItem(INPUT_KEY, mode); } catch (e) { /* 隐私模式 */ }
    if (els.inputMode) {
      els.inputMode.querySelectorAll('.seg').forEach((btn) => {
        const on = btn.dataset.input === mode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    stopAll();
    paintBowState();
    toast(mode === 'bow' ? '空格运弓 · 字母按弦' : '按住琴键即发声');
  }

  function paintBow() {
    els.bowArrow.textContent = bowDown ? '↓' : '↑';
    els.bowText.textContent = bowDown ? '下弓' : '上弓';
  }

  function paintReadout(stringIdx, keyIdx) {
    const s = STRINGS[stringIdx];
    const midi = s.midi + keyIdx;
    const hz = midiToHz(midi);
    els.noteName.textContent = noteName(midi);
    els.noteFreq.textContent = hz.toFixed(1) + ' Hz';
    els.stringName.textContent = s.id + ' 弦 · 第 ' + keyIdx + ' 半音';
  }

  function clearReadout() {
    els.noteName.textContent = '♪';
    els.noteFreq.textContent = '等待触弦';
    els.stringName.textContent = '按住键盘上的琴键开始';
  }

  function paintDynamics() {
    const v = clamp(dynamics, 0, 100);
    els.dynValue.textContent = String(Math.round(v));
    els.dynOut.textContent = String(Math.round(v));
    els.dynFill.style.width = v + '%';
    els.dynamics.value = String(Math.round(v));
    if (voices.size) {
      voices.forEach((voice) => {
        if (voice.lp) voice.lp.frequency.setTargetAtTime(cutoffFor(), now(), 0.05);
        if (voice.mode === 'pizz' && voice.gain) voice.gain.gain.setTargetAtTime(velocityGain() * 0.72, now(), 0.04);
      });
    }
  }

  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('is-show'), 2200);
  }

  function renderFingerboard() {
    const frag = document.createDocumentFragment();
    STRINGS.forEach((s, si) => {
      s.labels.forEach((label, ki) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'fkey';
        btn.dataset.si = String(si);
        btn.dataset.ki = String(ki);
        const midi = s.midi + ki;
        btn.setAttribute('aria-label', s.id + ' 弦 ' + noteName(midi));
        btn.innerHTML = '<span class="fkey-note">' + noteName(midi) + '</span>' +
                        '<span class="fkey-key">' + label + '</span>';
        btn.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          if (!ready) return;
          if (ctx.state === 'suspended') ctx.resume();
          fingerDown('ptr:' + si + ':' + ki, si, ki);
        });
        const up = () => fingerUp('ptr:' + si + ':' + ki);
        btn.addEventListener('pointerup', up);
        btn.addEventListener('pointerleave', up);
        btn.addEventListener('pointercancel', up);
        frag.appendChild(btn);
      });
    });
    els.fingerboard.textContent = '';
    els.fingerboard.appendChild(frag);

    els.legend.textContent = '';
    STRINGS.forEach((s) => {
      const span = document.createElement('span');
      span.className = 'legend-item';
      span.innerHTML = '<b>' + s.id + '</b> ' + Math.round(s.openHz) + ' Hz';
      els.legend.appendChild(span);
    });
  }

  function paintStringChips() {
    if (!els.stringChips) return;
    els.stringChips.querySelectorAll('.chip').forEach((chip) => {
      const si = Number(chip.dataset.si);
      const isPizz = stringModes[si] === 'pizz';
      chip.classList.toggle('is-pizz', isPizz);
      chip.setAttribute('aria-pressed', isPizz ? 'true' : 'false');
      const label = chip.querySelector('span');
      if (label) label.textContent = isPizz ? '拨弦' : '连弓';
    });

    const allArco = stringModes.every((m) => m === 'arco');
    const allPizz = stringModes.every((m) => m === 'pizz');
    els.articulation.querySelectorAll('.seg').forEach((btn) => {
      const on = (btn.dataset.mode === 'arco' && allArco) || (btn.dataset.mode === 'pizz' && allPizz);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /** 全部弦一起切换 */
  function setArticulation(mode) {
    stringModes.fill(mode);
    fingers.clear();
    stopAll();
    paintStringChips();
    toast(mode === 'arco' ? '全部弦：连弓' : '全部弦：拨弦');
  }

  /** 只切换一根弦：这样一根弦拨弦、另一根弦连弓可以同时进行 */
  function toggleStringMode(si) {
    stringModes[si] = stringModes[si] === 'arco' ? 'pizz' : 'arco';
    stopString(si);
    paintStringChips();
    toast(STRINGS[si].id + ' 弦：' + (stringModes[si] === 'pizz' ? '拨弦' : '连弓'));
  }

  function setBowing(mode) {
    bowing = mode;
    els.bowing.querySelectorAll('.seg').forEach((btn) => {
      const on = btn.dataset.bowing === mode;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    stopAll();
    toast({ legato: '连弓：同弦换音滑过去', detache: '分弓：每个音重新起弓', spiccato: '跳弓：短促有弹性' }[mode] || mode);
  }

  function setSwitch(which) {
    if (which === 'harmonic') harmonic = !harmonic;
    else sordino = !sordino;
    els.harmonicBtn.setAttribute('aria-pressed', harmonic ? 'true' : 'false');
    els.sordinoBtn.setAttribute('aria-pressed', sordino ? 'true' : 'false');
    toast(which === 'harmonic'
      ? (harmonic ? '泛音：高八度、清亮' : '泛音：关')
      : (sordino ? '弱音器：暗而柔' : '弱音器：关'));
  }

  function setVibrato(value) {
    const val = clamp(Math.round(value), 0, 100);
    vibratoAmount = val / 100;
    els.vibrato.value = String(val);
    els.vibOut.textContent = String(val);
    voices.forEach((voice) => {
      if (voice.vib) voice.vib.gain.setTargetAtTime(vibratoAmount * 0.22, now(), 0.05);
    });
  }

  function renderStringChips() {
    if (!els.stringChips) return;
    els.stringChips.textContent = '';
    STRINGS.forEach((s, si) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.si = String(si);
      btn.innerHTML = '<b>' + s.id + '</b><span>连弓</span>';
      btn.addEventListener('click', () => toggleStringMode(si));
      els.stringChips.appendChild(btn);
    });
    paintStringChips();
  }

  /* ---------------------------------------------------------------- 示范 */

  const DEMO = [
    { s: 1, k: 0, at: 0.00, dur: 0.75 },
    { s: 1, k: 2, at: 0.75, dur: 0.45 },
    { s: 1, k: 4, at: 1.20, dur: 0.45 },
    { s: 2, k: 2, at: 1.65, dur: 0.60 },
    { s: 2, k: 0, at: 2.25, dur: 0.45 },
    { s: 1, k: 0, at: 2.70, dur: 0.90 },
    { s: 0, k: 4, at: 3.60, dur: 0.50 },
    { s: 0, k: 2, at: 4.10, dur: 0.50 },
    { s: 0, k: 0, at: 4.60, dur: 1.40 }
  ];

  function playDemo() {
    if (!ready) return;
    if (demoTimers.length) {
      demoTimers.forEach(clearTimeout);
      demoTimers = [];
      stopAll();
      els.demoLabel.textContent = '试听';
      els.demoBtn.classList.remove('is-on');
      return;
    }
    if (ctx.state === 'suspended') ctx.resume();
    els.demoLabel.textContent = '停止';
    els.demoBtn.classList.add('is-on');
    const prevModes = stringModes.slice();
    stringModes.fill('arco');
    bowStart();

    DEMO.forEach((n) => {
      const id = 'demo:' + n.s + ':' + n.k + ':' + n.at;
      demoTimers.push(setTimeout(() => fingerDown(id, n.s, n.k), n.at * 1000));
      demoTimers.push(setTimeout(() => fingerUp(id), (n.at + n.dur) * 1000));
    });
    demoTimers.push(setTimeout(() => {
      demoTimers = [];
      bowStop();
      stringModes.splice(0, stringModes.length, ...prevModes);
      els.demoLabel.textContent = '试听';
      els.demoBtn.classList.remove('is-on');
    }, (DEMO[DEMO.length - 1].at + DEMO[DEMO.length - 1].dur + 0.3) * 1000));
  }

  /* ---------------------------------------------------------------- 录音 */

  function toggleRecord() {
    if (!ready) return;
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      toast('当前浏览器不支持录音');
      return;
    }
    try {
      mediaRecorder = new MediaRecorder(recorderDest.stream, { mimeType: 'audio/webm' });
    } catch (e) {
      toast('当前浏览器不支持录音');
      return;
    }
    recordedChunks = [];
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'violin-' + new Date().toISOString().replace(/[:.]/g, '-') + '.webm';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      els.recordBtn.classList.remove('is-on');
      els.recordLabel.textContent = '录音';
      toast('已导出录音');
    };
    mediaRecorder.start();
    els.recordBtn.classList.add('is-on');
    els.recordLabel.textContent = '停止';
    toast('开始录音');
  }

  /* ---------------------------------------------------------------- 事件 */

  function bindEvents() {
    els.startBtn.addEventListener('click', () => enterRoom());
    els.helpBtn.addEventListener('click', () => els.helpModal.classList.add('is-open'));
    els.helpClose.addEventListener('click', () => els.helpModal.classList.remove('is-open'));
    els.helpModal.addEventListener('click', (ev) => {
      if (ev.target === els.helpModal) els.helpModal.classList.remove('is-open');
    });
    els.demoBtn.addEventListener('click', playDemo);
    els.recordBtn.addEventListener('click', toggleRecord);

    els.articulation.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.seg');
      if (btn) setArticulation(btn.dataset.mode);
    });

    els.inputMode.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.seg');
      if (btn) setInputMode(btn.dataset.input);
    });

    els.bowing.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.seg');
      if (btn) setBowing(btn.dataset.bowing);
    });

    els.harmonicBtn.addEventListener('click', () => setSwitch('harmonic'));
    els.sordinoBtn.addEventListener('click', () => setSwitch('sordino'));

    els.dynamics.addEventListener('input', () => {
      dynamics = Number(els.dynamics.value);
      paintDynamics();
    });

    els.vibrato.addEventListener('input', () => setVibrato(Number(els.vibrato.value)));

    els.reverb.addEventListener('input', () => {
      reverbAmount = clamp(Number(els.reverb.value), 0, 100);
      els.revOut.textContent = String(Math.round(reverbAmount));
      if (wetGain) wetGain.gain.setTargetAtTime((reverbAmount / 100) * 0.34, now(), 0.06);
    });

    window.addEventListener('keydown', (ev) => {
      if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
      if (ev.key === 'Escape') {
        stopAll();
        els.helpModal.classList.remove('is-open');
        return;
      }
      if (ev.code === 'Space') {
        ev.preventDefault();
        bowStart();
        return;
      }
      if (ev.code === 'Tab') {
        ev.preventDefault();
        setInputMode(inputMode === 'bow' ? 'hold' : 'bow');
        return;
      }
      if (ev.code === 'BracketLeft') { ev.preventDefault(); setBowing('legato'); return; }
      if (ev.code === 'BracketRight') { ev.preventDefault(); setBowing('detache'); return; }
      if (ev.code === 'Backslash') { ev.preventDefault(); setBowing('spiccato'); return; }
      if (ev.code === 'Minus') { ev.preventDefault(); setSwitch('harmonic'); return; }
      if (ev.code === 'Equal') { ev.preventDefault(); setSwitch('sordino'); return; }
      if (ev.code === 'Backquote') {
        ev.preventDefault();
        setArticulation(stringModes.every((m) => m === 'pizz') ? 'arco' : 'pizz');
        return;
      }
      if (ev.altKey) {
        const idx = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(ev.code);
        if (idx >= 0) {
          ev.preventDefault();
          toggleStringMode(idx);
          return;
        }
      }
      if (ev.code === 'ArrowLeft' || ev.code === 'ArrowRight') {
        ev.preventDefault();
        setVibrato(Number(els.vibrato.value) + (ev.code === 'ArrowRight' ? 6 : -6));
        return;
      }
      if (ev.code === 'ArrowUp') {
        ev.preventDefault();
        dynamics = clamp(dynamics + 4, 0, 100);
        paintDynamics();
        return;
      }
      if (ev.code === 'ArrowDown') {
        ev.preventDefault();
        dynamics = clamp(dynamics - 4, 0, 100);
        paintDynamics();
        return;
      }
      if (ev.repeat) return;
      if (ev.shiftKey) {
        dynamics = clamp(dynamics + 8, 0, 100);
        paintDynamics();
      }
      const hit = KEY_TO_NOTE.get(ev.code);
      if (!hit) return;
      if (!ready) return;
      ev.preventDefault();
      if (ctx.state === 'suspended') ctx.resume();
      fingerDown(ev.code, hit[0], hit[1]);
    });

    window.addEventListener('keyup', (ev) => {
      if (ev.code === 'Space') {
        ev.preventDefault();
        bowStop();
        return;
      }
      const hit = KEY_TO_NOTE.get(ev.code);
      if (!hit) return;
      fingerUp(ev.code);
    });

    window.addEventListener('blur', stopAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopAll();
    });
    window.addEventListener('pagehide', stopAll);
    // 指针在按钮外松开时也要能收尾
    window.addEventListener('pointerup', () => {
      [...fingers.values()].forEach((entry) => {
        entry.stack
          .filter((f) => f.id.startsWith('ptr:'))
          .forEach((f) => fingerUp(f.id));
      });
    });
    window.addEventListener('pointerdown', () => {
      if (ready && ctx && ctx.state === 'suspended') ctx.resume();
    }, { passive: true });
  }

  async function enterRoom() {
    if (!ready) return;
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (e) { /* noop */ }
    }
    started = true;
    els.splash.classList.add('is-gone');
    toast('按住空格运弓 · 按住字母键按弦');
  }

  function setStatus(text) {
    els.loadText.textContent = text;
  }

  function setProgress(p) {
    els.loadFill.style.width = Math.round(clamp(p, 0, 1) * 100) + '%';
  }

  /* ---------------------------------------------------------------- 启动 */

  async function boot() {
    renderFingerboard();
    renderStringChips();
    paintDynamics();
    paintBow();
    try {
      const saved = localStorage.getItem(INPUT_KEY);
      if (saved === 'hold' || saved === 'bow') inputMode = saved;
    } catch (e) { /* 隐私模式 */ }
    if (els.inputMode) {
      els.inputMode.querySelectorAll('.seg').forEach((btn) => {
        const on = btn.dataset.input === inputMode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    paintBowState();
    setStatus('正在准备音频引擎…');

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      setStatus('当前浏览器不支持 Web Audio');
      return;
    }
    ctx = new AudioCtx();
    buildGraph();

    try {
      const progress = (p) => {
        setProgress(p);
        setStatus('正在装载琴弦… ' + Math.round(p * 100) + '%');
      };
      const hasPack = window.VIOLIN_SAMPLES && window.VIOLIN_SAMPLES.roots;
      if (hasPack) {
        await loadSamplePack(progress);
      } else {
        await buildSamples(progress);
      }
    } catch (err) {
      console.error(err);
      setStatus('音色生成失败：' + err.message);
      return;
    }

    ready = true;
    setProgress(1);
    setStatus('准备就绪');
    // 挂音看门狗：任何没有被按住的弦都必须停下来
    setInterval(() => {
      if (voices.size) {
        [...voices.keys()].forEach((stringIdx) => {
          const voice = voices.get(stringIdx);
          const noFinger = !fingers.has(stringIdx);
          const arcoWithoutBow = inputMode === 'bow' && voice && voice.mode === 'arco' && !bowingActive;
          if (noFinger || arcoWithoutBow) forceReleaseString(stringIdx);
        });
      }
      // 界面残留：亮着但没有手指按着
      document.querySelectorAll('.fkey.is-on').forEach((el) => {
        const si = Number(el.dataset.si);
        const ki = Number(el.dataset.ki);
        const entry = fingers.get(si);
        if (!entry || !entry.stack.some((f) => f.ki === ki)) el.classList.remove('is-on');
      });
    }, 150);
    els.startBtn.disabled = false;
    bindEvents();
  }

  // 供自动化测试与调试使用
  window.__violin = {
    isReady: () => ready,
    ctxState: () => (ctx ? ctx.state : 'none'),
    voiceCount: () => voices.size,
    sampleCount: () => (usingSamples
      ? [...samplePacks.values()].reduce((n, list) => n + list.length, 0)
      : buffers.size),
    source: () => (usingSamples ? 'samples' : 'synth'),
    busGain: () => (bus ? bus.gain.value : -1),
    press: (si, ki) => fingerDown('dbg:' + si + ':' + ki, si, ki),
    release: (si, ki) => fingerUp('dbg:' + si + ':' + ki),
    held: () => [...fingers.values()].reduce((n, e) => n + e.stack.length, 0),
    setInputMode,
    inputMode: () => inputMode,
    bowing: () => bowingActive,
    bowStart,
    bowStop,
    releaseAll: stopAll,
    setArticulation,
    toggleStringMode,
    setBowing,
    setSwitch,
    setVibrato,
    config: () => ({
      dynamics,
      vibrato: vibratoAmount,
      reverb: reverbAmount,
      inputMode,
      articulation: stringModes.slice(),
      bowing,
      harmonic,
      sordino
    })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
