import { z } from 'zod';
import { StaffCardSchema, type StaffCard } from '@meiliclub/shared';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import { StaffMonoClientService, type MonoQueryPage } from '../services/staff-mono-client.service';

/** 喂给模型的行数上限（注册表 JSON.stringify 回喂，防上下文爆） */
const MODEL_ROW_LIMIT = 10;
/** 单次工具结果字符保险丝（超出截断并在 summary 标注） */
const RESULT_CHAR_LIMIT = 6000;

/**
 * 员工只读查询工具（拆分方案 §4.5 STAFFAPP 渠道首发两个）。
 *
 * 三条底线落在定义上：
 * - inputSchema **绝不含范围参数**（staffUserId/dealerId/brandId/scope）——
 *   staffUserId 由 execute 从 ctx（守卫挂载的会话）取，模型不可传；
 * - 只读：只包 mono /open/mall/query/*（GET），不碰任何写接口；
 * - 工具出参不回流前端原文，数据卡经 cards 结构化下发（attachments ≤3 由壳层裁剪）。
 *
 * overview/performance/products 为 M2 占位：mono 端点已就绪，注册前先补验收。
 */
export function buildStaffMonoTools(monoClient: StaffMonoClientService): AgentToolDef[] {
  return [queryInventoryTool(monoClient), queryTransfersTool(monoClient)];
}

/** 从执行上下文取操作人（守卫挂载）；缺失即编程错误，直接抛（不该发生） */
function requireStaffExtId(ctx: ToolExecContext): number {
  if (typeof ctx.staffExtId !== 'number' || !Number.isInteger(ctx.staffExtId)) {
    throw new Error('员工会话上下文缺失（staffExtId）');
  }
  return ctx.staffExtId;
}

/** 数值列宽容转换（TypeORM raw 查询的 int 列可能回字符串） */
function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// ============================================
// query_inventory 查库存
// ============================================

function queryInventoryTool(monoClient: StaffMonoClientService): AgentToolDef {
  return {
    name: 'query_inventory',
    label: '查库存',
    platform: 'itemcode',
    description:
      '查询您辖区/门店范围内的产品库存（数据范围由服务端按您的身份解析，无需也不能指定）。「哪些货快没了」「某产品还有多少货」「库存情况」都用这个。keyword 传产品名或货号片段；「快没了/低于安全库存」类问题传 lowOnly=true。',
    inputSchema: z.object({
      keyword: z
        .string()
        .max(32)
        .optional()
        .describe('产品名称或货号关键字（模糊匹配），不需要筛选时省略'),
      lowOnly: z
        .boolean()
        .optional()
        .describe('只看低于安全库存的产品；「快没了」「缺货」「要补货」类问题传 true'),
    }),
    execute: async (args, ctx) => {
      const { keyword, lowOnly } = (args ?? {}) as { keyword?: string; lowOnly?: boolean };
      const page = await monoClient.query(
        'inventory',
        requireStaffExtId(ctx),
        keyword ? { keyword } : undefined,
      );
      return summarizeInventory(page, lowOnly === true);
    },
  };
}

function summarizeInventory(page: MonoQueryPage, lowOnly: boolean): Record<string, unknown> {
  type Row = {
    productName?: string;
    productNo?: string;
    dealerName?: string;
    currentStockQuantity?: unknown;
    minimumStockWarningValue?: unknown;
    brandName?: string;
  };
  const all = page.rows as Row[];
  const lowRows = all.filter(
    (r) => toNum(r.currentStockQuantity) < toNum(r.minimumStockWarningValue),
  );
  const focus = lowOnly ? lowRows : all;
  const shown = focus.slice(0, MODEL_ROW_LIMIT);

  const cards: StaffCard[] = [];
  if (lowOnly || lowRows.length > 0) {
    cards.push({
      type: 'list',
      title: lowOnly ? '低于安全库存' : '其中低于安全库存',
      rows: lowRows
        .slice(0, 6)
        .map((r) => [
          `${r.productName ?? '未知产品'}`,
          `${toNum(r.currentStockQuantity)} 件 · 安全线 ${toNum(r.minimumStockWarningValue)} · ${r.dealerName ?? ''}`,
        ]),
    });
  }

  const summaryHead = lowOnly
    ? `本页共 ${page.total} 条库存，其中低于安全库存 ${lowRows.length} 条。`
    : `范围内库存本页 ${all.length} 条（共 ${page.total} 条），其中低于安全库存 ${lowRows.length} 条。`;
  const tight =
    shown.length > 0
      ? `最紧：${shown[0].productName ?? '未知产品'}（${toNum(shown[0].currentStockQuantity)} 件，安全线 ${toNum(shown[0].minimumStockWarningValue)}）。`
      : '';

  return {
    summary: `${summaryHead}${tight}`,
    total: page.total,
    page: page.page,
    rows: shown,
    cards,
  };
}

