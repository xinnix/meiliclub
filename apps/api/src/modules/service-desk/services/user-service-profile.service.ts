import { Injectable } from '@nestjs/common';
import { ContactWindow, Prisma } from '@meiliclub/database';
import {
  UserServicePreferences,
  UserServicePreferencesSchema,
  UpdateServiceSettingsInput,
  PreferenceQuestionKey,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ContactMemoryService,
  type ContactMemoryRow,
} from '../../contact-memory/services/contact-memory.service';
import { PreferenceQuestionsService } from './preference-questions.service';

type UserServiceProfileRow = {
  preferences: UserServicePreferences | null;
  onboardedAt: Date | null;
  aiPersonalization: boolean;
  contactWindow: string;
};

/** 降级链取数：企微侧 ContactMemory（调用方已预载时直传，免重复查询） */
interface MemorySectionOptions {
  contactMemories?: ContactMemoryRow[];
}

/**
 * 用户服务档案（UserServiceProfile）：C 端自声明偏好 + 简化授权设置，一行一用户（懒建 upsert）。
 * 与 ContactMemory 来源正交（自述 vs AI 推断），注入合并在 buildMemorySection（P2）。
 */
@Injectable()
export class UserServiceProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contactMemory: ContactMemoryService,
    private readonly prefQuestions: PreferenceQuestionsService,
  ) {}

  /**
   * 记忆段统一取数（C 端 mall 助手 / KF 接待 / Copilot 话术三处共用）。
   * 降级链：企微侧 ContactMemory → 用户自声明偏好 → 双空 = undefined（引擎侧通用兜底）。
   * aiPersonalization=false 在源头关闸：返回 undefined，三处 AI 一并退化为无记忆通用接待
   * （红线 3 简化版；「人看不关」——admin CRM / sidebar 人工查看不经过本方法）。
   * 返回内容为「### 客户自述 / ### 企微侧记录」两小节，外层记忆卡标题由各 kernel 渲染。
   */
  async buildMemorySection(
    userId: string | null,
    opts?: MemorySectionOptions,
  ): Promise<string | undefined> {
    let selfSection: string | undefined;
    let contactRows = opts?.contactMemories;

    if (userId) {
      const row = await this.prisma.userServiceProfile.findUnique({ where: { userId } });
      if (row && !row.aiPersonalization) return undefined; // 源头关闸
      selfSection = this.renderPreferences(
        row?.preferences ? UserServicePreferencesSchema.safeParse(row.preferences) : null,
      );
      if (!contactRows) {
        contactRows = await this.prisma.contact
          .findMany({
            where: { userId },
            select: { memories: true },
          })
          .then((contacts) => contacts.flatMap((c) => c.memories))
          .catch(() => undefined);
      }
    }

    const contactSection = contactRows?.length
      ? this.contactMemory.formatForPrompt(contactRows) || undefined
      : undefined;
    if (!selfSection && !contactSection) return undefined;
    return [
      selfSection && `### 客户自述（用户在小程序主动填写，置信最高）\n${selfSection}`,
      contactSection && `### 企微侧记录（AI 从接待与订单中沉淀）\n${contactSection}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /**
   * 自述偏好渲染：按启用题遍历（行序 = 配置题序），每题值非空 → `- summaryLabel：值`。
   * key→单位映射固定在代码（key 池 = PreferenceQuestionKey 四题）；禁用题/空值跳过；全空 undefined。
   * DEFAULT 配置下与历史逐字一致（偏好/禁忌 join 顿号、预算 N 元内、使用/回购周期 约 N 天）。
   */
  private renderPreferences(
    parsed: { success: boolean; data?: unknown } | null,
  ): string | undefined {
    if (!parsed?.success) return undefined;
    const p = parsed.data as UserServicePreferences;
    const values: Record<PreferenceQuestionKey, unknown> = {
      favorites: p.favorites,
      taboo: p.taboo,
      budgetYuan: p.budgetYuan,
      cycleDays: p.cycleDays,
    };
    const lines: string[] = [];
    for (const q of this.prefQuestions.getEnabledQuestions()) {
      const v = values[q.key];
      if (v == null) continue;
      if (Array.isArray(v)) {
        if (v.length === 0) continue;
        lines.push(`- ${q.summaryLabel}：${v.join('、')}`);
      } else if (q.key === 'budgetYuan') {
        lines.push(`- ${q.summaryLabel}：${v} 元内`);
      } else if (q.key === 'cycleDays') {
        lines.push(`- ${q.summaryLabel}：约 ${v} 天`);
      }
    }
    return lines.length ? lines.join('\n') : undefined;
  }

  /** 读取（不存在则视为全默认，不落行——写路径才懒建） */
  async get(userId: string): Promise<UserServiceProfileRow> {
    const row = await this.prisma.userServiceProfile.findUnique({ where: { userId } });
    return row ? this.toView(row) : this.emptyView();
  }

  /** 是否已完成引导问答 */
  async isOnboarded(userId: string): Promise<boolean> {
    const row = await this.prisma.userServiceProfile.findUnique({
      where: { userId },
      select: { onboardedAt: true },
    });
    return row?.onboardedAt != null;
  }

  /** 写偏好（body=null 清空）；成功即视为完成引导（onboardedAt 落 now，幂等刷新） */
  async updatePreferences(userId: string, prefs: UserServicePreferences | null) {
    const preferences =
      prefs === null
        ? Prisma.JsonNull
        : (UserServicePreferencesSchema.parse(prefs) as Prisma.InputJsonValue);
    const row = await this.prisma.userServiceProfile.upsert({
      where: { userId },
      create: { userId, preferences, onboardedAt: new Date() },
      update: { preferences, onboardedAt: new Date() },
    });
    return this.toView(row);
  }

  /** 授权设置（aiPersonalization / contactWindow），部分更新 */
  async updateSettings(userId: string, input: UpdateServiceSettingsInput) {
    const row = await this.prisma.userServiceProfile.upsert({
      where: { userId },
      create: {
        userId,
        aiPersonalization: input.aiPersonalization ?? true,
        contactWindow: input.contactWindow ?? ContactWindow.ANYTIME,
      },
      update: {
        ...(input.aiPersonalization === undefined
          ? {}
          : { aiPersonalization: input.aiPersonalization }),
        ...(input.contactWindow === undefined ? {} : { contactWindow: input.contactWindow }),
      },
    });
    return this.toView(row);
  }

  private toView(row: {
    preferences: Prisma.JsonValue | null;
    onboardedAt: Date | null;
    aiPersonalization: boolean;
    contactWindow: string;
  }): UserServiceProfileRow {
    const parsed = row.preferences ? UserServicePreferencesSchema.safeParse(row.preferences) : null;
    return {
      preferences: parsed?.success ? parsed.data : null,
      onboardedAt: row.onboardedAt,
      aiPersonalization: row.aiPersonalization,
      contactWindow: row.contactWindow,
    };
  }

  private emptyView(): UserServiceProfileRow {
    return {
      preferences: null,
      onboardedAt: null,
      aiPersonalization: true,
      contactWindow: ContactWindow.ANYTIME,
    };
  }

  /**
   * 服务时间线（档案页读模型）：提醒 ∪ 订单 ∪ 积分兑换/核销流水，按时间倒序归并分页。
   * 每源各取 page*limit 条内存归并后切片——单用户数据量级（几十条）下最简且正确；
   * 提醒行只是「通知层」，即使漏派生，订单/流水仍完整出现在时间线（记录层不依赖写入方）。
   */
  async listTimeline(userId: string, page = 1, limit = 20) {
    const take = Math.min(page * limit, 200);
    const [reminders, orders, ledgers, reminderCount, orderCount, ledgerCount] = await Promise.all([
      this.prisma.userServiceReminder.findMany({
        where: { userId },
        orderBy: { occurredAt: 'desc' },
        take,
      }),
      this.prisma.order.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take,
        select: {
          id: true,
          orderNo: true,
          source: true,
          status: true,
          totalAmountFen: true,
          pointsCost: true,
          createdAt: true,
        },
      }),
      this.prisma.pointsLedger.findMany({
        where: { userId, reasonCode: { in: ['ORDER_REDEEM', 'EXTERNAL_ORDER_REDEEM'] } },
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.userServiceReminder.count({ where: { userId } }),
      this.prisma.order.count({ where: { userId } }),
      this.prisma.pointsLedger.count({
        where: { userId, reasonCode: { in: ['ORDER_REDEEM', 'EXTERNAL_ORDER_REDEEM'] } },
      }),
    ]);

    type TimelineItem = {
      id: string;
      kind: 'REMINDER' | 'ORDER' | 'POINTS';
      title: string;
      body: string;
      linkPath?: string;
      occurredAt: Date;
    };

    const items: TimelineItem[] = [
      ...reminders.map((r) => ({
        id: r.id,
        kind: 'REMINDER' as const,
        title: r.title,
        body: r.body,
        linkPath: r.linkPath ?? undefined,
        occurredAt: r.occurredAt,
      })),
      ...orders.map((o) => {
        const isRedeem = o.source === 'POINTS_REDEEM';
        return {
          id: o.id,
          kind: 'ORDER' as const,
          title: isRedeem ? '积分兑换' : `订单 ${o.orderNo}`,
          body: isRedeem
            ? `${o.pointsCost != null ? `${o.pointsCost} 积分` : ''}${o.totalAmountFen > 0 ? ` + ¥${(o.totalAmountFen / 100).toFixed(2)} 现金` : ''}`.trim() ||
              '积分商城兑换'
            : `¥${(o.totalAmountFen / 100).toFixed(2)} · ${ORDER_STATUS_TEXT[o.status] ?? o.status}`,
          linkPath: `/pages/order/detail?orderNo=${o.orderNo}`,
          occurredAt: o.createdAt,
        };
      }),
      ...ledgers.map((l) => ({
        id: l.id,
        kind: 'POINTS' as const,
        title: l.reasonCode === 'ORDER_REDEEM' ? '积分兑换扣减' : '公域订单核销',
        body: `${l.delta > 0 ? '+' : ''}${l.delta} 积分`,
        occurredAt: l.createdAt,
      })),
    ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

    const total = reminderCount + orderCount + ledgerCount;
    const slice = items.slice((page - 1) * limit, page * limit);
    return {
      rows: slice,
      total,
      page,
      limit,
      hasMore: page * limit < total && slice.length > 0,
    };
  }
}

const ORDER_STATUS_TEXT: Record<string, string> = {
  PENDING: '待支付',
  PAID: '已支付',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已关闭',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
};
