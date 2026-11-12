import { describe, expect, it, vi } from 'vitest';
import { UserReminderService } from './user-reminder.service';

/** 场景行驱动派生：启停生效 / 模板渲染生效 / 配置缺失回落默认（派生永不因配置中断） */
const makePrisma = (scenario: unknown) => ({
  serviceScenario: { findUnique: vi.fn(async () => scenario) },
  userServiceReminder: { create: vi.fn(async (args: any) => args.data) },
});

const facts = {
  userId: 'u1',
  orderId: 'o1',
  orderNo: 'WS1',
  productName: '氨基酸洁面蜜',
  productSlug: 'amino-gentle-cleanser',
  description: '卖点。\n晚上洁面后使用，白天必须严格配合防晒。',
  shipCompany: '顺丰速运',
  shipNo: 'SF1',
};

describe('UserReminderService 场景配置驱动', () => {
  it('场景停用 → 不派生（管理端启停开关的真实生效）', async () => {
    const prisma = makePrisma({
      enabled: false,
      offsetDays: null,
      windowDays: 30,
      titleTemplate: 'x',
      bodyTemplate: 'y',
    });
    const s = new UserReminderService(
      prisma as any,
      { get: vi.fn() } as any,
      { getEnabledQuestions: vi.fn(() => []) } as any,
    );
    await s.deriveShipped(facts);
    expect(prisma.userServiceReminder.create).not.toHaveBeenCalled();
  });

  it('自定义模板渲染进派生行（管理端改文案 → 新提醒生效）', async () => {
    const prisma = makePrisma({
      enabled: true,
      offsetDays: null,
      windowDays: 15,
      titleTemplate: '【{{productName}}】在路上啦',
      bodyTemplate: '{{shipCompany}}{{#shipNo}} 单号 {{shipNo}}{{/shipNo}}，等你收货',
    });
    const s = new UserReminderService(
      prisma as any,
      { get: vi.fn() } as any,
      { getEnabledQuestions: vi.fn(() => []) } as any,
    );
    await s.deriveShipped(facts);
    const data = prisma.userServiceReminder.create.mock.calls[0][0].data;
    expect(data.title).toBe('【氨基酸洁面蜜】在路上啦');
    expect(data.body).toBe('顺丰速运 单号 SF1，等你收货');
    // windowDays 配置进过期时间（15 天）
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 14 * 86400000);
    expect(data.expiresAt.getTime()).toBeLessThan(Date.now() + 16 * 86400000);
  });

  it('场景行缺失（未 seed/查询失败）→ 回落 shared 默认模板，派生不中断', async () => {
    const prisma = makePrisma(null);
    const s = new UserReminderService(
      prisma as any,
      { get: vi.fn() } as any,
      { getEnabledQuestions: vi.fn(() => []) } as any,
    );
    await s.deriveShipped(facts);
    const data = prisma.userServiceReminder.create.mock.calls[0][0].data;
    expect(data.title).toBe('氨基酸洁面蜜已发出');
    expect(data.body).toContain('运单号 SF1');
  });

  it('复购窗口：offsetDays 提前量 + 用户周期决定 visibleFrom；停用不派生', async () => {
    // 自填周期 35 天，提前量 10 → 25 天后浮现
    const prisma = {
      serviceScenario: {
        findUnique: vi.fn(async () => ({
          enabled: true,
          offsetDays: 10,
          windowDays: 30,
          titleTemplate: '{{productName}}？',
          bodyTemplate: 'b',
        })),
      },
      userServiceProfile: { findUnique: vi.fn(async () => ({ preferences: { cycleDays: 35 } })) },
      userServiceReminder: { create: vi.fn(async (args: any) => args.data) },
    };
    const s = new UserReminderService(
      prisma as any,
      { get: vi.fn() } as any,
      { getEnabledQuestions: vi.fn(() => [{ key: 'cycleDays' }]) } as any,
    );
    const confirmedAt = new Date('2026-11-01T00:00:00Z');
    await s.deriveCompleted(facts, confirmedAt);
    const repurchase = prisma.userServiceReminder.create.mock.calls
      .map((c: any[]) => c[0].data)
      .find((d: any) => d.type === 'REPURCHASE_WINDOW');
    expect(repurchase).toBeTruthy();
    expect(repurchase.visibleFrom.getTime()).toBe(confirmedAt.getTime() + 25 * 86400000);
    expect(repurchase.expiresAt.getTime()).toBe(repurchase.visibleFrom.getTime() + 30 * 86400000);
  });
});

describe('场景独立启停（DELIVERED 停用不连坐复购窗口）', () => {
  it('DELIVERED 停用 → 只派生 REPURCHASE_WINDOW，无 DELIVERED 行', async () => {
    const prisma = {
      // 按 key 返回：DELIVERED 停用，其余（含 REPURCHASE_WINDOW）启用
      serviceScenario: {
        findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
          where.key === 'LOGISTICS_DELIVERED'
            ? {
                enabled: false,
                offsetDays: null,
                windowDays: 30,
                titleTemplate: 't',
                bodyTemplate: 'b',
              }
            : {
                enabled: true,
                offsetDays: 7,
                windowDays: 30,
                titleTemplate: 't',
                bodyTemplate: 'b',
              },
        ),
      },
      userServiceProfile: { findUnique: vi.fn(async () => ({ preferences: { cycleDays: 35 } })) },
      userServiceReminder: { create: vi.fn(async (args: any) => args.data) },
    };
    const s = new UserReminderService(
      prisma as any,
      { get: vi.fn() } as any,
      { getEnabledQuestions: vi.fn(() => [{ key: 'cycleDays' }]) } as any,
    );
    await s.deriveCompleted(facts, new Date('2026-11-01T00:00:00Z'));
    const types = prisma.userServiceReminder.create.mock.calls.map((c: any[]) => c[0].data.type);
    expect(types).toEqual(['REPURCHASE_WINDOW']);
  });
});
