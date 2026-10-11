#!/usr/bin/env node
/**
 * 公众号 HTML 生成器：把 content/articles/*.md 转成可粘贴进公众号后台的 HTML。
 *
 * 用法（在 apps/landing 下执行）：
 *   node scripts/wechat-html.mjs [slug] [style]
 *   - slug 缺省 = 转换全部文章
 *   - style 缺省 minimal（极简黑白 · 商业方法论）；可选见后
 *
 * 规则（与 landing 页面强一致）：
 *   - 正文不含 URL（内链存放在 frontmatter, 由 landing 注入）→ 天然满足公众号无外链约束
 *   - 生成后手动在 <!— 公众号二维码: 占位处贴自己的公众号二维码图片 —> 替换
 *
 * 输出：../docs/marketing/wechat/<slug>-<style>.html（相对本文件，落 docs 归档）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // apps/landing/scripts
const CONTENT_DIR = path.resolve(HERE, '../content/articles');
const OUT_DIR = path.resolve(HERE, '../../../docs/marketing/wechat');

/** 公众号排版风格：与 sites 无关的内联 CSS（<style> 会被微信后台保留） */
const STYLES = {
  /** 极简黑白：商业方法论 / 诊断报告（推荐默认） */
  minimal: `
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;font-size:16px;line-height:1.82;color:#2b2b2b;max-width:740px;margin:0 auto;padding:24px 22px;background:#fff;}
h1{font-size:24px;line-height:1.35;font-weight:800;text-align:left;margin:34px 0 24px;color:#111;padding-bottom:16px;border-bottom:1px solid #111;}
h2{font-size:19px;line-height:1.45;font-weight:800;margin:42px 0 14px;color:#111;}
h2:before{content:"";display:block;width:30px;height:3px;background:#111;margin:0 0 12px;}
h3{font-size:17px;line-height:1.5;font-weight:760;margin:30px 0 10px;color:#222;}
p{margin:12px 0;line-height:1.82;}
blockquote{margin:20px 0;padding:13px 16px;border-left:3px solid #111;background:#f7f7f7;color:#555;font-style:normal;}
ul{margin:12px 0;padding-left:20px;}
li{margin:7px 0;line-height:1.82;}
strong{font-weight:850;color:#111;}
code{font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;background:#f2f2f2;color:#111;padding:2px 6px;border-radius:3px;font-size:14px;}
pre{background:#f2f2f2;color:#111;padding:14px 16px;overflow:auto;font-size:14px;line-height:1.6;}
hr{border:none;border-top:1px solid #e0e0e0;margin:32px 0;}`,
  /** 商业分析：财经/市场判断 */
  ft: `
body{font-family:Georgia,"Times New Roman","Songti SC","Noto Serif CJK SC",SimSun,serif;font-size:16px;line-height:1.9;color:#262018;max-width:740px;margin:0 auto;padding:24px 22px;background:#fff;}
h1{font-size:27px;line-height:1.3;font-weight:800;text-align:left;margin:38px 0 24px;color:#111;border-bottom:3px double #5a4a36;padding-bottom:14px;}
h2{font-size:21px;line-height:1.42;font-weight:800;margin:46px 0 16px;color:#3b2b1d;padding-top:10px;border-top:1px solid #8a7356;}
h3{font-size:18px;line-height:1.5;font-weight:750;margin:32px 0 10px;color:#4c3a29;}
p{margin:13px 0;line-height:1.9;}
blockquote{margin:22px 0;padding:12px 0 12px 18px;border-left:4px solid #8a7356;color:#4f4030;background:#f9e6cf;font-style:normal;}
ul{margin:13px 0;padding-left:22px;}
li{margin:7px 0;line-height:1.9;}
strong{font-weight:850;color:#111;}
code{font-family:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;background:#f5dec4;color:#3b2b1d;padding:2px 6px;border-radius:2px;font-size:14px;}
pre{background:#f5dec4;color:#3b2b1d;padding:14px 16px;overflow:auto;font-size:14px;line-height:1.6;}
hr{border:none;border-top:1px solid #8a7356;margin:34px 0;width:58%;}`,
};

/** 文末引流钩子：品牌落款 + 公众号二维码占位 + 关注引导（微信后台只保留正文 <section>） */
const FOOTER = `
<section style="margin:40px 0 0;padding:24px 22px;border-top:1px solid #e0e0e0;">
  <p style="margin:0 0 6px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;font-size:15px;font-weight:800;color:#111;">如故 Remo</p>
  <p style="margin:0 0 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;font-size:13px;line-height:1.7;color:#555;">群发是旧的私域，记住每一位客户是新的私域。如果在微信中浏览，长按识别下方二维码，遇见能记下上下文的 AI 客服。</p>
  <!-- 公众号二维码: 把下方占位替换为你自己的公众号二维码图片（贴图片 → 选中 → 设为正文卡片） -->
  <p style="margin:0;text-align:center;font-size:12px;color:#999;">[ 公众号二维码占位 — 此处粘贴二维码图片 ]</p>
  <p style="margin:14px 0 0;font-size:12px;color:#999;text-align:center;">题图、段落样式可在公众号编辑器中微调</p>
</section>`;

const [slugArg, styleArg] = process.argv.slice(2);
const style = styleArg && STYLES[styleArg] ? styleArg : 'minimal';

fs.mkdirSync(OUT_DIR, { recursive: true });

function render(fileName) {
  const slug = fileName.replace(/\.md$/, '');
  const { data, content } = matter(fs.readFileSync(path.join(CONTENT_DIR, fileName), 'utf8'));
  const title = data?.wechatTitle || data?.title || slug;

  const bodyHtml = marked.parse(content.trim());
  const html = [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8"><title>',
    title,
    '</title><style>',
    STYLES[style],
    '</style></head><body>',
    `<h1>${title}</h1>`,
    data?.tldr ? `<blockquote>${marked.parseInline(String(data.tldr))}</blockquote>` : '',
    bodyHtml,
    FOOTER,
    '</body></html>',
  ].join('\n');

  const outFile = path.join(OUT_DIR, `${slug}-${style}.html`);
  fs.writeFileSync(outFile, html);
  return outFile;
}

const targets = slugArg
  ? fs.readdirSync(CONTENT_DIR).filter((f) => f === `${slugArg}.md`)
  : fs.readdirSync(CONTENT_DIR).filter((f) => f.endsWith('.md'));

for (const t of targets) {
  const outFile = render(t);
  console.log(`→ ${path.relative(path.resolve(HERE, '..'), outFile)}`);
}
if (!targets.length) {
  console.error(`未找到内容文件：${slugArg}`);
  process.exit(1);
}
