import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

/* v4 单镜连续画布渲染器
   用法: node capture4.mjs <总秒数> <节拍开始秒数逗号分隔> <输出目录>
   例:   node capture4.mjs 79.2 0,7.1,15.3,25.6,38.2,47.9,60.4,73.1 assets/tmp4/seq

   与 v3 的 capture3.mjs 的区别：只渲染**一个** HTML（8 个节拍横向排布在同一画布上），
   镜头位移由 continuum.html <head> 里的脚本按 d/t 参数动态生成 keyframes。
   依赖 puppeteer-core，运行时需在 /tmp/video-tools 下（render-v4.sh 会自动复制过去）。 */

// 本脚本会被复制到 /tmp/video-tools 执行（那里装着 puppeteer-core），
// 所以画布目录必须由外部传入，不能按脚本自身位置推导。
const SLIDES = path.resolve(
  process.env.SLIDES_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), 'slides4'),
);
const FPS = 30;

const [, , totalArg, timesArg, outArg] = process.argv;
if (!totalArg || !timesArg || !outArg) {
  console.error('用法: node capture4.mjs <总秒数> <节拍时间> <输出目录>');
  process.exit(1);
}
const TOTAL = parseFloat(totalArg);
const TIMES = timesArg.split(',').map(Number);
const OUT = path.resolve(outArg);

if (TIMES.length !== 8) {
  console.error(`节拍时间应有 8 个，实际 ${TIMES.length} 个: ${timesArg}`);
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const frames = Math.round(TOTAL * FPS);
const url = `file://${SLIDES}/continuum.html?d=${TOTAL}&t=${TIMES.join(',')}`;
console.log(`render ${frames}f · ${TOTAL}s · beats=[${TIMES.join(', ')}]`);

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--font-render-hinting=none'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });

const t0 = Date.now();
await page.goto(url, { waitUntil: 'networkidle0', timeout: 60000 });
await page.evaluate(() => document.fonts.ready);
// 暂停全部动画，改为逐帧 seek —— 保证确定性渲染（同一时间点永远同一画面）
await page.evaluate(() => {
  document.getAnimations({ subtree: true }).forEach((a) => a.pause());
});

for (let f = 1; f <= frames; f++) {
  await page.evaluate(
    (t) => {
      document.getAnimations({ subtree: true }).forEach((a) => {
        a.currentTime = t;
      });
    },
    Math.round((f / FPS) * 1000),
  );
  await page.screenshot({
    path: `${OUT}/f${String(f).padStart(5, '0')}.jpg`,
    type: 'jpeg',
    quality: 92,
    captureBeyondViewport: false,
  });
  if (f % 300 === 0) {
    const el = ((Date.now() - t0) / 1000).toFixed(0);
    console.log(`  ${f}/${frames} frames · ${el}s elapsed`);
  }
}

await browser.close();
console.log(`capture done: ${frames}f in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
