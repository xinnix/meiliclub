import { Injectable, Logger } from '@nestjs/common';
import { resolveWelcomeScene, type WelcomeScene } from '@meiliclub/shared';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import { WecomApiService } from './wecom-api.service';
import { OneidMergeService } from './oneid-merge.service';
import { WelcomeMessageService } from './welcome-message.service';
import { ChannelBindingService } from '../../channel/services/channel-binding.service';

interface LiveCodeRecord {
  id: string;
  name: string;
  state: string;
  autoTags: { name: string; tagId?: string }[];
}

interface AcquisitionLinkRecord {
  id: string;
  linkId: string;
  linkName: string;
  customerChannel: string;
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
 * - del_external_contact：清空 Contact.externalUserId + metadata.lostExternalAt 流失标记 + 欢迎语状态
 *   （保留行与订单/会话/归属；回流 add 清标记，重加后带新 WelcomeCode 可正常收到欢迎语）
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
    private readonly channelBinding: ChannelBindingService,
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
      await this.handleDelete(config.corpId, externalUserId);
    } else if (changeType === 'del_follow_user') {
      // 接待成员解除：仅写审计 metadata，不改归属/绑定（迁移由管理端人工交接执行）
      await this.handleDelFollowUser(externalUserId, parsed.UserID);
    } else if (changeType === 'transfer_fail') {
      // 客户接替失败：记 warn 日志（原始事件已由 controller 落 WecomEvent），不改任何归属状态
      this.handleTransferFail(config.corpId, externalUserId, parsed);
    }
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
    // 获客助手链接归因：LiveCode 未命中且 state 以 ca_ 开头 → 按归因短码匹配 ACTIVE 获客链接
    let acquisitionLink: AcquisitionLinkRecord | null = null;
    if (!liveCode && state && state.startsWith('ca_')) {
      const found = await this.prisma.acquisitionLink.findUnique({
        where: { customerChannel: state },
        select: { id: true, linkId: true, linkName: true, customerChannel: true, status: true },
      });
      if (found && found.status === 'ACTIVE') {
        acquisitionLink = {
          id: found.id,
          linkId: found.linkId,
          linkName: found.linkName,
          customerChannel: found.customerChannel,
        };
      }
    }
    const autoTags = liveCode?.autoTags ?? [];
    // 欢迎语场景：emp_/ap_ 员工个人码 → EMPLOYEE_ONLINE；无 State/未命中 → DIRECT_CARD；其余命中 → DEFAULT
    const welcomeScene = resolveWelcomeScene(state, Boolean(liveCode), Boolean(acquisitionLink));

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
    let reassignedFrom: string | null = null;
    const contact = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.contact.findUnique({ where: { openId: externalUserId } });
      const now = new Date().toISOString();
      existingOwner = existing?.ownerEmployeeId ?? null;

      // 企微离职继承安全例外：原归属 Employee 已停用且本次添加方为在职 Employee 时改派，
      // 并写审计字段；原归属仍 active 时维持「仅空写不覆盖人工改派」。
      if (
        existing?.ownerEmployeeId &&
        ownerEmployeeId &&
        existing.ownerEmployeeId !== ownerEmployeeId
      ) {
        const previousOwner = await tx.employee.findUnique({
          where: { id: existing.ownerEmployeeId },
          select: { id: true, isActive: true },
        });
        if (previousOwner && previousOwner.isActive === false) {
          reassignedFrom = existing.ownerEmployeeId;
        }
      }
      const reassigned = reassignedFrom !== null;
      const nextOwnerEmployeeId = reassigned
        ? ownerEmployeeId
        : (existing?.ownerEmployeeId ?? ownerEmployeeId);
      const reassignMetadata = reassigned
        ? {
            ownerReassignedReason: 'PREVIOUS_OWNER_INACTIVE',
            ownerReassignedAt: now,
            ownerReassignedFrom: reassignedFrom,
          }
        : undefined;

      if (existing) {
        return tx.contact.update({
          where: { id: existing.id },
          data: {
            externalUserId,
            ownerEmployeeId: nextOwnerEmployeeId,
            utmSource: liveCode
              ? liveCode.state
              : acquisitionLink
                ? acquisitionLink.customerChannel
                : existing.utmSource,
            // 回流清流失标记（KF 归属路由/分群据此恢复）；活码/获客链接归因缓存照常合并
            metadata: this.mergeMetadata(
              existing.metadata,
              liveCode,
              acquisitionLink,
              true,
              reassignMetadata,
              welcomeScene,
            ),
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
          ownerEmployeeId: nextOwnerEmployeeId,
          utmSource: liveCode?.state ?? acquisitionLink?.customerChannel,
          metadata: {
            ...(liveCode
              ? { liveCodeId: liveCode.id }
              : acquisitionLink
                ? {
                    acquisitionLinkId: acquisitionLink.id,
                    acquisitionLinkName: acquisitionLink.linkName,
                  }
                : {}),
            welcomeScene,
          },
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
    } else if (ownerEmployeeId && reassignedFrom) {
      this.logger.log(
        `归属销售改派: ${externalUserId} ${reassignedFrom} → employee=${ownerEmployeeId}（原归属已停用，PREVIOUS_OWNER_INACTIVE）`,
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
        ...(acquisitionLink
          ? {
              acquisitionLinkId: acquisitionLink.id,
              acquisitionLinkName: acquisitionLink.linkName,
            }
          : {}),
        ...(welcomeCode ? { hasWelcomeCode: true } : {}),
      },
    });

    // OneID 归并（fire-and-forget）：拉客户详情写 unionid + 按小程序 User 归并，失败不阻断回调
    // A-P3 渠道绑定挂接：归并后按接待成员绑定美容师（加谁绑谁）；未归并到 User 时服务内跳过并留日志
    void this.oneidMerge
      .syncExternalContact(config.corpId, externalUserId)
      .catch((err: Error) =>
        this.logger.warn(`OneID 归并失败（不阻断归因）: ${externalUserId} ${err.message}`),
      )
      .then(() => {
        // 获客链接归因不写 ChannelBinding / 门店绑定（只记 Contact 归因）
        if (acquisitionLink) return;
        return this.channelBinding.applyWecomAdd({
          externalUserId,
          ownerWecomUserid,
        });
      })
      .catch((err: Error) =>
        this.logger.warn(`美容师绑定失败（不阻断归因）: ${externalUserId} ${err.message}`),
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
        .sendWelcome({
          corpId: config.corpId,
          externalUserId,
          welcomeCode,
          ownerWecomUserid,
          welcomeScene,
        })
        .catch((err) => this.logger.warn(`欢迎语发送失败（不阻断归因）: ${err.message}`));
    }

    this.logger.log(
      `活码归因: ${externalUserId} ${
        liveCode
          ? '→ ' + liveCode.name + ' (' + liveCode.state + ')'
          : acquisitionLink
            ? '→ 获客链接 ' +
              acquisitionLink.linkName +
              ' (' +
              acquisitionLink.customerChannel +
              ')'
            : '（无活码/获客链接匹配，仅关联）'
      }`,
    );
  }

  private async handleDelete(corpId: string, externalUserId: string): Promise<void> {
    // OneID 双通道建档 openId 可能≠externalUserId（KF 先建/反向归并），双条件兜底匹配
    const contact = await this.prisma.contact.findFirst({
      where: { OR: [{ openId: externalUserId }, { externalUserId }] },
      select: { id: true, metadata: true },
    });
    if (contact) {
      const base = (contact.metadata as Record<string, any>) ?? {};
      const next: Record<string, any> = { ...base, lostExternalAt: new Date().toISOString() };
      // 删好友重加会带新 WelcomeCode：清欢迎语幂等/状态，避免重加后被 SENT 闸门永久挡住；
      // welcomeCouponToken/welcomeCouponId/welcomeBenefitStatus 保留——同一微信好友终身只发一张欢迎券
      delete next.welcomeSentAt;
      delete next.welcomeAttemptAt;
      delete next.welcomeStatus;
      delete next.welcomeError;
      await this.prisma.contact.update({
        where: { id: contact.id },
        data: {
          externalUserId: null,
          // 流失标记（不改归属：历史归因/任务派单依据保留，回流再加好友时清除）
          metadata: next,
        },
      });
      this.logger.log(
        `客户删除好友: externalUserId=${externalUserId}, contact=${contact.id}（清 externalUserId + 标记流失, 归属保留）`,
      );
    } else {
      this.logger.warn(
        `删除好友事件未匹配到档案: externalUserId=${externalUserId}（仅打点，数据不变）`,
      );
    }

    // 事件流打点（emit best-effort 永不抛；dedupeKey 按日桶防企微 5s 重试窗口双计）
    void this.eventService.emit({
      type: 'lifecycle.friend_lost',
      ...(contact ? { contactId: contact.id } : {}),
      externalUserId,
      dedupeKey: `friend-lost:${corpId}:${externalUserId}:${new Date().toISOString().slice(0, 10)}`,
      payload: { corpId },
    });
  }

  /**
   * 接待成员解除（del_follow_user）：仅写 Contact.metadata 审计标记，
   * 不改 ownerEmployeeId、不动 ChannelBinding（客户迁移仍由管理端人工交接执行）。
   */
  private async handleDelFollowUser(
    externalUserId: string,
    memberWecomUserid?: string,
  ): Promise<void> {
    const contact = await this.prisma.contact.findFirst({
      where: { OR: [{ openId: externalUserId }, { externalUserId }] },
      select: { id: true, metadata: true },
    });
    if (!contact) {
      this.logger.warn(
        `接待成员解除事件未匹配到档案: externalUserId=${externalUserId}, member=${memberWecomUserid ?? '-'}（仅打点，数据不变）`,
      );
      return;
    }
    const removedBy = memberWecomUserid ?? null;
    const employee = removedBy
      ? await this.prisma.employee.findUnique({
          where: { wecomUserid: removedBy },
          select: { id: true },
        })
      : null;
    const base = (contact.metadata as Record<string, any>) ?? {};
    const next: Record<string, any> = {
      ...base,
      followUserRemovedAt: new Date().toISOString(),
      followUserRemovedBy: removedBy,
    };
    if (employee) next.followUserRemovedEmployeeId = employee.id;
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: { metadata: next },
    });
    this.logger.log(
      `接待成员解除: externalUserId=${externalUserId}, contact=${contact.id}, member=${removedBy ?? '-'}, employee=${employee?.id ?? '-'}（仅审计标记，归属/绑定不变）`,
    );
  }

  /** 客户接替失败（transfer_fail）：只记 warn 日志，原始事件已由 controller 落 WecomEvent */
  private handleTransferFail(
    corpId: string,
    externalUserId: string,
    parsed: Record<string, string>,
  ): void {
    this.logger.warn(
      `客户接替失败(transfer_fail): corpId=${corpId}, externalUserId=${externalUserId}, member=${parsed.UserID ?? '-'}, reason=${parsed.FailReason ?? 'UNKNOWN'}（不改归属状态，原始事件见 WecomEvent）`,
    );
  }

  private mergeMetadata(
    metadata: Prisma.JsonValue | null | undefined,
    liveCode: LiveCodeRecord | null,
    acquisitionLink: AcquisitionLinkRecord | null = null,
    clearLost = false,
    extra?: Record<string, any>,
    welcomeScene?: WelcomeScene,
  ): Prisma.JsonObject | undefined {
    if (!liveCode && !acquisitionLink && !clearLost && !extra && !welcomeScene) return undefined;
    const next: Record<string, any> = { ...((metadata as Record<string, any>) ?? {}) };
    if (clearLost) next.lostExternalAt = null;
    if (welcomeScene) next.welcomeScene = welcomeScene;
    if (liveCode) {
      next.liveCodeId = liveCode.id;
      next.liveCodeState = liveCode.state;
      next.addedAt = new Date().toISOString();
    }
    if (acquisitionLink) {
      next.acquisitionLinkId = acquisitionLink.id;
      next.acquisitionLinkName = acquisitionLink.linkName;
      next.acquiredAt = new Date().toISOString();
    }
    if (extra) Object.assign(next, extra);
    return next;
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
