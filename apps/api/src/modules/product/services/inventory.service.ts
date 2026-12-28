import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT,
  INVENTORY_LOW_STOCK_THRESHOLD_KEY,
  type InventoryAdjustInput,
  type InventoryListItem,
  type InventoryListInput,
  type InventoryListResponse,
  type InventoryLogItem,
  type InventoryLogsInput,
  type InventoryLogsResponse,
  type InventorySettings,
  type InventoryStockState,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { BusinessException, ErrorCodes } from '../../../core/exceptions';

/** 库存状态（排除筛选用的 ALL） */
type ConcreteStockState = Exclude<InventoryStockState, 'ALL'>;

/** 人工调整类流水类型（列表「最近调整」取这两类） */
const MANUAL_ADJUST_TYPES = ['ADJUST_SET', 'ADJUST_DELTA'];

/** 乐观锁重试上限（SET / DELTA 共用：条件更新未命中视为并发修改，重读重试） */
const ADJUST_MAX_RETRIES = 3;

const OPERATOR_SELECT = { firstName: true, lastName: true, username: true } as const;

type OperatorLike = {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
} | null;

/** 操作人展示名：优先「名 + 姓」，无姓名回退用户名 */
function operatorDisplayName(operator?: OperatorLike): string | null {
  if (!operator) return null;
  const full = `${operator.firstName ?? ''} ${operator.lastName ?? ''}`.trim();
  return full || operator.username || null;
}

