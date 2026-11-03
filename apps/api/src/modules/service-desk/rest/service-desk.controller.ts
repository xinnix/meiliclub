import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  MarkRemindersReadSchema,
  TrackEventSchema,
  UpdateServiceSettingsSchema,
  UserServicePreferencesSchema,
  EVENT_CATALOG,
} from '@wesale/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { EventService } from '../../event/services/event.service';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../../assistant/guards/optional-user-jwt.guard';
import { UserServiceProfileService } from '../services/user-service-profile.service';
import { UserReminderService } from '../services/user-reminder.service';
import { PreferenceQuestionsService } from '../services/preference-questions.service';
import type { MarkRemindersReadInput } from '@wesale/shared';

/** zod 校验失败 → 400（同 points.controller 范式） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : issue?.message || '参数错误',
    );
  }
  return result.data;
}

/**
 * 服务台 REST（小程序专用）：
 * - /service-desk/profile* 必须登录（user JWT）——偏好/授权设置无匿名形态（红线 3）
 * - /service-desk/preference-questions 公开（题面配置，无个人数据）
 * - /events/track 允许匿名（漏斗需要登录前行为），source 强制 miniapp
 */
@Controller()
export class ServiceDeskController {
  constructor(
    private readonly profileService: UserServiceProfileService,
    private readonly reminderService: UserReminderService,
    private readonly prefQuestions: PreferenceQuestionsService,
    private readonly events: EventService,
  ) {}

  // ─── 服务动态（提醒只读，C 端不暴露 sourceType/sourceId 内部字段）─────────

  /** 首页「今日为你」：未读数 + 最新 3 条可见提醒 + 最新顾问动态（顾问称呼由前端复用 /employees/advisor）。
   * body 走简版文案（不带订单号/运单号），完整信息留在服务动态页/时间线（有简有繁）。 */
  @Get('service-desk/summary')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getSummary(@CurrentUser('id') userId: string) {
    const [unreadCount, { rows }] = await Promise.all([
      this.reminderService.countUnread(userId),
      this.reminderService.listVisible(userId, { take: 3 }),
    ]);
    return {
      unreadCount,
      reminders: rows.map((row) => ({
        ...ServiceDeskController.toReminderDto(row),
        body: ServiceDeskController.briefBody(row.type, row.body, row.metadata),
        // 简版出口不下发 metadata（内含订单号/运单号快照），首页 UI 也不消费
        metadata: undefined,
      })),
    };
  }

