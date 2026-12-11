import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { AsrConfigService } from '../../../shared/services/asr-config.service';
import { VisionExtractService } from '../../vision/services/vision-extract.service';
import { KfMediaAssetService, KfMediaExpiredError } from './kf-media-asset.service';

/** 一条待处理媒体（由 kf.service 从本批新落库消息组装；media_id 来自 content JSON 原样解析） */
export interface KfMediaProcessItem {
  kfMsgId: string;
  type: 'IMAGE' | 'VOICE' | 'VIDEO' | 'FILE';
  mediaId: string;
  openKfId: string;
  externalUserId: string;
  /** sync_msg file 消息体可能带的文件名（决定落盘扩展名；spike 挂账项，缺省不影响） */
  fileName?: string;
}

/** 终态写入后的补触发回调载荷（kf.service 借此复用防抖入队，避免服务间循环依赖） */
export interface KfMediaSettledNotice {
  openKfId: string;
  externalUserId: string;
  kfMsgId: string;
}

/** 理解类型白名单的合法值（KF_MEDIA_UNDERSTAND_TYPES csv；video/file 二期前恒落盘无推理） */
const UNDERSTANDABLE_TYPES = new Set(['IMAGE', 'VOICE']);

/** VLM 图片描述契约（VisionExtractService 的 JSON 出参） */
const VisionDescriptionSchema = z.object({ description: z.string().min(1) });

/**
 * KF 入站媒体理解层（媒体管线 L2+L3，docs/dev/kf-media-handling-plan.md §5.2）。
 * batchPersistMessages 事务提交后 fire-and-forget 直调——禁事件订阅
 * （EventReplayService 每 2 分钟回放重播，订阅式必被双投递重复计费，陷阱 3）。
 *
 * 四层幂等：①落库 kfMsgId 唯一索引 ②CAS PENDING→DOWNLOADING ③计费 SETNX TTL 4 天
 * ④mediaText/mediaAssetUrl 仅空写回填（ContactMemory「缺失=保留」范式）。
 * 护栏：进程内信号量 3 并发 + 会话/全局双配额（Redis INCR TTL 48h，Redis 不可用跳过=熔断失效可接受）。
 * 转写空结果契约：ASR/VLM 结果 trim < 2 字符一律 FAILED（不回填空串——空串会以空占位进 LLM 触发幻觉补答，陷阱 7）。
 */
@Injectable()
export class KfMediaUnderstandService {
  private readonly logger = new Logger(KfMediaUnderstandService.name);
  /** 进程内信号量：一次 sync 批混入大量媒体时防 N 路并发下载/推理打爆内存与配额 */
  private active = 0;
  private static readonly MAX_CONCURRENCY = 3;

  /** 理解总闸（默认关——合并≠开启，真机验证后由 owner 开；settings 未配时 get() 返 undefined） */
  static isUnderstandEnabled(settings: { get: (k: string) => string | undefined }): boolean {
    return settings.get('KF_MEDIA_UNDERSTAND_ENABLED') === 'true';
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly redisService: RedisService,
    private readonly llm: LlmClientService,
    private readonly asrConfig: AsrConfigService,
    private readonly vision: VisionExtractService,
    private readonly asset: KfMediaAssetService,
  ) {}

  /** 落库行 PENDING 置位判断（batchPersistMessages 构造行用）：总闸开 + 四媒体类型才进管线 */
  static pendingStatusFor(type: string, understandEnabled: boolean): string | null {
    if (!understandEnabled) return null;
    return ['IMAGE', 'VOICE', 'VIDEO', 'FILE'].includes(type) ? 'PENDING' : null;
  }

  /**
   * 处理一批新落库媒体（fire-and-forget 调用，本方法永不 throw）。
   * onSettled：UNDERSTOOD/FAILED/SKIPPED/EXPIRED 写终态后逐条回调（kf.service 补触发防抖入队；
   * DOWNLOADED——video/file 落盘终态——不回调，无内容化回复语义，纯媒体批照常 ACK）。
   */
  async processNewMessages(
    items: KfMediaProcessItem[],
    onSettled?: (notice: KfMediaSettledNotice) => void,
  ): Promise<void> {
    await Promise.all(
      items.map((item) =>
        this.withSlot(() =>
          this.processOne(item, onSettled).catch((err: Error) =>
            this.logger.warn(`媒体理解管线异常: kfMsgId=${item.kfMsgId}, ${err.message}`),
          ),
        ),
      ),
    );
  }

