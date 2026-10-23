import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@wesale/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import { WecomApiService } from './wecom-api.service';
import { OneidMergeService } from './oneid-merge.service';
import { WelcomeMessageService } from './welcome-message.service';

interface LiveCodeRecord {
  id: string;
  name: string;
  state: string;
  autoTags: { name: string; tagId?: string }[];
}

interface TagItem {
  name: string;
  source: 'CHANNEL' | 'LIVECODE' | 'BEHAVIOR' | 'MANUAL';
  refId?: string;
  at: string;
}

/**
 * change_external_contact 企微好友事件归因分发（F2/F8 获客归因）
 * - add_external_contact / add_half_external_contact：按 state 匹配活码 → Contact 关联/建立 + autoTags 双写；
 *   按回调 UserID（添加方成员）反查 Employee 自动建立归属（仅空写，首属自动/改派人工）
 * - del_external_contact：清空 Contact.externalUserId（保留行与订单/会话）
 */
@Injectable()
export class ExternalContactService {
  private readonly logger = new Logger(ExternalContactService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly eventService: EventService,
    private readonly wecomApi: WecomApiService,
    private readonly welcomeMessage: WelcomeMessageService,
    private readonly oneidMerge: OneidMergeService,
  ) {}

  async handleChangeEvent(
    config: { corpId: string },
    parsed: Record<string, string>,
  ): Promise<void> {
    const changeType = parsed.ChangeType;
    const externalUserId = parsed.ExternalUserID;
    if (!externalUserId) return;

    if (changeType === 'add_external_contact' || changeType === 'add_half_external_contact') {
      // UserID = 企微回调携带的添加方成员 userid，归属销售自动创建的依据（add_half 同样携带）
      await this.handleAdd(config, parsed.State, externalUserId, parsed.WelcomeCode, parsed.UserID);
    } else if (changeType === 'del_external_contact') {
      await this.handleDelete(externalUserId);
    }
    // del_follow_user（接待成员解除）V1 忽略
  }

