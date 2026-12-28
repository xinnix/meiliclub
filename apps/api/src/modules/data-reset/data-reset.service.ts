import { Injectable, Logger } from '@nestjs/common';
import { TRPCError } from '@trpc/server';
import {
  DATA_RESET_CONFIRM_TEXT,
  DATA_RESET_GROUPS,
  DATA_RESET_PRESET_TEST_TABLES,
  DATA_RESET_TABLE_COMMENTS,
  computeDataResetClosure,
  isDataResetEnabled,
  isHardProtectedTable,
  isResettableTable,
  isSuperAdminUser,
  type DataResetForeignKeyEdge,
  type DataResetGroupStatus,
  type DataResetResult,
  type DataResetStatusResult,
} from '@meiliclub/shared';

/** 执行 raw SQL 所需的最小客户端（PrismaService 与交互式事务 tx 均满足） */
export interface DataResetSqlClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export interface DataResetPrisma extends DataResetSqlClient {
  $transaction<T>(
    fn: (tx: DataResetSqlClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
}

/** 当前操作人（与 JWT 校验后的 ctx.user 形状一致） */
export interface DataResetActor {
  id?: string;
  username?: string;
  email?: string;
  roles?: Array<{ slug?: string } | null> | null;
  permissions?: string[];
}

export interface DataResetInput {
  tables: string[];
  confirmText: string;
}

/** PostgreSQL 表名白名单校验 + 双引号转义（表名必须来自目录白名单） */
export function quotePgIdentifier(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name) || !isResettableTable(name)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `非法表名：${name}` });
  }
  return `"${name.replace(/"/g, '""')}"`;
}

/** 查询当前 schema 下全部外键约束（child 引用 parent） */
const FOREIGN_KEY_EDGES_SQL = `
  SELECT child.relname AS child, parent.relname AS parent
  FROM pg_constraint con
  JOIN pg_class child ON child.oid = con.conrelid
  JOIN pg_class parent ON parent.oid = con.confrelid
  JOIN pg_namespace ns ON ns.oid = child.relnamespace
  WHERE con.contype = 'f'
    AND ns.nspname = current_schema()
`;

/**
 * 数据重置服务（管理端「系统设置 → 数据重置」）。
 *
 * 安全边界：
 * - 仅 super_admin 角色可调用（即使被授予 system:reset 权限的非超管也拒绝）；
 * - 必须服务端环境变量 DATA_RESET_ENABLED=true，默认关闭；
 * - 必须先输入确认词「重置」；
 * - 表名必须来自 shared 目录白名单（可重置分组），硬保护表永不参与；
 * - 按数据库真实外键计算引用闭包：触及硬保护表或未勾选普通表均拒绝；
 * - 闭包全部表在单个事务内执行多表 TRUNCATE ... RESTART IDENTITY，失败整批回滚。
 */
@Injectable()
export class DataResetService {
  private readonly logger = new Logger(DataResetService.name);

  constructor(private readonly prisma: DataResetPrisma) {}

  private isEnabled(): boolean {
    return isDataResetEnabled(process.env.DATA_RESET_ENABLED);
  }

