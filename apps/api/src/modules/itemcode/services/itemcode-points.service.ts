import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';

/** 扫码积分计算结果：购买（顾客领取）与销售（美容师）两路数额 */
export interface ItemcodePointsResult {
  buyPoints: number;
  salePoints: number;
  /** 倍率来源：category = 产品已归入启用类别；default = 平台参数默认倍率 */
  basis: 'category' | 'default';
}

/**
 * 扫码积分计算（2026-12-01 积分主权迁商城）：
 * 积分 = 售价（元）× 倍率。源端 product_product.price 单位为分（中台 admin 提交时 ×100 存储），
 * 计算前先 /100 换算为元；产品归入启用类别按类别倍率；未归类走平台参数默认倍率，
 * 留空按 0 = 不发积分（fail-closed）。
 * 一物一码核销响应带回的积分数额仅存档对账（ItemcodeClaimLedger.sourcePoints），不再作为入账依据。
 */
@Injectable()
export class ItemcodePointsService {
  private readonly logger = new Logger(ItemcodePointsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * 按中台产品 id 计算扫码积分。
   * 返回 null = 无法计算（productId 缺失 / 产品未同步 / 售价缺失）——调用方回退中台数额兜底，不丢积分。
   */
  async computeByProductId(productId: number | null): Promise<ItemcodePointsResult | null> {
    if (productId == null) return null;
    const product = await this.prisma.itemcodeProduct.findUnique({
      where: { externalId: productId },
      include: { category: true },
    });
    if (!product || product.price == null) return null;
    return this.computeForProduct(product.price, product.category);
  }

  /** 售价 + 类别（可空）→ 积分；类别停用视同未归类 */
  computeForProduct(
    price: Prisma.Decimal | number,
    category: {
      isActive: boolean;
      buyMultiplier: Prisma.Decimal;
      saleMultiplier: Prisma.Decimal;
    } | null,
  ): ItemcodePointsResult {
    const useCategory = category != null && category.isActive;
    // 源端 price 单位为分（中台 ×100 存储），倍率按「售价（元）的倍率」语义，先换算为元
    const priceYuan = Number(price) / 100;
    const buyMultiplier = useCategory
      ? Number(category.buyMultiplier)
      : this.defaultMultiplier('ITEMCODE_DEFAULT_BUY_MULTIPLIER');
    const saleMultiplier = useCategory
      ? Number(category.saleMultiplier)
      : this.defaultMultiplier('ITEMCODE_DEFAULT_SALE_MULTIPLIER');
    return {
      buyPoints: Math.max(0, Math.round(priceYuan * buyMultiplier)),
      salePoints: Math.max(0, Math.round(priceYuan * saleMultiplier)),
      basis: useCategory ? 'category' : 'default',
    };
  }

  /** 默认倍率（平台参数）：非法/留空一律按 0，fail-closed 不发分 */
  private defaultMultiplier(key: string): number {
    const raw = this.settings.get(key);
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
}
