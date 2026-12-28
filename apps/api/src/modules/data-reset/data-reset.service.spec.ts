import { Logger } from '@nestjs/common';
import { TRPCError } from '@trpc/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DATA_RESET_PRESET_TEST_TABLES,
  DATA_RESET_RESETTABLE_TABLES,
  type DataResetForeignKeyEdge,
} from '@meiliclub/shared';
import {
  DataResetService,
  quotePgIdentifier,
  type DataResetActor,
  type DataResetPrisma,
} from './data-reset.service';

const superAdmin: DataResetActor = {
  id: 'admin-1',
  username: 'superadmin',
  roles: [{ slug: 'super_admin' }],
  permissions: [],
};
const operatorWithResetPermission: DataResetActor = {
  id: 'admin-2',
  username: 'operator',
  roles: [{ slug: 'admin' }],
  permissions: ['system:reset'],
};

function makePrisma(options?: {
  edges?: DataResetForeignKeyEdge[];
  rows?: number;
  executeError?: Error;
}) {
  const edges = options?.edges ?? [];
  const rows = options?.rows ?? 7;
  const txQuery = vi.fn(async (_sql: string) => [{ c: BigInt(rows) }]);
  const txExecute = vi.fn(async (_sql: string) => {
    if (options?.executeError) throw options.executeError;
    return 0;
  });
  const rootQuery = vi.fn(async (sql: string) => {
    if (sql.includes('pg_constraint')) return edges;
    return [{ c: BigInt(rows) }];
  });
  const transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ $queryRawUnsafe: txQuery, $executeRawUnsafe: txExecute }),
  );
  const prisma = {
    $queryRawUnsafe: rootQuery,
    $executeRawUnsafe: vi.fn(async () => 0),
    $transaction: transaction,
  } as unknown as DataResetPrisma;
  return { prisma, rootQuery, transaction, txQuery, txExecute };
}

