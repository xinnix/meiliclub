import { describe, expect, it, vi } from 'vitest';
import { buildStaffPerformanceTools } from './staff-performance.tools';
import type { StaffPerformanceDraftService } from '../services/staff-performance-draft.service';

/**
 * draft_performance 工具（M4-C L2 草稿）钉三条底线：
 * - inputSchema 绝不含范围参数（staffExtId/scope/dealerId/staffUserId）；
 * - 只出草稿不落库（execute 只委托 StaffPerformanceDraftService）；
 * - ctx 缺会话身份直接抛（编程错误），不静默兜底。
 */

const STORE_CTX = {
  adminId: 'acct_1',
  staffExtId: 12,
  staffScope: 'SELF' as const,
  staffDealerId: 88,
  staffName: '美导小美',
  staffIdentities: ['guide' as const],
};

const DRAFT_RESPONSE = {
  draft: {
    codeValue: '8863081512345678',
    productName: '罗丽芬焕颜精华液 30ml',
    quantity: 1,
    customerName: '王女士',
    note: null,
  },
  missing: [],
  issues: [],
  degraded: false,
};

function buildTools(overrides: Record<string, unknown> = {}) {
  const raw = {
    draft: vi.fn(async (..._args: unknown[]) => DRAFT_RESPONSE),
  };
  Object.assign(raw, overrides);
  const drafts = raw as unknown as StaffPerformanceDraftService;
  return { tools: buildStaffPerformanceTools(drafts), drafts, raw };
}

describe('staff-performance.tools', () => {
  it('注册 draft_performance；inputSchema 无范围参数', () => {
    const { tools } = buildTools();
    expect(tools.map((t) => t.name)).toEqual(['draft_performance']);
    const json = JSON.stringify(tools[0].inputSchema._def);
    for (const banned of ['staffExtId', 'staffScope', 'dealerId', 'staffUserId', 'storeId']) {
      expect(json).not.toContain(banned);
    }
  });

  it('execute 委托 service（文本+页面线索透传），出参带 summary 与草稿', async () => {
    const { tools, raw } = buildTools();
    const result = await tools[0].execute(
      { text: '给王女士做了焕颜精华，码8863081512345678', code: '8863081512345678' },
      STORE_CTX,
    );
    expect(raw.draft).toHaveBeenCalledTimes(1);
    expect((raw.draft.mock.calls[0] as unknown[])[1]).toEqual({
      text: '给王女士做了焕颜精华，码8863081512345678',
      code: '8863081512345678',
    });
    expect(result.summary).toContain('草稿已出');
    expect(result.degraded).toBe(false);
  });

  it('缺码草稿 → summary 引导补码；降级 → summary 引导手动填写', async () => {
    const { tools } = buildTools();
    const noCode = buildTools({
      draft: vi.fn(async () => ({
        draft: {
          codeValue: null,
          productName: null,
          quantity: null,
          customerName: null,
          note: null,
        },
        missing: ['产品码：请扫码或手动输入'],
        issues: [],
        degraded: false,
      })),
    });
    expect((await noCode.tools[0].execute({ text: '做了精华' }, STORE_CTX)).summary).toContain(
      '缺产品码',
    );
    const degraded = buildTools({
      draft: vi.fn(async () => ({
        draft: {
          codeValue: null,
          productName: null,
          quantity: null,
          customerName: null,
          note: null,
        },
        missing: [],
        issues: ['AI 未启用，请手动填写'],
        degraded: true,
      })),
    });
    expect((await degraded.tools[0].execute({ text: '做了精华' }, STORE_CTX)).summary).toContain(
      '手动填写',
    );
  });

  it('口述太短直接拒（不调 service）', async () => {
    const { tools, raw } = buildTools();
    await expect(tools[0].execute({ text: '啊' }, STORE_CTX)).rejects.toThrow('口述内容太短');
    await expect(tools[0].execute({}, STORE_CTX)).rejects.toThrow();
    expect(raw.draft).not.toHaveBeenCalled();
  });

  it('ctx 缺会话身份（admin 场景误挂）→ 抛编程错误', async () => {
    const { tools } = buildTools();
    await expect(
      tools[0].execute({ text: '给王女士做了精华' }, { adminId: 'acct_1' }),
    ).rejects.toThrow('员工会话上下文缺失');
  });
});
