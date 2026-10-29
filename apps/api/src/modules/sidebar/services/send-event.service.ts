import { Injectable, Logger } from '@nestjs/common';
import { SendEventSource } from '@wesale/database';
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
    const contact =
      (await this.prisma.contact.findUnique({
        where: { externalUserId: input.externalUserId },
      })) ?? (await this.prisma.contact.findFirst({ where: { openId: input.externalUserId } }));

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
}

function externalContactLabel(contact: { nickname: string | null } | null): string {
  return contact?.nickname || '(未匹配 Contact)';
}
