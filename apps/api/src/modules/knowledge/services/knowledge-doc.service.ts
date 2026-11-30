import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { CreateKnowledgeDocInput, KnowledgeDocSegmentStat } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { resolveServerUrl, stripFileUrl } from '../../../shared/utils/file-url';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { BusinessException } from '../../../core/exceptions/business.exception';
import { DocParseService, DocParseError } from './doc-parse.service';
import { DocExtractService } from './doc-extract.service';
import { KnowledgeService } from './knowledge.service';

/**
 * F5.1 知识文档导入 · 状态机与编排（唯一 @Cron 声明处——带 Cron 的服务必须单一 Module 声明）
 *
 * UPLOADED ─(CAS)→ PARSING（解析+分段，parsedText 落库）─→ EXTRACTING（逐段提炼逐段落库）
 *   → DONE（含零产出）/ PARTIAL（部分段失败可续跑）/ FAILED
 * 触发：create 事务后 fire-and-forget 直调（不走事件订阅——EventReplay 2 分钟回放必双投递）
 * 兜底：Cron1 每 5 分钟补偿 UPLOADED 直调丢失；Cron2 每小时把卡死 30min 的置 FAILED 可重试。
 * 每段完成 touch updatedAt（@updatedAt）作心跳，长文档不被卡死扫描误判。
 */

/** 进程内信号量：同时处理的文档数上限 */
const CONCURRENCY_LIMIT = 2;
/** UPLOADED 补偿扫描延迟（直调正常应在秒级完成建行即处理；超过该值视为直调丢失） */
const COMPENSATE_DELAY_MS = 2 * 60 * 1000;
/** PARSING/EXTRACTING 卡死阈值（超时置 FAILED 可重试；campaign DISPATCHING_STALE_MS 同款） */
const STALE_MS = 30 * 60 * 1000;

/** 平台参数默认值（settings-catalog knowledge_import 组） */
const DEFAULTS = {
  enabled: true,
  quotaDaily: 20,
  maxSegments: 40,
  activeThreshold: 0.7,
} as const;

@Injectable()
export class KnowledgeDocService {
  private readonly logger = new Logger(KnowledgeDocService.name);

