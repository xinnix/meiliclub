import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Logger,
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
} from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { EventService } from '../../event/services/event.service';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../../assistant/guards/optional-user-jwt.guard';
import { UserServiceProfileService } from '../services/user-service-profile.service';
import { UserReminderService } from '../services/user-reminder.service';
import { PreferenceQuestionsService } from '../services/preference-questions.service';
import { buildChips, buildGreeting, type DeskChip, type DeskGreeting } from '../services/greeting';
import type { MarkRemindersReadInput } from '@meiliclub/shared';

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
  private readonly logger = new Logger(ServiceDeskController.name);

  constructor(
    private readonly profileService: UserServiceProfileService,
    private readonly reminderService: UserReminderService,
    private readonly prefQuestions: PreferenceQuestionsService,
    private readonly events: EventService,
  ) {}

  // ─── 服务动态（提醒只读，C 端不暴露 sourceType/sourceId 内部字段）─────────

  /** 首页「今日为你」：未读数 + 最新 3 条可见提醒 + 问候语 + 建议 chips（顾问称呼由前端复用 /employees/advisor）。
   * 文案真理源=派生时的 reminder-copy（对外客户语言），读时不再改写（旧 briefBody 两层文案已废）。
   * greeting/chips：纯模板拼真实快照（greeting.ts），组装失败静默降级不炸 summary。 */
  @Get('service-desk/summary')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async getSummary(@CurrentUser('id') userId: string) {
    const [unreadCount, { rows }, latestDelivered, cycleDays] = await Promise.all([
      this.reminderService.countUnread(userId),
      this.reminderService.listVisible(userId, { take: 3 }),
      this.reminderService.latestDelivered(userId),
      this.reminderService.resolveCycleDays(userId),
    ]);
    let greeting: DeskGreeting | null = null;
    let chips: DeskChip[] = [];
    try {
      const facts = { now: new Date(), reminders: rows, latestDelivered, cycleDays };
      greeting = buildGreeting(facts);
      chips = buildChips(facts);
    } catch (err) {
      this.logger.warn(`greeting/chips build failed (user=${userId}): ${(err as Error).message}`);
    }
    return {
      unreadCount,
      greeting,
      chips,
      reminders: rows.map((row) => ({
        ...ServiceDeskController.toReminderDto(row),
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

  private mergeAnonPayload(payload: unknown, userId: string | null, anonId?: string): unknown {
    if (userId || !anonId) return payload;
    if (payload === undefined || payload === null) return { anonId };
    if (typeof payload === 'object' && !Array.isArray(payload)) {
      return { ...(payload as Record<string, unknown>), anonId };
    }
    return payload; // 非 object payload 交给下方 schema 校验拦 400
  }
}
