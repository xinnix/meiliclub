#!/usr/bin/env node
/**
 * 公众号封面图生成器：从文章 frontmatter 生成 2.35:1 封面（1800×766 @2x 清晰度）。
 *
 * 用法（在 apps/landing 下执行）：
 *   node scripts/wechat-cover.mjs <slug> [outdir]
 *   - slug  对应 content/articles/<slug>.md（读 title / wechatTitle / series / order / tldr）
 *   - outdir 缺省 ../../marketing/wechat/，产出 <slug>-cover.png
 *
 * 依赖：gray-matter（apps/landing 自带）；puppeteer-core 经 /tmp/video-tools 解析
 * （/tmp 被清空时先在 /tmp/video-tools `npm i puppeteer-core`，参考 skill 仓库脚本引用规则）。
 * 风格：纸面编辑风，与 landing / xhs / 抖音封面同源（ink #1D1D1F · accent #0071E3 · tint #EAF3FF · 纸底 #F7F5F1）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import matter from 'gray-matter';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // apps/landing/scripts
const CONTENT_DIR = path.resolve(HERE, '../content/articles');

const [, , slugArg, outDirArg] = process.argv;
if (!slugArg) {
  console.error('用法: node scripts/wechat-cover.mjs <slug> [outdir]');
  process.exit(1);
}
const slug = slugArg.replace(/\.md$/, '');
const mdPath = path.join(CONTENT_DIR, `${slug}.md`);
if (!fs.existsSync(mdPath)) {
  console.error(`找不到文章: ${mdPath}`);
  process.exit(1);
}
const { data } = matter(fs.readFileSync(mdPath, 'utf8'));
const title = data.title || slug;
const series = data.series || '';
const order = data.order ? String(data.order).padStart(2, '0') : '';
const tldr = (data.tldr || data.description || '').replace(/\s+/g, ' ').trim();

// 标题按首个全角逗号拆分，后半句做品牌蓝强调
const commaIdx = title.indexOf('，');
const tHead = commaIdx > 0 ? title.slice(0, commaIdx + 1) : title;
const tTail = commaIdx > 0 ? title.slice(commaIdx + 1) : '';

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  :root { --ink:#1D1D1F; --ink2:#6E6E73; --accent:#0071E3; --tint:#EAF3FF; --paper:#F7F5F1; --line:#E5E1D8; }
  html,body { width:1800px; height:766px; background:var(--paper); overflow:hidden;
    font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB",sans-serif;
    color:var(--ink); -webkit-font-smoothing:antialiased; }
  .wrap { width:1800px; height:766px; padding:72px 96px 56px; display:flex; flex-direction:column; }
  .top { display:flex; justify-content:space-between; align-items:center; }
  .chip { background:var(--tint); color:var(--accent); font-size:34px; font-weight:800;
    padding:14px 34px; border-radius:999px; letter-spacing:2px; }
  .brand { font-size:36px; font-weight:700; color:var(--ink2); letter-spacing:2px; }
  .brand b { color:var(--ink); font-weight:800; }
  .brand i { font-style:italic; font-family:Georgia,serif; color:var(--accent); }
  .mid { flex:1; display:flex; flex-direction:column; justify-content:center; gap:38px; padding-left:8px; padding-bottom:44px; }
  .title { font-size:118px; font-weight:800; line-height:1.22; letter-spacing:2px; }
  .title .a { color:var(--accent); }
  .tldr { font-size:42px; line-height:1.65; color:var(--ink2); max-width:1560px;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .tldr b { color:var(--ink); font-weight:700; }
  .foot { display:flex; justify-content:space-between; align-items:center;
    border-top:1px solid var(--line); padding-top:28px; }
  .mark { display:flex; align-items:center; gap:18px; }
  .logo { width:64px; height:64px; border-radius:14px; background:var(--ink); color:#fff;
    display:flex; align-items:center; justify-content:center; font-size:38px; font-weight:800;
    font-family:"Songti SC","STSong",serif; }
  .wm { font-size:34px; font-weight:800; letter-spacing:2px; }
  .wm i { font-style:italic; font-family:Georgia,serif; color:var(--accent); letter-spacing:0; }
  .motto { font-size:30px; color:var(--ink2); letter-spacing:3px; }
</style></head>
<body><div class="wrap">
  <div class="top">
    <div class="chip">${series || '私域思考'}${order ? ` · ${order}` : ''}</div>
    <div class="brand"><b>如故</b> <i>Remo</i> · 私域思考</div>
  </div>
  <div class="mid">
    <div class="title">${tHead}${tTail ? `<span class="a">${tTail}</span>` : ''}</div>
    <div class="tldr">${tldr}</div>
  </div>
  <div class="foot">
    <div class="mark"><div class="logo">如</div><div class="wm">如故 <i>Remo</i></div></div>
    <div class="motto">关系发生在人和人之间 · 记忆存在系统里</div>
  </div>
</div></body></html>`;

const OUT_DIR = path.resolve(outDirArg || path.join(HERE, '../../../marketing/wechat'));
fs.mkdirSync(OUT_DIR, { recursive: true });
const tmpHtml = path.join('/tmp', `wechat-cover-${slug}.html`);
fs.writeFileSync(tmpHtml, html);

let puppeteer, lastErr;
// /tmp/video-tools 可能只有裸 node_modules（无 package.json），锚点必须落在真实存在的文件上
for (const anchor of [
  '/tmp/video-tools/package.json',
  '/tmp/video-tools/node_modules/puppeteer-core/package.json',
]) {
  if (!fs.existsSync(anchor)) continue;
  try {
    puppeteer = createRequire(anchor)('puppeteer-core');
    break;
  } catch (e) {
    lastErr = e;
  }
}
if (!puppeteer) {
  console.error(
    `puppeteer-core 不可用（${lastErr ? lastErr.message.split('\n')[0] : '无可用锚点'}）：先在 /tmp/video-tools 执行 \`npm i puppeteer-core\``,
  );
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--font-rendering-hinting=none'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1800, height: 766, deviceScaleFactor: 1 });
await page.goto(`file://${tmpHtml}`, { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
const out = path.join(OUT_DIR, `${slug}-cover.png`);
await page.screenshot({ path: out });
await browser.close();
console.log(`→ ${out}（1800×766 · 2.35:1）`);
