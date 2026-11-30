import { Injectable, Logger } from '@nestjs/common';
import { SendEventSource } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { EventService } from '../../event/services/event.service';
import { COPILOT_STRATEGIES } from './copilot-generate.service';

export interface SendEventInput {
  externalUserId: string;
  generationId?: string;
  strategy?: string;
  source?: string;
  msgType: string;
  adopted?: boolean;
  contentSnapshot?: string;
}

/** 生成事件入参（北极星精确口径分母）：话术生成成功时由生成链路落一条流水 */
export interface GenerationEventInput {
  externalUserId: string;
  generationId?: string;
  strategy?: string;
  source: string;
  contentSnapshot?: string;
}

const VALID_STRATEGIES = new Set<string>(COPILOT_STRATEGIES);
const VALID_SOURCES = new Set<string>(Object.values(SendEventSource));

/**
 * 发送事件流水（开放问题 #8）：采纳率 + 合规审计
 * 侧边栏走企微 JS-SDK 客户端发送，后端不经手 → 由前端上报落库
 */
@Injectable()
export class SendEventService {
  private readonly logger = new Logger(SendEventService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
  ) {}

  async record(input: SendEventInput, member: { userId: string; corpId: string }) {
    // 不信任前端 contactId，按 externalUserId 服务端反查
    const contact = await this.resolveContact(input.externalUserId);

    const event = await this.prisma.sendEvent.create({
      data: {
        memberUserId: member.userId,
        corpId: member.corpId,
        externalUserId: input.externalUserId,
        contactId: contact?.id,
        generationId: input.generationId,
        strategy: VALID_STRATEGIES.has(input.strategy || '') ? (input.strategy as any) : undefined,
        // 来源白名单校验；缺省/非法（旧版 sidebar HTML 缓存过渡期）落 NULL，前端展示「改版前」
        source: VALID_SOURCES.has(input.source || '') ? (input.source as any) : undefined,
        msgType: input.msgType === 'miniprogram' ? 'miniprogram' : 'text',
        adopted: input.adopted ?? true,
        contentSnapshot: input.contentSnapshot?.slice(0, 2000),
      },
    });

    this.logger.log(
      `发送上报: member=${member.userId} contact=${externalContactLabel(contact)} source=${event.source ?? '-'} strategy=${event.strategy ?? '-'} adopted=${event.adopted}`,
    );
    // 统一事件流打点（vision §4.3，best-effort）：SendEvent 是触达类事实的流水源
    void this.eventService.emit({
      type: 'touch.message_sent',
      contactId: contact?.id ?? undefined,
      externalUserId: input.externalUserId,
      dedupeKey: `send-event:${event.id}`,
      occurredAt: event.sentAt,
      payload: {
        sendEventId: event.id,
        memberUserId: member.userId,
        msgType: event.msgType,
        strategy: event.strategy ?? undefined,
        adopted: event.adopted,
      },
    });
    return { id: event.id, sentAt: event.sentAt };
  }

  /**
   * 生成事件（北极星精确口径分母，2026-11-02 落库）：话术生成成功落一条
   * msgType='generated' 流水（零迁移，沿 campaign 行先例：msgType String 列加值区分）。
   * adopted=false 语义 =「尚未采纳」——同时保证旧 adopted=true 口径
   * （boss overview 的 adopted30d / 策略 groupBy）不被生成行污染。
   * 只覆盖有「生成」语义的来源（COPILOT/TASK）；卡片只有发送路径，无生成。
   * 不是客户触达，不打 touch.message_sent 事件。
   */
  async recordGeneration(input: GenerationEventInput, member: { userId: string; corpId: string }) {
    const contact = await this.resolveContact(input.externalUserId);

    const event = await this.prisma.sendEvent.create({
      data: {
        memberUserId: member.userId,
        corpId: member.corpId,
        externalUserId: input.externalUserId,
        contactId: contact?.id,
        generationId: input.generationId,
        strategy: VALID_STRATEGIES.has(input.strategy || '') ? (input.strategy as any) : undefined,
        source: VALID_SOURCES.has(input.source) ? (input.source as any) : undefined,
        msgType: 'generated',
        adopted: false,
        contentSnapshot: input.contentSnapshot?.slice(0, 2000),
      },
    });

    this.logger.log(
      `生成上报: member=${member.userId} contact=${externalContactLabel(contact)} source=${event.source ?? '-'} strategy=${event.strategy ?? '-'}`,
    );
    return { id: event.id };
  }

  /**
   * 成员级工作统计（侧边栏顶栏状态条静息态）：generated=AI 起草流水数（msgType=generated），
   * assisted=递出产出物次数（text/miniprogram 且 adopted=true，含商品/券卡片）。
   * 全量累计、只按 member 圈定——数字贵在稳，不做日环比。
   */
  async memberStats(member: { userId: string; corpId: string }) {
    const [generated, assisted] = await Promise.all([
      this.prisma.sendEvent.count({
        where: { memberUserId: member.userId, corpId: member.corpId, msgType: 'generated' },
      }),
      this.prisma.sendEvent.count({
        where: {
          memberUserId: member.userId,
          corpId: member.corpId,
          msgType: { in: ['text', 'miniprogram'] },
          adopted: true,
        },
      }),
    ]);
    return { generated, assisted };
  }

  /** externalUserId 优先精确匹配，KF openId 同体系回退（与侧边栏各面口径一致） */
  private async resolveContact(externalUserId: string) {
    return (
      (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
      (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }))
    );
  }
}

function externalContactLabel(contact: { nickname: string | null } | null): string {
  return contact?.nickname || '(未匹配 Contact)';
}
