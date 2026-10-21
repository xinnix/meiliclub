#!/usr/bin/env node
// 渲染小红书卡片组：cards.html 的每个 .page → 2160×2880 PNG（1080×1440 @2x）
// 依赖 puppeteer-core（复用 /tmp/video-tools 的 node_modules；被清空时 pnpm i puppeteer-core 后直跑）
// 用法: node render.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire('/tmp/video-tools/');
const puppeteer = require('puppeteer-core');

const html = 'file://' + path.join(here, 'cards.html');

const browser = await puppeteer.launch({
  headless: 'new',
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-color-profile=srgb'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1440, deviceScaleFactor: 2 });
  await page.goto(html, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 800)); // 等字体稳定

  const pages = await page.$$('.page');
  for (let i = 0; i < pages.length; i++) {
    // 逐页只显示当前 .page，滚动容器隔离，clip 按元素
    const el = pages[i];
    const out = path.join(here, `card-${String(i + 1).padStart(2, '0')}.png`);
    await el.screenshot({ path: out });
    const overflow = await el.evaluate((node) => node.scrollHeight > 1440 || node.scrollWidth > 1080);
    console.log(`OK ${path.basename(out)} overflow:${overflow}`);
  }
} finally {
  await browser.close();
}
