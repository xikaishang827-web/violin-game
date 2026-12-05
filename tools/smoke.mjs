/* 无头浏览器冒烟测试：真的把琴拉响一遍。
 * 输入模型是「空格运弓 + 字母按弦」，所以每一步都围绕这个来断言：
 * 只按弦不该出声，按住空格才出声，松开空格必须静音。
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
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox']
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('console.error: ' + msg.text());
  });
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

  await page.goto(pageUrl, { waitUntil: 'load' });

  // 1. 音色就绪
  await page.waitForFunction(() => window.__violin && window.__violin.isReady(), null, { timeout: 90000 });
  checks.samples = await page.evaluate(() => window.__violin.sampleCount());
  checks.source = await page.evaluate(() => window.__violin.source());
  assert(checks.samples >= 40, '音色数量异常: ' + checks.samples + ' (' + checks.source + ')');

  // 开始界面单独留一张图
  await page.screenshot({ path: 'tools/shot-splash.png', fullPage: false });

  await page.click('#startBtn');
  await page.waitForFunction(
    () => document.querySelector('#splash').classList.contains('is-gone'),
    null,
    { timeout: 15000 }
  );

  const snap = () => page.evaluate(() => ({
    voices: window.__violin.voiceCount(),
    held: window.__violin.held(),
    bowing: window.__violin.bowing(),
    bus: Number(window.__violin.busGain().toFixed(4)),
    note: document.querySelector('#noteName').textContent.trim(),
    lit: [...document.querySelectorAll('.fkey.is-on')].map((el) => el.dataset.ki),
    bowState: document.querySelector('#bowState').textContent.trim()
  }));

  // 2. 只按弦、不运弓：不出声，但键要亮
  await page.keyboard.down('1');
  await page.waitForTimeout(250);
  checks.fingerOnly = await snap();
  assert(checks.fingerOnly.voices === 0, '不运弓时按弦不应发声，实际 voices=' + checks.fingerOnly.voices);
  assert(checks.fingerOnly.lit.includes('0'), '按弦后琴键应高亮');
  assert(checks.fingerOnly.note === 'E5', '按弦后读数应为 E5，实际 ' + checks.fingerOnly.note);

  // 3. 单独按空格（没有按弦）：也不该有声
  await page.keyboard.up('1');
  await page.keyboard.down('Space');
  await page.waitForTimeout(200);
  checks.bowOnly = await snap();
  assert(checks.bowOnly.voices === 0, '没有按弦时空运弓不应发声');
  assert(checks.bowOnly.bowing === true, '空格应进入运弓状态');
  assert(/运弓中/.test(checks.bowOnly.bowState), '界面没有显示运弓中: ' + checks.bowOnly.bowState);

  // 4. 空格 + 空弦键 = 空弦音
  await page.keyboard.down('1');
  await page.waitForTimeout(300);
  checks.openString = await snap();
  assert(checks.openString.voices === 1, '空格+1 应该发声');
  assert(checks.openString.note === 'E5', '空弦应是 E5，实际 ' + checks.openString.note);
  assert(checks.openString.bus > 0.5, '总线应打开，实际 ' + checks.openString.bus);

  // 5. 松开空格：声音必须停，但仍按着弦
  await page.keyboard.up('Space');
  await page.waitForTimeout(300);
  checks.bowRelease = await snap();
  assert(checks.bowRelease.voices === 0, '松开空格仍有声音: ' + checks.bowRelease.voices);
  assert(checks.bowRelease.lit.includes('0'), '松开空格不应松开手指');
  assert(/待运弓/.test(checks.bowRelease.bowState), '界面没有回到待运弓');

  // 6. 再次运弓：同一个按着的弦重新响
  await page.keyboard.down('Space');
  await page.waitForTimeout(250);
  checks.bowAgain = await snap();
  assert(checks.bowAgain.voices === 1, '重新运弓应恢复声音');

  // 7. 同弦换指：连弓下滑音，仍是同一个 voice
  await page.keyboard.down('4');
  await page.waitForTimeout(250);
  checks.glide = await snap();
  assert(checks.glide.voices === 1, '同弦换指应保持 1 个 voice');
  assert(checks.glide.note !== 'E5', '换指后音名应变化，实际还是 ' + checks.glide.note);

  // 8. 不同弦一起按：一弓拉过多根弦 = 双音
  await page.keyboard.down('q');
  await page.waitForTimeout(250);
  checks.doubleStop = await snap();
  assert(checks.doubleStop.voices >= 2, '双弦应同时发声，实际 ' + checks.doubleStop.voices);

  // 9. 截图（运弓中、多弦按住）
  await page.screenshot({ path: 'tools/shot-hero.png', fullPage: true });
  checks.screenshot = 'tools/shot-hero.png';

  await page.keyboard.up('q');
  await page.keyboard.up('4');
  await page.keyboard.up('1');
  await page.keyboard.up('Space');
  await page.waitForTimeout(400);

  // 10. 长按 3 秒后松开空格：必须停音、复位高亮
  await page.keyboard.down('1');
  await page.keyboard.down('Space');
  await page.waitForTimeout(3000);
  await page.keyboard.up('Space');
  await page.keyboard.up('1');
  await page.waitForTimeout(400);
  checks.longHold = await snap();
  assert(checks.longHold.voices === 0, '长按后松开仍有 voice: ' + checks.longHold.voices);
  assert(checks.longHold.lit.length === 0, '长按后松开仍有键高亮: ' + checks.longHold.lit.join(','));
  assert(checks.longHold.bus < 0.01, '长按后总线没有静音: ' + checks.longHold.bus);

  // 11. 同弦叠指：松开先按下的那个，它的高亮必须灭掉
  await page.keyboard.down('Space');
  await page.keyboard.down('1');
  await page.keyboard.down('3');
  await page.waitForTimeout(250);
  await page.keyboard.up('1');
  await page.waitForTimeout(250);
  checks.stacked = await snap();
  assert(!checks.stacked.lit.includes('0'), '松开后第一个指位仍然高亮: ' + checks.stacked.lit.join(','));
  await page.keyboard.up('3');
  await page.keyboard.up('Space');
  await page.waitForTimeout(300);

  // 12. 运弓中窗口失焦：全部停下
  await page.keyboard.down('Space');
  await page.keyboard.down('1');
  await page.waitForTimeout(200);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(400);
  checks.blurred = await snap();
  assert(checks.blurred.voices === 0, '失焦后仍有 voice: ' + checks.blurred.voices);
  assert(checks.blurred.lit.length === 0, '失焦后仍有键高亮');
  await page.keyboard.up('Space');
  await page.keyboard.up('1');

  // 13. 同一个键连按两次（模拟 keyup 丢失）不能被永久挡住
  await page.keyboard.down('Space');
  await page.keyboard.down('1');
  await page.keyboard.down('1');
  await page.waitForTimeout(200);
  checks.duplicatePress = await snap();
  assert(checks.duplicatePress.held === 1, '重复按下后手指表应只有 1 条: ' + checks.duplicatePress.held);
  await page.keyboard.up('1');
  await page.keyboard.up('Space');
  await page.waitForTimeout(300);

  // 14. 拨弦不需要运弓：按下即响
  await page.evaluate(() => window.__violin.toggleStringMode(0));   // E 弦拨弦
  await page.waitForTimeout(150);
  await page.keyboard.down('1');
  await page.waitForTimeout(250);
  checks.pizzNoBow = await snap();
  assert(checks.pizzNoBow.voices >= 1, '拨弦应当按下即响，不需要空格');
  await page.keyboard.up('1');

  // 15. 一根弦拨、一根弦拉，同时发声
  await page.keyboard.down('1');      // E 弦拨
  await page.keyboard.down('Space');  // 运弓
  await page.keyboard.down('q');      // A 弦拉
  await page.waitForTimeout(300);
  checks.mixed = await page.evaluate(() => ({
    modes: window.__violin.config().articulation,
    voices: window.__violin.voiceCount()
  }));
  assert(checks.mixed.modes[0] === 'pizz' && checks.mixed.modes[1] === 'arco',
    '每根弦的奏法没有独立: ' + checks.mixed.modes);
  assert(checks.mixed.voices >= 2, '拨弦+连弓没有同时发声: ' + checks.mixed.voices);
  await page.keyboard.up('q');
  await page.keyboard.up('Space');
  await page.keyboard.up('1');
  await page.evaluate(() => window.__violin.toggleStringMode(0));
  await page.waitForTimeout(300);

  // 15b. 两种输入模式共存：Tab 切到"按键即响"，不按空格也发声
  await page.keyboard.press('Tab');
  await page.waitForTimeout(150);
  checks.modeHold = await page.evaluate(() => window.__violin.config().inputMode);
  assert(checks.modeHold === 'hold', 'Tab 没有切到按键即响模式: ' + checks.modeHold);
  await page.keyboard.down('1');
  await page.waitForTimeout(250);
  checks.holdSound = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.holdSound >= 1, '按键即响模式下按弦应有声，实际 ' + checks.holdSound);
  await page.keyboard.up('1');
  await page.waitForTimeout(300);
  checks.holdAfterRelease = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.holdAfterRelease === 0, '按键即响模式松开后仍有余音');

  await page.keyboard.press('Tab');
  await page.waitForTimeout(150);
  checks.modeBow = await page.evaluate(() => window.__violin.config().inputMode);
  assert(checks.modeBow === 'bow', 'Tab 没有切回运弓模式: ' + checks.modeBow);
  await page.keyboard.down('1');
  await page.waitForTimeout(250);
  checks.bowModeSilent = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.bowModeSilent === 0, '切回运弓模式后只按弦不应有声');
  await page.keyboard.up('1');
  await page.waitForTimeout(200);

  // 16. 弓法快捷键：] 分弓、\ 跳弓、[ 连弓
  await page.keyboard.press('BracketRight');
  await page.waitForTimeout(120);
  checks.bowingDetache = await page.evaluate(() => window.__violin.config().bowing);
  await page.keyboard.press('Backslash');
  await page.waitForTimeout(120);
  checks.bowingSpiccato = await page.evaluate(() => window.__violin.config().bowing);
  assert(checks.bowingDetache === 'detache', '] 没有切到分弓');
  assert(checks.bowingSpiccato === 'spiccato', '\\ 没有切到跳弓');

  // 17. 跳弓是短音：按住空格+弦，0.45s 后应自动收声
  await page.keyboard.down('Space');
  await page.keyboard.down('1');
  await page.waitForTimeout(450);
  checks.spiccato = await page.evaluate(() => window.__violin.voiceCount());
  assert(checks.spiccato === 0, '跳弓应该是短音，却还在响: ' + checks.spiccato);
  await page.keyboard.up('1');
  await page.keyboard.up('Space');
  await page.keyboard.press('BracketLeft');
  await page.waitForTimeout(120);
  checks.bowingLegato = await page.evaluate(() => window.__violin.config().bowing);
  assert(checks.bowingLegato === 'legato', '[ 没有切回连弓');

  // 18. 泛音 / 弱音器快捷键
  await page.keyboard.press('Minus');
  await page.keyboard.press('Equal');
  await page.waitForTimeout(120);
  checks.timbres = await page.evaluate(() => {
    const c = window.__violin.config();
    return { harmonic: c.harmonic, sordino: c.sordino };
  });
  assert(checks.timbres.harmonic && checks.timbres.sordino, '泛音/弱音器快捷键无效');
  await page.keyboard.press('Minus');
  await page.keyboard.press('Equal');

  // 19. 左右键调揉弦
  await page.evaluate(() => window.__violin.setVibrato(20));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  checks.vibratoRight = await page.evaluate(() => window.__violin.config().vibrato);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(120);
  checks.vibratoLeft = await page.evaluate(() => window.__violin.config().vibrato);
  assert(checks.vibratoRight > 0.2, '右方向键没有加揉弦: ' + checks.vibratoRight);
  assert(checks.vibratoLeft < checks.vibratoRight, '左方向键没有减揉弦');

  // 20. 布局
  checks.hasRecorder = await page.evaluate(() => typeof MediaRecorder !== 'undefined');
  checks.overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert(checks.overflow <= 1, '页面横向溢出 ' + checks.overflow + 'px');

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