  private assertSuperAdmin(actor: DataResetActor | null | undefined): void {
    if (!isSuperAdminUser(actor ?? null)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: '仅超级管理员（super_admin）可使用数据重置功能',
      });
    }
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          '数据重置功能未开启：请在服务端环境变量设置 DATA_RESET_ENABLED=true 并重启 API 后使用',
      });
    }
  }

  private async countRows(
    table: string,
    client: DataResetSqlClient = this.prisma,
  ): Promise<number> {
    const rows = await client.$queryRawUnsafe<Array<{ c: bigint | number | string }>>(
      `SELECT COUNT(*)::bigint AS c FROM ${quotePgIdentifier(table)}`,
    );
    return Number(rows?.[0]?.c ?? 0);
  }

  private async loadForeignKeyEdges(): Promise<DataResetForeignKeyEdge[]> {
    const rows =
      await this.prisma.$queryRawUnsafe<Array<{ child: string; parent: string }>>(
        FOREIGN_KEY_EDGES_SQL,
      );
    return (rows ?? []).map((r) => ({ child: String(r.child), parent: String(r.parent) }));
  }

  /**
   * 表清单（按分组 + 实时 COUNT(*) 行数）。
   * 未开启开关时返回 enabled=false 与空清单，前端展示开启提示而非可操作清单。
   */
  async list(actor: DataResetActor | null | undefined): Promise<DataResetStatusResult> {
    this.assertSuperAdmin(actor);
    if (!this.isEnabled()) {
      return {
        enabled: false,
        groups: [],
        presetTestTables: [],
        confirmText: DATA_RESET_CONFIRM_TEXT,
      };
    }

    const groups: DataResetGroupStatus[] = [];
    for (const group of DATA_RESET_GROUPS) {
      const tables = [];
      for (const table of group.tables) {
        let rows = 0;
        try {
          rows = await this.countRows(table.name);
        } catch (e) {
          this.logger.warn(
            `[数据重置] 统计 ${table.name} 行数失败，按 0 展示：${e instanceof Error ? e.message : e}`,
          );
        }
        tables.push({ name: table.name, comment: table.comment, rows });
      }
      groups.push({ key: group.key, name: group.name, desc: group.desc, tables });
    }

    return {
      enabled: true,
      groups,
      presetTestTables: [...DATA_RESET_PRESET_TEST_TABLES],
      confirmText: DATA_RESET_CONFIRM_TEXT,
    };
  }

  /**
   * 执行重置：校验 → 外键闭包 → 单事务 TRUNCATE（失败整批回滚）。
   */
  async reset(
    actor: DataResetActor | null | undefined,
    input: DataResetInput,
  ): Promise<DataResetResult> {
    this.assertSuperAdmin(actor);
    this.assertEnabled();

    const selected = Array.from(new Set((input.tables ?? []).map((t) => String(t).trim()))).filter(
      Boolean,
    );
    if (selected.length === 0) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: '请至少选择一张表' });
    }
    if (input.confirmText !== DATA_RESET_CONFIRM_TEXT) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `确认词不匹配：请输入「${DATA_RESET_CONFIRM_TEXT}」以确认执行`,
      });
    }

    const hardSelected = selected.filter(isHardProtectedTable);
    if (hardSelected.length > 0) {
      const detail = hardSelected
        .map((name) => `${name}（${DATA_RESET_TABLE_COMMENTS[name] ?? '硬保护表'}）`)
        .join('、');
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `以下表受硬保护，永不参与重置：${detail}`,
      });
    }

    const unknownSelected = selected.filter((name) => !isResettableTable(name));
    if (unknownSelected.length > 0) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `以下表不在可重置白名单内：${unknownSelected.join('、')}`,
      });
    }

    const edges = await this.loadForeignKeyEdges();
    const closure = computeDataResetClosure(selected, edges);

    if (closure.unknownTables.length > 0) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          `外键闭包包含未登记的数据库表：${closure.unknownTables.join('、')}，` +
          '无法安全判断重置范围，请联系开发在数据重置目录中补充分类后重试',
      });
    }

    if (closure.hardProtectedTables.length > 0) {
      const detail = closure.hardProtectedTables
        .map((name) => `${name}（${DATA_RESET_TABLE_COMMENTS[name] ?? '硬保护表'}）`)
        .join('、');
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          `无法重置：外键闭包触及硬保护表 ${detail}。` +
          '这些表引用或依赖所选表而受硬保护（权限/凭据/支付商户身份），不能一并清空，请取消勾选相关表',
      });
    }

    if (closure.missingTables.length > 0) {
      const detail = closure.missingTables
        .map((name) => `${name}（${DATA_RESET_TABLE_COMMENTS[name] ?? '未知表'}）`)
        .join('、');
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `以下表通过外键引用了已选表，必须一并勾选后才能清空：${detail}`,
      });
    }

    const tables = closure.requiredTables;
    const operator = `${actor?.id ?? '-'}(${actor?.username ?? actor?.email ?? '-'})`;

    try {
      const counts = await this.prisma.$transaction(
        async (tx) => {
          const result: Array<{ name: string; comment: string; rows: number }> = [];
          for (const name of tables) {
            result.push({
              name,
              comment: DATA_RESET_TABLE_COMMENTS[name] ?? name,
              rows: await this.countRows(name, tx),
            });
          }
          const sql = `TRUNCATE TABLE ${tables.map(quotePgIdentifier).join(', ')} RESTART IDENTITY`;
          await tx.$executeRawUnsafe(sql);
          return result;
        },
        { timeout: 60_000 },
      );

      this.logger.log(
        `[数据重置] 操作人=${operator} 成功清空 ${counts.length} 张表 明细=` +
          counts.map((t) => `${t.name}:${t.rows}`).join(', '),
      );

      return {
        ok: true,
        rolledBack: false,
        tables: counts.map((t) => ({
          name: t.name,
          comment: t.comment,
          rows: t.rows,
          status: 'cleared' as const,
        })),
      };
    } catch (e) {
      const rawMessage = e instanceof Error ? e.message : String(e);
      const friendly =
        `重置执行失败，整批事务已回滚、未清空任何数据：${rawMessage}。` +
        '请确认数据库连接正常、没有其他会话长时间锁定所选表后重试';
      this.logger.error(
        `[数据重置] 操作人=${operator} 失败并回滚 表=${tables.join(',')} 原因=${rawMessage}`,
      );
      return {
        ok: false,
        rolledBack: true,
        tables: tables.map((name) => ({
          name,
          comment: DATA_RESET_TABLE_COMMENTS[name] ?? name,
          rows: 0,
          status: 'failed' as const,
          message: friendly,
        })),
      };
    }
  }
}