  /** 进程内信号量 3 并发（轮询让路，简单优先） */
  private async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= KfMediaUnderstandService.MAX_CONCURRENCY) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
    }
  }

  private async processOne(
    item: KfMediaProcessItem,
    onSettled?: (notice: KfMediaSettledNotice) => void,
  ): Promise<void> {
    const row = await this.prisma.conversationMessage.findFirst({
      where: { kfMsgId: item.kfMsgId },
      select: { id: true, mediaStatus: true, mediaText: true, sessionId: true },
    });
    if (!row) return;

    // ②CAS 抢占：PENDING → DOWNLOADING，count!==1 = 并发/重跑已有人处理（游标重放、事件双投递双保险）
    const grabbed = await this.prisma.conversationMessage.updateMany({
      where: { id: row.id, mediaStatus: 'PENDING' },
      data: { mediaStatus: 'DOWNLOADING' },
    });
    if (grabbed.count !== 1) return;

    const settle = async (status: string, notify = true) => {
      await this.prisma.conversationMessage.update({
        where: { id: row.id },
        data: { mediaStatus: status as never },
      });
      if (notify) {
        onSettled?.({
          openKfId: item.openKfId,
          externalUserId: item.externalUserId,
          kfMsgId: item.kfMsgId,
        });
      }
    };

    // video/file 二期前恒落盘停 DOWNLOADED（§7：无推理；DOWNLOADED 属非理解终态 → 纯媒体批照常 ACK）。
    // 不补触发：DOWNLOADED 不改变三态判定结果（照常 ACK），触发只会空转
    if (!UNDERSTANDABLE_TYPES.has(item.type)) {
      const stored = await this.downloadOnly(row.id, item);
      // DOWNLOADED 不补触发（DOWNLOADED 不改变三态判定结果，照常 ACK，触发只空转）；失败置 FAILED 仍触发（全失败批 → FALLBACK 引导）
      await settle(stored ? 'DOWNLOADED' : 'FAILED', !stored);
      return;
    }

    // 类型白名单（csv，默认 image,voice）：白名单外恒落盘无推理 → SKIPPED
    const whitelist = (this.settings.get('KF_MEDIA_UNDERSTAND_TYPES') ?? 'image,voice')
      .split(',')
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    const typeAllowed = whitelist.includes(item.type);

    // 下载 + 落盘（40007 → EXPIRED 终态；落盘失败不阻断理解，mediaAssetUrl 留空）
    let buffer: Buffer | null = null;
    try {
      const asset = await this.asset.downloadAndStore(item.type, item.mediaId, item.fileName);
      buffer = asset.buffer;
      if (asset.mediaAssetUrl) await this.asset.persistAssetUrl(row.id, asset.mediaAssetUrl);
    } catch (err: any) {
      if (err instanceof KfMediaExpiredError) {
        this.logger.log(`媒体素材过期: kfMsgId=${item.kfMsgId}`);
        await settle('EXPIRED');
        return;
      }
      this.logger.warn(`媒体下载失败: kfMsgId=${item.kfMsgId}, ${err.message}`);
      await settle('FAILED');
      return;
    }

    // 白名单外（image/voice 被运营移出）：落盘完成但不推理
    if (!typeAllowed) {
      await settle('SKIPPED');
      return;
    }

    // 双配额（§7）：会话日配额 + 全局日熔断（Redis INCR TTL 48h；Redis 不可用跳过=熔断失效可接受）
    if (await this.quotaExceeded(row.sessionId)) {
      await settle('SKIPPED');
      return;
    }

    // ③计费去重：SETNX 失败 = 已计费过（写回失败重跑场景），不再重复推理——
    // 行已有转写直接 UNDERSTOOD 收敛，否则按 FAILED 处理（双计费比失败更糟，成本失控不可逆）。
    // Redis 不可用时跳过去重继续推理（setIfAbsent 异常也返 false，当「已计费」会把全部媒体误杀成
    // FAILED；双跑防护由上面 CAS 承担，billed 只挡人工置 PENDING 的低频重跑）
    const billed = this.redisService.isAvailable()
      ? await this.redisService.setIfAbsent(
          `kf:media:billed:${item.kfMsgId}`,
          1,
          4 * 24 * 3600 * 1000,
        )
      : true;
    if (!billed) {
      if (row.mediaText) {
        await settle('UNDERSTOOD');
      } else {
        this.logger.warn(`媒体已计费但无转写（写回失败重跑）: kfMsgId=${item.kfMsgId}`);
        await settle('FAILED');
      }
      return;
    }

    // 理解：voice → ASR（复用「语音识别接入」链）/ image → VLM（kf_media_vision 场景）
    let mediaText: string | null = null;
    try {
      mediaText =
        item.type === 'VOICE'
          ? await this.transcribeVoice(item, buffer)
          : await this.describeImage(item, buffer);
    } catch (err: any) {
      this.logger.warn(`媒体理解失败: kfMsgId=${item.kfMsgId}, ${err.message}`);
    }

    // 空转写契约（陷阱 7）：trim < 2 字符按 FAILED，不回填空串
    if (mediaText && mediaText.trim().length < 2) mediaText = null;

    if (!mediaText) {
      await settle('FAILED');
      return;
    }

    // ④仅空写回填 mediaText + 终态（状态独占写：行已被本进程 CAS 抢占）
    await this.prisma.conversationMessage.updateMany({
      where: { id: row.id, mediaText: null },
      data: { mediaText: mediaText.trim() },
    });
    await settle('UNDERSTOOD');
  }

  /** video/file：仅下载落盘（无推理），buffer 丢弃；下载/落盘失败返回 false（调用方置 FAILED） */
  private async downloadOnly(messageId: string, item: KfMediaProcessItem): Promise<boolean> {
    try {
      const asset = await this.asset.downloadAndStore(item.type, item.mediaId, item.fileName);
      if (asset.mediaAssetUrl) await this.asset.persistAssetUrl(messageId, asset.mediaAssetUrl);
      return true;
    } catch (err: any) {
      this.logger.warn(`video/file 落盘失败: kfMsgId=${item.kfMsgId}, ${err.message}`);
      return false;
    }
  }

  /** 双配额检查与会话/全局计数（INCR 后比较；首日键设置 48h TTL） */
  private async quotaExceeded(sessionId: string): Promise<boolean> {
    const client = this.redisService.getClient();
    if (!client) return false; // Redis 不可用：配额跳过（§8 异常场景熔断失效可接受）
    const day = this.localDayKey();
    const sessionLimit = Number(this.settings.get('KF_MEDIA_QUOTA_SESSION_DAILY') ?? '10');
    const globalLimit = Number(this.settings.get('KF_MEDIA_QUOTA_GLOBAL_DAILY') ?? '500');
    try {
      const [sessionCount, globalCount] = await Promise.all([
        client.incr(`kf:media:quota:sess:${sessionId}:${day}`),
        client.incr(`kf:media:quota:global:${day}`),
      ]);
      // 首次计数即设 TTL（48h > 任何「单日」，键自然过期无需清理）
      if (sessionCount === 1)
        await client.expire(`kf:media:quota:sess:${sessionId}:${day}`, 48 * 3600);
      if (globalCount === 1) await client.expire(`kf:media:quota:global:${day}`, 48 * 3600);
      return sessionCount > sessionLimit || globalCount > globalLimit;
    } catch (err: any) {
      this.logger.warn(`配额计数失败（跳过熔断）: ${err.message}`);
      return false;
    }
  }

  /** 本地时区日期键（配额「单日」按服务器时区，运营直觉口径） */
  private localDayKey(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  /** 语音 ASR：复用「语音识别接入」链（AsrConfigService；不建 KF_ASR_* 独立配置段） */
  private async transcribeVoice(item: KfMediaProcessItem, buffer: Buffer): Promise<string> {
    const cfg = await this.asrConfig.resolve();
    if (!cfg) throw new Error('ASR 未配置（语音识别接入未绑定或历史 ASR_* 为空）');
    // 企微语音固定 amr（voice_format=0）；transcribeAudio 内埋 LlmCallType.ASR（callType ASR 埋点现成）
    return this.llm.transcribeAudio({
      audioBase64: buffer.toString('base64'),
      format: 'amr',
      apiUrl: cfg.apiUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      timeoutMs: 30_000,
      trace: {
        sceneKey: 'kf_asr',
        refType: 'kf_media',
        refId: item.kfMsgId,
        llmConfigId: cfg.llmConfigId,
        props: { mediaId: item.mediaId },
      },
    });
  }

  /**
   * 图片 VLM：qwen3-vl-plus 等经 kf_media_vision 场景（AgentProfile 关联的视觉模型接入）。
   * 走 VisionExtractService（AgentResolver 解析 + response_format 被拒自动降级 prompt 约定，
   * qwen3-vl 是否接受 json_object 无需 spike——4xx 自动降级两态都正确）。
   * prompt 硬约束（§5.5）：只描述可见内容，禁止推测，来源前缀由 describeKfMessage 注入。
   */
  private async describeImage(item: KfMediaProcessItem, buffer: Buffer): Promise<string> {
    const { data } = await this.vision.extract({
      sceneKey: 'kf_media_vision',
      systemPrompt:
        '你是电商客服的图片理解助手。顾客在客服会话中发来图片，请为接待 AI 生成图片描述：' +
        '只描述可见内容；转出图中所有文字（订单号/商品名/规格/聊天记录）；' +
        '不确定的内容明确说不确定；禁止推测价格、功效、承诺或顾客意图。描述不超过 300 字。',
      instruction: '请描述这张图片的可见内容',
      image: { dataUri: `data:image/jpeg;base64,${buffer.toString('base64')}` },
      schema: VisionDescriptionSchema,
      maxTokens: 700,
      timeoutMs: 30_000,
      repairInstruction: (problem) =>
        `上次输出不合约：${problem}。请只输出 JSON 对象 {"description": "<图片描述>"}`,
      trace: { refType: 'kf_media', refId: item.kfMsgId },
    });
    return data.description;
  }
}
