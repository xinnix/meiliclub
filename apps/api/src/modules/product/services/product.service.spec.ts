import { describe, expect, it } from 'vitest';
import { ProductService } from './product.service';

/**
 * formatForPrompt 目录呈现契约（KF 意图/KF 生成/商城导购/侧边栏四处 prompt 共享）：
 * 行格式 `- {slug}: "{name}"（类目：X）- 简介 价格：Y元。特点：…`。
 * 类目是 2026-11-19 发卡降激进改造的一部分：给意图层 LLM 跨品类区分线索。
 */

function makeService() {
  return new ProductService({} as any);
}

describe('ProductService.formatForPrompt', () => {
  it('含 slug/名称/类目/简介/价格', () => {
    const text = makeService().formatForPrompt([
      {
        slug: 'repair-cream',
        name: '修护面霜',
        category: '护肤',
        shortDescription: '屏障修护',
        priceFen: 29900,
        features: ['温和'],
      },
    ]);
    expect(text).toContain('- repair-cream: "修护面霜"（类目：护肤）');
    expect(text).toContain('屏障修护');
    expect(text).toContain('价格：299.00元');
    expect(text).toContain('特点：温和');
  });

  it('类目缺失收敛为「未分类」；空目录给占位文案', () => {
    const text = makeService().formatForPrompt([
      { slug: 's', name: 'n', category: null, shortDescription: '', priceFen: 100, features: [] },
    ]);
    expect(text).toContain('（类目：未分类）');
    expect(makeService().formatForPrompt([])).toBe('（暂无可用产品）');
  });
});
