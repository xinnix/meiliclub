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

  /** 手动刷新单条任务结果（admin「刷新状态」按钮） */
  async syncStatus(id: string) {
    const draft = await this.prisma.momentDraft.findFirst({ where: { id, deletedAt: null } });
    if (!draft) {
      throw new BusinessException({
        message: '朋友圈草稿不存在',
        errorCode: 'MOMENT_DRAFT_NOT_FOUND',
      });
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