  /** 进程内信号量 */
  private activeCount = 0;
  private waiters: Array<() => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly docParse: DocParseService,
    private readonly docExtract: DocExtractService,
    private readonly knowledge: KnowledgeService,
    private readonly redis: RedisService,
    private readonly agentResolver: AgentResolverService,
    private readonly settings: SettingsService,
    private readonly fileStorage: FileStorageService,
  ) {}

  // ============ 平台参数 ============

  private importEnabled(): boolean {
    return this.settings.get('KNOWLEDGE_DOC_IMPORT_ENABLED')?.trim() !== 'false';
  }

  private maxSegments(): number {
    const raw = Number.parseInt(this.settings.get('KNOWLEDGE_DOC_MAX_SEGMENTS')?.trim() ?? '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULTS.maxSegments;
  }

  private activeThreshold(): number {
    const raw = Number.parseFloat(
      this.settings.get('KNOWLEDGE_DOC_ACTIVE_THRESHOLD')?.trim() ?? '',
    );
    return Number.isFinite(raw) && raw > 0 && raw <= 1 ? raw : DEFAULTS.activeThreshold;
  }

  // ============ 创建（hash 去重 + 配额 + fire-and-forget） ============

  async createDoc(
    input: CreateKnowledgeDocInput,
    adminId: string | null,
  ): Promise<{ duplicate: boolean; existingDocId?: string; docId: string }> {
    if (!this.importEnabled()) {
      throw new BusinessException({
        message: '知识文档导入未开启',
        errorCode: 'KNOWLEDGE_DOC_DISABLED',
      });
    }

    // LLM 预检：未配置直接拒，不留 UPLOADED 死档
    const resolved = await this.agentResolver.resolve('knowledge_extract');
    if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'AI 配置不可用（knowledge_extract 场景未启用且全局无可用 LLM 配置），无法提炼文档',
        errorCode: 'KNOWLEDGE_DOC_LLM_NOT_CONFIGURED',
      });
    }

    // hash 去重：未删同 hash 文档存在且未 force → 返回 duplicate 由前端弹窗确认
    const dup = await this.prisma.knowledgeDoc.findFirst({
      where: { fileHash: input.fileHash, deletedAt: null },
      select: { id: true },
    });
    if (dup && !input.force) {
      return { duplicate: true, existingDocId: dup.id, docId: dup.id };
    }

    // 日配额（Redis INCR，降级 fail-open——最多多收一个文档）
    await this.consumeQuota();

    const doc = await this.prisma.knowledgeDoc.create({
      data: {
        fileName: input.fileName,
        // 本服务注入的 PrismaService 不走 file-url 扩展（仅 tRPC ctx.prisma 是 extended），
        // 显式剥域名存相对路径（auth.service updateUserProfile 显式 strip 同款先例）
        assetUrl: stripFileUrl(input.assetUrl, resolveServerUrl()),
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        fileHash: input.fileHash,
        status: 'UPLOADED',
        createdById: adminId,
        updatedById: adminId,
      },
    });

    // 上传响应路径零阻塞：事务提交即返回，处理 fire-and-forget
    void this.processDoc(doc.id).catch((err: any) => {
      this.logger.error(`文档 ${doc.id} 处理失败: ${err?.message ?? err}`);
    });

    return { duplicate: false, docId: doc.id };
  }

  /** 日配额消耗；Redis 异常时放行（fail-open） */
  private async consumeQuota(): Promise<void> {
    const raw = Number.parseInt(this.settings.get('KNOWLEDGE_DOC_QUOTA_DAILY')?.trim() ?? '', 10);
    const quota = Number.isFinite(raw) && raw > 0 ? raw : DEFAULTS.quotaDaily;
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // UTC+8 日桶
    const key = `knowledge:doc:quota:${day}`;
    try {
      const client = this.redis.getClient();
      const count = await client.incr(key);
      if (count === 1) await client.expire(key, 48 * 3600);
      if (count > quota) {
        throw new BusinessException({
          message: `已达单日导入上限（${quota} 个文档/天），请明天再试`,
          errorCode: 'KNOWLEDGE_DOC_QUOTA_EXCEEDED',
        });
      }
    } catch (err: any) {
      if (err instanceof BusinessException) throw err;
      this.logger.warn(`配额检查 Redis 异常，放行: ${err?.message ?? err}`);
    }
  }

  // ============ 状态机 ============

  /**
   * 主流程：UPLOADED→PARSING→EXTRACTING→终态。
   * 重试路径（parsedText 已存在）直接进 EXTRACTING 只跑 FAILED/PENDING 段。
   */
  async processDoc(docId: string): Promise<void> {
    const doc = await this.prisma.knowledgeDoc.findUnique({ where: { id: docId } });
    if (!doc || doc.deletedAt) return;

    // 重试恢复：解析已成功过 → 跳过解析阶段
    if (doc.parsedText && doc.segmentStats) {
      const claimed = await this.prisma.knowledgeDoc.updateMany({
        where: { id: docId, status: { in: ['UPLOADED', 'PARTIAL', 'FAILED'] } },
        data: { status: 'EXTRACTING', extractError: null },
      });
      if (claimed.count === 0) return;
      await this.runExtraction(docId);
      return;
    }

    // CAS：UPLOADED → PARSING（count=0 = 已被抢占/终态，直接返回）
    const claimed = await this.prisma.knowledgeDoc.updateMany({
      where: { id: docId, status: 'UPLOADED' },
      data: { status: 'PARSING', parseError: null },
    });
    if (claimed.count === 0) return;

    let segments;
    let truncated = false;
    let parsedText = '';
    try {
      const buffer = await this.fileStorage.readFile(doc.assetUrl);
      const result = await this.docParse.parseAndSegment(buffer, doc.mimeType, this.maxSegments());
      segments = result.segments;
      truncated = result.truncated;
      parsedText = result.parsedText;
    } catch (err: any) {
      const message =
        err instanceof DocParseError ? err.message : `解析异常: ${err?.message ?? err}`;
      await this.prisma.knowledgeDoc.update({
        where: { id: docId },
        data: { status: 'FAILED', parseError: message },
      });
      return;
    }

    const stats: KnowledgeDocSegmentStat[] = segments.map((s) => ({
      index: s.index,
      status: 'PENDING',
      nodeCount: 0,
      deduped: 0,
    }));
    await this.prisma.knowledgeDoc.update({
      where: { id: docId },
      data: {
        status: 'EXTRACTING',
        parsedText,
        segmentCount: segments.length,
        segmentStats: stats,
        truncated,
      },
    });
    await this.runExtraction(docId);
  }

  /** EXTRACTING：信号量内逐段提炼，每段独立落库 + 心跳，不整体原子 */
  private async runExtraction(docId: string): Promise<void> {
    const release = await this.acquire();
    try {
      let doc = await this.prisma.knowledgeDoc.findUniqueOrThrow({ where: { id: docId } });
      if (doc.status !== 'EXTRACTING') return;

      const stats = (doc.segmentStats as KnowledgeDocSegmentStat[] | null) ?? [];
      const parsedText = doc.parsedText ?? '';
      const segments = this.docParse.segment(parsedText, this.maxSegments()).segments;
      const threshold = this.activeThreshold();

      for (const segment of segments) {
        const stat = stats[segment.index];
        if (stat && stat.status === 'DONE') continue; // 断点续跑：已完成段跳过

        try {
          const result = await this.docExtract.extractSegment({
            docId,
            docFileName: doc.fileName,
            segment,
            totalSegments: segments.length,
            activeThreshold: threshold,
            adminId: doc.createdById,
          });
          stats[segment.index] = result.stat;
          await this.prisma.knowledgeDoc.update({
            where: { id: docId },
            data: {
              segmentStats: stats,
              extractedCount: { increment: result.stat.nodeCount },
              publishedCount: { increment: result.published },
              draftCount: { increment: result.drafted },
              // @updatedAt 自动 touch = 心跳
            },
          });
        } catch (err: any) {
          this.logger.warn(`文档 ${docId} 段 ${segment.index} 提炼失败: ${err?.message ?? err}`);
          stats[segment.index] = {
            index: segment.index,
            status: 'FAILED',
            nodeCount: 0,
            deduped: 0,
            error: String(err?.message ?? err).slice(0, 500),
          };
          await this.prisma.knowledgeDoc.update({
            where: { id: docId },
            data: { segmentStats: stats },
          });
        }
      }

      // 终态判定
      const failedStats = stats.filter((s) => s.status === 'FAILED');
      const extractError =
        failedStats.length > 0
          ? failedStats
              .map((s) => `段${s.index + 1}: ${s.error ?? '失败'}`)
              .join('；')
              .slice(0, 2000)
          : null;
      await this.prisma.knowledgeDoc.update({
        where: { id: docId },
        data: { status: failedStats.length > 0 ? 'PARTIAL' : 'DONE', extractError },
      });
    } finally {
      release();
    }
  }

  /** 重试入口（admin）：FAILED/PARTIAL → 有 parsedText 走段级续跑，无则回 UPLOADED 重解析 */
  async retryDoc(docId: string): Promise<void> {
    const doc = await this.prisma.knowledgeDoc.findUnique({ where: { id: docId } });
    if (!doc || doc.deletedAt) {
      throw new BusinessException({ message: '文档不存在', errorCode: 'KNOWLEDGE_DOC_NOT_FOUND' });
    }
    if (doc.status !== 'FAILED' && doc.status !== 'PARTIAL') {
      throw new BusinessException({
        message: '仅失败/部分失败的文档可重试',
        errorCode: 'KNOWLEDGE_DOC_NOT_RETRYABLE',
      });
    }

    // 解析失败的 FAILED 无 parsedText：回 UPLOADED 让 processDoc 重读文件重解析
    if (!doc.parsedText) {
      await this.prisma.knowledgeDoc.updateMany({
        where: { id: docId, status: 'FAILED' },
        data: { status: 'UPLOADED' },
      });
    }
    void this.processDoc(docId).catch((err: any) => {
      this.logger.error(`文档 ${docId} 重试失败: ${err?.message ?? err}`);
    });
  }

  /** 删除（admin）：级联软删该文档全部未删条目 + invalidate */
  async deleteDoc(docId: string): Promise<{ removedNodes: number }> {
    const now = new Date();
    const nodes = await this.prisma.knowledgeNode.updateMany({
      where: { docId, deletedAt: null },
      data: { deletedAt: now },
    });
    await this.prisma.knowledgeDoc.update({
      where: { id: docId },
      data: { deletedAt: now },
    });
    this.knowledge.invalidate();
    return { removedNodes: nodes.count };
  }

  // ============ Cron 兜底 ============

  /** 补偿 UPLOADED 直调丢失（进程重启/异常吞掉 fire-and-forget） */
  @Cron('*/5 * * * *')
  async compensateUploaded(): Promise<void> {
    if (!this.importEnabled()) return;
    const staleBefore = new Date(Date.now() - COMPENSATE_DELAY_MS);
    const due = await this.prisma.knowledgeDoc.findMany({
      where: { status: 'UPLOADED', createdAt: { lt: staleBefore }, deletedAt: null },
      select: { id: true },
      take: 5,
    });
    for (const doc of due) {
      await this.processDoc(doc.id).catch((err: any) => {
        this.logger.error(`补偿处理文档 ${doc.id} 失败: ${err?.message ?? err}`);
      });
    }
  }

  /** 卡死清扫：PARSING/EXTRACTING 超时置 FAILED 可重试（段级心跳防长文档误判） */
  @Cron('0 * * * *')
  async sweepStale(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_MS);
    await this.prisma.knowledgeDoc.updateMany({
      where: {
        status: { in: ['PARSING', 'EXTRACTING'] },
        updatedAt: { lt: staleBefore },
        deletedAt: null,
      },
      data: { status: 'FAILED', extractError: '处理超时（进程中断），可重试' },
    });
  }

  // ============ 信号量 ============

  private async acquire(): Promise<() => void> {
    if (this.activeCount >= CONCURRENCY_LIMIT) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.activeCount++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeCount--;
      const next = this.waiters.shift();
      if (next) next();
    };
  }
}