// ============================================
// query_transfers 查流转单（收发货）
// ============================================

/** mono transfer.status 数值 → 中文（InventoryTransferEntity dict：0-流转中/1-已完成/2-暂存中/3-已撤销） */
const TRANSFER_STATUS_LABELS: Record<number, string> = {
  0: '在途',
  1: '已完成',
  2: '暂存中',
  3: '已撤销',
};

function queryTransfersTool(monoClient: StaffMonoClientService): AgentToolDef {
  return {
    name: 'query_transfers',
    label: '查流转单',
    platform: 'itemcode',
    description:
      '查询与您辖区/门店相关的流转单（发货、收货、在途）。数据范围由服务端按您的身份解析（来源或目标在您的范围内）。「最近的在途单」「今天有哪些待收货」「单号 XX 到哪了」都用这个。keyword 传流转单号片段。',
    inputSchema: z.object({
      keyword: z.string().max(32).optional().describe('流转单号关键字（模糊匹配），不需要时省略'),
    }),
    execute: async (args, ctx) => {
      const { keyword } = (args ?? {}) as { keyword?: string };
      const page = await monoClient.query(
        'transfers',
        requireStaffExtId(ctx),
        keyword ? { keyword } : { size: 10 },
      );
      return summarizeTransfers(page);
    },
  };
}

function summarizeTransfers(page: MonoQueryPage): Record<string, unknown> {
  type Row = {
    transferOrderNumber?: string;
    fromDealerName?: string;
    toDealerName?: string;
    status?: unknown;
    exceptionStatus?: unknown;
    transferStartTime?: string;
    brandName?: string;
  };
  const all = page.rows as Row[];
  const inFlight = all.filter((r) => toNum(r.status) === 0);
  const shown = all.slice(0, MODEL_ROW_LIMIT).map((r) => ({
    transferOrderNumber: r.transferOrderNumber,
    status: TRANSFER_STATUS_LABELS[toNum(r.status)] ?? String(r.status ?? '未知'),
    route: `${r.fromDealerName ?? '?'} → ${r.toDealerName ?? '?'}`,
    exception: toNum(r.exceptionStatus) === 1 ? '有异常待处理' : undefined,
    transferStartTime: r.transferStartTime,
    brandName: r.brandName,
  }));

  const cards: StaffCard[] = [
    {
      type: 'list',
      title: inFlight.length > 0 ? `最近流转单（在途 ${inFlight.length} 单）` : '最近流转单',
      rows: all
        .slice(0, 6)
        .map((r) => [
          `${r.transferOrderNumber ?? '无单号'}`,
          `${TRANSFER_STATUS_LABELS[toNum(r.status)] ?? '未知'} · ${r.fromDealerName ?? '?'} → ${r.toDealerName ?? '?'}`,
        ]),
    },
  ];

  const head =
    page.total === 0
      ? '范围内没有找到流转单。'
      : `范围内共 ${page.total} 张流转单，最近 ${shown.length} 张，其中在途 ${inFlight.length} 张。`;

  return {
    summary: head,
    total: page.total,
    page: page.page,
    rows: shown,
    cards,
  };
}

/** 出参字符保险丝：rows 超限时压缩（壳层把 cards 下发前端，模型只见 summary+rows） */
export function clampToolResult(result: Record<string, unknown>): Record<string, unknown> {
  const serialized = JSON.stringify(result);
  if (serialized.length <= RESULT_CHAR_LIMIT) {
    return result;
  }
  const rows = Array.isArray(result.rows) ? result.rows.slice(0, 3) : [];
  return {
    ...result,
    rows,
    summary: `${String(result.summary ?? '')}（结果过长已截断，请缩小问题范围）`,
  };
}

/** 卡片契约自检（壳层下发 attachments 前过滤不合契约的卡，防脏数据到前端） */
export function safeCards(cards: unknown): StaffCard[] {
  if (!Array.isArray(cards)) return [];
  return cards
    .map((c) => StaffCardSchema.safeParse(c))
    .filter((r) => r.success)
    .map((r) => r.data);
}
