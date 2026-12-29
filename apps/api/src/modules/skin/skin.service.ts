import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { SkinAssessment, SkinQuestionnaireAnswers } from '@meiliclub/shared';
import {
  SKIN_QUESTIONNAIRE,
  SkinAssessmentSchema,
  SkinQuestionnaireAnswersSchema,
  findSkinReportViolations,
  toSkinReportData,
} from '@meiliclub/shared';
import { ValidationException } from '../../core/exceptions';
import { PrismaService } from '../../prisma/prisma.service';
import type { UploadedFile } from '../../shared/services/file-storage.service';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { resolveServerUrl, stripFileUrl } from '../../shared/utils/file-url';
import { SettingsService } from '../settings/settings.service';
import { EventService } from '../event/services/event.service';
import { VisionExtractService } from '../vision/services/vision-extract.service';
import { normalizeImageForVision, toJpegDataUri } from '../vision/utils/image-for-vision';
import { buildRecommend } from './skin-recommend';
import { EXCLUDE_DISPLAY_ONLY_PRODUCTS } from '../product/services/display-only.util';
import {
  SKIN_SYSTEM_PROMPT,
  complianceRepairInstruction,
  softTestInstruction,
} from './skin-prompts';

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const SKIN_MAX_TOKENS = 2048;
const SKIN_TIMEOUT_MS = 60_000;
const DAILY_LIMIT_FALLBACK = 10;

/** 顾客端报告视图：人脸照片 URL 绝不下发（敏感信息），只给 hasPhoto 标记 */
export interface SkinReportView {
  id: string;
  source: string;
  reportedAt: Date;
  metrics: unknown;
  skinType: string;
  concerns: unknown;
  summary: string;
  advice: unknown;
  answers: unknown;
  recommend: unknown;
  hasPhoto: boolean;
}

/**
 * 测肤（定制方案 §7.3，管线移植自开颜）：顾客自助软测肤（小程序登录用户）。
 * 「照片 → VLM 评估 → 合规校验 → 推荐方案 → 落库」单管线；入口身份是 User 而非门店会话票。
 * 仪器报告导入（A-P3，staffapp 侧）复用同一条管线，source=DEVICE。
 */
@Injectable()
export class SkinService {
  private readonly logger = new Logger(SkinService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorage: FileStorageService,
    private readonly vision: VisionExtractService,
    private readonly settings: SettingsService,
    private readonly events: EventService,
  ) {}

  // ─── 元信息 ──────────────────────────────────────────────────

  /** 测肤入口元信息：开关未开时前端隐藏入口；附带今日剩余次数 */
  async getMeta(userId: string) {
    const enabled = this.isSoftTestEnabled();
    const limit = this.dailyLimit();
    const used = await this.prisma.skinReport.count({
      where: { userId, source: 'SOFT', reportedAt: { gte: startOfToday() } },
    });
    return {
      enabled,
      questions: SKIN_QUESTIONNAIRE,
      todayUsed: used,
      todayLimit: limit,
      remaining: Math.max(0, limit - used),
    };
  }

  // ─── 软测肤（顾客端）──────────────────────────────────────────

  async softTest(
    userId: string,
    file: UploadedFile | undefined,
    answersRaw: string | undefined,
    consent: string | undefined,
  ): Promise<SkinReportView> {
    if (!this.isSoftTestEnabled()) {
      throw new ValidationException('测肤功能未开启');
    }
    if (consent !== 'true') {
      throw new ValidationException('需要先同意人脸照片用于肤质评估');
    }
    if (!file?.buffer) throw new ValidationException('未接收到照片');
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      throw new ValidationException('仅支持 JPG、PNG、WEBP 图片');
    }

