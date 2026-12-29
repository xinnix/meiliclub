import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { MarketingRunService } from '../../marketing/services/marketing-run.service';
import { resolveServerUrl } from '../../../shared/utils/file-url';
import { getDefaultCardCoverUrl } from '../../../shared/utils/wecom-card';

const TOKEN_RETRY_LIMIT = 3;

/**
 * 侧边栏兑换卡（M4）：拉可发卡种 + 定向发卡 + 组装小程序卡片参数。
 * contactId 服务端由 externalUserId 反查（回落 openId），不信任前端。
 */
@Injectable()
export class SidebarCouponService {
  private readonly logger = new Logger(SidebarCouponService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly marketingRunService: MarketingRunService,
  ) {}

  /** 可发卡种列表（ACTIVE 兑换卡 + 商品在售），含已发数量 */
  async listTemplates() {
    const templates = await this.prisma.couponTemplate.findMany({
      where: { status: 'ACTIVE', kind: 'REDEEM', deletedAt: null },
      orderBy: [{ sort: 'asc' }, { updatedAt: 'desc' }],
      include: {
        product: { select: { id: true, name: true, priceFen: true, coverImage: true } },
        _count: { select: { coupons: true } },
      },
    });
    return templates.map((t) => ({
      id: t.id,
      name: t.name,
      validDays: t.validDays,
      totalCount: t.totalCount,
      issuedCount: t._count.coupons,
      remaining: t.totalCount == null ? null : Math.max(0, t.totalCount - t._count.coupons),
      product: t.product,
    }));
  }

  /**
   * 定向发卡：生成一次性 token 实例，返回小程序卡片发送参数。
   * contactId 必须能反查到（没有 Contact 的对象无法定向发卡）。
   * runId 传 = 营销引擎建议发放（F13）：发卡成功后把 MarketingRun 置 CONFIRMED（AI 建议采纳归因）。
   */
  async issue(
    templateId: string,
    externalUserId: string,
    member: { userId: string; corpId: string },
    runId?: string,
  ) {
    const template = await this.prisma.couponTemplate.findFirst({
      where: { id: templateId, status: 'ACTIVE', deletedAt: null },
      include: { product: true },
    });
    if (!template) throw new BadRequestException('兑换卡模板不存在或未启用');
    if (!template.product || template.product.status !== 'ACTIVE') {
      throw new BadRequestException('绑定的商品已下架，无法发卡');
    }
    if (template.totalCount != null) {
      const issued = await this.prisma.coupon.count({ where: { templateId } });
      if (issued >= template.totalCount) throw new BadRequestException('该兑换卡已达发放上限');
    }

    // contactId 服务端反查（不信任前端）
    const contact =
      (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
      (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }));
    if (!contact) throw new BadRequestException('未找到该客户的联系记录，无法定向发卡');

    const coupon = await this.createWithRetry({
      templateId: template.id,
      contactId: contact.id,
      expireAt: new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000),
      issuedByMemberUserid: member.userId,
    });

    this.logger.log(
      `兑换卡发放: template=${template.name} contact=${contact.id} member=${member.userId} token=${coupon.token.slice(0, 8)}...`,
    );

    // 营销建议采纳回写（fire-and-forget；条件流转幂等，失败不影响发卡结果）
    if (runId) {
      void this.marketingRunService
        .confirmByCoupon(runId, coupon.id, member.userId)
        .catch((err: Error) =>
          this.logger.warn(`营销建议确认回写失败 run=${runId}: ${err.message}`),
        );
    }

    // 卡片参数（侧边栏 ww.sendChatMessage 格式：img_url + page，page 需 .html 后缀）
    const appid = this.settings.get('MINIAPP_APPID') ?? '';
    if (!appid) throw new BadRequestException('未配置 MINIAPP_APPID（小程序 appid）');
    return {
      couponId: coupon.id,
      tokenPrefix: coupon.token.slice(0, 8),
      card: {
        appid,
        title: `专属好礼：${template.product.name}`,
        // 企微卡片一律用默认封面（商品 cover_image 多为开发机地址，发卡必失败）
        imgUrl: getDefaultCardCoverUrl(resolveServerUrl(this.settings)),
        page: `pages/coupon/redeem.html?token=${coupon.token}`,
      },
    };
  }

  /** token 唯一冲突时重新生成重试（镜像 OrderNoService 模式） */
  private async createWithRetry(data: {
    templateId: string;
    contactId: string;
    expireAt: Date;
    issuedByMemberUserid: string;
  }) {
    let lastErr: unknown;
    for (let i = 0; i < TOKEN_RETRY_LIMIT; i++) {
      try {
        return await this.prisma.coupon.create({
          data: { ...data, token: randomBytes(16).toString('hex') },
        });
      } catch (e: any) {
        // P2002: unique constraint（token 撞车，重试）
        if (e?.code === 'P2002') {
          lastErr = e;
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }
}
