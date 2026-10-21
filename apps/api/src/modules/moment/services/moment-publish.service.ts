import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as fs from 'fs/promises';
import * as path from 'path';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { resolveServerUrl, stripFileUrl } from '../../../shared/utils/file-url';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';

/** 企微 text.content 上限 2000 字（4000 字节）；UTF-8 中文 3 字节/字，~1333 字触顶 */
const CONTENT_BYTE_LIMIT = 4000;
/** SUBMITTING 占位卡死兜底（调企微前进程崩溃时由超时扫描回 FAILED） */
const SUBMITTING_STALE_MS = 30 * 60 * 1000;
/** jobid 24h 有效，超时未完成即放弃 */
const SUBMITTED_TIMEOUT_MS = 24 * 3600 * 1000;
/** P2.5：发表回执轮询节流（发表是低频事件，10 分钟粒度足够；靠 publishSyncedAt 节流） */
const RECEIPT_MIN_INTERVAL_MS = 10 * 60 * 1000;
/** P2.5：互动数据轮询节流（点赞/评论累积慢，6h 一拉） */
const INTERACTION_MIN_INTERVAL_MS = 6 * 3600 * 1000;
/** P2.5：发表回执/互动数据跟踪退役期（30d 后不再轮询，控企微调用量） */
const MOMENT_TRACK_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** P2.5：每轮 cron 扫描条数上限（与 pending 同步同量级） */
const RECEIPT_SWEEP_TAKE = 20;
/** 企微发表状态枚举（get_moment_task 官方文档）：0=未发表 1=已发表（2026-10-21 修正——曾误用 1/2 枚举致已发表被读成未发表） */
const WECOM_PUBLISH_STATUS_PUBLISHED = 1;

/**
 * 朋友圈下发与任务结果同步（backlog Phase 3 #4：内容辅助，不自动发）
 * 红线：本服务只创建企微发表任务（add_moment_task），发表由成员在企微客户端手动确认；
 * 系统内不存在任何自动发表/定时发表路径（@Cron 仅同步任务结果，不创建任务）。
 */
@Injectable()
export class MomentPublishService {
  private readonly logger = new Logger(MomentPublishService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    private readonly fileStorage: FileStorageService,
    private readonly config: ConfigService,
  ) {}

