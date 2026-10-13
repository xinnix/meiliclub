#!/usr/bin/env node
// 通用页面截图：node shot.mjs <url> <out.png> [width=390] [height=844] [scale=2] [fullpage=0]
// 依赖 /tmp/video-tools 的 puppeteer-core（缺失时先: cd /tmp/video-tools && npm i puppeteer-core ffmpeg-static）
// 依赖目录固定在 /tmp/video-tools（脚本自身目录无 node_modules），用 createRequire 显式解析
import { createRequire } from 'node:module';

const runtimeRequire = createRequire('/tmp/video-tools/package.json');
const puppeteer = runtimeRequire('puppeteer-core');

const [url, out, w = '390', h = '844', s = '2', fp = '0'] = process.argv.slice(2);
if (!url || !out) {
  console.error('用法: node shot.mjs <url> <out.png> [width] [height] [scale] [fullpage]');
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
});
try {
  const page = await browser.newPage();
  await page.setViewport({
    width: parseInt(w, 10),
    height: parseInt(h, 10),
    deviceScaleFactor: parseInt(s, 10),
  });
  await page.goto(url, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: out, fullPage: fp === '1' });
  console.log(`shot ok: ${out}`);
} finally {
  await browser.close();
}