  @Get('service-desk/reminders')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async listReminders(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; limit?: string },
  ) {
    const page = Number.parseInt(query.page || '', 10) || 1;
    const limit = Math.min(Number.parseInt(query.limit || '', 10) || 20, 50);
    const { rows, total } = await this.reminderService.listVisible(userId, { page, limit });
    return { rows: rows.map(ServiceDeskController.toReminderDto), total, page, limit };
  }

  /** 服务档案时间线：提醒 ∪ 订单 ∪ 兑换/核销流水归并（强制 where userId，无越权面） */
  @Get('service-desk/timeline')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  listTimeline(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; limit?: string },
  ) {
    const page = Number.parseInt(query.page || '', 10) || 1;
    const limit = Math.min(Number.parseInt(query.limit || '', 10) || 20, 50);
    return this.profileService.listTimeline(userId, page, limit);
  }

  @Post('service-desk/reminders/read')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  markRead(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const input = parseOrBadRequest(MarkRemindersReadSchema, body ?? {}) as MarkRemindersReadInput;
    return this.reminderService.markRead(userId, input);
  }

  // ─── 服务档案：偏好 + 授权设置 ─────────────────────────────────

  @Get('service-desk/profile')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getProfile(@CurrentUser('id') userId: string) {
    return this.profileService.get(userId);
  }

  /**
   * 写偏好；空对象 {} = 清空（个保法删除权落点；顶层 JSON null 会被 body-parser strict 拒收，
   * 故清空语义用空对象表达）。成功即视为完成引导。
   */
  @Put('service-desk/profile/preferences')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  updatePreferences(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const isEmpty =
      body === null ||
      body === undefined ||
      (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
    const prefs = isEmpty ? null : parseOrBadRequest(UserServicePreferencesSchema, body);
    return this.profileService.updatePreferences(userId, prefs);
  }

  @Put('service-desk/profile/settings')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  updateSettings(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const input = parseOrBadRequest(UpdateServiceSettingsSchema, body ?? {});
    return this.profileService.updateSettings(userId, input);
  }

  // ─── 偏好题目配置（公开读：题面无个人数据，引导页进入前即需渲染）─────

  /** 小程序偏好引导题集（仅启用题，保序；无配置/坏配置 = 出厂默认全启用） */
  @Get('service-desk/preference-questions')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  listPreferenceQuestions() {
    return {
      questions: this.prefQuestions.getEnabledQuestions().map((q) => ({
        key: q.key,
        title: q.title,
        subtitle: q.subtitle,
        summaryLabel: q.summaryLabel,
        options: q.options,
        maxSelect: q.maxSelect,
        tiers: q.tiers,
      })),
    };
  }

  // ─── 行为埋点（type 白名单 = EVENT_CATALOG behavior.*）────────

  @Post('events/track')
  @UseGuards(OptionalUserJwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async track(
    @CurrentUser() user: { id: string; type: string } | undefined,
    @Body() body: unknown,
    @Headers('x-anon-id') anonId?: string,
  ) {
    const input = parseOrBadRequest(TrackEventSchema, body);
    const def = EVENT_CATALOG[input.type];
    if (!def || def.category !== 'behavior') {
      throw new BadRequestException('不支持的事件类型');
    }
    const userId = user?.type === 'user' ? user.id : null;
    // 匿名归属：identity 列留空，anonId 冗余进 payload（登录后靠 userId 关联）
    const payload = this.mergeAnonPayload(input.payload, userId, anonId);
    const checked = def.payloadSchema.safeParse(payload);
    if (!checked.success) {
      throw new BadRequestException('payload 形状不合法');
    }
    const event = await this.events.emit({
      type: input.type,
      source: 'miniapp',
      userId: userId ?? undefined,
      payload: checked.data as Record<string, unknown>,
    });
    return { tracked: event != null };
  }

  /** 读模型收敛：仅暴露展示字段（不含 sourceType/sourceId/幂等键） */
  private static toReminderDto(row: {
    id: string;
    type: string;
    title: string;
    body: string;
    linkPath: string | null;
    occurredAt: Date;
    readAt: Date | null;
    metadata: unknown;
  }) {
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      body: row.body,
      linkPath: row.linkPath,
      occurredAt: row.occurredAt,
      readAt: row.readAt,
      metadata: row.metadata ?? undefined,
    };
  }

  /** 首页简版文案：只用派生时落库的快照字段（productName/shipCompany），不含订单号/运单号；
   * 快照缺失时回落完整 body（老数据 30 天过期自然淘汰）。其余类型原文本就无单号，原样返回。 */
  private static briefBody(type: string, body: string, metadata: unknown): string {
    const meta =
      typeof metadata === 'object' && metadata !== null
        ? (metadata as Record<string, unknown>)
        : undefined;
    const productName = typeof meta?.productName === 'string' ? meta.productName : '';
    const shipCompany = typeof meta?.shipCompany === 'string' ? meta.shipCompany : '';
    switch (type) {
      case 'LOGISTICS_SHIPPED':
        if (!meta) return body;
        return `${productName || '您的包裹'} 已由 ${shipCompany || '商家'} 发出`;
      case 'LOGISTICS_DELIVERED':
        if (!meta) return body;
        return `${productName || '订单'} 已签收，使用中有问题随时问 Remo`;
      default:
        return body;
    }
  }

  private mergeAnonPayload(payload: unknown, userId: string | null, anonId?: string): unknown {
    if (userId || !anonId) return payload;
    if (payload === undefined || payload === null) return { anonId };
    if (typeof payload === 'object' && !Array.isArray(payload)) {
      return { ...(payload as Record<string, unknown>), anonId };
    }
    return payload; // 非 object payload 交给下方 schema 校验拦 400
  }
}
