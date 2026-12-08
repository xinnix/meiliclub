import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  StaffContentListQuery,
  StaffContentPublishInput,
  StaffContentPublishPlatform,
  StaffContentReceiptStatus,
  StaffContentRemixCacheEntry,
  StaffContentRemixInput,
  StaffContentRemixPlatform,
  StaffContentRemixResult,
  StaffRemixPlatformContent,
} from '@meiliclub/shared';
import {
  STAFF_CONTENT_PUBLISH_PLATFORM_LABELS,
  STAFF_CONTENT_REMIX_PLATFORM_LABELS,
  STAFF_CONTENT_VISIBLE_STATUSES,
  collectStaffRemixTexts,
  parseStaffRemixContent,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import type { ResolvedAgentLlm } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 员工端可见范围矩阵（方案 §七 / M5-M1 worker spec；纯函数，单测直测）。
 * 恒带「有范围标记」条件：只写了 assigneeId（企微侧栏派发）的内容不出现在员工端。
 * - HQ：全部带范围标记的内容（全量）；
 * - DEALER：派给我本级（staffDealerExternalId=本级）或派给我辖区下级（staffDealerPath 含本级）；
 * - STORE/SELF：派给我本人（staffAccountId=我）或派给我店（staffStoreId=我的店节点，
 *   即会话 dealerId——一物一码门店节点 = Store.externalId，同 itemcode 字典同步口径）。
 * 状态窗恒为 READY/EXPORTED/DISTRIBUTING/DISTRIBUTED（有产物才派发）。
 */
export function buildStaffContentScopeWhere(staff: StaffIdentity): Prisma.ContentTaskWhereInput {
  const base: Prisma.ContentTaskWhereInput = {
    deletedAt: null,
    status: { in: [...STAFF_CONTENT_VISIBLE_STATUSES] },
    OR: [
      { staffAccountId: { not: null } },
      { staffStoreId: { not: null } },
      { staffDealerExternalId: { not: null } },
    ],
  };
  if (staff.scope === 'HQ') return base;

  if (staff.scope === 'DEALER') {
    return {
      AND: [
        base,
        {
          OR: [
            { staffDealerExternalId: staff.dealerId },
            { staffDealerPath: { array_contains: [staff.dealerId] } },
          ],
        },
      ],
    };
  }

  // STORE / SELF：派给我本人或我的店
  return {
    AND: [
      base,
      {
        OR: [{ staffAccountId: staff.accountId }, { staffStoreId: staff.dealerId }],
      },
    ],
  };
}

/** 列表行 select（不含 output 全文；详情才回产物） */
const CONTENT_LIST_SELECT = {
  id: true,
  title: true,
  brief: true,
  channel: true,
  contentType: true,
  staffDispatchedAt: true,
} satisfies Prisma.ContentTaskSelect;

/** 我的回执读取路径（唯一键复合 where） */
function myReceiptWhere(contentTaskId: string, staffAccountId: string) {
  return { contentTaskId_staffAccountId: { contentTaskId, staffAccountId } };
}

/** 我的回执行形状（列表 include / 详情 / 发布共用） */
interface MyReceiptRow {
  status: string;
  remix: Prisma.JsonValue | null;
  publishedPlatforms: Prisma.JsonValue | null;
  publishedAt: Date | null;
}

function readPlatforms(receipt: MyReceiptRow | null | undefined): string[] {
  const v = receipt?.publishedPlatforms;
  return Array.isArray(v) ? (v as string[]) : [];
}

/**
 * 员工端营销内容面（方案 §四 4.2 / M5-M1 + M5-M2）：
 * GET /api/staff/content（列表+统计三指标）、GET /content/:id（详情，首次访问建回执）、
 * POST /content/:id/publish（发布回填 → 自动生成已完成内容任务进看板）、
 * POST /content/:id/remix（一键成稿：staff_content_remix 场景，违禁词+缓存）。
 * 不设主动领取：派发即出现在列表；receipt 首次访问 upsert 创建（ALLOCATED），
 * 已推进状态（REMIXED/PUBLISHED）不被后续查看回退（upsert update 为空）。
 * 红线：AI 只出草稿，「我已发布」是员工人工回填；重复回填同平台不重复建任务。
 */
@Injectable()
export class StaffContentService {
  private readonly logger = new Logger(StaffContentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly audit: StaffAgentAuditService,
    private readonly compliance: KfComplianceService,
  ) {}

  /**
   * 列表：派发时间倒序 + filter 联查我的回执；meta 统计三指标按可见范围聚合。
   * 注意响应壳：TransformInterceptor 对含 data 键的返回值只保留分页白名单字段，
   * 故行键用 items（整体被包进 envelope.data，meta 不丢）——契约见 worker 报告。
   */
  async list(staff: StaffIdentity, query: StaffContentListQuery) {
    const scopeWhere = buildStaffContentScopeWhere(staff);
    const publishedMine: Prisma.ContentTaskWhereInput = {
      staffContentReceipts: {
        some: { staffAccountId: staff.accountId, status: 'PUBLISHED' },
      },
    };
    const filterExtra: Prisma.ContentTaskWhereInput =
      query.filter === 'published'
        ? publishedMine
        : query.filter === 'pending'
          ? {
              staffContentReceipts: {
                none: { staffAccountId: staff.accountId, status: 'PUBLISHED' },
              },
            }
          : {};
    const where: Prisma.ContentTaskWhereInput = { AND: [scopeWhere, filterExtra] };
    const skip = (query.page - 1) * query.pageSize;

    const [tasks, total, dispatched, published] = await Promise.all([
      this.prisma.contentTask.findMany({
        where,
        orderBy: [{ staffDispatchedAt: 'desc' }, { updatedAt: 'desc' }],
        skip,
        take: query.pageSize,
        select: {
          ...CONTENT_LIST_SELECT,
          staffContentReceipts: { where: { staffAccountId: staff.accountId } },
        },
      }),
      this.prisma.contentTask.count({ where }),
      this.prisma.contentTask.count({ where: scopeWhere }),
      this.prisma.contentTask.count({ where: { AND: [scopeWhere, publishedMine] } }),
    ]);

    const items = tasks.map((t) => {
      const mine = (t.staffContentReceipts as MyReceiptRow[] | undefined)?.[0];
      return {
        id: t.id,
        title: t.title,
        brief: t.brief,
        channel: t.channel,
        contentType: t.contentType,
        dispatchedAt: t.staffDispatchedAt,
        receiptStatus: (mine?.status ?? null) as StaffContentReceiptStatus | null,
        publishedPlatforms: readPlatforms(mine),
        publishedAt: mine?.publishedAt ?? null,
      };
    });

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
      meta: { dispatched, pending: dispatched - published, published },
    };
  }

  /** 详情：概要 + 产物 + 素材 + 我的回执；首次访问 upsert receipt=ALLOCATED（幂等） */
  async getDetail(staff: StaffIdentity, id: string) {
    const task = await this.prisma.contentTask.findFirst({
      where: { AND: [buildStaffContentScopeWhere(staff), { id }] },
      include: { staffContentReceipts: { where: { staffAccountId: staff.accountId } } },
    });
    if (!task) throw new NotFoundException('内容不存在');

    // 首次访问建 ALLOCATED；已有回执 update 为空（不回退已推进状态）
    await this.prisma.staffContentReceipt.upsert({
      where: myReceiptWhere(id, staff.accountId),
      create: { contentTaskId: id, staffAccountId: staff.accountId },
      update: {},
    });

    const assets = task.assetIds.length
      ? await this.prisma.contentAsset.findMany({
          where: { id: { in: task.assetIds }, deletedAt: null },
          select: { id: true, type: true, caption: true, assetUrl: true },
        })
      : [];

    const mine = (task.staffContentReceipts as MyReceiptRow[] | undefined)?.[0];
    return {
      id: task.id,
      title: task.title,
      brief: task.brief,
      channel: task.channel,
      contentType: task.contentType,
      status: task.status,
      output: task.output,
      compliance: task.compliance,
      assets,
      dispatchedAt: task.staffDispatchedAt,
      // include 先于 upsert 读的：首次访问时 mine 为空，新建行即 ALLOCATED
      receipt: {
        status: mine?.status ?? 'ALLOCATED',
        remix: mine?.remix ?? null, // M5-M2 一键成稿缓存，本批恒 null
        publishedPlatforms: readPlatforms(mine),
        publishedAt: mine?.publishedAt ?? null,
      },
    };
  }

  /**
   * 发布回填（红线：发布是员工在平台手动完成后的人工确认，系统不代发）。
   * receipt.publishedPlatforms 追加去重 + publishedAt + status=PUBLISHED；
   * 同时自动生成一条已完成内容任务进 copilot_tasks 看板：
   * surface=STAFFAPP / taskType=STAFF_FOLLOW_UP / subjectType=CONTENT / status=DONE /
   * sourceType=STAFF_MANUAL，幂等键沿用 (sourceType, sourceId, taskType) 三元唯一——
   * sourceId 派生为 `${receipt.id}:${platform}`，同平台重放撞唯一键静默跳过，换平台各建一条。
   */
  async publish(staff: StaffIdentity, id: string, input: StaffContentPublishInput) {
    const task = await this.prisma.contentTask.findFirst({
      where: { AND: [buildStaffContentScopeWhere(staff), { id }] },
      select: { id: true, title: true },
    });
    if (!task) throw new NotFoundException('内容不存在');

    await this.prisma.staffContentReceipt.upsert({
      where: myReceiptWhere(id, staff.accountId),
      create: { contentTaskId: id, staffAccountId: staff.accountId },
      update: {},
    });
    const receipt = await this.prisma.staffContentReceipt.findUniqueOrThrow({
      where: myReceiptWhere(id, staff.accountId),
      select: { id: true, publishedPlatforms: true },
    });

    // 追加去重（publishedPlatforms 是 Json string[]；单实例假设，读改写竞态可接受）
    const current = Array.isArray(receipt.publishedPlatforms)
      ? (receipt.publishedPlatforms as string[])
      : [];
    const platforms = current.includes(input.platform) ? current : [...current, input.platform];
    const updated = await this.prisma.staffContentReceipt.update({
      where: myReceiptWhere(id, staff.accountId),
      data: {
        status: 'PUBLISHED',
        publishedPlatforms: platforms,
        publishedAt: new Date(),
      },
      select: { status: true, publishedPlatforms: true, publishedAt: true },
    });

    const taskCreated = await this.createPublishTask(staff, task.title, receipt.id, input.platform);

    return {
      status: updated.status,
      publishedPlatforms: updated.publishedPlatforms,
      publishedAt: updated.publishedAt,
      taskCreated,
    };
  }

  /** 发布回填联动任务（幂等：同平台三元唯一撞 P2002 静默跳过） */
  private async createPublishTask(
    staff: StaffIdentity,
    contentTitle: string,
    receiptId: string,
    platform: StaffContentPublishPlatform,
  ): Promise<boolean> {
    const now = new Date();
    try {
      await this.prisma.copilotTask.create({
        data: {
          surface: 'STAFFAPP',
          taskType: 'STAFF_FOLLOW_UP',
          status: 'DONE',
          sourceType: 'STAFF_MANUAL',
          sourceId: `${receiptId}:${platform}`,
          subjectType: 'CONTENT',
          subjectRef: receiptId,
          title: `已发布：${contentTitle}（${STAFF_CONTENT_PUBLISH_PLATFORM_LABELS[platform]}）`,
          staffAccountId: staff.accountId,
          triggerAt: now,
          doneAt: now,
          handledBy: `staff:${staff.accountId}`,
          payload: {
            platform,
            source: 'STAFF_CONTENT_PUBLISH',
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return true;
    } catch (e) {
      if ((e as { code?: string } | null)?.code === 'P2002') return false; // 同平台已回填过
      throw e;
    }
  }

  /**
   * 一键成稿（M5-M2，方案 §四 4.2）：staff_content_remix 场景，LLM 按 ContentTask
   * title/brief/output + 关联素材 caption 改写成目标平台结构化产物（staffapp 契约勿改字段名）。
   * - 幂等：receipt.remix[platform] 已有缓存且 refresh≠true 直接返回（不重调模型）；
   *   refresh=true 重写覆盖；
   * - 违禁词：产物全文过 KfComplianceService.checkWords（纯词表，不过 KF 总开关）；
   *   命中自动重写一次（提示词注入命中词与改写要求），仍命中 → 422 提示人工修改，不落缓存；
   * - 场景关闭/LLM 连接缺失/LLM 异常/结构解析两次失败 → 503（前端显示降级），不落缓存；
   * - 落库：receipt.remix[platform] 缓存 + status ALLOCATED→REMIXED（PUBLISHED 保持）。
   * 不建 copilot 任务（发布回填才建，publish 已做）；每次成稿落 staff_agent_runs 审计。
   */
  async remix(
    staff: StaffIdentity,
    id: string,
    input: StaffContentRemixInput,
  ): Promise<StaffContentRemixResult> {
    const task = await this.prisma.contentTask.findFirst({
      where: { AND: [buildStaffContentScopeWhere(staff), { id }] },
      select: { id: true, title: true, brief: true, output: true, assetIds: true },
    });
    if (!task) throw new NotFoundException('内容不存在');

    // 首次成稿即建回执（同 publish/详情口径）；已有回执 update 为空不回退状态
    await this.prisma.staffContentReceipt.upsert({
      where: myReceiptWhere(id, staff.accountId),
      create: { contentTaskId: id, staffAccountId: staff.accountId },
      update: {},
    });
    const receipt = await this.prisma.staffContentReceipt.findUniqueOrThrow({
      where: myReceiptWhere(id, staff.accountId),
      select: { status: true, remix: true },
    });

    // 缓存幂等：已有该平台成稿且非 refresh → 直接返回缓存（不重调模型）
    const cache = (receipt.remix ?? {}) as Record<string, StaffContentRemixCacheEntry>;
    const cachedEntry = cache[input.platform];
    if (!input.refresh && cachedEntry?.content) {
      return {
        platform: input.platform,
        cached: true,
        fixed: cachedEntry.fixed ?? null,
        content: { [input.platform]: cachedEntry.content },
      };
    }

    const startedAt = Date.now();
    let status: 'SUCCESS' | 'ERROR' | 'DEGRADED' = 'SUCCESS';
    let error: string | null = null;
    try {
      // 场景解析：关闭/连接缺失 → 503（前端显示降级），不落缓存
      const resolved = await this.agentResolver.resolve('staff_content_remix');
      if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
        status = 'DEGRADED';
        error = 'staff_content_remix 场景关闭或 LLM 连接缺失';
        throw new ServiceUnavailableException('AI 成稿暂不可用，请稍后再试');
      }

      const assetLines = await this.remixAssetLines(task.assetIds);
      let content = await this.generateRemixContent(task, assetLines, input.platform, resolved);
      let fixed: string | null = null;

      // 违禁词校验：命中自动重写一次（提示词注入命中词），仍命中 → 422 人工修改
      const firstCheck = this.compliance.checkWords(
        collectStaffRemixTexts(input.platform, content).join('\n'),
      );
      if (firstCheck.ok === false) {
        const hitWords = firstCheck.words;
        const rewritten = await this.generateRemixContent(
          task,
          assetLines,
          input.platform,
          resolved,
          hitWords,
        );
        const recheck = this.compliance.checkWords(
          collectStaffRemixTexts(input.platform, rewritten).join('\n'),
        );
        if (recheck.ok === false) {
          error = `违禁词改写后仍命中: ${recheck.words.join('、')}`;
          throw new UnprocessableEntityException('内容含不合规表述，请人工修改');
        }
        content = rewritten;
        fixed = `已自动改掉 ${hitWords.length} 处不合规表述`;
      }

      // 落缓存 + 状态推进（ALLOCATED→REMIXED；PUBLISHED 保持；remix 读改写，单实例假设同 publish）
      const entry: StaffContentRemixCacheEntry = {
        content,
        fixed,
        generatedAt: new Date().toISOString(),
      };
      await this.prisma.staffContentReceipt.update({
        where: myReceiptWhere(id, staff.accountId),
        data: {
          remix: { ...cache, [input.platform]: entry } as Prisma.InputJsonValue,
          ...(receipt.status === 'ALLOCATED' ? { status: 'REMIXED' } : {}),
        },
      });
      // 契约：content 按平台键取值，只含所请求平台键（缓存内部结构不变，出口再包一层）
      return {
        platform: input.platform,
        cached: false,
        fixed,
        content: { [input.platform]: content },
      };
    } catch (err) {
      if (status === 'SUCCESS') status = 'ERROR';
      error = error ?? (err as Error).message;
      throw err;
    } finally {
      void this.audit
        .recordRun({
          staff,
          sceneKey: 'staff_content_remix',
          status,
          latencyMs: Date.now() - startedAt,
          resultSummary: status === 'SUCCESS' ? `${input.platform} 成稿` : null,
          error,
          refType: 'contentTask',
          refId: id,
        })
        .catch(() => undefined);
    }
  }

  /** 成稿参考素材行（caption + url；查询失败降级为空，不阻塞生成——同 content-task 先例） */
  private async remixAssetLines(assetIds: string[]): Promise<string[]> {
    if (!assetIds.length) return [];
    const assets = await this.prisma.contentAsset
      .findMany({
        where: { id: { in: assetIds }, deletedAt: null },
        select: { type: true, caption: true, assetUrl: true },
      })
      .catch(() => []);
    const typeLabel: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };
    return assets.map(
      (a) => `${typeLabel[a.type] ?? a.type}「${a.caption || '未命名'}」 ${a.assetUrl}`,
    );
  }

  /**
   * 单次成稿生成：chatJson 出 JSON → parseStaffRemixContent 收敛为契约结构。
   * 调用+解析整体重试一次（同 content-task 先例：JSON 出口已兜底清洗，模型偶发仍产畸形 JSON），
   * 两次都失败 → 503。rewriteWords 非空 = 合规改写轮：提示词注入命中词与改写要求。
   */
  private async generateRemixContent(
    task: { id: string; title: string; brief: string; output: Prisma.JsonValue | null },
    assetLines: string[],
    platform: StaffContentRemixPlatform,
    resolved: ResolvedAgentLlm,
    rewriteWords?: string[],
  ): Promise<StaffRemixPlatformContent> {
    const systemPrompt = buildRemixSystemPrompt(platform, rewriteWords);
    const userContent = JSON.stringify({
      title: task.title,
      brief: task.brief,
      output: task.output ?? null,
      assets: assetLines,
      platform,
      platformName: STAFF_CONTENT_REMIX_PLATFORM_LABELS[platform],
      ...(rewriteWords?.length
        ? {
            bannedWords: rewriteWords,
            rewriteRequirement: '改写或删除上述不合规表述，改后不得再出现',
          }
        : {}),
    });

    let parsed: StaffRemixPlatformContent | null = null;
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      let raw: string;
      try {
        raw = await this.llmClient.chatJson({
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          model: resolved.model,
          thinkingParam: resolved.thinkingParam,
          temperature: resolved.temperature ?? 0.5,
          maxTokens: 2000, // 推理型模型思考也耗 token，过小会导致 content 为空（同 content-task）
          timeoutMs: 30_000,
          apiUrl: resolved.apiUrl,
          apiKey: resolved.apiKey,
          trace: {
            sceneKey: 'staff_content_remix',
            llmConfigId: resolved.llmConfigId ?? undefined,
            refType: 'contentTask',
            refId: task.id,
          },
        });
      } catch (err) {
        // LLM 不可用/超时 → 直接 503（前端显示降级；重试只属于解析失败，同 content-task 先例）
        this.logger.warn(
          `[staff-content-remix] ${platform} 成稿 LLM 调用失败: ${(err as Error).message}`,
        );
        throw new ServiceUnavailableException('AI 成稿暂不可用，请稍后再试');
      }
      try {
        parsed = parseStaffRemixContent(platform, JSON.parse(raw));
      } catch {
        parsed = null; // 畸形 JSON → 整体重试一次
      }
    }
    if (!parsed) throw new ServiceUnavailableException('AI 成稿生成异常，请稍后再试');
    return parsed;
  }
}

/** 成稿 system prompt：角色 + 平台 JSON schema + 合规要求；rewriteWords 注入改写要求 */
function buildRemixSystemPrompt(
  platform: StaffContentRemixPlatform,
  rewriteWords?: string[],
): string {
  const base =
    '你是美业门店的新媒体内容助手（小芬）。根据提供的内容任务（标题/简介/已有产物）与素材，' +
    '改写成指定发布平台的成稿。只输出一个 JSON 对象，不要输出任何其他文字。' +
    '文案要求：口语化、可直接发布；不使用绝对化用语与违反广告法的表述（如「最」「第一」「国家级」等）；' +
    '配图建议只写说明文字，不生成图片。';
  const schemas: Record<StaffContentRemixPlatform, string> = {
    fx: '平台=企微朋友圈。JSON 结构：{"text":"朋友圈文案","images":["建议配图1","建议配图2"],"hint":"配图建议说明"}',
    xhs: '平台=小红书。JSON 结构：{"titles":["主推标题","备选1","备选2"],"body":"正文","tags":["#标签"],"images":["建议配图"],"hint":"配图建议说明"}；titles 固定 3 个候选、主推在前',
    dy: '平台=抖音。JSON 结构：{"hook":"前3秒钩子台词","shots":[["0-3s","画面","台词"],["3-10s","画面","台词"]],"tags":["#标签"],"tip":"拍摄提示"}；shots 每行固定 [时间段,画面,台词] 三元素',
  };
  const rewrite = rewriteWords?.length
    ? `\n合规改写：以下表述命中违禁词表，必须改写或删除，改后不得再出现：${rewriteWords.join('、')}。`
    : '';
  return `${base}\n${schemas[platform]}。${rewrite}`;
}
