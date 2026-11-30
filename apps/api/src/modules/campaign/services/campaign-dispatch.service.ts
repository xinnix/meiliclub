import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { Campaign as CampaignModel, CampaignStatus } from '@meiliclub/database';
import type { CampaignContent, CampaignDispatchReport } from '@meiliclub/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { resolveServerUrl, stripFileUrl } from '../../../shared/utils/file-url';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { SegmentQueryService } from '../../customer/services/segment-query.service';

/**
 * 计划群发派发/回执（PRD F11）。
 *
 * 红线口径（PRD P1 收敛形态，2026-10-23 拍板）：「定时」只作用于**创建企微群发任务**
 * （add_msg_template，msgid 回填）——任务创建 ≠ 消息发送，触达恒定需要每个成员在
 * 企微客户端确认。本服务不存在任何直接触达客户的路径。
 *
 * @Cron 铁律：本服务的两个 Cron 只在 CampaignModule providers 声明一次（多模块重复
 * providers = 多实例多次触发，moment/customer-profile 先例）。
 */
const DISPATCHING_STALE_MS = 30 * 60 * 1000; // DISPATCHING 占位卡死兜底（调企微前进程崩溃）
const RECEIPT_SENDER_CAP = 10; // 每轮回执同步最多拉取的 sender 数
const RECEIPT_PAGE_CAP = 10; // 每 sender 最多分页数（moment 回执同款节流）

@Injectable()
export class CampaignDispatchService {
  private readonly logger = new Logger(CampaignDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly fileStorage: FileStorageService,
    private readonly config: ConfigService,
    private readonly segmentQuery: SegmentQueryService,
  ) {}

  /** 闸门/开关读取（public：campaign.service 预检复用，单源不漂移） */
  gateConfig() {
    const enabled = this.settings.get('CAMPAIGN_ENABLED') === 'true';
    const gateOn = this.settings.get('CAMPAIGN_GATE_ENABLED') === 'true';
    const freqDays = Math.max(
      1,
      parseInt(this.settings.get('CAMPAIGN_FREQ_MIN_DAYS') ?? '7', 10) || 7,
    );
    const hoursRaw = this.settings.get('CAMPAIGN_ALLOWED_HOURS') ?? '09:00-21:00';
    const maxRecipients = Math.min(
      Math.max(1, parseInt(this.settings.get('CAMPAIGN_MAX_RECIPIENTS') ?? '2000', 10) || 2000),
      10_000, // 官方单次上限
    );
    return { enabled, gateOn, freqDays, hoursRaw, maxRecipients };
  }

