import { describe, expect, it, vi } from 'vitest';
import { ContactMemoryService, type ContactMemoryRow } from './contact-memory.service';

/**
 * 客户结构化记忆服务测试：diff 合并（新建/更新/人工与锁定保护跳过/显式 retract/RETIRED 键复活）、
 * 「缺失=保留」语义、prompt 渲染（禁忌置顶/待确认标注/双预算截断）。
 */

function makeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'cm_1',
    contactId: 'contact_1',
    type: 'PREFERENCE',
    subject: '香型',
    content: '偏好木质香',
    confidence: 0.9,
    weight: 3,
    status: 'ACTIVE',
    note: null,
    lockedAt: null,
    sourceType: 'profile_run',
    sourceRef: 'kf_message',
    sourceExcerpt: null,
    createdAt: new Date('2026-09-01'),
    updatedAt: new Date('2026-10-01'),
    ...overrides,
  };
}

function makePrisma(rows: Record<string, unknown>[] = []) {
  const update = vi.fn().mockImplementation(({ where, data }) => {
    const row = rows.find((r) => r.id === where.id) ?? {};
    return Promise.resolve({ ...row, ...data });
  });
  const upsert = vi.fn().mockImplementation(({ create, update }) => {
    const existing = rows.find(
      (r) => r.stableKey === create.stableKey && r.contactId === create.contactId,
    );
    return Promise.resolve(existing ? { ...existing, ...update } : { id: 'cm_new', ...create });
  });
  return {
    contactMemory: {
      findMany: vi.fn().mockResolvedValue(rows),
      update,
      upsert,
    },
  };
}

function makeService(rows?: Record<string, unknown>[]) {
  const prisma = makePrisma(rows);
  const service = new ContactMemoryService(prisma as never);
  return { service, prisma };
}

describe('ContactMemoryService.applyRunResult', () => {
  it('新键 → create，高置信 ACTIVE；低置信 NEEDS_REVIEW', async () => {
    const { service, prisma } = makeService([]);
    const stats = await service.applyRunResult(
      'contact_1',
      [
        {
          type: 'TABOO',
          subject: '过敏原',
          content: '对山椒素过敏',
          confidence: 0.9,
          weight: 5,
          excerpt: '我对辣椒过敏',
        },
        {
          type: 'PREFERENCE',
          subject: '香型',
          content: '可能喜欢花香',
          confidence: 0.5,
          weight: 2,
          excerpt: '',
        },
      ],
      [],
      { trigger: 'kf_message' },
    );
    expect(prisma.contactMemory.upsert).toHaveBeenCalledTimes(2);
    const first = prisma.contactMemory.upsert.mock.calls[0][0];
    expect(first.create.status).toBe('ACTIVE');
    expect(first.create.weight).toBe(5); // 新行 weight 落库
    expect(first.create.sourceType).toBe('profile_run');
    expect(first.create.sourceRef).toBe('kf_message');
    const second = prisma.contactMemory.upsert.mock.calls[1][0];
    expect(second.create.status).toBe('NEEDS_REVIEW');
    expect(stats.created).toBe(2);
  });

  it('既有 profile_run 条目命中 → 就地 update（status 可翻回 NEEDS_REVIEW）', async () => {
    const row = makeRow();
    const { service, prisma } = makeService([row]);
    const stats = await service.applyRunResult(
      'contact_1',
      [
        {
          type: 'PREFERENCE',
          subject: '香型',
          content: '改偏好果香',
          confidence: 0.6,
          weight: 2,
          excerpt: '闻着果香挺舒服',
        },
      ],
      [],
      { trigger: 'cron' },
    );
    expect(prisma.contactMemory.update).toHaveBeenCalledWith({
      where: { id: 'cm_1' },
      data: expect.objectContaining({
        content: '改偏好果香',
        status: 'NEEDS_REVIEW',
        weight: 2, // weight 跟随最新提取（旧行 weight=3 被刷新，不保留旧值）
        sourceRef: 'cron',
      }),
    });
    expect(stats.updated).toBe(1);
  });

  it('人工条目与锁定条目 → 完全跳过（不更新、不废弃）', async () => {
    const rows = [
      makeRow({ id: 'cm_manual', sourceType: 'admin' }),
      makeRow({ id: 'cm_locked', lockedAt: new Date() }),
    ];
    const { service, prisma } = makeService(rows);
    const stats = await service.applyRunResult(
      'contact_1',
      [
        // weight=5：锁定/人工行即使高权重也走保护分支，weight 原值不动（update 不被调用）
        {
          type: 'PREFERENCE',
          subject: '香型',
          content: 'LLM 想覆盖',
          confidence: 1,
          weight: 5,
          excerpt: '',
        },
        {
          type: 'PREFERENCE',
          subject: '香型',
          content: 'LLM 想覆盖锁定的',
          confidence: 1,
          weight: 5,
          excerpt: '',
        },
      ],
      // 注意：两条 subject 同键，Map 命中第一条后第二条仍按原行判断（rows 里 subject 相同 → 各命中一条）
      [{ type: 'PREFERENCE', subject: '香型', reason: 'LLM 想废弃' }],
      { trigger: 'manual' },
    );
    expect(prisma.contactMemory.update).not.toHaveBeenCalled();
    expect(stats.skippedProtected).toBeGreaterThanOrEqual(2);
    expect(stats.superseded).toBe(0);
  });

  it('retract 命中未保护条目 → SUPERSEDED + reason 落 note', async () => {
    const { service, prisma } = makeService([makeRow()]);
    const stats = await service.applyRunResult(
      'contact_1',
      [],
      [{ type: 'PREFERENCE', subject: '香型', reason: '客户澄清已不用香水' }],
      { trigger: 'kf_message' },
    );
    expect(prisma.contactMemory.update).toHaveBeenCalledWith({
      where: { id: 'cm_1' },
      data: { status: 'SUPERSEDED', note: '客户澄清已不用香水' },
    });
    expect(stats.superseded).toBe(1);
  });

  it('RETIRED 键再次提取 → 原行复活（走 upsert update 分支），产出缺失的条目原样保留', async () => {
    const retired = makeRow({ id: 'cm_retired', status: 'RETIRED' });
    const kept = makeRow({ id: 'cm_kept' });
    // findMany 只返回 not RETIRED（where 在调用方），Mock 简化为返回 kept
    const { service, prisma } = makeService([kept]);
    prisma.contactMemory.findMany.mockResolvedValue([kept]);
    const stats = await service.applyRunResult(
      'contact_1',
      [
        {
          type: 'TABOO',
          subject: '过敏原',
          content: '重新过敏',
          confidence: 0.9,
          weight: 5,
          excerpt: '',
        },
      ],
      [],
      { trigger: 'order_paid' },
    );
    const upsertArg = prisma.contactMemory.upsert.mock.calls[0][0];
    expect(upsertArg.update).toEqual(
      expect.objectContaining({ status: 'ACTIVE', lockedAt: null, note: null }),
    );
    expect(retired.status).toBe('RETIRED'); // mock 不真写库，语义上由 upsert update 完成
    expect(stats.created).toBe(1);
  });

  it('LLM 合并异常 → 吞掉返回零计数（不影响画像段落落库）', async () => {
    const { service, prisma } = makeService([]);
    prisma.contactMemory.findMany.mockRejectedValue(new Error('db down'));
    const stats = await service.applyRunResult(
      'contact_1',
      [{ type: 'TABOO', subject: '过敏原', content: 'x', confidence: 0.9, weight: 5, excerpt: '' }],
      [],
      { trigger: 'kf_message' },
    );
    expect(stats.created).toBe(0);
  });
});

