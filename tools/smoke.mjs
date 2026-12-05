/* 无头浏览器冒烟测试：真的把琴拉响一遍，而不只是检查文件是否存在。
 * 由 .github/workflows/verify.yml 在 ubuntu + chromium 上执行。 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = process.cwd();
const pageUrl = pathToFileURL(path.join(root, 'index.html')).href;
const errors = [];
const checks = {};

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const browser = await chromium.launch({
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--no-sandbox'
  ]
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
  });
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

  await page.goto(pageUrl, { waitUntil: 'load' });

  // 1. 合成引擎启动完成
  await page.waitForFunction(() => window.__violin && window.__violin.isReady(), null, { timeout: 90000 });
  checks.samples = await page.evaluate(() => window.__violin.sampleCount());
  checks.source = await page.evaluate(() => window.__violin.source());
  // 合成引擎是 48 个；真实采样包是 42 个（11 个根音 × 2 层 × 2 音色，其中拨弦少一个根音）
  assert(checks.samples >= 40, '音色数量异常: ' + checks.samples + ' (' + checks.source + ')');

  // 2. 进入琴房
  await page.click('#startBtn');
  await page.waitForFunction(
    () => document.querySelector('#splash').classList.contains('is-gone'),
    null,
    { timeout: 15000 }
  );
  checks.splashHidden = true;

  // 3. 按住琴键发声，读数更新
  await page.keyboard.down('1');
  await page.waitForTimeout(400);
  checks.single = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    bus: Number(window.__violin.busGain().toFixed(3)),
    note: document.querySelector('#noteName').textContent.trim(),
    freq: document.querySelector('#noteFreq').textContent.trim(),
    string: document.querySelector('#stringName').textContent.trim(),
    ctx: window.__violin.ctxState()
  }));
  assert(checks.single.voices >= 1, '按键后没有任何发声');
  assert(/^[A-G]#?\d$/.test(checks.single.note), '音名没有更新: ' + checks.single.note);
  assert(/Hz$/.test(checks.single.freq), '频率没有更新: ' + checks.single.freq);

  // 4. 同弦换键 = 滑音（仍是同一个 voice）
  await page.keyboard.down('4');
  await page.waitForTimeout(300);
  checks.glide = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    note: document.querySelector('#noteName').textContent.trim()
  }));
  assert(checks.glide.voices === checks.single.voices, '同弦换键时 voice 数量应该保持 1');
  assert(checks.glide.note !== checks.single.note, '同弦换键后音名没有变化');

  // 5. 双弦同时发声
  await page.keyboard.down('q');
  await page.waitForTimeout(300);
  checks.poly = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.poly >= 2, '双音发声失败，voice 数 = ' + checks.poly);

  // 6. 留一张能用的截图（发声状态）
  await page.screenshot({ path: 'tools/shot-hero.png', fullPage: true });
  checks.screenshot = 'tools/shot-hero.png';

  // 7. 松开后静音
  await page.keyboard.up('q');
  await page.keyboard.up('4');
  await page.keyboard.up('1');
  await page.waitForTimeout(600);
  checks.afterRelease = await page.evaluate(() => window.__violin.voiceCount());
  checks.busAfterRelease = await page.evaluate(() => Number(window.__violin.busGain().toFixed(4)));
  assert(checks.afterRelease === 0, '松键后仍有 voice 残留: ' + checks.afterRelease);
  assert(checks.busAfterRelease < 0.01, '松开按键后总线没有静音: ' + checks.busAfterRelease);

  // 7b. 长按 3 秒再松开：必须停音、必须复位高亮
  await page.keyboard.down('1');
  await page.waitForTimeout(3000);
  await page.keyboard.up('1');
  await page.waitForTimeout(500);
  checks.longHold = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    bus: Number(window.__violin.busGain().toFixed(4)),
    lit: document.querySelectorAll('.fkey.is-on').length
  }));
  assert(checks.longHold.voices === 0, '长按后松开仍有 voice: ' + checks.longHold.voices);
  assert(checks.longHold.lit === 0, '长按后松开仍有键高亮: ' + checks.longHold.lit);

  // 7c. 同弦叠键：松开先按下的那个，它的高亮必须灭掉
  await page.keyboard.down('1');
  await page.keyboard.down('3');
  await page.waitForTimeout(300);
  await page.keyboard.up('1');
  await page.waitForTimeout(300);
  checks.stacked = await page.evaluate(() => ({
    lit: [...document.querySelectorAll('.fkey.is-on')].map((el) => el.dataset.ki),
    voices: window.__violin.voiceCount()
  }));
  assert(!checks.stacked.lit.includes('0'), '松开后第一个键仍然高亮: ' + checks.stacked.lit.join(','));
  await page.keyboard.up('3');
  await page.waitForTimeout(500);
  checks.stackedAfter = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.stackedAfter === 0, '叠键松开后仍有 voice: ' + checks.stackedAfter);

  // 7d. 按住时窗口失焦（真实场景：切标签页）必须全部停下
  await page.keyboard.down('1');
  await page.waitForTimeout(200);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(500);
  checks.blurred = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    held: window.__violin.held(),
    lit: document.querySelectorAll('.fkey.is-on').length
  }));
  assert(checks.blurred.voices === 0, '失焦后仍有 voice: ' + checks.blurred.voices);
  assert(checks.blurred.lit === 0, '失焦后仍有键高亮: ' + checks.blurred.lit);
  await page.keyboard.up('1');

  // 7e. 同一个键连续按两次（模拟上一次 keyup 丢失）不能被永久挡住
  await page.keyboard.down('1');
  await page.keyboard.down('1');
  await page.waitForTimeout(200);
  checks.duplicatePress = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    held: window.__violin.held()
  }));
  assert(checks.duplicatePress.held === 1, '重复按下后按键表应只有 1 条: ' + checks.duplicatePress.held);
  assert(checks.duplicatePress.voices === 1, '重复按下后应只有 1 个 voice');
  await page.keyboard.up('1');
  await page.waitForTimeout(400);
  checks.afterDuplicate = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.afterDuplicate === 0, '重复按下后松开仍有 voice: ' + checks.afterDuplicate);

  // 8. 拨弦模式：按下不松开（拨弦是瞬时音，松开就会在 30ms 内淡出）
  await page.click('[data-mode="pizz"]');
  const pizzKey = page.locator('.fkey[data-si="1"][data-ki="4"]');
  await pizzKey.dispatchEvent('pointerdown');
  await page.waitForTimeout(200);
  checks.pizz = await page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    articulation: window.__violin.config().articulation
  }));
  assert(checks.pizz.articulation === 'pizz', '拨弦模式没有切换');
  assert(checks.pizz.voices >= 1, '拨弦没有发声');
  await pizzKey.dispatchEvent('pointerup');

  // 9. 拨弦键 ` 切回连弓
  await page.keyboard.press('Backquote');
  await page.waitForTimeout(150);
  checks.toggle = await page.evaluate(() => window.__violin.config().articulation);
  assert(checks.toggle === 'arco', '反引号没有切回连弓');

  // 10. 录音按钮可用（不实际保存文件）
  checks.hasRecorder = await page.evaluate(() => typeof MediaRecorder !== 'undefined');

  // 11. 布局无横向溢出
  checks.overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert(checks.overflow <= 1, '页面横向溢出 ' + checks.overflow + 'px');

  // 12. 移动端也能铺开
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  checks.mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert(checks.mobileOverflow <= 1, '移动端横向溢出 ' + checks.mobileOverflow + 'px');
  await page.screenshot({ path: 'tools/shot-mobile.png', fullPage: true });
} finally {
  await browser.close();
}

const fatal = errors.filter((e) => !/favicon/i.test(e));
if (fatal.length) {
  throw new Error('页面有报错：\n' + fatal.join('\n'));
}

console.log('✅ 冒烟测试通过');
console.log(JSON.stringify(checks, null, 2));
