import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { OneidMergeService } from '../../wecom/services/oneid-merge.service';
import { SidebarTagsService, TagItem } from './sidebar-tags.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { describeKfMessage } from '../../wechat-kf/services/kf-media-describe';

@Injectable()
export class SidebarProfileService {
  private readonly logger = new Logger(SidebarProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wecomApi: WecomApiService,
    private readonly tagsService: SidebarTagsService,
    private readonly settings: SettingsService,
    private readonly oneidMerge: OneidMergeService,
    private readonly contactMemory: ContactMemoryService,
  ) {}

  /**
   * 客户画像聚合（侧边栏核心）：
   * 定位 Contact（externalUserId 优先，回退 KF openId）→ 联出 User 完整订单历史 + 最近 KF 会话
   * → 行为标签实时推导 + 渠道标签合并
   */
  async getProfile(
    externalUserId: string,
    member: { userId: string; corpId: string },
  ): Promise<any> {
    let contact =
      (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
      (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }));

    if (!contact) {
      // 自动建档：新客户（未走过 KF/归因）打开侧边栏时创建空画像，
      // 后续随粘贴对话资产化、交易、归因回调逐步完善
      contact = await this.prisma.contact
        .create({
          data: {
            openId: externalUserId,
            externalUserId,
            metadata: { autoProfile: true, createdAt: new Date().toISOString() },
          },
        })
        .catch(async () => {
          // 并发/唯一冲突兜底：再查一次
          return (
            (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
            (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }))
          );
        });
    }

    if (!contact) throw new NotFoundException('客户画像创建失败');

    // OneID 归并（unionid 桥接）：企微好友详情自带 unionid；未加好友的 KF 访客
    // 走 kf/customer/batchget 兜底（contact.unionId 缺失才调，拿到即落库缓存）
    const external = await this.fetchExternalDetail(externalUserId, member.corpId);
    // 仅空写：企微备注名回填 contacts.nickname——任务列表/跨客户待办等自有数据面
    // 显示客户名全靠这个字段（企微里销售设置的备注名只存在于企微侧，不回写就永远「客户」兜底）
    if (external?.userName && !contact.nickname) {
      await this.prisma.contact
        .update({ where: { id: contact.id }, data: { nickname: external.userName } })
        .catch(() => {});
      contact = { ...contact, nickname: external.userName };
    }
    // 仅空写：externalcontact/get 的 phone（缺省 remark_phone）补 Contact.phone（B1 补桥，
    // 手机号归并通道 mergeByPhone ① 的数据来源；已有值不覆盖，失败不阻断画像）
    await this.oneidMerge.backfillContactPhone(contact.id, external?.phone).catch(() => {});
    let unionId = external?.unionId ?? contact.unionId ?? null;
    if (!unionId) {
      unionId = await this.oneidMerge.fetchKfUnionId(member.corpId, externalUserId);
    }
    const mergedUserId = await this.oneidMerge.applyMerge(contact.id, unionId);
    if (mergedUserId && mergedUserId !== contact.userId) {
      contact = { ...contact, userId: mergedUserId }; // 归并当次请求即联出订单
    }

    // OneID 打通后联出小程序用户完整订单历史
    const user = contact.userId
      ? await this.prisma.user.findUnique({
          where: { id: contact.userId },
          include: { orders: { include: { product: true }, orderBy: { createdAt: 'desc' } } },
        })
      : null;

    // Contact 直接订单（KF 逼单单等）
    const contactOrders = await this.prisma.order.findMany({
      where: { contactId: contact.id },
      include: { product: true },
      orderBy: { createdAt: 'desc' },
    });

    // 最近会话摘要：KF 会话记录 + 销售粘贴的实时对话（合并按时间排序，企微无 API 可读历史）
    const kfMessages = await this.prisma.conversationMessage.findMany({
      where: { externalUserId },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    const pastedRows = await this.prisma.pastedConversation.findMany({
      where: { externalUserId },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    const recentMessages = [
      ...pastedRows.map((p) => ({
        role: 'note' as const,
        type: 'TEXT',
        content: p.content,
        createdAt: p.createdAt,
      })),
      // 媒体行投影为占位/转写（P1 落 mediaText 后自动变实）：裸 JSON 不再直出侧边栏；
      // type 随行投影供前端渲染媒体标识，媒体行文本截 60 字（RecentSession 摘要口径）
      ...kfMessages.map((m) => ({
        ...m,
        content: m.type === 'TEXT' ? m.content : describeKfMessage(m).slice(0, 60),
      })),
    ]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 10);

    const orders = this.mergeOrders(user?.orders ?? [], contactOrders);
    const behaviorTags = this.tagsService.deriveBehaviorTags(orders as any);
    const tags = this.tagsService.merge((contact.tags as unknown as TagItem[]) ?? [], behaviorTags);
    // 结构化记忆（ContactMemory）：销售侧记忆卡数据源（可查改删，vision §8）
    const memories = await this.contactMemory.listInjectable(contact.id);

    const paidOrders = orders.filter(
      (o) => o.status === 'PAID' || o.status === 'SHIPPED' || o.status === 'COMPLETED',
    );
    const stats = {
      totalOrders: orders.length,
      paidOrders: paidOrders.length,
      totalPaidAmountFen: paidOrders.reduce((s, o) => s + o.totalAmountFen, 0),
      // 积分在 User 上（OneID 归并后可读；未归并的企微顾客无小程序账户 → 0）
      pointsBalance: user?.pointsBalance ?? 0,
      firstOrderAt: paidOrders[paidOrders.length - 1]?.paidAt ?? null,
      lastOrderAt: paidOrders[0]?.paidAt ?? null,
    };

    return {
      member,
      external,
      contact: {
        id: contact.id,
        nickname: contact.nickname,
        avatarUrl: contact.avatarUrl,
        intentLevel: contact.intentLevel,
        status: contact.status,
        // 画像段落（customer_profile 场景产物）：空 = 尚未生成；概览=对全部要点的总结
        profileSummary: contact.profileSummary ?? null,
        // 画像要点条目 [{text,weight,at}]：展开层主数据（at=形成时间，文本未变条目继承）
        profilePoints: Array.isArray(contact.profilePoints) ? contact.profilePoints : [],
        profileUpdatedAt: contact.profileUpdatedAt?.toISOString() ?? null,
        profileLocked: Boolean(
          (contact.metadata as Record<string, unknown> | null)?.profileLockedAt,
        ),
      },
      tags,
      memories: memories.map((m) => ({
        id: m.id,
        type: m.type,
        subject: m.subject,
        content: m.content,
        confidence: m.confidence,
        weight: m.weight,
        status: m.status,
        locked: Boolean(m.lockedAt),
        // 弹窗溯源五要素：来源摘录 / 首次记录 / 最近更新 / 来源 / 备注
        excerpt: m.sourceExcerpt,
        createdAt: m.createdAt,
        sourceType: m.sourceType,
        note: m.note,
        updatedAt: m.updatedAt,
      })),
      orders: orders.map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        status: o.status,
        totalAmountFen: o.totalAmountFen,
        productName: o.product?.name ?? null,
        category: o.product?.category ?? null,
        source: o.source,
        createdAt: o.createdAt,
        paidAt: o.paidAt,
      })),
      stats,
      recentMessages: recentMessages.map((m) => ({
        role: m.role,
        type: m.type,
        content: m.content,
        createdAt: m.createdAt,
      })),
    };
  }

  /** 订单历史合并：小程序侧(user.orders) + KF 侧(contact orders)，按 id 去重 */
  private mergeOrders(userOrders: any[], contactOrders: any[]): any[] {
    const map = new Map<string, any>();
    for (const o of userOrders) map.set(o.id, o);
    for (const o of contactOrders) if (!map.has(o.id)) map.set(o.id, o);
    return [...map.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /** 企微客户详情补充（name/avatar/unionid/phone）；未配置 secret 或 API 失败时降级 null 不阻断 */
  private async fetchExternalDetail(
    externalUserId: string,
    corpId: string,
  ): Promise<{
    userName?: string | null;
    avatarUrl?: string | null;
    isFollow?: boolean;
    unionId?: string | null;
    phone?: string | null;
  } | null> {
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret) return null;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getExternalContact(token, externalUserId);
      const info = data?.external_contact;
      if (!info) return null;
      return {
        userName: info.name ?? null,
        avatarUrl: info.avatar ?? null,
        isFollow: Array.isArray(data?.follow_user) && data.follow_user.length > 0,
        unionId: info.unionid ?? null,
        // B1 补桥：phone 缺省取 remark_phone（销售备注手机号）
        phone: info.phone ?? info.remark_phone ?? null,
      };
    } catch (err: any) {
      this.logger.warn(`客户详情软校验失败（降级返回自有画像）: ${externalUserId}`, err.message);
      return null;
    }
  }
}