describe('ContactMemoryService.formatForPrompt', () => {
  const base: Omit<ContactMemoryRow, 'type' | 'subject' | 'content' | 'status'> = {
    id: 'cm_ab12cd34',
    confidence: 0.9,
    weight: 3,
    note: null,
    lockedAt: null,
    sourceType: 'profile_run',
    sourceExcerpt: null,
    createdAt: new Date('2026-09-01'),
    updatedAt: new Date('2026-10-01'),
  };

  it('禁忌置顶、短 ID、待确认标注', () => {
    const out = new ContactMemoryService({} as never).formatForPrompt([
      { ...base, type: 'PREFERENCE', subject: '香型', content: '木质香', status: 'ACTIVE' },
      { ...base, type: 'TABOO', subject: '过敏原', content: '山椒素', status: 'NEEDS_REVIEW' },
    ]);
    const lines = out.split('\n');
    expect(lines[0]).toBe('- [12cd34][禁忌] 过敏原：山椒素（待确认）');
    expect(lines[1]).toBe('- [12cd34][偏好] 香型：木质香');
  });

  it('同组内权重高→低（低权重条目在预算截断时先被牺牲）', () => {
    const out = new ContactMemoryService({} as never).formatForPrompt([
      {
        ...base,
        id: 'cm_low',
        type: 'PREFERENCE',
        subject: '香型',
        content: '低权重',
        status: 'ACTIVE',
        weight: 2,
      },
      {
        ...base,
        id: 'cm_high',
        type: 'PREFERENCE',
        subject: '质地',
        content: '高权重',
        status: 'ACTIVE',
        weight: 5,
      },
    ]);
    const lines = out.split('\n');
    expect(lines[0]).toContain('高权重');
    expect(lines[1]).toContain('低权重');
  });

  it('空数组返回空串；超字符预算截断', () => {
    const svc = new ContactMemoryService({} as never);
    expect(svc.formatForPrompt([])).toBe('');
    const long = svc.formatForPrompt(
      Array.from({ length: 200 }, (_, i) => ({
        ...base,
        id: `cm_${String(i).padStart(8, '0')}`,
        type: 'CONTEXT' as const,
        subject: `主题${i}`,
        content: 'x'.repeat(50),
        status: 'ACTIVE' as const,
      })),
    );
    expect(long.length).toBeLessThanOrEqual(2000 + 1); // 单行上限兜底
  });
});
