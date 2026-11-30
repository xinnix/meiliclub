import type { XhsCardPage, XhsVisualThemeId } from '@meiliclub/shared';
import { DEFAULT_VISUAL_THEME } from '@meiliclub/shared';
import { DARK_CONTRAST_CSS, WARM_MAGAZINE_CSS } from './xhsCardsThemes';
import type { LooseValue } from '../../../types/api';

/**
 * 小红书卡片组 HTML 渲染(框架无关纯函数,零依赖)。
 *
 * 从 .agents/skills/xhs-cards/templates/cards.html 原样移植:CSS 已过视觉验收门,勿动样式;
 * 只做「结构化文案 → HTML」的机械填充。admin 预览(innerHTML)与截图(modern-screenshot)
 * 消费;若未来回退服务端 puppeteer 渲染,本文件平移到 api 即可(无 React/浏览器依赖)。
 *
 * 主题机制:HTML 结构与主题无关,按 brand.themeId 从 XHS_THEME_REGISTRY 选一套 CSS
 * 注入 <style>;未知/缺省回退 CLASSIC_BLUE(原移植版,零回归基线)。
 *
 * 文本约定(与 shared ContentCarouselOutput / api xhs-cards-guide.ts 一致):
 * `[[文字]]` = 高亮、`\n` 分行、"主文|注脚" 切分注脚(vs 条目)。
 */

export interface XhsCardsBrand {
  /** 页脚域名(如 remo.classmaster.cn);期号行取 fields.issue(可省) */
  domain?: string;
  /** 视觉主题 id(省略或未知 → CLASSIC_BLUE);来自 ContentTask.styleSnapshot.visualTheme */
  themeId?: string;
}

/** 画布尺寸(与 skill 模板一致:1080×1440,@2x 截图后 2160×2880) */
export const XHS_CARD_WIDTH = 1080;
export const XHS_CARD_HEIGHT = 1440;

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 富文本:先转义再替换标记([[x]] → 高亮 span,\n → <br>),防 LLM 产出注入 HTML */
function rich(s: unknown, hlClass = 'hl'): string {
  return esc(s)
    .replace(/\[\[([^\]]+)\]\]/g, `<span class="${hlClass}">$1</span>`)
    .replace(/\n/g, '<br>');
}

/** "主文|注脚" → 主文 + 灰色注脚;无 | 时纯主文 */
function itemWithFootnote(raw: unknown): string {
  const text = esc(raw);
  const idx = text.indexOf('|');
  if (idx === -1) return esc(raw).replace(/\n/g, '<br>');
  return `${text.slice(0, idx)}<small>${text.slice(idx + 1)}</small>`;
}

function str(fields: Record<string, LooseValue>, key: string, fallback = ''): string {
  const v = fields[key];
  return typeof v === 'string' && v.trim() ? v : fallback;
}

/** 通用骨架:品牌行 + 内容 + 页脚(dots/页码) */
function pageShell(opts: {
  pageClass?: string;
  brandline: string;
  issue: string;
  body: string;
  footer: string;
}): string {
  return `<section class="page ${opts.pageClass ?? ''}">
  <div class="topbar">
    <div class="brandline">${opts.brandline}</div>
    <span class="issue">${esc(opts.issue)}</span>
  </div>
  ${opts.body}
  <div class="footer">${opts.footer}</div>
</section>`;
}

const LOGO_BLUE = `<svg viewBox="0 0 96 96" role="img" aria-label="如故 Remo"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#45A6FF"/><stop offset="1" stop-color="#0064D2"/></linearGradient></defs><rect width="96" height="96" rx="22" fill="url(#g1)"/><circle cx="46" cy="50" r="19" fill="none" stroke="#fff" stroke-width="7"/><circle cx="52.5" cy="43.5" r="6" fill="#fff"/></svg>`;
const LOGO_INK = `<svg viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="#1D1D1F"/><circle cx="46" cy="50" r="19" fill="none" stroke="#fff" stroke-width="7"/><circle cx="52.5" cy="43.5" r="6" fill="#fff"/></svg>`;

function dots(total: number, active: number): string {
  return `<span class="dots">${Array.from({ length: total }, (_, i) => `<i${i === active ? ' class="on"' : ''}></i>`).join('')}</span>`;
}

