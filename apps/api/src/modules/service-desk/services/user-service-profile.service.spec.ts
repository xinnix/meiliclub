import { describe, expect, it, vi } from 'vitest';
import { UserServiceProfileService } from './user-service-profile.service';
import { PreferenceQuestionsService } from './preference-questions.service';

const makePrisma = (profile: any, contacts: any[] = []) => ({
  userServiceProfile: { findUnique: vi.fn(async () => profile) },
  contact: { findMany: vi.fn(async () => contacts.map((memories) => ({ memories }))) },
});

const makeMemoryService = () => ({
  formatForPrompt: vi.fn((rows: any[]) =>
    rows.length ? rows.map((r) => `[MEM] ${r.type}:${r.content}`).join('\n') : '',
  ),
});

type MemoryType = 'PREFERENCE' | 'TABOO' | 'CYCLE' | 'HISTORY' | 'CONTEXT' | 'AUTHORIZATION';

const memRow = (id: string, type: MemoryType, content: string) => ({
  id,
  type,
  subject: '测试',
  content,
  confidence: 0.9,
  weight: 3,
  status: 'ACTIVE' as const,
  note: null,
  lockedAt: null,
  sourceType: 'AI_RUN',
  sourceExcerpt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const make = (profile: any, contacts: any[] = []) => {
  const prisma = makePrisma(profile, contacts);
  // 出厂默认题集（无配置 = 全启用），renderPreferences 按启用题渲染
  const prefQuestions = new PreferenceQuestionsService(
    {} as any,
    {
      get: vi.fn(() => undefined),
    } as any,
  );
  const svc = new UserServiceProfileService(
    prisma as any,
    makeMemoryService() as any,
    prefQuestions,
  );
  return { svc, prisma };
};

describe('UserServiceProfileService.buildMemorySection', () => {
  it('aiPersonalization=false 源头关闸：返回 undefined，不查 contact', async () => {
    const { svc, prisma } = make(
      { preferences: { favorites: ['精华'] }, aiPersonalization: false },
      [memRow('m1', 'PREFERENCE', '喜欢精华')],
    );
    expect(await svc.buildMemorySection('u1')).toBeUndefined();
    expect(prisma.contact.findMany).not.toHaveBeenCalled();
  });

  it('仅有自声明偏好：渲染自述小节', async () => {
    const { svc } = make({
      preferences: {
        favorites: ['补水面膜', '精华'],
        taboo: ['酒精'],
        budgetYuan: 300,
        cycleDays: 30,
      },
      aiPersonalization: true,
    });
    const section = await svc.buildMemorySection('u1');
    expect(section).toContain('### 客户自述');
    expect(section).toContain('补水面膜、精华');
    expect(section).toContain('禁忌：酒精');
    expect(section).toContain('预算：300 元内');
    expect(section).toContain('约 30 天');
    // 出厂默认配置下与历史渲染逐字一致（DEFAULT summaryLabel 兼容锚）
    expect(section).toBe(
      '### 客户自述（用户在小程序主动填写，置信最高）\n' +
        '- 偏好：补水面膜、精华\n- 禁忌：酒精\n- 预算：300 元内\n- 使用/回购周期：约 30 天',
    );
    expect(section).not.toContain('企微侧记录');
  });

  it('降级链：自声明 + 企微侧（入参预载）合并；双空返回 undefined', async () => {
    const rows = [memRow('m1', 'TABOO', '酒精（待确认）')];
    const { svc } = make({ preferences: { favorites: ['精华'] }, aiPersonalization: true });
    const merged = await svc.buildMemorySection('u1', { contactMemories: rows });
    expect(merged).toContain('客户自述');
    expect(merged).toContain('### 企微侧记录');
    expect(merged).toContain('[MEM] TABOO:酒精（待确认）');

    const { svc: emptySvc } = make({ preferences: null, aiPersonalization: true });
    expect(await emptySvc.buildMemorySection('u1', { contactMemories: [] })).toBeUndefined();
  });

  it('userId=null（未关联）时仅渲染入参记忆，不触闸', async () => {
    const { svc } = make({ preferences: null, aiPersonalization: false });
    const rows = [memRow('m1', 'PREFERENCE', '偏爱温和')];
    const section = await svc.buildMemorySection(null, { contactMemories: rows });
    expect(section).toContain('企微侧记录');
    expect(section).toContain('偏爱温和');
  });
});