  /** externalcontact 域凭证：SIDEBAR（客户联系应用）优先，未配置回落 WX_WORK_SECRET（moment 先例） */
  private async resolveToken(): Promise<string> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const sidebarSecret = this.settings.get('WX_WORK_SIDEBAR_SECRET');
    const fallbackSecret = this.settings.get('WX_WORK_SECRET');
    const secret = sidebarSecret || fallbackSecret || '';
    if (!corpId || !secret) {
      throw new BusinessException({
        message: '企微凭证未配置（WX_WORK_CORP_ID / 客户联系 Secret）',
        errorCode: 'WECOM_CREDENTIAL_MISSING',
      });
    }
    return this.wecomApi.getAccessToken(corpId, secret);
  }

  /** 时段窗检查（HH:mm-HH:mm；非法格式放行 + 告警） */
  inAllowedHours(raw: string, now = new Date()): boolean {
    const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(raw.trim());
    if (!m) {
      this.logger.warn(`CAMPAIGN_ALLOWED_HOURS 格式非法（${raw}），放行`);
      return true;
    }
    const minutes = (d: string) => parseInt(d.slice(0, 2), 10) * 60 + parseInt(d.slice(3), 10);
    const cur = now.getHours() * 60 + now.getMinutes();
    return cur >= minutes(m[1]) && cur <= minutes(m[2]);
  }

  /** 平台频控排除名单（public：campaign.service 预检复用）；近 N 天已被群发触达的客户（SendEvent 流水） */
  async freqExcludedExternalUserids(days: number): Promise<string[]> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.sendEvent.findMany({
      where: { msgType: 'campaign', sentAt: { gte: since }, externalUserId: { not: null } },
      select: { externalUserId: true },
      distinct: ['externalUserId'],
    });
    return rows.map((r) => r.externalUserId).filter(Boolean);
  }

  // ============================================
  // Cron 1：到点派发（SCHEDULED → DISPATCHING 占位 → add_msg_template → DISPATCHED）
  // ============================================
  @Cron('*/5 * * * *')
  async dispatchScheduled(): Promise<void> {
    const { enabled } = this.gateConfig();
    if (!enabled) return; // 默认关：总开关不开零动作

    const due = await this.prisma.campaign.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() }, deletedAt: null },
      orderBy: { scheduledAt: 'asc' },
      take: 5,
    });
    for (const campaign of due) {
      await this.dispatchCampaign(campaign.id).catch((err: any) => {
        this.logger.error(`campaign ${campaign.id} 派发失败: ${err?.message}`);
      });
    }
  }

  /**
   * 派发单场群发：DISPATCHING 条件占位防双发（moment SUBMITTING 先例）→
   * 实时物化分群成员（频控/时段/上限过滤）→ 组装内容 → add_msg_template → DISPATCHED。
   * 任何失败回 FAILED（dispatchError 记原因，可重派：FAILED → dispatchNow 重新占位）。
   */
  async dispatchCampaign(campaignId: string): Promise<void> {
    const { gateOn, freqDays, hoursRaw, maxRecipients } = this.gateConfig();

    // 时段窗（闸门开启才拦截；手动 dispatchNow 也过同一闸门，口径一致）
    if (gateOn && !this.inAllowedHours(hoursRaw)) {
      throw new BusinessException({
        message: `当前不在允许派发时段（${hoursRaw}）`,
        errorCode: 'CAMPAIGN_OUTSIDE_ALLOWED_HOURS',
      });
    }

    // CAS 占位防双发：DRAFT/FAILED（手动）或 SCHEDULED（cron 到点）→ DISPATCHING；count=0 = 已被抢占
    const fromStatuses: CampaignStatus[] = ['DRAFT', 'SCHEDULED', 'FAILED'];
    const claimed = await this.prisma.campaign.updateMany({
      where: { id: campaignId, status: { in: fromStatuses }, deletedAt: null },
      data: { status: 'DISPATCHING', dispatchError: null, syncedAt: null },
    });
    if (claimed.count === 0) return;

    try {
      const campaign = await this.prisma.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { segment: true },
      });
      const spec = this.segmentQuery.parseSpec(campaign.segment.filterSpec);

      // 频控排除（闸门开启才生效）+ 物化群发目标（实时执行 DSL；cap 双保险）
      const exclude = gateOn ? await this.freqExcludedExternalUserids(freqDays) : [];
      const externalUserids = await this.segmentQuery.materializeExternalUserIds(spec, {
        cap: maxRecipients,
        excludeExternalUserids: exclude,
      });
      if (externalUserids.length === 0) {
        throw new BusinessException({
          message: '物化后无可派发客户（分群为空或全部被频控/上限排除）',
          errorCode: 'CAMPAIGN_NO_RECIPIENTS',
        });
      }
      const byOwner = await this.segmentQuery.countByOwner(spec);

      // 组装群发内容（image/封面派发时现传临时素材，media_id 3 天有效不落库）
      const token = await this.resolveToken();
      const { text, attachments } = await this.buildMsgPayload(token, campaign);

      const result = await this.wecomApi.addMsgTemplate(token, {
        externalUserids,
        text,
        attachments,
      });

      const report: CampaignDispatchReport = {
        materializedCount: externalUserids.length,
        byOwner: byOwner.byOwner,
      };
      await this.prisma.campaign.update({
        where: { id: campaignId },
        data: {
          status: 'DISPATCHED',
          msgid: result.msgid ?? null,
          failList: result.fail_list?.length ? result.fail_list : undefined,
          dispatchReport: report as any, // ownerName 含 null，Prisma InputJsonValue 不收 null
          dispatchedAt: new Date(),
        },
      });
      this.logger.log(
        `campaign ${campaignId} 群发任务已创建: msgid=${result.msgid} 人数=${externalUserids.length} fail=${result.fail_list?.length ?? 0}（等待成员企微客户端确认）`,
      );
    } catch (err: any) {
      await this.prisma.campaign.update({
        where: { id: campaignId },
        data: { status: 'FAILED', dispatchError: String(err?.message ?? err).slice(0, 4000) },
      });
      throw err;
    }
  }

  /** content → add_msg_template 载荷（TEXT 直传；IMAGE/LINK/MINIPROGRAM 换临时 media_id） */
  private async buildMsgPayload(
    token: string,
    campaign: CampaignModel,
  ): Promise<{ text?: { content: string }; attachments?: Array<Record<string, any>> }> {
    const content = campaign.content as CampaignContent;
    switch (content.msgType) {
      case 'TEXT':
        return { text: { content: content.text } };
      case 'IMAGE': {
        const { buffer, filename } = await this.readImageBuffer(content.imageAssetUrl);
        const { media_id } = await this.wecomApi.uploadTempAsset(token, buffer, filename);
        return { attachments: [{ msgtype: 'image', image: { media_id } }] };
      }
      case 'LINK': {
        let picMediaId: string | undefined;
        if (content.picAssetUrl) {
          const { buffer, filename } = await this.readImageBuffer(content.picAssetUrl);
          picMediaId = (await this.wecomApi.uploadTempAsset(token, buffer, filename)).media_id;
        }
        return {
          attachments: [
            {
              msgtype: 'link',
              link: {
                title: content.title,
                url: content.url,
                desc: content.desc ?? '',
                ...(picMediaId ? { pic_media_id: picMediaId } : {}),
              },
            },
          ],
        };
      }
      case 'MINIPROGRAM': {
        const { buffer, filename } = await this.readImageBuffer(content.picAssetUrl);
        const { media_id } = await this.wecomApi.uploadTempAsset(token, buffer, filename);
        return {
          attachments: [
            {
              msgtype: 'miniprogram',
              miniprogram: {
                title: content.title,
                pic_media_id: media_id,
                appid: content.appid,
                page: content.page,
              },
            },
          ],
        };
      }
      default:
        throw new BusinessException({
          message: `未知群发内容类型: ${(content as any)?.msgType}`,
          errorCode: 'CAMPAIGN_UNKNOWN_MSG_TYPE',
        });
    }
  }

  // ============================================
  // Cron 2：回执同步（DISPATCHED → get_groupmsg_task → 逐 sender send_result → COMPLETED + SendEvent）
  // 群发无回调事件（与朋友圈不同），轮询是唯一回执通道；节流 cap 防 API 超限
  // ============================================
  @Cron('*/7 * * * *')
  async syncReceipts(): Promise<void> {
    const { enabled } = this.gateConfig();
    if (!enabled) return;

    // DISPATCHING 卡死兜底（调企微前进程崩溃）：30 分钟回 FAILED 可重派
    const staleBefore = new Date(Date.now() - DISPATCHING_STALE_MS);
    await this.prisma.campaign.updateMany({
      where: { status: 'DISPATCHING', updatedAt: { lt: staleBefore }, deletedAt: null },
      data: { status: 'FAILED', dispatchError: 'DISPATCHING 占位超时（进程中断），可重派' },
    });

    const campaigns = await this.prisma.campaign.findMany({
      where: { status: 'DISPATCHED', msgid: { not: null }, deletedAt: null },
      orderBy: { dispatchedAt: 'asc' },
      take: 5,
    });
    for (const campaign of campaigns) {
      await this.syncCampaignReceipt(campaign.id).catch((err: any) => {
        this.logger.warn(`campaign ${campaign.id} 回执同步失败: ${err?.message}`);
      });
    }
  }

  /** 单场回执同步：sender 全终态才聚合 send_result；已发送客户逐条落 SendEvent（频控/归因数据面） */
  async syncCampaignReceipt(campaignId: string): Promise<void> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, status: 'DISPATCHED', msgid: { not: null }, deletedAt: null },
    });
    if (!campaign) return;
    const token = await this.resolveToken();
    const task = await this.wecomApi.getGroupMsgTask(token, campaign.msgid!);
    const rawSenders = task.sender_list ?? [];
    if (rawSenders.length === 0) {
      this.logger.warn(`campaign ${campaignId} 无 sender 数据（可能任务尚未分发），下轮重试`);
      return;
    }
    // 官方 snake_case → shared 契约 camelCase（sendTime）
    const senders = rawSenders.map((s) => ({
      userid: s.userid,
      status: s.status,
      ...(s.send_time !== undefined ? { sendTime: s.send_time } : {}),
    }));

    const previous = (campaign.dispatchReport as CampaignDispatchReport | null) ?? {};
    // 终态判定 = 全部 sender ∈ {2已发送, 3已过期}；否则只更新 senders 快照下轮再来
    const allTerminal = senders.every((s) => s.status === 2 || s.status === 3);
    if (!allTerminal) {
      await this.prisma.campaign.update({
        where: { id: campaignId },
        data: { dispatchReport: { ...previous, senders } as any, syncedAt: new Date() },
      });
      return;
    }

    // 逐 sender 拉执行结果（cap 节流）；status: 0未发送/1已发送/2客户非好友/3客户已收到其他群发
    const sendResult: NonNullable<CampaignDispatchReport['sendResult']> = {
      sent: 0,
      failedNotFriend: 0,
      blockedByOfficialFreq: 0,
    };
    const sendEvents: Array<{
      memberUserId: string;
      corpId: string;
      externalUserId: string;
      msgType: string;
      sentAt: Date;
    }> = [];
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    for (const sender of rawSenders.slice(0, RECEIPT_SENDER_CAP)) {
      let cursor = '';
      for (let page = 0; page < RECEIPT_PAGE_CAP; page++) {
        const res = await this.wecomApi.getGroupMsgSendResult(
          token,
          campaign.msgid!,
          sender.userid,
          cursor,
        );
        for (const item of res.send_list ?? []) {
          if (item.status === 1) {
            sendResult.sent++;
            if (item.external_userid) {
              sendEvents.push({
                memberUserId: sender.userid,
                corpId,
                externalUserId: item.external_userid,
                msgType: 'campaign',
                sentAt: item.send_time ? new Date(item.send_time * 1000) : new Date(),
              });
            }
          } else if (item.status === 2) sendResult.failedNotFriend++;
          else if (item.status === 3) sendResult.blockedByOfficialFreq++;
          // status 0 未发送不计数
        }
        if (!res.next_cursor) break;
        cursor = res.next_cursor;
      }
    }

    // SendEvent 幂等：同 campaign 重查不重复落（externalUserId+memberUserId 维度去重）
    const existing = await this.prisma.sendEvent.findMany({
      where: { msgType: 'campaign', generationId: campaignId },
      select: { externalUserId: true, memberUserId: true },
    });
    const existingKeys = new Set(existing.map((e) => `${e.externalUserId}:${e.memberUserId}`));
    const freshEvents = sendEvents.filter(
      (e) => !existingKeys.has(`${e.externalUserId}:${e.memberUserId}`),
    );
    if (freshEvents.length > 0) {
      await this.prisma.sendEvent.createMany({
        data: freshEvents.map((e) => ({ ...e, generationId: campaignId, adopted: true })),
      });
    }

    const report: CampaignDispatchReport = { ...previous, senders, sendResult };
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: {
        status: 'COMPLETED',
        dispatchReport: report as any,
        completedAt: new Date(),
        syncedAt: new Date(),
      },
    });
    this.logger.log(
      `campaign ${campaignId} 回执终态: 已发送=${sendResult.sent} 非好友=${sendResult.failedNotFriend} 官方频控拒=${sendResult.blockedByOfficialFreq}（SendEvent +${freshEvents.length}）`,
    );
  }

  /**
   * 读取图片二进制（moment readImageBuffer 同款实现；复制不共享避免跨模块耦合）。
   * 本地 = 相对路径直接 fs 读，禁止回环请求自身；外部 = 完整 URL，签名后 fetch。
   */
  private async readImageBuffer(url: string): Promise<{ buffer: Buffer; filename: string }> {
    const filePath = stripFileUrl(url, resolveServerUrl(this.settings));
    if (/^https?:\/\//i.test(filePath)) {
      const signed = await this.fileStorage.getSignedUrl(filePath);
      const res = await fetch(signed);
      if (!res.ok) throw new Error(`图片读取失败(HTTP ${res.status}): ${filePath}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      const filename = decodeURIComponent(
        new URL(filePath).pathname.split('/').pop() || 'image.png',
      );
      return { buffer, filename };
    }
    const uploadPath = this.config.get<string>('UPLOAD_PATH', './uploads') || './uploads';
    const buffer = await fs.readFile(path.resolve(process.cwd(), uploadPath, filePath));
    return { buffer, filename: path.basename(filePath) };
  }
}