  private async handleAdd(
    config: { corpId: string },
    state: string | undefined,
    externalUserId: string,
    welcomeCode?: string,
    ownerWecomUserid?: string,
  ): Promise<void> {
    // 按 state 匹配 ACTIVE 活码（物料活码归因；无 state / 未匹配 = KF 引导或普通加好友，仅关联）
    let liveCode: LiveCodeRecord | null = null;
    if (state) {
      const found = await this.prisma.liveCode.findUnique({ where: { state } });
      if (found && found.status === 'ACTIVE') {
        liveCode = {
          id: found.id,
          name: found.name,
          state: found.state,
          autoTags: found.autoTags as any,
        };
      }
    }
    const autoTags = liveCode?.autoTags ?? [];

    // 归属销售自动化：加好友那一刻按添加方员工建立归属（首属自动、改派人工）。
    // 仅空写：Contact 已有归属不覆盖（防踩 admin 手工改派）；未建档/停用员工保持无主（无主任务全员可见是现有设计）。
    const owner = ownerWecomUserid
      ? await this.prisma.employee.findUnique({
          where: { wecomUserid: ownerWecomUserid },
          select: { id: true, isActive: true },
        })
      : null;
    const ownerEmployeeId = owner?.isActive ? owner.id : undefined;
    if (ownerWecomUserid && !ownerEmployeeId) {
      this.logger.warn(
        `归属跳过: 员工 ${ownerWecomUserid} 未在员工管理建档或已停用, externalUserId=${externalUserId}`,
      );
    }

    let existingOwner: string | null = null;
    const contact = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.contact.findUnique({ where: { openId: externalUserId } });
      const now = new Date().toISOString();
      existingOwner = existing?.ownerEmployeeId ?? null;

      if (existing) {
        return tx.contact.update({
          where: { id: existing.id },
          data: {
            externalUserId,
            ownerEmployeeId: existing.ownerEmployeeId ?? ownerEmployeeId,
            utmSource: liveCode ? liveCode.state : existing.utmSource,
            metadata: this.mergeMetadata(existing.metadata, liveCode),
            tags: liveCode
              ? (this.mergeAutoTags(
                  existing.tags,
                  autoTags,
                  liveCode.id,
                  now,
                ) as unknown as Prisma.InputJsonValue)
              : undefined,
          },
        });
      }
      return tx.contact.create({
        data: {
          openId: externalUserId,
          externalUserId,
          ownerEmployeeId,
          utmSource: liveCode?.state,
          metadata: liveCode ? { liveCodeId: liveCode.id } : undefined,
          tags: liveCode
            ? (autoTags.map((t) =>
                this.toTag(t, liveCode.id, now),
              ) as unknown as Prisma.InputJsonValue)
            : undefined,
        },
      });
    });

    if (ownerEmployeeId && !existingOwner) {
      this.logger.log(
        `归属销售: ${externalUserId} → employee=${ownerEmployeeId}（加好友自动首属）`,
      );
    }

    // 统一事件流打点（emit best-effort 永不抛；dedupeKey 按日桶防企微 5s 重试窗口双计，次日重加不拦截）
    void this.eventService.emit({
      type: 'lifecycle.friend_added',
      contactId: contact.id,
      externalUserId,
      dedupeKey: `friend-added:${config.corpId}:${externalUserId}:${new Date().toISOString().slice(0, 10)}`,
      payload: {
        corpId: config.corpId,
        ...(liveCode ? { liveCodeName: liveCode.name, liveCodeState: liveCode.state } : {}),
        ...(welcomeCode ? { hasWelcomeCode: true } : {}),
      },
    });

    // OneID 归并（fire-and-forget）：拉客户详情写 unionid + 按小程序 User 归并，失败不阻断回调
    void this.oneidMerge
      .syncExternalContact(config.corpId, externalUserId)
      .catch((err: Error) =>
        this.logger.warn(`OneID 归并失败（不阻断归因）: ${externalUserId} ${err.message}`),
      );

    // 企微原生 mark_tags 双写（尽力而为，失败降级 log 不阻断回调）
    if (liveCode && autoTags.length) {
      void this.trySyncWecomTags(config.corpId, externalUserId, autoTags).catch((err) =>
        this.logger.warn(`mark_tags 双写失败（降级，仅自有标签生效）: ${err.message}`),
      );
    }

    // 加好友欢迎语（仅 add_external_contact 携带 WelcomeCode；异步执行，不阻断回调响应）
    if (welcomeCode) {
      void this.welcomeMessage
        .sendWelcome({ corpId: config.corpId, externalUserId, welcomeCode })
        .catch((err) => this.logger.warn(`欢迎语发送失败（不阻断归因）: ${err.message}`));
    }

    this.logger.log(
      `活码归因: ${externalUserId} ${
        liveCode ? '→ ' + liveCode.name + ' (' + liveCode.state + ')' : '（无活码匹配，仅关联）'
      }`,
    );
  }

  private async handleDelete(externalUserId: string): Promise<void> {
    await this.prisma.contact.updateMany({
      where: { openId: externalUserId },
      data: { externalUserId: null },
    });
  }

  private mergeMetadata(
    metadata: Prisma.JsonValue | null | undefined,
    liveCode: LiveCodeRecord | null,
  ): Prisma.JsonObject | undefined {
    if (!liveCode) return undefined;
    const base: Record<string, any> = (metadata as Record<string, any>) ?? {};
    return {
      ...base,
      liveCodeId: liveCode.id,
      liveCodeState: liveCode.state,
      addedAt: new Date().toISOString(),
    };
  }

  private mergeAutoTags(
    existing: Prisma.JsonValue,
    autoTags: { name: string }[],
    liveCodeId: string,
    now: string,
  ): TagItem[] {
    const base = Array.isArray(existing) ? (existing as unknown as TagItem[]) : [];
    const merged = [...base];
    for (const t of autoTags) {
      if (!merged.some((x) => x.source === 'LIVECODE' && x.name === t.name)) {
        merged.push(this.toTag(t, liveCodeId, now));
      }
    }
    return merged;
  }

  private toTag(t: { name: string }, refId: string, at: string): TagItem {
    return { name: t.name, source: 'LIVECODE', refId, at };
  }

  /** 企微原生标签双写（需客户联系权限；仅同步有 tagId 的自动标签，缺失 tagId 的留待 F8 里程碑补建） */
  private async trySyncWecomTags(
    corpId: string,
    externalUserId: string,
    autoTags: { name: string; tagId?: string }[],
  ): Promise<void> {
    const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
    if (!secret) return;
    const tagIds = autoTags.filter((t) => t.tagId).map((t) => t.tagId as string);
    if (!tagIds.length) return;

    const token = await this.wecomApi.getAccessToken(corpId, secret);
    await this.wecomApi.markTags(token, { externalUserId, addTag: tagIds });
  }
}
