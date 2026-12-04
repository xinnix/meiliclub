import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerProfileService, type ProfileUpdateRequest } from './customer-profile.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { TagDefService } from '../../tag-def/services/tag-def.service';

/**
 * 客户画像段落化服务测试：素材组装口径（OneID 双腿/兑换单标注/相对时间）、
 * 节流原子抢占、锁定不被 force 绕过、总开关、LLM 失败回滚水位、
 * 标签副产品合并截断、Cron 兜底筛选。
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;

function makeContact(overrides: Record<string, unknown> = {}) {
  return {
    id: 'contact_1',
    nickname: '小红',
    externalUserId: 'wo_1',
    userId: 'user_1',
    utmSource: '秋季活动',
    intentLevel: 'HIGH',
    paidAmountFen: null,
    tags: [] as unknown[],
    profileSummary: null,
    profileUpdatedAt: null,
    lastActiveAt: new Date(),
    metadata: null,
    user: {
      totalPaidFen: 128000,
      pointsBalance: 3200,
      cycleGrowthValue: 1280,
      lifetimeGrowthValue: 2560,
      currentCycleEndAt: new Date('2027-06-01T00:00:00Z'),
      level: { name: '黄金会员' },
    },
    ...overrides,
  };
}

function makePrisma(contact = makeContact()) {
  return {
    contact: {
      findUnique: vi.fn().mockResolvedValue(contact),
      findFirst: vi.fn().mockResolvedValue(contact),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: { findMany: vi.fn().mockResolvedValue([]) },
    pastedConversation: { findMany: vi.fn().mockResolvedValue([]) },
    order: { findMany: vi.fn().mockResolvedValue([]) },
    membershipLevel: { findMany: vi.fn().mockResolvedValue([]) },
    contactMemory: { findMany: vi.fn().mockResolvedValue([]) },
    tagDef: {
      findMany: vi.fn().mockResolvedValue([{ name: '咖啡爱好者' }, { name: '新手' }]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
}

function makeSettings(overrides: Record<string, string> = {}) {
  return { get: vi.fn((k: string) => overrides[k]) };
}

function makeResolver(enabled = true) {
  return {
    resolve: vi.fn().mockResolvedValue({
      sceneKey: 'customer_profile',
      enabled,
      apiUrl: 'http://llm.test',
      apiKey: 'k',
      model: 'test-model',
      temperature: null,
      thinkingParam: null,
      personaPrompt: undefined,
      fallbackText: undefined,
      profile: null,
      source: 'global',
    }),
  };
}

function makeLlmClient(
  content: unknown = {
    summary: '她偏好云南豆子的手冲咖啡；近期关注粉水比例；未观察到禁忌。',
    tags: ['咖啡爱好者', '新手'],
  },
) {
  return {
    isConfigured: vi.fn(() => true),
    chatJson: vi.fn().mockResolvedValue(JSON.stringify(content)),
  };
}

function makeService(
  prisma: ReturnType<typeof makePrisma>,
  opts: {
    settings?: Record<string, string>;
    enabled?: boolean;
    llmContent?: unknown;
    llmReject?: Error;
  } = {},
) {
  const settings = makeSettings(opts.settings ?? {});
  const resolver = makeResolver(opts.enabled ?? true);
  const llm = makeLlmClient(opts.llmContent);
  if (opts.llmReject) (llm.chatJson as ReturnType<typeof vi.fn>).mockRejectedValue(opts.llmReject);
  const service = new CustomerProfileService(
    prisma as any,
    settings as any,
    resolver as any,
    llm as any,
    new ContactMemoryService(prisma as any),
    new TagDefService(prisma as any),
  );
  return { service, settings, resolver, llm };
}

const KF_TRIGGER: ProfileUpdateRequest = { contactId: 'contact_1', trigger: 'kf_message' };

describe('customer-profile.service', () => {
  let prisma = makePrisma();

  beforeEach(() => {
    prisma = makePrisma();
  });

  it('contactId 与 externalUserId 均无法解析 → contact_not_found', async () => {
    prisma.contact.findUnique.mockResolvedValue(null);
    prisma.contact.findFirst.mockResolvedValue(null);
    const { service } = makeService(prisma);
    const r = await service.scheduleUpdate({ externalUserId: 'ghost', trigger: 'kf_message' });
    expect(r).toEqual({ updated: false, skippedReason: 'contact_not_found' });
  });

  it('素材全空（无消息/粘贴/订单/旧画像）→ no_material 且不调 LLM', async () => {
    const { service, llm } = makeService(prisma);
    const r = await service.scheduleUpdate(KF_TRIGGER);
    expect(r.skippedReason).toBe('no_material');
    expect(llm.chatJson).not.toHaveBeenCalled();
    // 未烧 LLM 也不应抢占节流水位
    expect(prisma.contact.updateMany).not.toHaveBeenCalled();
  });

  it('组装口径：OneID 双腿订单进入素材；已支付/积分兑换/待支付各自标注；相对时间出现', async () => {
    const contact = makeContact();
    prisma.contact.findUnique.mockResolvedValue(contact);
    prisma.order.findMany.mockResolvedValue([
      {
        source: 'MINIAPP',
        status: 'PAID',
        totalAmountFen: 29900,
        pointsCost: null,
        createdAt: new Date(Date.now() - HOUR),
        product: { name: '云南阿拉比卡咖啡豆' },
        gift: null,
      },
      {
        source: 'POINTS_REDEEM',
        status: 'PAID',
        totalAmountFen: 0,
        pointsCost: 500,
        createdAt: new Date(Date.now() - 2 * DAY),
        product: null,
        gift: { name: '陶瓷手冲套装' },
      },
      {
        source: 'KF_SESSION',
        status: 'PENDING',
        totalAmountFen: 9900,
        pointsCost: null,
        createdAt: new Date(Date.now() - 10 * 60_000),
        product: { name: '挂耳礼盒' },
        gift: null,
      },
    ]);
    const { service, llm } = makeService(prisma);
    const r = await service.scheduleUpdate(KF_TRIGGER);
    expect(r.updated).toBe(true);
    const materials = llm.chatJson.mock.calls[0][0].messages[1].content as string;
    expect(materials).toContain('1 小时前：支付 ¥299 购买「云南阿拉比卡咖啡豆」（小程序）');
    expect(materials).toContain('2 天前：500 积分兑换「陶瓷手冲套装」（积分兑换）');
    expect(materials).toContain('状态 PENDING');
    // 订单双腿：contactId + userId
    const where = prisma.order.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ contactId: 'contact_1' }, { userId: 'user_1' }]);
  });

  it('会员信息：绑定 User 时输出等级/累计消费/积分；未绑定时降级企微侧口径', async () => {
    prisma.contact.findUnique.mockResolvedValue(makeContact());
    prisma.order.findMany.mockResolvedValue([
      {
        source: 'MINIAPP',
        status: 'PAID',
        totalAmountFen: 100,
        pointsCost: null,
        createdAt: new Date(),
        product: { name: 'x' },
        gift: null,
      },
    ]);
    prisma.membershipLevel.findMany.mockResolvedValue([
      { name: '黄金会员', minPaidAmountFen: 100000 },
      { name: '普通会员', minPaidAmountFen: 0 },
    ]);
    const { service, llm } = makeService(prisma);
    await service.scheduleUpdate(KF_TRIGGER);
    const materials = llm.chatJson.mock.calls[0][0].messages[1].content as string;
    expect(materials).toContain(
      '会员：黄金会员（本期成长值 1280，2027-06-01 周期重置；累计消费 ¥1280，积分 3200）',
    );

    const visitor = makeContact({ userId: null, user: null, paidAmountFen: 8800 });
    prisma.contact.findUnique.mockResolvedValue(visitor);
    const { service: s2, llm: llm2 } = makeService(prisma);
    await s2.scheduleUpdate(KF_TRIGGER);
    const materials2 = llm2.chatJson.mock.calls[0][0].messages[1].content as string;
    expect(materials2).toContain('企微侧累计消费：¥88（未绑定小程序账号）');
  });

  it('节流：距上次更新不足间隔 → claim 失败跳过；LLM 不被调用', async () => {
    prisma.contact.findUnique.mockResolvedValue(
      makeContact({
        profileSummary: '旧画像',
        profileUpdatedAt: new Date(Date.now() - 10 * 60_000), // 10 分钟前 < 60 分钟
      }),
    );
    prisma.contact.updateMany.mockResolvedValue({ count: 0 }); // 抢占失败
    const { service, llm } = makeService(prisma);
    const r = await service.scheduleUpdate(KF_TRIGGER);
    expect(r.skippedReason).toBe('claim_failed');
    expect(llm.chatJson).not.toHaveBeenCalled();
  });

  it('force（手动）绕过节流：即使 claim 条件不满足也直接更新', async () => {
    prisma.contact.findUnique.mockResolvedValue(
      makeContact({ profileSummary: '旧画像', profileUpdatedAt: new Date() }),
    );
    const { service, llm } = makeService(prisma);
    const r = await service.regenerate({ contactId: 'contact_1', trigger: 'manual' });
    expect(r.updated).toBe(true);
    expect(llm.chatJson).toHaveBeenCalled();
    // force 的 claim where 不带节流条件
    const claimWhere = prisma.contact.updateMany.mock.calls[0][0].where;
    expect(claimWhere).toEqual({ id: 'contact_1' });
  });

  it('锁定（metadata.profileLockedAt）：自动与 force 均跳过，LLM 不被调用', async () => {
    prisma.contact.findUnique.mockResolvedValue(
      makeContact({
        profileSummary: '人工修正',
        metadata: { profileLockedAt: new Date().toISOString() },
      }),
    );
    const { service, llm } = makeService(prisma);
    const auto = await service.scheduleUpdate(KF_TRIGGER);
    expect(auto.skippedReason).toBe('locked');
    const forced = await service.regenerate({ contactId: 'contact_1', trigger: 'manual' });
    expect(forced.skippedReason).toBe('locked');
    expect(llm.chatJson).not.toHaveBeenCalled();
  });

  it('总开关关闭：自动触发跳过（disabled），force（手动）放行', async () => {
    prisma.contact.findUnique.mockResolvedValue(
      makeContact({ profileSummary: '旧画像', profileUpdatedAt: new Date(Date.now() - 2 * DAY) }),
    );
    const { service, llm } = makeService(prisma, {
      settings: { PROFILE_AUTO_UPDATE_ENABLED: 'false' },
    });
    const auto = await service.scheduleUpdate(KF_TRIGGER);
    expect(auto.skippedReason).toBe('disabled');
    const forced = await service.regenerate({ contactId: 'contact_1', trigger: 'manual' });
    expect(forced.updated).toBe(true);
    expect(llm.chatJson).toHaveBeenCalledTimes(1);
  });

  it('LLM 失败 → llm_failed 并回滚节流水位到旧值', async () => {
    const oldUpdatedAt = new Date(Date.now() - 2 * DAY);
    prisma.contact.findUnique.mockResolvedValue(
      makeContact({ profileSummary: '旧画像', profileUpdatedAt: oldUpdatedAt }),
    );
    const { service } = makeService(prisma, { llmReject: new Error('timeout') });
    const r = await service.scheduleUpdate(KF_TRIGGER);
    expect(r.skippedReason).toBe('llm_failed');
    // 第二次 updateMany = 回滚：where 命中 id，data 写回旧水位
    expect(prisma.contact.updateMany).toHaveBeenCalledTimes(2);
    const rollback = prisma.contact.updateMany.mock.calls[1][0];
    expect(rollback.where).toEqual({ id: 'contact_1' });
    expect(rollback.data.profileUpdatedAt).toBe(oldUpdatedAt);
  });

  it('LLM 出参 summary 为空 → 视为失败降级 llm_failed', async () => {
    prisma.contact.findUnique.mockResolvedValue(makeContact({ profileSummary: '旧画像' }));
    const { service } = makeService(prisma, { llmContent: { summary: '  ', tags: [] } });
    const r = await service.scheduleUpdate(KF_TRIGGER);
    expect(r.skippedReason).toBe('llm_failed');
  });

  it('标签写回：BEHAVIOR 按 (source,name) 去重刷新 at；MANUAL 条目原样保留', async () => {
    // resolveContact 拿到有旧画像的 contact（有素材）；persist 读 tags 拿到预置标签
    prisma.contact.findUnique
      .mockResolvedValueOnce(makeContact({ profileSummary: '旧画像' }))
      .mockResolvedValueOnce(
        makeContact({
          profileSummary: '旧画像',
          tags: [
            { name: '咖啡爱好者', source: 'BEHAVIOR', at: '2026-01-01T00:00:00.000Z' },
            { name: '注重品质', source: 'MANUAL', at: '2026-01-01T00:00:00.000Z' },
          ],
        }),
      );
    const { service } = makeService(prisma, {
      llmContent: { summary: '新画像', tags: ['咖啡爱好者', '新手'] },
    });
    await service.scheduleUpdate(KF_TRIGGER);
    const updateData = prisma.contact.update.mock.calls[0][0].data;
    const tags = updateData.tags as Array<{ name: string; source: string; at: string }>;
    expect(tags.some((t) => t.name === '注重品质' && t.source === 'MANUAL')).toBe(true);
    const behavior = tags.filter((t) => t.source === 'BEHAVIOR');
    expect(behavior.map((t) => t.name).sort()).toEqual(['咖啡爱好者', '新手']);
    // 已存在的「咖啡爱好者」at 被刷新为本次时间
    expect(behavior.find((t) => t.name === '咖啡爱好者')!.at).not.toBe('2026-01-01T00:00:00.000Z');
  });

  it('标签写回：LLM tags 为空时不写 tags 字段', async () => {
    prisma.contact.findUnique.mockResolvedValue(makeContact({ profileSummary: '旧画像' }));
    const { service } = makeService(prisma, { llmContent: { summary: '新画像', tags: [] } });
    await service.scheduleUpdate(KF_TRIGGER);
    const updateData = prisma.contact.update.mock.calls[0][0].data;
    expect(updateData.tags).toBeUndefined();
    expect(updateData.profileSummary).toBe('新画像');
  });

  it('Cron 兜底：只刷新「有变动且未锁定」的客户，limit 截断，单项失败不中断', async () => {
    const stale = makeContact({ id: 'c_stale', profileUpdatedAt: new Date(Date.now() - 2 * DAY) });
    const fresh = makeContact({ id: 'c_fresh', profileUpdatedAt: new Date() });
    const locked = makeContact({ id: 'c_locked', metadata: { profileLockedAt: 'x' } });
    prisma.contact.findMany.mockResolvedValue([stale, fresh, locked]);
    const { service } = makeService(prisma, {});
    const regenSpy = vi
      .spyOn(service as any, 'regenerate')
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ updated: true });
    await service.refreshStaleProfiles();
    // 只有 stale 入选（fresh 画像已新、locked 被剔除）
    expect(regenSpy).toHaveBeenCalledTimes(1);
    expect(regenSpy.mock.calls[0][0]).toEqual({ contactId: 'c_stale', trigger: 'cron' });
  });
});