    let answers: SkinQuestionnaireAnswers | undefined;
    if (answersRaw) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(answersRaw);
      } catch {
        throw new ValidationException('问卷答案格式不正确');
      }
      const parsed = SkinQuestionnaireAnswersSchema.safeParse(parsedJson);
      if (!parsed.success) throw new ValidationException('问卷答案不完整');
      answers = parsed.data;
    }

    const limit = this.dailyLimit();
    const used = await this.prisma.skinReport.count({
      where: { userId, source: 'SOFT', reportedAt: { gte: startOfToday() } },
    });
    if (used >= limit) {
      throw new ValidationException(`今日评估次数已达上限（${limit} 次/天），请明天再来`);
    }

    const image = await this.normalizeOrThrow(file);
    const stored = await this.fileStorage.upload(
      {
        ...file,
        buffer: image.buffer,
        size: image.bytes,
        mimetype: 'image/jpeg',
        originalname: `skin-${Date.now()}.jpg`,
      },
      'images/skin',
    );
    const photoPath = stripFileUrl(stored.url, resolveServerUrl());

    let assessment: SkinAssessment;
    try {
      assessment = await this.extractWithCompliance({
        instruction: softTestInstruction(answers),
        image: toJpegDataUri(image.buffer),
        refId: userId,
      });
    } catch (err) {
      // 评估失败不留孤儿照片（fail-closed：报错不产半份报告）
      await this.fileStorage.delete(photoPath).catch(() => undefined);
      throw err;
    }

    return this.saveReport(userId, 'SOFT', assessment, {
      photoUrl: photoPath,
      answers,
      consentAt: new Date(),
    });
  }

  /** 顾客自己的报告时间线（我的皮肤档案） */
  async listReports(userId: string, take = 50): Promise<SkinReportView[]> {
    const rows = await this.prisma.skinReport.findMany({
      where: { userId },
      orderBy: { reportedAt: 'desc' },
      take,
    });
    return rows.map(toReportView);
  }

  async getReport(userId: string, id: string): Promise<SkinReportView> {
    const row = await this.prisma.skinReport.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('报告不存在');
    return toReportView(row);
  }

  /** 顾客主动删图（删图留报告；demo 口径「可随时在『我的』里删除」） */
  async deletePhoto(userId: string, id: string): Promise<{ deleted: boolean }> {
    const row = await this.prisma.skinReport.findFirst({
      where: { id, userId },
      select: { id: true, photoUrl: true },
    });
    if (!row) throw new NotFoundException('报告不存在');
    if (!row.photoUrl) return { deleted: false };
    await this.prisma.skinReport.update({ where: { id: row.id }, data: { photoUrl: null } });
    await this.fileStorage.delete(row.photoUrl).catch(() => undefined);
    return { deleted: true };
  }

  // ─── 留存到期清理 ────────────────────────────────────────────

  /** 每日清理超期人脸照片（SKIN_PHOTO_RETENTION_DAYS，0 = 永久保留）；报告文字保留 */
  @Cron('30 5 * * *')
  async purgeExpiredPhotos() {
    const days = Number(this.settings.get('SKIN_PHOTO_RETENTION_DAYS') ?? 180);
    if (!Number.isFinite(days) || days <= 0) return;
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.skinReport.findMany({
      where: { photoUrl: { not: null }, reportedAt: { lt: cutoff } },
      select: { id: true, photoUrl: true },
      take: 200,
    });
    for (const row of rows) {
      await this.prisma.skinReport
        .update({ where: { id: row.id }, data: { photoUrl: null } })
        .catch(() => undefined);
      if (row.photoUrl) await this.fileStorage.delete(row.photoUrl).catch(() => undefined);
    }
    if (rows.length) {
      this.logger.log(`[skin] 留存到期（>${days} 天）清理照片 ${rows.length} 张`);
    }
  }

  // ─── 内部 ─────────────────────────────────────────────────────

  private isSoftTestEnabled(): boolean {
    return this.settings.get('SKIN_SOFT_TEST_ENABLED') === 'true';
  }

  private dailyLimit(): number {
    const n = Number(this.settings.get('SKIN_DAILY_LIMIT') ?? DAILY_LIMIT_FALLBACK);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DAILY_LIMIT_FALLBACK;
  }

  private async normalizeOrThrow(file: UploadedFile) {
    try {
      return await normalizeImageForVision(file.buffer);
    } catch {
      throw new ValidationException('图片无法读取，请重新拍摄');
    }
  }

  /** VLM 评估 + 合规双重校验：契约不过由 extract 自纠；出现违规词再整体重写一次 */
  private async extractWithCompliance(req: {
    instruction: string;
    image: string;
    refId: string;
  }): Promise<SkinAssessment> {
    const call = (instruction: string) =>
      this.vision.extract({
        sceneKey: 'skin_photo_vision',
        systemPrompt: SKIN_SYSTEM_PROMPT,
        instruction,
        image: { dataUri: req.image },
        schema: SkinAssessmentSchema,
        maxTokens: SKIN_MAX_TOKENS,
        timeoutMs: SKIN_TIMEOUT_MS,
        repairInstruction: (problem) =>
          `上面的输出有问题：${problem}。请重新输出完整的 JSON（紧凑单行），只依据照片真实可见的内容。`,
        trace: { refType: 'user', refId: req.refId },
      });

    const first = await call(req.instruction);
    let assessment = first.data;
    const violations = findSkinReportViolations(toSkinReportData(assessment));
    if (violations.length) {
      this.logger.warn(`[skin] skin_photo_vision 输出含违规词 ${violations.join('/')}，重写一次`);
      const second = await call(`${req.instruction}\n\n${complianceRepairInstruction(violations)}`);
      assessment = second.data;
      const remaining = findSkinReportViolations(toSkinReportData(assessment));
      if (remaining.length) {
        throw new ValidationException(
          `评估文案包含不合规表述（${remaining.join('、')}），请重新拍摄评估`,
        );
      }
    }
    return assessment;
  }

  /** 落库：报告数据 + 规则式推荐，随后发事件（任务来源消费；事件失败不阻断报告返回） */
  private async saveReport(
    userId: string,
    source: 'SOFT' | 'DEVICE',
    assessment: SkinAssessment,
    extra: { photoUrl?: string; answers?: SkinQuestionnaireAnswers; consentAt: Date },
  ): Promise<SkinReportView> {
    const reportData = toSkinReportData(assessment);
    const [serviceItems, goods] = await Promise.all([
      this.prisma.skinServiceItem.findMany({
        where: { status: 'ACTIVE', deletedAt: null },
        orderBy: { sort: 'asc' },
      }),
      this.prisma.product.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          marketingOnly: false,
          ...EXCLUDE_DISPLAY_ONLY_PRODUCTS,
        },
        select: { id: true, name: true, priceFen: true, beautyMeta: true },
      }),
    ]);
    const recommend = buildRecommend(
      serviceItems.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        priceFen: p.priceFen,
        concerns: (p.concerns as string[] | null) ?? [],
      })),
      assessment,
      goods
        .map((g) => ({
          id: g.id,
          name: g.name,
          priceFen: g.priceFen,
          concerns: ((g.beautyMeta as { concerns?: string[] } | null)?.concerns ?? []).filter(
            (c): c is string => typeof c === 'string',
          ),
        }))
        .filter((g) => g.concerns.length > 0),
    );

    const row = await this.prisma.skinReport.create({
      data: {
        userId,
        source,
        metrics: reportData.metrics,
        skinType: reportData.skinType,
        concerns: reportData.concerns,
        summary: reportData.summary,
        advice: reportData.advice,
        answers: extra.answers ?? undefined,
        photoUrl: extra.photoUrl,
        consentAt: extra.consentAt,
        recommend,
      },
    });

    await this.events
      .emit({
        type: 'behavior.skin_test_completed',
        source: 'miniapp',
        userId,
        payload: { reportId: row.id, source, skinType: reportData.skinType },
      })
      .catch(() => undefined);

    this.logger.log(`[skin] user=${userId} ${source} → report=${row.id}`);
    return toReportView(row);
  }
}

function toReportView(row: {
  id: string;
  source: string;
  reportedAt: Date;
  metrics: unknown;
  skinType: string;
  concerns: unknown;
  summary: string;
  advice: unknown;
  answers: unknown;
  recommend: unknown;
  photoUrl: string | null;
}): SkinReportView {
  return {
    id: row.id,
    source: row.source,
    reportedAt: row.reportedAt,
    metrics: row.metrics,
    skinType: row.skinType,
    concerns: row.concerns,
    summary: row.summary,
    advice: row.advice,
    answers: row.answers,
    recommend: row.recommend,
    hasPhoto: Boolean(row.photoUrl),
  };
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
