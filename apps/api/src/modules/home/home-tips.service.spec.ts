import { describe, expect, it, vi } from 'vitest';
import { HomeTipsService } from './home-tips.service';

const tip = (overrides: Record<string, unknown> & { id: string; content: string }) => ({
  skinTypes: [],
  seasons: [],
  tags: [],
  sort: 0,
  ...overrides,
});

const makePrisma = (overrides: Partial<Record<string, unknown>> = {}) => ({
  skinReport: { findFirst: vi.fn(async () => null) },
  userServiceProfile: { findUnique: vi.fn(async () => null) },
  skinTip: { findMany: vi.fn(async () => []) },
  ...overrides,
});

const make = (prismaOverrides: Partial<Record<string, unknown>> = {}) => {
  const prisma = makePrisma(prismaOverrides);
  const svc = new HomeTipsService(prisma as any);
  return { svc, prisma };
};

describe('HomeTipsService.getTipsForUser', () => {
  it('仅查询 ACTIVE 状态（DRAFT/ARCHIVED 不出池）', async () => {
    const { svc, prisma } = make({
      skinTip: {
        findMany: vi.fn(async () => [tip({ id: 'a', content: '可下发' })]),
      },
    });
    const res = await svc.getTipsForUser('u1');
    expect(prisma.skinTip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'ACTIVE' } }),
    );
    expect(res.items).toEqual([{ id: 'a', content: '可下发' }]);
  });

  it('空池返回空数组（前端回落品牌句）', async () => {
    const { svc } = make();
    expect(await svc.getTipsForUser('u1')).toEqual({ items: [] });
  });

  it('打分信号：肤质来自最新测肤报告，偏好来自服务档案（坏 Json 安全回落空）', async () => {
    const { svc } = make({
      skinReport: {
        findFirst: vi.fn(async () => ({ skinType: '干性' })),
      },
      userServiceProfile: {
        findUnique: vi.fn(async () => ({ preferences: { not: 'a-valid-pref' } })),
      },
      skinTip: {
        findMany: vi.fn(async () => [
          tip({ id: 'match', content: '干性命中', skinTypes: ['干性'] }),
          tip({ id: 'other', content: '未命中', skinTypes: ['油性'] }),
        ]),
      },
    });
    const res = await svc.getTipsForUser('u1');
    expect(res.items[0]?.id).toBe('match');
    expect(Object.keys(res.items[0] ?? {}).sort()).toEqual(['content', 'id']);
  });

  it('taboo 命中的条目整条排除', async () => {
    const { svc } = make({
      userServiceProfile: {
        findUnique: vi.fn(async () => ({
          preferences: { favorites: [], taboo: ['香精'] },
        })),
      },
      skinTip: {
        findMany: vi.fn(async () => [
          tip({ id: 'bad', content: '命中禁忌', tags: ['香精'] }),
          tip({ id: 'good', content: '干净' }),
        ]),
      },
    });
    const res = await svc.getTipsForUser('u1');
    expect(res.items.map((i) => i.id)).toEqual(['good']);
  });
});
