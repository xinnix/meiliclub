import { Injectable, NotImplementedException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  StaffContentListQuery,
  StaffContentPublishInput,
  StaffContentPublishPlatform,
  StaffContentReceiptStatus,
} from '@meiliclub/shared';
import {
  STAFF_CONTENT_PUBLISH_PLATFORM_LABELS,
  STAFF_CONTENT_VISIBLE_STATUSES,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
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
 * 员工端营销内容面（方案 §四 4.2 / M5-M1）：
 * GET /api/staff/content（列表+统计三指标）、GET /content/:id（详情，首次访问建回执）、
 * POST /content/:id/publish（发布回填 → 自动生成已完成内容任务进看板）、
 * POST /content/:id/remix（M5-M2，本批 501 占位）。
 * 不设主动领取：派发即出现在列表；receipt 首次访问 upsert 创建（ALLOCATED），
 * 已推进状态（REMIXED/PUBLISHED）不被后续查看回退（upsert update 为空）。
 * 红线：AI 只出草稿，「我已发布」是员工人工回填；重复回填同平台不重复建任务。
 */
@Injectable()
export class StaffContentService {
  constructor(private readonly prisma: PrismaService) {}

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

  /** 一键成稿（M5-M2）：本批只预留 receipt.remix 字段结构，端点 501 占位 */
  remix(): never {
    throw new NotImplementedException('一键成稿为 M5-M2 批次功能，尚未开放');
  }
}
