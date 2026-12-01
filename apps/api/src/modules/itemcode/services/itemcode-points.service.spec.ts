import { describe, expect, it, vi } from 'vitest';
import { ItemcodePointsService } from './itemcode-points.service';

/**
 * 扫码积分计算回归测试。
 * 契约口径（2026-12-01 修复「分当元」）：源端 product_product.price 单位为分，
 * 倍率语义为「售价（元）的倍率」（平台参数 help 文案），故积分 = 分/100 × 倍率。
 * 未归类走平台参数默认倍率，留空/非法按 0（fail-closed 不发分）。
 */
function createService(settings: Record<string, string> = {}) {
  const prisma: any = {
    itemcodeProduct: { findUnique: vi.fn() },
  };
  const settingsService: any = { get: vi.fn((key: string) => settings[key]) };
  return { service: new ItemcodePointsService(prisma, settingsService), prisma };
}

/** 归类启用类别：买 1.0 / 销 2.0（298 元化妆品的合理倍率） */
const activeCategory = {
  isActive: true,
  buyMultiplier: 1.0,
  saleMultiplier: 2.0,
};

describe('ItemcodePointsService.computeByProductId（分→元换算）', () => {
  it('归类产品：price=29800 分（298 元）× 类别买倍率 1.0 → 298 积分（不是 29800）', async () => {
    const { service, prisma } = createService();
    prisma.itemcodeProduct.findUnique.mockResolvedValue({
      price: 29800,
      category: activeCategory,
    });
    const result = await service.computeByProductId(1);
    expect(result).not.toBeNull();
    expect(result!.buyPoints).toBe(298);
    expect(result!.salePoints).toBe(596);
    expect(result!.basis).toBe('category');
  });

  it('未归类产品：走默认倍率 0.05（元语义）→ 298 元 × 0.05 = 14.9 → 15 积分', async () => {
    const { service, prisma } = createService({ ITEMCODE_DEFAULT_BUY_MULTIPLIER: '0.05' });
    prisma.itemcodeProduct.findUnique.mockResolvedValue({ price: 29800, category: null });
    const result = await service.computeByProductId(1);
    expect(result!.buyPoints).toBe(15);
    expect(result!.basis).toBe('default');
  });

  it('默认倍率留空 → 按 0（fail-closed 不发分）', async () => {
    const { service, prisma } = createService();
    prisma.itemcodeProduct.findUnique.mockResolvedValue({ price: 29800, category: null });
    const result = await service.computeByProductId(1);
    expect(result!.buyPoints).toBe(0);
    expect(result!.salePoints).toBe(0);
    expect(result!.basis).toBe('default');
  });

  it('默认倍率非法字符串 → 按 0', async () => {
    const { service, prisma } = createService({
      ITEMCODE_DEFAULT_BUY_MULTIPLIER: 'abc',
      ITEMCODE_DEFAULT_SALE_MULTIPLIER: '-1',
    });
    prisma.itemcodeProduct.findUnique.mockResolvedValue({ price: 29800, category: null });
    const result = await service.computeByProductId(1);
    expect(result!.buyPoints).toBe(0);
    expect(result!.salePoints).toBe(0);
  });

  it('类别停用视同未归类（走默认倍率）', async () => {
    const { service, prisma } = createService({ ITEMCODE_DEFAULT_BUY_MULTIPLIER: '0.1' });
    prisma.itemcodeProduct.findUnique.mockResolvedValue({
      price: 29800,
      category: { ...activeCategory, isActive: false },
    });
    const result = await service.computeByProductId(1);
    expect(result!.buyPoints).toBe(30); // 298 × 0.1 = 29.8 → 30
    expect(result!.basis).toBe('default');
  });

  it('price 缺失 → 返回 null（调用方回退中台数额）', async () => {
    const { service, prisma } = createService();
    prisma.itemcodeProduct.findUnique.mockResolvedValue({ price: null, category: null });
    expect(await service.computeByProductId(1)).toBeNull();
  });

  it('产品未同步 / productId 缺失 → 返回 null', async () => {
    const { service, prisma } = createService();
    prisma.itemcodeProduct.findUnique.mockResolvedValue(null);
    expect(await service.computeByProductId(1)).toBeNull();
    expect(await service.computeByProductId(null)).toBeNull();
    expect(prisma.itemcodeProduct.findUnique).toHaveBeenCalledTimes(1);
  });
});