describe('DataResetService', () => {
  beforeEach(() => {
    process.env.DATA_RESET_ENABLED = 'true';
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    delete process.env.DATA_RESET_ENABLED;
    vi.restoreAllMocks();
  });

  describe('超管校验', () => {
    it('非超管即使持有 system:reset 权限也拒绝访问 list', async () => {
      const { prisma, rootQuery } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(service.list(operatorWithResetPermission)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(rootQuery).not.toHaveBeenCalled();
    });

    it('未登录/空操作人被拒绝', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(service.list(null)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('非超管拒绝 reset', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(
        service.reset(operatorWithResetPermission, {
          tables: ['orders'],
          confirmText: '重置',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });

  describe('开关 DATA_RESET_ENABLED', () => {
    it('未开启时 list 返回 enabled=false 与空清单，不查询数据库', async () => {
      delete process.env.DATA_RESET_ENABLED;
      const { prisma, rootQuery } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(service.list(superAdmin)).resolves.toEqual({
        enabled: false,
        groups: [],
        presetTestTables: [],
        confirmText: '重置',
      });
      expect(rootQuery).not.toHaveBeenCalled();
    });

    it('非 true 值（如 1 / TRUE）均视为关闭', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      process.env.DATA_RESET_ENABLED = '1';
      await expect(service.list(superAdmin)).resolves.toMatchObject({ enabled: false });
      process.env.DATA_RESET_ENABLED = 'TRUE';
      await expect(service.list(superAdmin)).resolves.toMatchObject({ enabled: false });
    });

    it('未开启时 reset 拒绝并提示需设置 DATA_RESET_ENABLED=true', async () => {
      delete process.env.DATA_RESET_ENABLED;
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['orders'], confirmText: '重置' }),
      ).rejects.toThrow(/DATA_RESET_ENABLED=true/);
    });

    it('开启时 list 返回分组、实时行数与预设测试表', async () => {
      const { prisma } = makePrisma({ rows: 5 });
      const service = new DataResetService(prisma);
      const result = await service.list(superAdmin);
      expect(result.enabled).toBe(true);
      expect(result.confirmText).toBe('重置');
      expect(result.presetTestTables).toEqual(DATA_RESET_PRESET_TEST_TABLES);
      expect(result.groups.map((g) => g.key)).toEqual(['test', 'basic']);
      const testGroup = result.groups[0];
      expect(testGroup.tables.length).toBe(DATA_RESET_PRESET_TEST_TABLES.length);
      expect(testGroup.tables[0]).toMatchObject({ rows: 5 });
      expect(testGroup.tables[0].comment).toBeTruthy();
      const totalTables = result.groups.reduce((sum, g) => sum + g.tables.length, 0);
      expect(totalTables).toBe(DATA_RESET_RESETTABLE_TABLES.length);
    });
  });

  describe('reset 参数校验', () => {
    it('确认词不匹配拒绝', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['orders'], confirmText: '确认重置' }),
      ).rejects.toThrow(/确认词不匹配/);
    });

    it('空表清单拒绝', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(service.reset(superAdmin, { tables: [], confirmText: '重置' })).rejects.toThrow(
        /至少选择一张表/,
      );
    });

    it('硬保护表直接拒绝（即使被强行提交）', async () => {
      const { prisma, rootQuery } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['admins'], confirmText: '重置' }),
      ).rejects.toThrow(/硬保护/);
      expect(rootQuery).not.toHaveBeenCalled();
    });

    it('白名单外的未知表拒绝', async () => {
      const { prisma } = makePrisma();
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['some_evil_table'], confirmText: '重置' }),
      ).rejects.toThrow(/不在可重置白名单/);
    });

    it('标识符转义拒绝非白名单/非法表名', () => {
      expect(quotePgIdentifier('orders')).toBe('"orders"');
      expect(() => quotePgIdentifier('orders; DROP TABLE admins')).toThrow(TRPCError);
      expect(() => quotePgIdentifier('admins')).toThrow(TRPCError);
    });
  });

  describe('外键闭包', () => {
    it('闭包含未勾选的普通表时拒绝并列出表名与中文说明', async () => {
      const { prisma } = makePrisma({
        edges: [{ child: 'order_items', parent: 'orders' }],
      });
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['orders'], confirmText: '重置' }),
      ).rejects.toThrow(/order_items（订单商品明细）/);
    });

    it('闭包触及硬保护表时拒绝并说明原因', async () => {
      const { prisma } = makePrisma({
        edges: [{ child: 'merchants', parent: 'stores' }],
      });
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['stores'], confirmText: '重置' }),
      ).rejects.toThrow(/硬保护表 merchants（支付商户（特约商户身份））/);
    });

    it('闭包含目录外未知表时拒绝', async () => {
      const { prisma } = makePrisma({
        edges: [
          { child: 'orders', parent: 'orders' },
          { child: 'mystery_table', parent: 'orders' },
        ],
      });
      const service = new DataResetService(prisma);
      await expect(
        service.reset(superAdmin, { tables: ['orders'], confirmText: '重置' }),
      ).rejects.toThrow(/mystery_table/);
    });

    it('已勾选完整闭包时执行并对闭包全部表 TRUNCATE', async () => {
      const edges: DataResetForeignKeyEdge[] = [
        { child: 'order_items', parent: 'orders' },
        { child: 'store_settlement_records', parent: 'order_items' },
      ];
      const { prisma, txExecute, txQuery } = makePrisma({ edges, rows: 4 });
      const service = new DataResetService(prisma);
      const result = await service.reset(superAdmin, {
        tables: ['orders', 'order_items', 'store_settlement_records'],
        confirmText: '重置',
      });
      expect(result.ok).toBe(true);
      expect(result.rolledBack).toBe(false);
      expect(result.tables).toHaveLength(3);
      expect(result.tables.every((t) => t.status === 'cleared' && t.rows === 4)).toBe(true);
      expect(txQuery).toHaveBeenCalledTimes(3);
      expect(txExecute).toHaveBeenCalledTimes(1);
      expect(txExecute.mock.calls[0][0]).toBe(
        'TRUNCATE TABLE "orders", "order_items", "store_settlement_records" RESTART IDENTITY',
      );
    });

    it('执行成功写操作日志（操作人、表、行数）', async () => {
      const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { prisma } = makePrisma({ rows: 2 });
      const service = new DataResetService(prisma);
      await service.reset(superAdmin, {
        tables: ['profit_sharing_batches', 'profit_sharing_batch_items'],
        confirmText: '重置',
      });
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('操作人=admin-1(superadmin)'));
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('profit_sharing_batches:2'));
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('profit_sharing_batch_items:2'));
    });

    it('执行失败时整批回滚并返回每张表的失败原因', async () => {
      const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { prisma } = makePrisma({
        executeError: new Error('canceling statement due to lock timeout'),
      });
      const service = new DataResetService(prisma);
      const result = await service.reset(superAdmin, {
        tables: ['orders', 'order_items'],
        confirmText: '重置',
      });
      expect(result.ok).toBe(false);
      expect(result.rolledBack).toBe(true);
      expect(result.tables).toHaveLength(2);
      for (const table of result.tables) {
        expect(table.status).toBe('failed');
        expect(table.rows).toBe(0);
        expect(table.message).toContain('整批事务已回滚');
        expect(table.message).toContain('lock timeout');
      }
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('操作人=admin-1(superadmin) 失败并回滚'),
      );
    });

    it('使用单个事务提交 TRUNCATE（timeout 60s）', async () => {
      const { prisma, transaction } = makePrisma();
      const service = new DataResetService(prisma);
      await service.reset(superAdmin, {
        tables: ['profit_sharing_batches', 'profit_sharing_batch_items'],
        confirmText: '重置',
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 60_000 });
    });
  });
});