  /** externalcontact 域凭证：SIDEBAR（客户联系应用）优先，未配置回落 WX_WORK_SECRET */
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
    this.logger.log(
      `朋友圈任务使用 ${sidebarSecret ? 'WX_WORK_SIDEBAR_SECRET' : 'WX_WORK_SECRET'}`,
    );
    return this.wecomApi.getAccessToken(corpId, secret);
  }

  /**
   * 下发朋友圈发表任务：图片换 media_id → add_moment_task（成员客户端确认后发表）
   * SUBMITTING 条件占位防双发；调企微失败回 FAILED 可重发
   */
  async publish(id: string, adminId?: string) {
    const draft = await this.prisma.momentDraft.findFirst({ where: { id, deletedAt: null } });
    if (!draft) {
      throw new BusinessException({
        message: '朋友圈草稿不存在',
        errorCode: 'MOMENT_DRAFT_NOT_FOUND',
      });
    }
    if (!['DRAFT', 'FAILED'].includes(draft.status)) {
      throw new BusinessException({
        message: '该草稿已提交或已完成下发',
        errorCode: 'MOMENT_DRAFT_LOCKED',
      });
    }

    const content = (draft.content ?? '').trim();
    const images = Array.isArray(draft.images) ? (draft.images as string[]) : [];
    const receivers = Array.isArray(draft.receiverUserids)
      ? (draft.receiverUserids as string[])
      : [];
    if (!content && images.length === 0) {
      throw new BusinessException({
        message: '文案与图片至少填写其一',
        errorCode: 'MOMENT_CONTENT_EMPTY',
      });
    }
    if (Buffer.byteLength(content, 'utf8') > CONTENT_BYTE_LIMIT) {
      throw new BusinessException({
        message: `文案超出企微上限 ${CONTENT_BYTE_LIMIT} 字节（当前 ${Buffer.byteLength(content, 'utf8')} 字节，中文每字占 3 字节）`,
        errorCode: 'MOMENT_CONTENT_TOO_LONG',
      });
    }
    if (images.length > 9) {
      throw new BusinessException({
        message: '图片最多 9 张（企微限制）',
        errorCode: 'MOMENT_IMAGES_TOO_MANY',
      });
    }

    // 条件占位防双发（双击/并发下仅一次生效）
    const claimed = await this.prisma.momentDraft.updateMany({
      where: { id, status: { in: ['DRAFT', 'FAILED'] } },
      data: { status: 'SUBMITTING', publishError: null, updatedById: adminId },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化，请刷新后重试',
        errorCode: 'MOMENT_DRAFT_LOCKED',
      });
    }

    try {
      const token = await this.resolveToken();
      const attachments: Array<Record<string, any>> = [];
      for (const img of images) {
        const { buffer, filename } = await this.readImageBuffer(img);
        const { media_id } = await this.wecomApi.uploadMomentAttachment(token, buffer, filename);
        attachments.push({ msgtype: 'image', image: { media_id } });
      }
      const resp = await this.wecomApi.addMomentTask(token, {
        ...(content ? { text: { content } } : {}),
        ...(attachments.length ? { attachments } : {}),
        ...(receivers.length ? { visibleRange: { senderList: { userList: receivers } } } : {}),
      });
      const updated = await this.prisma.momentDraft.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          jobId: resp.jobid ?? null,
          submittedAt: new Date(),
          syncedAt: null,
          updatedById: adminId,
        },
      });
      this.logger.log(`朋友圈任务已提交: ${id} jobid=${resp.jobid ?? '(空)'}`);
      return updated;
    } catch (err: any) {
      await this.prisma.momentDraft
        .update({
          where: { id },
          data: { status: 'FAILED', publishError: String(err.message ?? err).slice(0, 500) },
        })
        .catch(() => undefined);
      throw err instanceof BusinessException
        ? err
        : new BusinessException({
            message: `下发失败：${err.message ?? err}`,
            errorCode: 'MOMENT_PUBLISH_FAILED',
          });
    }
  }

  /**
   * 手动刷新单条任务结果（admin「刷新状态」按钮）；
   * TASK_CREATED 后强制拉发表回执与互动数据（绕过 cron 节流，按钮语义=「现在就查」）
   */
  async syncStatus(id: string) {
    const draft = await this.prisma.momentDraft.findFirst({ where: { id, deletedAt: null } });
    if (!draft) {
      throw new BusinessException({
        message: '朋友圈草稿不存在',
        errorCode: 'MOMENT_DRAFT_NOT_FOUND',
      });
    }
    if (draft.status === 'TASK_CREATED' && draft.momentId) {
      await this.syncPublishReceipt(draft).catch((err) =>
        this.logger.warn(`发表回执同步失败(${id}): ${err.message}`),
      );
      // 重读最新行：互动同步按发表回执的已发表成员查询，需看到本轮翻转
      const fresh = await this.prisma.momentDraft.findUnique({ where: { id } });
      if (fresh) {
        await this.syncInteractions(fresh).catch((err) =>
          this.logger.warn(`互动数据同步失败(${id}): ${err.message}`),
        );
      }
      return this.prisma.momentDraft.findUnique({ where: { id } });
    }
    if (draft.status !== 'SUBMITTED' || !draft.jobId) return draft;
    return this.syncOne(draft);
  }

  /**
   * 定时同步任务结果（每 2 分钟）+ 卡死/超时兜底。
   * 仅查询与状态回填，不创建任何企微任务（红线）。
   */
  @Cron('*/2 * * * *')
  async syncPendingTasks() {
    try {
      const pending = await this.prisma.momentDraft.findMany({
        where: { status: 'SUBMITTED', jobId: { not: null }, deletedAt: null },
        take: 20,
        orderBy: { submittedAt: 'asc' },
      });
      for (const draft of pending) {
        await this.syncOne(draft).catch((err) =>
          this.logger.warn(`任务结果同步失败(${draft.id}): ${err.message}`),
        );
      }

      // 卡死/超时兜底：SUBMITTING 卡 30 分钟 / SUBMITTED 超 24h（jobid 已失效）
      const staleBefore = new Date(Date.now() - SUBMITTING_STALE_MS);
      const timeoutBefore = new Date(Date.now() - SUBMITTED_TIMEOUT_MS);
      const stale = await this.prisma.momentDraft.findMany({
        where: {
          status: { in: ['SUBMITTING', 'SUBMITTED'] },
          deletedAt: null,
          OR: [
            { status: 'SUBMITTING', updatedAt: { lt: staleBefore } },
            { status: 'SUBMITTED', submittedAt: { lt: timeoutBefore } },
          ],
        },
        take: 50,
      });
      for (const draft of stale) {
        await this.prisma.momentDraft.update({
          where: { id: draft.id },
          data: {
            status: 'FAILED',
            publishError:
              draft.status === 'SUBMITTING'
                ? '下发占位超时（进程中断），请重新下发'
                : '任务查询超时（jobid 已过 24h 有效期），请重新下发',
          },
        });
        this.logger.warn(`朋友圈任务超时降级: ${draft.id} (${draft.status})`);
      }

      // P2.5 P0：TASK_CREATED 草稿轮询成员发表回执（任务创建 ≠ 成员已发表；采纳率分子数据源）
      await this.syncPublishReceipts();

      // P2.5 P1：互动数据（点赞/评论客户列表；6h 节流，30d 退役；红线10 仅运营观察）
      await this.syncInteractionsSweep();
    } catch (err: any) {
      this.logger.warn(`朋友圈任务同步扫描失败: ${err.message}`);
    }
  }

  /** 查询单条任务结果并回填；查询本身失败（网络/瞬时）不转 FAILED，等下轮或超时兜底 */
  private async syncOne(draft: { id: string; jobId: string }) {
    const token = await this.resolveToken();
    const resp = await this.wecomApi.getMomentTaskResult(token, draft.jobId);

    if (resp.status === 3) {
      const result = resp.result ?? {};
      if (result.errcode === 0) {
        const invalid = result.invalid_sender_list ?? null;
        return this.prisma.momentDraft.update({
          where: { id: draft.id },
          data: {
            status: 'TASK_CREATED',
            momentId: result.moment_id ?? null,
            invalidSenders: invalid ?? undefined,
            taskCreatedAt: new Date(),
            syncedAt: new Date(),
          },
        });
      }
      return this.prisma.momentDraft.update({
        where: { id: draft.id },
        data: {
          status: 'FAILED',
          publishError: `企微任务失败: ${result.errmsg ?? '未知原因'} (errcode: ${result.errcode})`,
          syncedAt: new Date(),
        },
      });
    }

    // status 1/2：任务创建中，仅更新同步时间
    await this.prisma.momentDraft.update({
      where: { id: draft.id },
      data: { syncedAt: new Date() },
    });
    return this.prisma.momentDraft.findUnique({ where: { id: draft.id } });
  }

  /** P2.5 P0：批量轮询成员发表回执（10 分钟节流，30d 退役） */
  private async syncPublishReceipts() {
    const dueBefore = new Date(Date.now() - RECEIPT_MIN_INTERVAL_MS);
    const createdAfter = new Date(Date.now() - MOMENT_TRACK_MAX_AGE_MS);
    const drafts = await this.prisma.momentDraft.findMany({
      where: {
        status: 'TASK_CREATED',
        momentId: { not: null },
        deletedAt: null,
        taskCreatedAt: { gte: createdAfter },
        OR: [{ publishSyncedAt: null }, { publishSyncedAt: { lt: dueBefore } }],
      },
      take: RECEIPT_SWEEP_TAKE,
      orderBy: { taskCreatedAt: 'asc' },
    });
    for (const draft of drafts) {
      await this.syncPublishReceipt(draft).catch((err) =>
        this.logger.warn(`发表回执同步失败(${draft.id}): ${err.message}`),
      );
    }
  }

  /**
   * 单条发表回执：get_moment_task（next_cursor 分页循环，cap 10 页）→ task_list 归一化 [{userid, published}]；
   * errcode≠0 / 字段缺失只记时间不存脏数据（下轮重试或 30d 退役兑底），不阻塞批次
   * 2026-10-21 真机实测结构：{errcode, next_cursor, task_list: [{userid, publish_status}]}
   */
  private async syncPublishReceipt(draft: { id: string; momentId: string | null }) {
    if (!draft.momentId) return null;
    const token = await this.resolveToken();
    const collected: Array<{ userid: string; publish_status: number }> = [];
    let cursor = '';
    try {
      for (let page = 0; page < 10; page++) {
        const resp = await this.wecomApi.getMomentTask(token, draft.momentId, cursor);
        if (resp?.errcode !== undefined && resp.errcode !== 0) {
          this.logger.warn(
            `发表回执查询非零 errcode(${draft.id}): ${resp.errcode} ${resp.errmsg ?? ''}`,
          );
          return this.prisma.momentDraft.update({
            where: { id: draft.id },
            data: { publishSyncedAt: new Date() },
          });
        }
        if (Array.isArray(resp?.task_list)) collected.push(...resp.task_list);
        cursor = resp?.next_cursor ?? '';
        if (!cursor) break;
      }
    } catch (err: any) {
      // post 封装对 errcode≠0 直接抛错：只记时间防 cron 热循环（下轮重试或 30d 退役兑底）
      this.logger.warn(`发表回执查询失败(${draft.id}): ${err.message}`);
      return this.prisma.momentDraft.update({
        where: { id: draft.id },
        data: { publishSyncedAt: new Date() },
      });
    }
    if (collected.length === 0) {
      // 空回执（任务刚创建企微侧尚未生成明细）：只记时间，下轮重试
      return this.prisma.momentDraft.update({
        where: { id: draft.id },
        data: { publishSyncedAt: new Date() },
      });
    }
    const memberPublish = collected
      .filter((it) => it && typeof it.userid === 'string')
      .map((it) => ({
        userid: it.userid,
        published: Number(it.publish_status) === WECOM_PUBLISH_STATUS_PUBLISHED,
      }));
    return this.prisma.momentDraft.update({
      where: { id: draft.id },
      data: { publishStatus: memberPublish, publishSyncedAt: new Date() },
    });
  }

  /** P2.5 P1：批量同步互动数据（6h 节流，30d 退役） */
  private async syncInteractionsSweep() {
    const dueBefore = new Date(Date.now() - INTERACTION_MIN_INTERVAL_MS);
    const createdAfter = new Date(Date.now() - MOMENT_TRACK_MAX_AGE_MS);
    const drafts = await this.prisma.momentDraft.findMany({
      where: {
        status: 'TASK_CREATED',
        momentId: { not: null },
        deletedAt: null,
        taskCreatedAt: { gte: createdAfter },
        OR: [{ interactionsSyncedAt: null }, { interactionsSyncedAt: { lt: dueBefore } }],
      },
      take: RECEIPT_SWEEP_TAKE,
      orderBy: { interactionsSyncedAt: { sort: 'asc', nulls: 'first' } },
    });
    for (const draft of drafts) {
      await this.syncInteractions(draft).catch((err) =>
        this.logger.warn(`互动数据同步失败(${draft.id}): ${err.message}`),
      );
    }
  }

  /**
   * 单条互动数据：get_moment_comments **按成员查询**（2026-10-21 真机实测：只传 moment_id 会被企微
   * 误报 60011 no privilege，必须带 userid）→ 对发表回执 published=true 的成员逐个拉取聚合去重；
   * 尚无成员发表时只记时间不调 API；errcode≠0（post 封装抛错）只记时间不存脏结构；
   * 红线10：数据仅作运营观察，不进考核指标
   */
  private async syncInteractions(draft: {
    id: string;
    momentId: string | null;
    publishStatus?: unknown;
  }) {
    if (!draft.momentId) return null;
    const receipt = Array.isArray(draft.publishStatus)
      ? (draft.publishStatus as Array<{ userid: string; published: boolean }>)
      : [];
    const publishers = [
      ...new Set(receipt.filter((r) => r?.published && r.userid).map((r) => r.userid)),
    ];
    if (publishers.length === 0) {
      // 尚无成员发表：无互动可查（接口按成员查询），只记时间等回执翻转
      return this.prisma.momentDraft.update({
        where: { id: draft.id },
        data: { interactionsSyncedAt: new Date() },
      });
    }
    const token = await this.resolveToken();
    const likeMap = new Map<string, any>();
    const commentMap = new Map<string, any>();
    try {
      for (const userid of publishers) {
        let cursor = '';
        for (let page = 0; page < 10; page++) {
          const resp = await this.wecomApi.getMomentComments(token, draft.momentId, userid, cursor);
          if (resp?.errcode !== undefined && resp.errcode !== 0) {
            this.logger.warn(
              `互动数据查询非零 errcode(${draft.id}/${userid}): ${resp.errcode} ${resp.errmsg ?? ''}`,
            );
            return this.prisma.momentDraft.update({
              where: { id: draft.id },
              data: { interactionsSyncedAt: new Date() },
            });
          }
          // 条目身份二选一：external_userid=外部客户 / userid=企业成员（官方文档，不同时出现）；create_time 为秒级时间戳
          for (const like of Array.isArray(resp?.like_list) ? resp.like_list : []) {
            const id = like?.external_userid ?? like?.userid;
            if (id) likeMap.set(id, like);
          }
          for (const c of Array.isArray(resp?.comment_list) ? resp.comment_list : []) {
            const id = c?.external_userid ?? c?.userid;
            if (id) commentMap.set(`${id}:${c.create_time ?? ''}`, c);
          }
          cursor = resp?.next_cursor ?? '';
          if (!cursor) break;
        }
      }
    } catch (err: any) {
      // post 封装对 errcode≠0 直接抛错：只记时间防 cron 热循环（下轮重试或 30d 退役兜底）
      this.logger.warn(`互动数据查询失败(${draft.id}): ${err.message}`);
      return this.prisma.momentDraft.update({
        where: { id: draft.id },
        data: { interactionsSyncedAt: new Date() },
      });
    }
    const interactions = {
      likeCount: likeMap.size,
      commentCount: commentMap.size,
      likeList: [...likeMap.values()].slice(0, 500),
      commentList: [...commentMap.values()].slice(0, 500),
    };
    return this.prisma.momentDraft.update({
      where: { id: draft.id },
      data: { interactions, interactionsSyncedAt: new Date() },
    });
  }

  /**
   * 读取图片二进制。DB 中 images 为两种形态：
   * 本地 = 相对路径（本域绝对 URL 先剥域，存量数据兼容），直接 fs 读，禁止回环请求自身；
   * 外部 = 完整 URL（OSS/企微 CDN），签名后 fetch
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
