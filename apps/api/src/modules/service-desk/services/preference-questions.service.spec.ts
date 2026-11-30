import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFERENCE_QUESTIONS,
  PREFERENCE_QUESTIONS_SETTING_KEY,
  type PreferenceQuestionsDoc,
} from '@meiliclub/shared';
import { PreferenceQuestionsService } from './preference-questions.service';

/** 内存版 settings + systemSetting（upsert 落 store，模拟「落库后 reload 生效」闭环） */
const make = (initial?: string) => {
  const store = new Map<string, string>();
  if (initial !== undefined) store.set(PREFERENCE_QUESTIONS_SETTING_KEY, initial);
  const settings = {
    get: vi.fn((key: string) => store.get(key)),
    reload: vi.fn(async () => undefined),
  };
  const prisma = {
    systemSetting: {
      upsert: vi.fn(async (args: any) => {
        store.set(args.where.key, args.create.value);
        return args.create;
      }),
    },
  };
  const svc = new PreferenceQuestionsService(prisma as any, settings as any);
  return { svc, settings, prisma, store };
};

describe('PreferenceQuestionsService.getEnabledQuestions', () => {
  it('无配置：出厂默认全启用，保序', () => {
    const { svc } = make(undefined);
    const rows = svc.getEnabledQuestions();
    expect(rows.map((q) => q.key)).toEqual(
      DEFAULT_PREFERENCE_QUESTIONS.questions.map((q) => q.key),
    );
    expect(rows.every((q) => q.enabled)).toBe(true);
    expect(rows).toHaveLength(4);
  });

  it('坏 JSON：回落出厂默认（不抛错）', () => {
    const { svc } = make('{not-json');
    expect(svc.getEnabledQuestions().map((q) => q.key)).toEqual(
      DEFAULT_PREFERENCE_QUESTIONS.questions.map((q) => q.key),
    );
  });

  it('配置合法但缺题：缺题补默认且 enabled=false，启用集只含配置题（保配置序）', () => {
    const doc = {
      questions: [
        {
          key: 'budgetYuan',
          enabled: true,
          title: '预算？',
          subtitle: '',
          summaryLabel: '预算',
          tiers: [
            { label: '百元内', value: 100 },
            { label: '不想说', value: null },
          ],
        },
        {
          key: 'favorites',
          enabled: true,
          title: '偏好？',
          subtitle: '',
          summaryLabel: '偏好',
          options: ['补水', '美白'],
          maxSelect: 5,
        },
      ],
    };
    const { svc } = make(JSON.stringify(doc));
    const enabled = svc.getEnabledQuestions();
    expect(enabled.map((q) => q.key)).toEqual(['budgetYuan', 'favorites']);
    // 缺的 taboo/cycleDays 以禁用形态存在（resolve 全集里可见，启用集不含）
    expect(enabled.some((q) => q.key === 'cycleDays')).toBe(false);
    expect(enabled.some((q) => q.key === 'taboo')).toBe(false);
  });

  it('配置里的禁用题：从启用集过滤', () => {
    const doc = {
      questions: DEFAULT_PREFERENCE_QUESTIONS.questions.map((q) =>
        q.key === 'cycleDays' ? { ...q, enabled: false } : q,
      ),
    };
    const { svc } = make(JSON.stringify(doc));
    expect(svc.getEnabledQuestions().map((q) => q.key)).not.toContain('cycleDays');
    expect(svc.getEnabledQuestions()).toHaveLength(3);
  });
});

describe('PreferenceQuestionsService.saveDoc / getDoc', () => {
  it('saveDoc：upsert 落库（key/value/group/isSecret）+ reload 热生效，getEnabledQuestions 反映新配置', async () => {
    const { svc, settings, prisma } = make(undefined);
    const doc: PreferenceQuestionsDoc = {
      questions: [
        {
          key: 'taboo',
          enabled: true,
          title: '要避开什么？',
          subtitle: '成分禁忌',
          summaryLabel: '禁忌',
          options: ['酒精', '香精'],
          maxSelect: 2,
        },
      ],
    };
    await svc.saveDoc(doc);
    expect(prisma.systemSetting.upsert).toHaveBeenCalledTimes(1);
    const args = prisma.systemSetting.upsert.mock.calls[0][0];
    expect(args.where.key).toBe(PREFERENCE_QUESTIONS_SETTING_KEY);
    expect(args.update).toEqual({
      value: JSON.stringify(doc),
      group: 'rules',
    });
    expect(args.create).toEqual({
      key: PREFERENCE_QUESTIONS_SETTING_KEY,
      value: JSON.stringify(doc),
      group: 'rules',
      isSecret: false,
    });
    expect(settings.reload).toHaveBeenCalledTimes(1);
    expect(svc.getEnabledQuestions().map((q) => q.key)).toEqual(['taboo']);
  });

  it('saveDoc 脏数据（单选题缺 tiers）：parse 抛错，不落库不 reload', async () => {
    const { svc, settings, prisma } = make(undefined);
    const bad = {
      questions: [
        {
          key: 'budgetYuan',
          enabled: true,
          title: '预算？',
          subtitle: '',
          summaryLabel: '预算',
        },
      ],
    } as any;
    await expect(svc.saveDoc(bad)).rejects.toThrow();
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    expect(settings.reload).not.toHaveBeenCalled();
  });

  it('getDoc：无值/坏 JSON/不合法 → doc=null；合法 → 完整 doc（含禁用题）', async () => {
    const { svc: empty } = make(undefined);
    expect(await empty.getDoc()).toEqual({ doc: null });

    const { svc: broken } = make('{{oops');
    expect(await broken.getDoc()).toEqual({ doc: null });

    const doc = {
      questions: DEFAULT_PREFERENCE_QUESTIONS.questions.map((q) =>
        q.key === 'taboo' ? { ...q, enabled: false } : q,
      ),
    };
    const { svc } = make(JSON.stringify(doc));
    const { doc: got } = await svc.getDoc();
    expect(got).toEqual(doc); // 回显原始 doc，禁用题不丢
    expect(got?.questions.find((q) => q.key === 'taboo')?.enabled).toBe(false);
  });
});
