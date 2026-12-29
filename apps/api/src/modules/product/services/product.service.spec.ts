import { describe, expect, it, vi } from 'vitest';
import { ProductService } from './product.service';

/**
 * formatForPrompt 目录呈现契约（KF 意图/KF 生成/商城导购/侧边栏四处 prompt 共享）：
 * 行格式 `- {slug}: "{name}"（类目：X）- 简介 价格：Y元。特点：…`。
 * 类目是 2026-11-19 发卡降激进改造的一部分：给意图层 LLM 跨品类区分线索。
 *
 * findActive 契约：默认排除营销辅助品（marketingOnly，顾客侧浏览入口不展示）；
 * 员工侧 copilot 话术传 { includeMarketingOnly: true } 照旧可见。
 */

function makeService(prisma: any = {}) {
  return new ProductService(prisma);
}

function makePrismaForFindActive() {
  return {
    product: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

describe('ProductService.findActive（marketingOnly / displayOnly 过滤）', () => {
  it('默认排除营销辅助品与仅展示分类商品：where 带 marketingOnly:false + 排除 displayOnly 分类', async () => {
    const prisma = makePrismaForFindActive();
    await makeService(prisma).findActive();
    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: 'ACTIVE',
      deletedAt: null,
      marketingOnly: false,
    });
    expect(where.OR).toEqual([
      { categoryRef: { is: null } },
      { categoryRef: { is: { displayOnly: false } } },
    ]);
  });

  it('includeMarketingOnly:true（员工侧 copilot）不带 marketingOnly 过滤，但仍排除仅展示分类', async () => {
    const prisma = makePrismaForFindActive();
    await makeService(prisma).findActive({ includeMarketingOnly: true });
    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('ACTIVE');
    expect(where.deletedAt).toBeNull();
    expect(where).not.toHaveProperty('marketingOnly');
    expect(where.OR).toEqual([
      { categoryRef: { is: null } },
      { categoryRef: { is: { displayOnly: false } } },
    ]);
  });
});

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
