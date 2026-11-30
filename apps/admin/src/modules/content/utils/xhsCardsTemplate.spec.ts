import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { XhsCardPage } from '@meiliclub/shared';
import {
  fillCardsHtml,
  resolveThemeCss,
  XHS_CARD_HEIGHT,
  XHS_CARD_WIDTH,
  XHS_THEME_REGISTRY,
} from './xhsCardsTemplate';

/**
 * 小红书卡片渲染主题注册表单测：
 * - CLASSIC_BLUE golden 快照 = 改造前 fillCardsHtml 输出逐字节基线（零回归铁证）
 * - 新主题覆盖画布尺寸/六原型关键类/溢出标记（密度红线与溢出检测的依赖面）
 * - 主题切换只换 <style>，HTML 结构逐字节不变
 */

const __dirname_ = dirname(fileURLToPath(import.meta.url));

const GOLDEN_PAGES: XhsCardPage[] = [
  {
    prototype: 'cover',
    fields: {
      eyebrow: '风格预览样例',
      title: '主题色与[[版式]]示意',
      sceneLabel: '真实一幕',
      scene: '这里是场景卡示意文案，\n用于预览当前主题的卡片观感。',
      punch: '强调色高亮与断言样式',
      punchDim: '灰色补充行示意',
      swipe: '左滑查看全部原型',
    },
  },
  {
    prototype: 'vs',
    fields: {
      no: '01',
      title: '左右对比页[[版式]]',
      lead: '对比页引导句示意。',
      okTag: '常规做法',
      okItems: ['条目一', '条目二'],
      okCap: '左侧点题',
      noTag: '本主题做法',
      noItems: ['条目一', '条目二|注脚示意'],
      noCap: '右侧点题',
      assert: '断言条样式示意',
    },
  },
  {
    prototype: 'lab',
    fields: {
      no: '05',
      title: '行动卡页[[版式]]',
      k: '5 分钟小实验',
      heading: '指令标题示意：',
      questions: ['问题一示意', '问题二示意', '问题三示意'],
      ask: '反问句样式示意',
      res: '结果预告样式示意',
      slogan: '品牌条 slogan 示意',
      sloganSub: '品牌条副行示意',
      interact: '互动引导问句？',
    },
  },
];

describe('xhsCardsTemplate 主题注册表', () => {
  it('三主题注册齐全：CSS 含画布尺寸/六原型关键类/溢出标记', () => {
    expect(Object.keys(XHS_THEME_REGISTRY).sort()).toEqual([
      'CLASSIC_BLUE',
      'DARK_CONTRAST',
      'WARM_MAGAZINE',
    ]);
    for (const theme of Object.values(XHS_THEME_REGISTRY)) {
      expect(theme.css).toContain('width: 1080px');
      expect(theme.css).toContain('height: 1440px');
      for (const cls of [
        '.cover h1',
        '.vs .col',
        '.chat',
        '.list .item',
        '.clash .num',
        '.brandfoot',
        '.page.overflow-flagged',
      ]) {
        expect(theme.css).toContain(cls);
      }
    }
  });

  it('resolveThemeCss：未知/空回退 CLASSIC_BLUE', () => {
    expect(resolveThemeCss('unknown-theme')).toBe(resolveThemeCss('CLASSIC_BLUE'));
    expect(resolveThemeCss(undefined)).toBe(resolveThemeCss('CLASSIC_BLUE'));
    expect(resolveThemeCss(null)).toBe(resolveThemeCss('CLASSIC_BLUE'));
  });

  it('CLASSIC_BLUE golden 快照：输出与改造前基线逐字节一致（零回归铁证）', () => {
    const golden = readFileSync(
      join(__dirname_, '__fixtures__', 'golden-classic-blue.html'),
      'utf8',
    );
    expect(fillCardsHtml(GOLDEN_PAGES, { themeId: 'CLASSIC_BLUE' })).toBe(golden);
    expect(fillCardsHtml(GOLDEN_PAGES)).toBe(golden);
  });

  it('主题切换只换 <style>：body 结构不变（内联 logo SVG 允许按主题切变体）', () => {
    // logo SVG 变体(blue/ink/ink-translucent)是有意的主题内联色适配,归一化后比对结构
    const bodyOf = (h: string) =>
      h.slice(h.indexOf('<body>')).replace(/<svg viewBox="0 0 96 96".*?<\/svg>/g, '<logo/>');
    const classic = fillCardsHtml(GOLDEN_PAGES, { themeId: 'CLASSIC_BLUE' });
    const warm = fillCardsHtml(GOLDEN_PAGES, { themeId: 'WARM_MAGAZINE' });
    const dark = fillCardsHtml(GOLDEN_PAGES, { themeId: 'DARK_CONTRAST' });
    expect(warm).not.toBe(classic);
    expect(dark).not.toBe(classic);
    expect(bodyOf(warm)).toBe(bodyOf(classic));
    expect(bodyOf(dark)).toBe(bodyOf(classic));
  });

  it('画布常量不变（溢出检测与 @2x 截图依赖）', () => {
    expect(XHS_CARD_WIDTH).toBe(1080);
    expect(XHS_CARD_HEIGHT).toBe(1440);
  });
});