const PRODUCT_SELECT = {
  id: true,
  name: true,
  slug: true,
  coverImage: true,
  categoryId: true,
  category: true,
  status: true,
  stock: true,
  lowStockThreshold: true,
  updatedAt: true,
  categoryRef: { select: { name: true } },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

/** 列表排序权重：售罄 → 低库存 → 正常 → 不限（越紧急越靠前） */
const STOCK_STATE_RANK: Record<ConcreteStockState, number> = {
  OUT: 0,
  LOW: 1,
  NORMAL: 2,
  UNLIMITED: 3,
};

/**
 * 库存管理服务（W1）：
 * - list：库存总览（四态判定 + 汇总 + 筛选 + 分页 + 最近人工调整）
 * - adjust：事务内乐观 CAS 调整库存并写流水（SET 盘点绝对值 / DELTA 出入库增减）
 * - logs：库存流水分页查询
 * - getSettings / updateSettings：全局低库存阈值（SystemSetting INVENTORY_LOW_STOCK_THRESHOLD）
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  /** 全局低库存阈值：SystemSetting INVENTORY_LOW_STOCK_THRESHOLD → 非法/缺失回退默认 5 */
  getGlobalThreshold(): number {
    const raw = this.settings?.get?.(INVENTORY_LOW_STOCK_THRESHOLD_KEY);
    if (raw === undefined || raw === null || raw === '') {
      return INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT;
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT;
    }
    return parsed;
  }

  private resolveThreshold(
    productLowThreshold: number | null | undefined,
    globalThreshold: number,
  ) {
    if (
      typeof productLowThreshold === 'number' &&
      Number.isInteger(productLowThreshold) &&
      productLowThreshold >= 0
    ) {
      return productLowThreshold;
    }
    return globalThreshold;
  }

  private computeStockState(
    stock: number | null,
    threshold: number,
  ): {
    stockState: ConcreteStockState;
    isLow: boolean;
  } {
    if (stock === null) return { stockState: 'UNLIMITED', isLow: false };
    if (stock === 0) return { stockState: 'OUT', isLow: false };
    if (stock <= threshold) return { stockState: 'LOW', isLow: true };
    return { stockState: 'NORMAL', isLow: false };
  }

  private toInventoryRow(row: ProductRow, globalThreshold: number): InventoryListItem {
    const effectiveThreshold = this.resolveThreshold(row.lowStockThreshold, globalThreshold);
    const { stockState, isLow } = this.computeStockState(row.stock, effectiveThreshold);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      coverImage: row.coverImage,
      categoryId: row.categoryId,
      categoryName: row.categoryRef?.name ?? row.category ?? null,
      status: row.status,
      stock: row.stock,
      lowStockThreshold: row.lowStockThreshold,
      effectiveThreshold,
      isLow,
      stockState,
      updatedAt: row.updatedAt,
      lastAdjustment: null,
    };
  }

  /**
   * 库存总览列表。
   * 口径：
   *   - `summary` 为**全量未软删商品**口径（不受 keyword/categoryId/stockState/status 筛选影响）；
   *   - `total` 与 `list` 为**筛选后**口径；
   *   - 阈值优先级：商品级 lowStockThreshold → 全局设置 → 默认 5；
   *   - 排序：售罄 → 低库存 → 正常 → 不限（同组库存升序、null 最后），再按 updatedAt desc。
   * 商品量级为品牌商城百级，直接在内存做状态判定与筛选，避免为「商品级阈值 vs 全局阈值」拼复杂 SQL。
   */
  async list(input: InventoryListInput = {}): Promise<InventoryListResponse> {
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? 20, 100);
    const globalThreshold = this.getGlobalThreshold();

    const rows = await this.prisma.product.findMany({
      where: { deletedAt: null },
      select: PRODUCT_SELECT,
    });

    const all = rows.map((row) => this.toInventoryRow(row, globalThreshold));

    const summary = {
      totalProducts: all.length,
      outCount: all.filter((r) => r.stockState === 'OUT').length,
      lowCount: all.filter((r) => r.stockState === 'LOW').length,
      unlimitedCount: all.filter((r) => r.stockState === 'UNLIMITED').length,
    };

    const keyword = input.keyword?.trim().toLowerCase();
    let filtered = all;
    if (keyword) {
      filtered = filtered.filter(
        (r) =>
          r.name.toLowerCase().includes(keyword) ||
          (r.categoryName ?? '').toLowerCase().includes(keyword),
      );
    }
    if (input.categoryId) {
      filtered = filtered.filter((r) => r.categoryId === input.categoryId);
    }
    if (input.status) {
      filtered = filtered.filter((r) => r.status === input.status);
    }
    if (input.stockState && input.stockState !== 'ALL') {
      filtered = filtered.filter((r) => r.stockState === input.stockState);
    }

    filtered.sort((a, b) => {
      const rankDiff = STOCK_STATE_RANK[a.stockState] - STOCK_STATE_RANK[b.stockState];
      if (rankDiff !== 0) return rankDiff;
      const aStock = a.stock ?? Number.POSITIVE_INFINITY;
      const bStock = b.stock ?? Number.POSITIVE_INFINITY;
      if (aStock !== bStock) return aStock - bStock;
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });

    const total = filtered.length;
    const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

    // 当前页「最近一条人工调整」
    const pageIds = pageRows.map((r) => r.id);
    if (pageIds.length > 0) {
      const logs = await this.prisma.productStockLog.findMany({
        where: { productId: { in: pageIds }, type: { in: MANUAL_ADJUST_TYPES as any } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          productId: true,
          createdAt: true,
          operator: { select: OPERATOR_SELECT },
        },
      });
      const latest = new Map<string, { createdAt: Date; operatorName: string | null }>();
      for (const log of logs) {
        if (!latest.has(log.productId)) {
          latest.set(log.productId, {
            createdAt: log.createdAt,
            operatorName: operatorDisplayName(log.operator),
          });
        }
      }
      for (const row of pageRows) {
        row.lastAdjustment = latest.get(row.id) ?? null;
      }
    }

    return {
      list: pageRows,
      total,
      page,
      pageSize,
      summary,
    };
  }

  /** 库存调整（独立事务入口；商品编辑复用 adjustInTx 与其它字段更新同事务） */
  async adjust(input: InventoryAdjustInput, operatorId?: string | null) {
    return this.prisma.$transaction((tx) => this.adjustInTx(tx, input, operatorId));
  }

  /**
   * 事务内库存调整（调用方负责提供事务客户端）：
   * - SET：盘点设置绝对值，quantity 必须为 ≥ 0 整数；
   *   乐观 CAS `where { id, stock: before }` 更新，未命中（并发改动）重读重试 ≤3 次。
   * - DELTA：出入库增减，quantity 必须为非 0 整数；
   *   当前 stock 为 null（不限）拒绝；after = before + quantity < 0 拒绝；
   *   条件更新 `where { id, stock: before }` + `increment: quantity`，CAS 未命中重读重试 ≤3 次。
   * - 流水 delta = after - before；before 为 null（仅 SET 可能出现）时 delta 取 after（即本次设置的库存量）。
   */
  async adjustInTx(
    tx: Prisma.TransactionClient,
    input: InventoryAdjustInput,
    operatorId?: string | null,
  ) {
    const reason = input.reason?.trim();
    if (!reason) {
      throw new BusinessException({
        message: '调整原因不能为空',
        errorCode: ErrorCodes.INVENTORY_REASON_REQUIRED,
      });
    }
    const quantity = input.quantity;
    if (!Number.isInteger(quantity)) {
      throw new BusinessException({
        message: '数量必须为整数',
        errorCode: ErrorCodes.INVENTORY_INVALID_QUANTITY,
      });
    }
    if (input.mode === 'SET' && quantity < 0) {
      throw new BusinessException({
        message: '盘点库存不能为负数',
        errorCode: ErrorCodes.INVENTORY_INVALID_QUANTITY,
      });
    }
    if (input.mode === 'DELTA' && quantity === 0) {
      throw new BusinessException({
        message: '出入库数量不能为 0',
        errorCode: ErrorCodes.INVENTORY_INVALID_QUANTITY,
      });
    }

    const type = input.mode === 'SET' ? 'ADJUST_SET' : 'ADJUST_DELTA';

    for (let attempt = 0; attempt < ADJUST_MAX_RETRIES; attempt++) {
      const product = await tx.product.findUnique({
        where: { id: input.productId },
        select: { id: true, stock: true, deletedAt: true },
      });
      if (!product || product.deletedAt) {
        throw new BusinessException({
          message: `商品不存在或已删除：${input.productId}`,
          errorCode: ErrorCodes.INVENTORY_PRODUCT_NOT_FOUND,
          statusCode: 404,
        });
      }

      const before = product.stock;
      if (input.mode === 'DELTA') {
        if (before === null) {
          throw new BusinessException({
            message: '未设置库存的商品请先用盘点设置',
            errorCode: ErrorCodes.INVENTORY_STOCK_UNLIMITED,
          });
        }
        if (before + quantity < 0) {
          throw new BusinessException({
            message: '库存不足，调整后不能为负数',
            errorCode: ErrorCodes.INVENTORY_INSUFFICIENT_STOCK,
          });
        }
      }

      const after = input.mode === 'SET' ? quantity : (before as number) + quantity;
      const stockCondition = before === null ? { stock: null } : { stock: before };

      const hit = await tx.product.updateMany({
        where: { id: input.productId, deletedAt: null, ...stockCondition },
        data: {
          stock: input.mode === 'SET' ? after : { increment: quantity },
          ...(operatorId ? { updatedById: operatorId } : {}),
        },
      });
      if (hit.count === 0) continue;

      const delta = before === null ? after : after - before;
      const log = await tx.productStockLog.create({
        data: {
          productId: input.productId,
          type,
          delta,
          beforeStock: before,
          afterStock: after,
          reason,
          note: input.note?.trim() || null,
          operatorId: operatorId ?? null,
        },
      });
      return {
        productId: input.productId,
        beforeStock: before,
        afterStock: after,
        stock: after,
        log,
      };
    }

    throw new BusinessException({
      message: '库存已被其他操作修改，请重试',
      errorCode: ErrorCodes.INVENTORY_CONFLICT,
      statusCode: 409,
    });
  }

  /** 库存流水（按 createdAt desc, id desc 分页） */
  async logs(input: InventoryLogsInput = {}): Promise<InventoryLogsResponse> {
    const page = input.page ?? 1;
    const pageSize = Math.min(input.pageSize ?? 20, 100);

    const where: Prisma.ProductStockLogWhereInput = {};
    if (input.productId) where.productId = input.productId;
    if (input.type) where.type = input.type;
    if (input.from || input.to) {
      const createdAt: { gte?: Date; lte?: Date } = {};
      if (input.from) {
        const from = new Date(input.from);
        if (!Number.isNaN(from.getTime())) createdAt.gte = from;
      }
      if (input.to) {
        const to = new Date(input.to);
        if (!Number.isNaN(to.getTime())) createdAt.lte = to;
      }
      if (createdAt.gte || createdAt.lte) where.createdAt = createdAt;
    }

    const [rows, total] = await Promise.all([
      this.prisma.productStockLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          product: { select: { name: true } },
          operator: { select: OPERATOR_SELECT },
        },
      }),
      this.prisma.productStockLog.count({ where }),
    ]);

    const list: InventoryLogItem[] = rows.map((row: any) => ({
      id: row.id,
      productId: row.productId,
      productName: row.product?.name ?? null,
      type: row.type,
      delta: row.delta,
      beforeStock: row.beforeStock,
      afterStock: row.afterStock,
      orderId: row.orderId ?? null,
      orderNo: row.orderNo ?? null,
      reason: row.reason ?? null,
      note: row.note ?? null,
      operatorId: row.operatorId ?? null,
      operatorName: operatorDisplayName(row.operator),
      createdAt: row.createdAt,
    }));

    return { list, total, page, pageSize };
  }

  /** 读取全局低库存阈值设置 */
  getSettings(): InventorySettings {
    return { lowStockThreshold: this.getGlobalThreshold() };
  }

  /** 写入全局低库存阈值设置（正整数校验；写入走 SettingsService 缓存刷新） */
  async updateSettings(input: InventorySettings): Promise<InventorySettings> {
    const threshold = input?.lowStockThreshold;
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new BusinessException({
        message: '低库存预警阈值必须为正整数',
        errorCode: ErrorCodes.INVENTORY_INVALID_SETTING,
      });
    }
    if (!this.settings?.setMany) {
      throw new BusinessException({
        message: '配置服务不可用，无法更新库存设置',
        errorCode: ErrorCodes.INVENTORY_INVALID_SETTING,
        statusCode: 500,
      });
    }
    await this.settings.setMany('inventory', {
      [INVENTORY_LOW_STOCK_THRESHOLD_KEY]: String(threshold),
    });
    return { lowStockThreshold: threshold };
  }
}
