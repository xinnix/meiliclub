import { describe, expect, it, vi } from 'vitest';
import { buildStaffMonoTools, clampToolResult, safeCards } from './staff-mono.tools';
import type { MonoQueryPage } from '../services/staff-mono-client.service';

/**
 * 员工工具行为测试（不发真实 HTTP，mono 客户端 mock）。
 * 重点钉三条底线：staffUserId 只从 ctx 注入（模型传参被丢弃）、范围外错误可读、无手机号泄漏。
 */
function inventoryPage(n: number, low = 0): MonoQueryPage {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    productId: 500 + i,
    productName: `产品${i + 1}`,
    productNo: `LLF-${String(i + 1).padStart(4, '0')}`,
    dealerId: 88,
    dealerName: '罗丽芬滨江银泰店',
    currentStockQuantity: i < low ? 3 : 50,
    minimumStockWarningValue: 10,
    brandId: 1,
    brandName: '罗丽芬',
  }));
  return { page: 1, size: 20, total: n, rows };
}

function transfersPage(n: number, inFlight = 0): MonoQueryPage {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    transferOrderNumber: `TR2026120${i}0001`,
    fromDealerId: 1,
    fromDealerName: '罗丽芬总部',
    toDealerId: 88,
    toDealerName: '罗丽芬滨江银泰店',
    status: i < inFlight ? 0 : 1,
    type: 0,
    transferStartTime: '2026-12-03 09:00:00',
    exceptionStatus: 0,
  }));
  return { page: 1, size: 10, total: n, rows };
}

const STAFF_CTX = { adminId: 'acct_1', staffExtId: 12 };

describe('staff-mono.tools', () => {
  it('两工具注册且 inputSchema 不含范围参数（模型不可传 staffUserId/dealerId）', () => {
    const tools = buildStaffMonoTools({ query: vi.fn() } as any);
    expect(tools.map((t) => t.name)).toEqual(['query_inventory', 'query_transfers']);
    for (const t of tools) {
      const json = JSON.stringify((t.inputSchema as any)._def);
      expect(json).not.toContain('staffUserId');
      expect(json).not.toContain('dealerId');
    }
  });

  it('staffUserId 只从 ctx 注入；模型传 staffUserId 会被 zod 剥掉', async () => {
    const query = vi.fn().mockResolvedValue(inventoryPage(2));
    const [inv] = buildStaffMonoTools({ query } as any);
    await inv.execute({ staffUserId: 999, keyword: '精华' }, STAFF_CTX);
    expect(query).toHaveBeenCalledWith('inventory', 12, { keyword: '精华' });
  });

  it('ctx 缺 staffExtId → 工具直接抛（编程错误不静默）', async () => {
    const query = vi.fn();
    const [inv] = buildStaffMonoTools({ query } as any);
    await expect(inv.execute({}, { adminId: 'acct_1' })).rejects.toThrow('员工会话上下文缺失');
  });

  it('query_inventory lowOnly=true：只回低库存行 + list 卡', async () => {
    const query = vi.fn().mockResolvedValue(inventoryPage(5, 2));
    const [inv] = buildStaffMonoTools({ query } as any);
    const result = (await inv.execute({ lowOnly: true }, STAFF_CTX)) as any;
    expect(result.rows).toHaveLength(2);
    expect(result.summary).toContain('低于安全库存 2 条');
    expect(result.cards[0].type).toBe('list');
    expect(result.cards[0].rows[0][1]).toContain('安全线');
  });

  it('rows > 10：模型侧只见 10 行', async () => {
    const query = vi.fn().mockResolvedValue(inventoryPage(30));
    const [inv] = buildStaffMonoTools({ query } as any);
    const result = (await inv.execute({}, STAFF_CTX)) as any;
    expect(result.rows).toHaveLength(10);
    expect(result.total).toBe(30);
  });

  it('query_transfers：在途计数与路由文案、默认 size=10', async () => {
    const query = vi.fn().mockResolvedValue(transfersPage(6, 2));
    const [_, tr] = buildStaffMonoTools({ query } as any);
    const result = (await tr.execute({}, STAFF_CTX)) as any;
    expect(query).toHaveBeenCalledWith('transfers', 12, { size: 10 });
    expect(result.summary).toContain('在途 2 张');
    expect(result.rows[0].status).toBe('在途');
    expect(result.cards[0].rows[0][0]).toMatch(/^TR2026/);
  });

  it('出参无手机号等敏感字段（mono 行本无手机号列，压缩行再断言一次）', async () => {
    const query = vi.fn().mockResolvedValue(transfersPage(3, 1));
    const [_, tr] = buildStaffMonoTools({ query } as any);
    const result = (await tr.execute({}, STAFF_CTX)) as any;
    expect(JSON.stringify(result)).not.toMatch(/1[3-9]\d{9}/);
  });

  it('clampToolResult：超长结果截断 rows 并在 summary 标注', () => {
    const big = {
      summary: '概览',
      rows: Array.from({ length: 200 }, (_, i) => ({ a: 'x'.repeat(50), i })),
    };
    const clamped = clampToolResult(big) as any;
    expect(clamped.rows.length).toBeLessThan(10);
    expect(clamped.summary).toContain('已截断');
    expect(JSON.stringify(clamped).length).toBeLessThan(JSON.stringify(big).length);
  });

  it('safeCards：不合契约的卡被过滤（脏数据不出 API 边界）', () => {
    const ok = { type: 'list', title: 't', rows: [['a', 'b']] };
    expect(safeCards([ok, { type: 'metrics' }, null])).toHaveLength(1);
    expect(safeCards('nope')).toHaveLength(0);
  });
});
