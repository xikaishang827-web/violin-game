/* 静态引用检查：index.html 里引用的本地资源必须真实存在，
 * 且不依赖任何外部 CDN（这个游戏要在离线状态下能跑）。 */

import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);

const local = refs.filter((u) => !/^(#|data:|https?:|mailto:)/i.test(u));
const remote = refs.filter((u) => /^https?:/i.test(u));
const missing = local.filter((u) => !fs.existsSync(path.join(root, u)));

const problems = [];
if (missing.length) problems.push('缺失本地文件: ' + missing.join(', '));
if (remote.length) problems.push('不应依赖外部资源: ' + remote.join(', '));
if (!local.some((u) => u.startsWith('css/'))) problems.push('没有引用 css/ 下的样式');
if (!local.some((u) => u.startsWith('js/'))) problems.push('没有引用 js/ 下的脚本');

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

console.log('引用检查通过：' + local.join(' , '));