// ===== 六原型渲染(P1 cover / P2 vs / P3 chat / P4 list / P5 clash / P6 lab) =====

function renderCover(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  return pageShell({
    pageClass: 'cover',
    brandline: `${brandLogo(brand, 'cover')}<span class="wordmark">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<p class="eyebrow">${rich(str(f, 'eyebrow'))}</p>
  <h1>${rich(str(f, 'title'))}</h1>
  <div class="scene">
    <div class="k">${esc(str(f, 'sceneLabel', '真实一幕'))}</div>
    <p>${rich(str(f, 'scene'))}</p>
  </div>
  <p class="punch">${rich(str(f, 'punch'))}${f.punchDim ? `<br><span class="dim">${rich(f.punchDim)}</span>` : ''}</p>
  <div class="swipe">${rich(str(f, 'swipe', `左滑 ${n} 张 · 5 分钟看懂`))}
    <svg width="34" height="24" viewBox="0 0 34 24" fill="none"><path d="M2 12h28m0 0-9-9m9 9-9 9" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </div>`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

function renderVs(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  const okItems = Array.isArray(f.okItems) ? f.okItems : [];
  const noItems = Array.isArray(f.noItems) ? f.noItems : [];
  return pageShell({
    brandline: `${brandLogo(brand, 'page')}<span class="wordmark" style="color:var(--ink-muted)">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<div class="sec">
    <div class="no">${esc(str(f, 'no'))}</div>
    <h2>${rich(str(f, 'title'))}</h2>
    ${f.lead ? `<p class="lead">${rich(f.lead)}</p>` : ''}
    <div class="vs">
      <div class="col ok">
        <span class="tag">
          <svg viewBox="0 0 30 30" fill="none"><circle cx="15" cy="15" r="13" stroke="#86868B" stroke-width="2.5"/><path d="M9.5 15.5l3.5 3.5 7-7.5" stroke="#86868B" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          ${esc(str(f, 'okTag'))}
        </span>
        <ul>${okItems.map((it: unknown) => `<li>${itemWithFootnote(it)}</li>`).join('')}</ul>
        <div class="cap">${rich(str(f, 'okCap'))}</div>
      </div>
      <div class="col no">
        <span class="tag">
          <svg viewBox="0 0 30 30" fill="none"><circle cx="15" cy="15" r="13" stroke="#0064D2" stroke-width="2.5"/><path d="M10 10l10 10M20 10l-10 10" stroke="#0064D2" stroke-width="2.5" stroke-linecap="round"/></svg>
          ${esc(str(f, 'noTag'))}
        </span>
        <ul>${noItems.map((it: unknown) => `<li>${itemWithFootnote(it)}</li>`).join('')}</ul>
        <div class="cap">${rich(str(f, 'noCap'))}</div>
      </div>
    </div>
  </div>
  ${f.assert ? `<div class="assert">${rich(f.assert)}</div>` : ''}`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

function renderChat(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  const messages = Array.isArray(f.messages) ? f.messages : [];
  const dense = messages.length >= 4 ? ' dense' : '';
  const bubbles = messages
    .map((m) => {
      const cust = m?.side === 'customer';
      return `<div class="msg${cust ? ' cust' : ''}">
        <div class="ava">${esc(String(m?.name ?? '?').slice(0, 1))}</div>
        <div class="col">
          <div class="who">${esc(String(m?.time ? `${cust ? '客户' : '顾问'} · ${m.time}` : cust ? '客户' : '顾问'))}</div>
          <div class="bubble">${rich(m?.text)}</div>
        </div>
      </div>`;
    })
    .join('\n');
  return pageShell({
    pageClass: dense,
    brandline: `${brandLogo(brand, 'page')}<span class="wordmark" style="color:var(--ink-muted)">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<div class="sec">
    <div class="no">${esc(str(f, 'no'))}</div>
    <h2>${rich(str(f, 'title'))}</h2>
    ${f.lead ? `<p class="lead">${rich(f.lead)}</p>` : ''}
    <div class="chat">
      ${bubbles}
      ${f.aside ? `<p class="aside">${rich(f.aside)}</p>` : ''}
    </div>
  </div>
  ${f.assert ? `<div class="assert">${rich(f.assert)}</div>` : ''}`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

function renderList(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  const items = Array.isArray(f.items) ? f.items.slice(0, 4) : [];
  const rows = items
    .map((it: LooseValue, k: number) => {
      return `<div class="item">
        <div class="chip">${String(k + 1).padStart(2, '0')}</div>
        <div>
          <div class="t">${rich(it?.title)}</div>
          ${it?.quote ? `<p class="quote">${rich(it.quote)}</p>` : ''}
          ${it?.desc ? `<div class="d">${rich(it.desc)}</div>` : ''}
        </div>
      </div>`;
    })
    .join('\n');
  return pageShell({
    brandline: `${brandLogo(brand, 'page')}<span class="wordmark" style="color:var(--ink-muted)">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<div class="sec">
    <div class="no">${esc(str(f, 'no'))}</div>
    <h2>${rich(str(f, 'title'))}</h2>
    ${f.lead ? `<p class="lead">${rich(f.lead)}</p>` : ''}
    <div class="list">
      ${rows}
    </div>
  </div>
  ${f.assert ? `<div class="assert">${rich(f.assert)}</div>` : ''}`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

function renderClash(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  return pageShell({
    brandline: `${brandLogo(brand, 'page')}<span class="wordmark" style="color:var(--ink-muted)">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<div class="sec">
    <div class="no">${esc(str(f, 'no'))}</div>
    <h2>${rich(str(f, 'title'))}</h2>
    ${f.lead ? `<p class="lead">${rich(f.lead)}</p>` : ''}
    <div class="clash">
      <div class="num a">
        <div class="v">${rich(str(f, 'leftNum'))}</div>
        <div class="u">${esc(str(f, 'leftUnit'))}</div>
        <div class="e">${rich(str(f, 'leftNote'))}</div>
      </div>
      <div class="mid">VS</div>
      <div class="num b">
        <div class="v">${rich(str(f, 'rightNum'))}</div>
        <div class="u">${esc(str(f, 'rightUnit'))}</div>
        <div class="e">${rich(str(f, 'rightNote'))}</div>
      </div>
    </div>
    ${f.seqLine ? `<div class="seq"><span style="font-size:27px;color:var(--ink-muted)">${rich(f.seqLine)}</span></div>` : ''}
  </div>
  ${f.assert ? `<div class="assert">${rich(f.assert)}</div>` : ''}`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

function renderLab(
  f: Record<string, LooseValue>,
  i: number,
  n: number,
  brand: XhsCardsBrand,
): string {
  const domain = brand.domain ?? 'remo.classmaster.cn';
  const questions = Array.isArray(f.questions) ? f.questions.slice(0, 3) : [];
  return pageShell({
    pageClass: 'tight', // P6 内容最满,默认收紧一档(skill 模板先例)
    brandline: `${brandLogo(brand, 'page')}<span class="wordmark" style="color:var(--ink-muted)">如故 Remo</span>`,
    issue: str(f, 'issue'),
    body: `<div class="sec">
    <div class="no">${esc(str(f, 'no'))}</div>
    <h2>${rich(str(f, 'title'))}</h2>
    <div class="lab">
      <div class="k">${esc(str(f, 'k', '5 分钟小实验'))}</div>
      ${f.heading ? `<h3>${rich(f.heading)}</h3>` : ''}
      ${questions.length ? `<div class="card">${questions.map((q: unknown, k: number) => `<div class="row"><span class="q">Q${k + 1}</span><p>${rich(q)}</p></div>`).join('')}</div>` : ''}
      ${f.ask ? `<p class="ask">${rich(f.ask)}</p>` : ''}
      ${f.res ? `<p class="res">${rich(f.res)}</p>` : ''}
    </div>
    <div class="brandfoot">
      ${brandLogo(brand, 'foot')}
      <div>
        <div class="slogan">${rich(str(f, 'slogan'))}</div>
        <div class="sub">${esc(str(f, 'sloganSub', '如故 Remo · AI 原生私域运营系统'))}</div>
      </div>
    </div>
  </div>
  <div class="interact">${rich(str(f, 'interact'))}</div>`,
    footer: `<span>${esc(domain)}</span>${dots(n, i)}<span>${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>`,
  });
}

const RENDERERS: Record<
  string,
  (f: Record<string, LooseValue>, i: number, n: number, b: XhsCardsBrand) => string
> = {
  cover: renderCover,
  vs: renderVs,
  chat: renderChat,
  list: renderList,
  clash: renderClash,
  lab: renderLab,
};

/** 卡片组 CSS · 经典蓝主题(与 skill cards.html 逐字一致,已过视觉验收门,勿改;零回归基线) */
export const CLASSIC_BLUE_CSS = `
  :root {
    --ink: #1D1D1F;
    --ink-soft: #424245;
    --ink-muted: #86868B;
    --accent: #0071E3;
    --accent-deep: #0064D2;
    --accent-tint: #EAF3FF;
    --canvas-deep: #F5F5F7;
    --border: rgba(0, 0, 0, 0.08);
    --card-shadow: 0 2px 4px rgba(0,0,0,0.04), 0 24px 48px -12px rgba(0,0,0,0.10);
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: #E9E9EC; }
  body {
    font-family: system-ui, -apple-system, "SF Pro Text", "PingFang SC", "MiSans", "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  .page {
    width: 1080px;
    height: 1440px;
    overflow: hidden;
    position: relative;
    background: linear-gradient(180deg, #FFFFFF 0%, #FFFFFF 56%, var(--accent-tint) 100%);
    display: flex;
    flex-direction: column;
    padding: 76px 76px 96px;
    margin: 0 auto 40px;
  }
  .topbar { display: flex; align-items: center; justify-content: space-between; }
  .brandline { display: flex; align-items: center; gap: 14px; }
  .brandline svg { width: 46px; height: 46px; display: block; }
  .brandline .wordmark { font-size: 24px; font-weight: 600; letter-spacing: 0.02em; }
  .issue { font-size: 22px; font-weight: 500; letter-spacing: 0.18em; color: var(--accent); }
  .eyebrow { margin-top: 54px; font-size: 24px; font-weight: 500; letter-spacing: 0.34em; text-indent: 0.34em; color: var(--accent); text-align: center; }
  .footer { margin-top: auto; display: flex; align-items: center; justify-content: space-between; color: var(--ink-muted); font-size: 22px; letter-spacing: 0.12em; }
  .footer .dots { display: flex; gap: 10px; align-items: center; }
  .footer .dots i { width: 8px; height: 8px; border-radius: 50%; background: rgba(0,113,227,0.22); }
  .footer .dots i.on { background: var(--accent); }
  .assert { background: var(--ink); color: #fff; border-radius: 28px; padding: 34px 44px; font-size: 33px; font-weight: 600; line-height: 1.55; text-align: center; margin-bottom: 44px; }
  .assert em { font-style: normal; color: #6FB6FF; }
  .cover { text-align: center; }
  .cover h1 { margin-top: 44px; font-size: 96px; font-weight: 700; line-height: 1.3; letter-spacing: 0.02em; }
  .cover h1 .hl { color: var(--accent); position: relative; white-space: nowrap; }
  .cover .scene { margin: 58px auto 0; width: 860px; background: #fff; border: 1px solid var(--border); border-radius: 32px; box-shadow: var(--card-shadow); padding: 44px 52px; text-align: left; }
  .cover .scene .k { font-size: 22px; font-weight: 600; letter-spacing: 0.28em; color: var(--ink-muted); }
  .cover .scene p { margin-top: 20px; font-size: 32px; line-height: 1.8; color: var(--ink-soft); }
  .cover .scene p strong { color: var(--ink); font-weight: 600; }
  .cover .punch { margin-top: 54px; font-size: 40px; font-weight: 600; line-height: 1.6; }
  .cover .punch .dim { color: var(--ink-muted); font-weight: 400; }
  .cover .swipe { margin-top: 30px; display: inline-flex; align-items: center; gap: 14px; color: var(--accent); font-size: 26px; font-weight: 500; letter-spacing: 0.1em; }
  .sec { flex: 1; display: flex; flex-direction: column; }
  .sec .no { font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 26px; font-weight: 500; color: var(--ink-muted); letter-spacing: 0.1em; }
  .sec h2 { margin-top: 18px; font-size: 62px; font-weight: 700; line-height: 1.35; letter-spacing: 0.01em; }
  .sec h2 .hl { color: var(--accent); }
  .sec .lead { margin-top: 22px; font-size: 30px; line-height: 1.7; color: var(--ink-soft); }
  .vs { margin-top: 44px; display: flex; gap: 28px; }
  .vs .col { flex: 1; border-radius: 32px; padding: 38px 36px; display: flex; flex-direction: column; }
  .vs .col.ok { background: var(--canvas-deep); border: 1px solid var(--border); }
  .vs .col.no { background: var(--accent-tint); border: 1px solid rgba(0,113,227,0.18); }
  .vs .col .tag { display: inline-flex; align-self: flex-start; align-items: center; gap: 10px; font-size: 24px; font-weight: 600; letter-spacing: 0.1em; }
  .vs .col.ok .tag { color: var(--ink-muted); }
  .vs .col.no .tag { color: var(--accent-deep); }
  .vs .col .tag svg { width: 30px; height: 30px; }
  .vs .col ul { margin-top: 26px; list-style: none; }
  .vs .col li { font-size: 27px; line-height: 1.55; color: var(--ink-soft); padding: 14px 0; }
  .vs .col.ok li + li, .vs .col.no li + li { border-top: 1px dashed rgba(0,0,0,0.10); }
  .vs .col.no li { color: var(--ink); }
  .vs .col li small { display: block; margin-top: 4px; font-size: 22px; color: var(--ink-muted); }
  .vs .col .cap { margin-top: auto; padding-top: 24px; font-size: 25px; font-weight: 600; }
  .vs .col.ok .cap { color: var(--ink-muted); }
  .vs .col.no .cap { color: var(--accent-deep); }
  .chat { margin-top: 46px; display: flex; flex-direction: column; gap: 30px; }
  .msg { display: flex; gap: 18px; align-items: flex-start; }
  .msg .ava { flex: none; width: 76px; height: 76px; border-radius: 24px; background: linear-gradient(135deg, #45A6FF 0%, #0064D2 100%); color: #fff; font-size: 26px; font-weight: 600; display: flex; align-items: center; justify-content: center; letter-spacing: 0.05em; }
  .msg.cust .ava { background: linear-gradient(135deg, #F2B8A0 0%, #D98E6A 100%); }
  .msg .bubble { max-width: 700px; background: #fff; border: 1px solid var(--border); border-radius: 8px 30px 30px 30px; box-shadow: 0 2px 10px rgba(0,0,0,0.05); padding: 26px 34px; font-size: 30px; line-height: 1.6; color: var(--ink-soft); }
  .msg.cust { flex-direction: row-reverse; }
  .msg.cust .bubble { border-radius: 30px 8px 30px 30px; background: #F0F4F8; }
  .msg .who { font-size: 21px; color: var(--ink-muted); margin: 0 8px 8px; }
  .msg .col { display: flex; flex-direction: column; }
  .msg.cust .col { align-items: flex-end; }
  .chat .aside { margin-top: 8px; text-align: center; font-size: 26px; color: var(--ink-muted); line-height: 1.6; }
  .chat .aside strong { color: var(--accent-deep); font-weight: 600; }
  .list { margin-top: 44px; display: flex; flex-direction: column; gap: 26px; }
  .list .item { background: #fff; border: 1px solid var(--border); border-radius: 30px; box-shadow: var(--card-shadow); padding: 34px 40px; display: flex; gap: 30px; align-items: flex-start; }
  .list .chip { flex: none; width: 66px; height: 66px; border-radius: 20px; background: linear-gradient(135deg, #45A6FF 0%, #0064D2 100%); color: #fff; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; font-size: 27px; font-weight: 500; display: flex; align-items: center; justify-content: center; }
  .list .t { font-size: 32px; font-weight: 600; line-height: 1.5; }
  .list .d { margin-top: 10px; font-size: 26px; line-height: 1.65; color: var(--ink-muted); }
  .list .d strong { color: var(--ink-soft); font-weight: 500; }
  .list .quote { margin: 6px 0 0; padding: 14px 22px; background: var(--accent-tint); border-left: 5px solid var(--accent); border-radius: 6px 18px 18px 6px; font-size: 25px; color: var(--ink); }
  .clash { margin-top: 52px; display: flex; align-items: stretch; gap: 24px; }
  .clash .num { flex: 1; border-radius: 32px; padding: 46px 30px 40px; text-align: center; }
  .clash .num.a { background: #fff; border: 1px solid var(--border); box-shadow: var(--card-shadow); }
  .clash .num.b { background: var(--ink); color: #fff; }
  .clash .v { font-size: 108px; font-weight: 700; line-height: 1; letter-spacing: -0.01em; }
  .clash .num.a .v { color: var(--accent); }
  .clash .u { margin-top: 16px; font-size: 27px; font-weight: 600; }
  .clash .e { margin-top: 12px; font-size: 23px; line-height: 1.6; }
  .clash .num.a .e { color: var(--ink-muted); }
  .clash .num.b .e { color: rgba(255,255,255,0.62); }
  .clash .mid { flex: none; align-self: center; font-size: 34px; font-weight: 700; color: var(--ink-muted); letter-spacing: 0.08em; }
  .seq { margin-top: 40px; display: flex; align-items: center; gap: 20px; justify-content: center; }
  .lab { margin-top: 44px; background: #fff; border: 1px solid var(--border); border-radius: 34px; box-shadow: var(--card-shadow); padding: 44px 48px; }
  .lab .k { font-size: 23px; font-weight: 600; letter-spacing: 0.26em; color: var(--accent); }
  .lab h3 { margin-top: 18px; font-size: 42px; font-weight: 700; line-height: 1.4; }
  .lab .card { margin-top: 30px; background: var(--accent-tint); border-radius: 24px; padding: 30px 36px; }
  .lab .card .row { display: flex; gap: 16px; align-items: baseline; padding: 10px 0; }
  .lab .card .q { flex: none; font-size: 26px; color: var(--accent-deep); font-weight: 700; font-family: ui-monospace, Menlo, monospace; }
  .lab .card .row p { font-size: 29px; line-height: 1.6; }
  .lab .ask { margin-top: 30px; font-size: 30px; font-weight: 600; line-height: 1.65; }
  .lab .ask .hl { color: var(--accent); }
  .lab .res { margin-top: 16px; font-size: 26px; line-height: 1.7; color: var(--ink-muted); }
  .lab .res strong { color: var(--ink-soft); font-weight: 500; }
  .brandfoot { margin-top: 46px; display: flex; align-items: center; gap: 26px; background: linear-gradient(135deg, #45A6FF 0%, #0064D2 100%); border-radius: 30px; padding: 34px 40px; color: #fff; }
  .brandfoot svg { flex: none; width: 72px; height: 72px; }
  .brandfoot .slogan { font-size: 31px; font-weight: 600; line-height: 1.55; }
  .brandfoot .sub { margin-top: 8px; font-size: 23px; color: rgba(255,255,255,0.78); letter-spacing: 0.06em; }
  .interact { margin-top: 34px; margin-bottom: 40px; text-align: center; font-size: 26px; color: var(--ink-muted); }
  .interact strong { color: var(--accent-deep); font-weight: 600; }
  .page.tight { padding-bottom: 72px; }
  .page.tight .sec h2 { font-size: 56px; }
  .page.tight .lab { margin-top: 34px; padding: 36px 44px; }
  .page.tight .lab h3 { font-size: 38px; }
  .page.tight .lab .card { margin-top: 24px; padding: 24px 32px; }
  .page.tight .lab .ask { margin-top: 24px; font-size: 28px; }
  .page.tight .lab .res { font-size: 25px; line-height: 1.62; }
  .page.tight .brandfoot { margin-top: 32px; padding: 28px 36px; }
  .page.tight .brandfoot svg { width: 62px; height: 62px; }
  .page.tight .brandfoot .slogan { font-size: 29px; }
  .page.tight .interact { margin-top: 24px; font-size: 25px; }
  .page.dense .chat { margin-top: 36px; gap: 22px; }
  .page.dense .msg .bubble { padding: 20px 30px; font-size: 28px; }
  .page.dense .msg .ava { width: 64px; height: 64px; font-size: 23px; border-radius: 20px; }
  .page.dense .sec h2 { font-size: 56px; }
  .page.dense .chat .aside { font-size: 25px; }
  .page.dense .assert { padding: 28px 40px; font-size: 31px; }
  /* 溢出检测标记(系统注入,非 skill 模板) */
  .page.overflow-flagged { outline: 6px solid #ff4d4f; outline-offset: -6px; }
`;

/** 主题元数据:CSS + 代表色 + 品牌行 logo 变体(按用途分槽,保证 CLASSIC_BLUE 逐字节不变) */
export interface XhsThemeMeta {
  label: string;
  /** 主题代表色(列表色块/选择器无预览图时的兜底) */
  accent: string;
  css: string;
  /** 封面页品牌行(P1 浅底大标题) */
  logoCover: 'blue' | 'ink';
  /** 内页品牌行(P2-P5 浅底) */
  logoPage: 'blue' | 'ink';
  /** 品牌条 logo(P6 lab.brandfoot;ink-translucent = 近黑方块半透明白化,适配深色条底) */
  logoFoot: 'blue' | 'ink' | 'ink-translucent';
}

/** 视觉主题注册表(新主题:先在 xhsCardsThemes.ts 写整份 CSS,再在此登记) */
export const XHS_THEME_REGISTRY: Record<XhsVisualThemeId, XhsThemeMeta> = {
  CLASSIC_BLUE: {
    label: '经典蓝',
    accent: '#0071E3',
    css: CLASSIC_BLUE_CSS,
    logoCover: 'blue',
    logoPage: 'ink',
    logoFoot: 'ink-translucent',
  },
  WARM_MAGAZINE: {
    label: '暖调杂志',
    accent: '#C4573B',
    css: WARM_MAGAZINE_CSS,
    logoCover: 'ink',
    logoPage: 'ink',
    logoFoot: 'ink',
  },
  DARK_CONTRAST: {
    label: '深色高对比',
    accent: '#2BD999',
    css: DARK_CONTRAST_CSS,
    logoCover: 'blue',
    logoPage: 'blue',
    logoFoot: 'blue',
  },
};

/** 解析主题 id:非法/缺省回退 CLASSIC_BLUE(存量任务与脏数据兜底) */
export function resolveThemeId(themeId?: string | null): XhsVisualThemeId {
  if (typeof themeId === 'string' && themeId in XHS_THEME_REGISTRY) {
    return themeId as XhsVisualThemeId;
  }
  return DEFAULT_VISUAL_THEME;
}

/** 按主题取整份 CSS(未知/缺省回退 CLASSIC_BLUE) */
export function resolveThemeCss(themeId?: string | null): string {
  return XHS_THEME_REGISTRY[resolveThemeId(themeId)].css;
}

/** 按主题取代表色(未知/缺省回退 CLASSIC_BLUE) */
export function resolveThemeAccent(themeId?: string | null): string {
  return XHS_THEME_REGISTRY[resolveThemeId(themeId)].accent;
}

/** 品牌行 logo:按主题选 SVG 变体(CLASSIC_BLUE 各槽位输出与移植版逐字节一致) */
function brandLogo(brand: XhsCardsBrand, slot: 'cover' | 'page' | 'foot'): string {
  const meta = XHS_THEME_REGISTRY[resolveThemeId(brand.themeId)];
  const kind = slot === 'cover' ? meta.logoCover : slot === 'page' ? meta.logoPage : meta.logoFoot;
  if (kind === 'blue') return LOGO_BLUE;
  if (kind === 'ink-translucent') {
    return LOGO_INK.replace('fill="#1D1D1F"', 'fill="rgba(255,255,255,0.16)"');
  }
  return LOGO_INK;
}

/**
 * 填充完整卡片组 HTML 文档。
 * @param pages 卡片页(4-7 张,shared ContentCarouselOutput.pages)
 * @param brand 品牌变量(页脚域名、视觉主题 themeId;期号在各页 fields.issue)
 */
export function fillCardsHtml(pages: XhsCardPage[], brand: XhsCardsBrand = {}): string {
  const n = pages.length;
  const sections = pages
    .map((p, i) => (RENDERERS[p.prototype] ?? renderList)(p.fields ?? {}, i, n, brand))
    .join('\n');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<style>${resolveThemeCss(brand.themeId)}</style>
</head>
<body>
${sections}
</body>
</html>`;
}
