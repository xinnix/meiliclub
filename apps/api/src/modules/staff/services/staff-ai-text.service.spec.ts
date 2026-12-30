import { describe, expect, it, vi } from 'vitest';
import { StaffAiTextService } from './staff-ai-text.service';
import type { StaffIdentity } from '../staff.tokens';

const STAFF: StaffIdentity = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
  identities: [],
};

function setup(opts: { enabled?: boolean; connected?: boolean; reply?: string | null } = {}) {
  const resolver: any = {
    resolve: vi.fn(async () =>
      (opts.enabled ?? true)
        ? { enabled: true, apiUrl: 'http://llm', apiKey: 'k', model: 'm' }
        : (opts.connected ?? false)
          ? {
              enabled: false,
              apiUrl: 'http://global-llm',
              apiKey: 'gk',
              model: 'gm',
              llmConfigId: null,
            }
          : { enabled: false },
    ),
  };
  const llm: any = {
    chat: vi.fn(async () => opts.reply ?? '早报正文'),
  };
  const audit: any = { recordRun: vi.fn(async () => undefined) };
  const service = new StaffAiTextService(resolver, llm, audit);
  return { service, resolver, llm, audit };
}

describe('StaffAiTextService（顾客称呼护栏）', () => {
  it('进模型的 userContent / 兜底文案里的 wx_ 原始 id 被清洗为「顾客」', async () => {
    const { service, llm } = setup({ reply: '今天联系 wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM' });
    const out = await service.generate({
      sceneKey: 'staff_today',
      staff: STAFF,
      systemPrompt: '人设',
      userContent: '{"todos":[{"title":"wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM 领取了到店券"}]}',
      fallbackText: '今天有 1 件待办，最紧要的是「wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM 领取了到店券」',
    });
    expect(llm.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        userContent: expect.not.stringContaining('wx_'),
      }),
    );
    expect(out.text).not.toContain('wx_');
    expect(out.text).toContain('顾客');
  });

  it('未启用场景且无任何连接走兜底文案，兜底同样清洗 wx_ 占位', async () => {
    const { service } = setup({ enabled: false });
    const out = await service.generate({
      sceneKey: 'staff_today',
      staff: STAFF,
      systemPrompt: '人设',
      userContent: '',
      fallbackText: '最紧要的是「wx_oiyFf7AZrua9LDwNNpkK6Pt-OAHM 领取了到店券」',
    });
    expect(out.degraded).toBe(true);
    expect(out.text).toBe('最紧要的是「顾客 领取了到店券」');
  });

  it('AgentProfile 缺失/停用但全局默认连接可用：仍调用模型（不降级）', async () => {
    const { service, llm } = setup({
      enabled: false,
      connected: true,
      reply: '模型生成的话术',
    });
    const out = await service.generate({
      sceneKey: 'staff_script',
      staff: STAFF,
      systemPrompt: '人设',
      userContent: '内容',
      fallbackText: '兜底',
    });
    expect(out).toEqual({ text: '模型生成的话术', degraded: false });
    expect(llm.chat).toHaveBeenCalledWith(
      expect.objectContaining({ apiUrl: 'http://global-llm', apiKey: 'gk', model: 'gm' }),
    );
  });

  it('模型调用抛错 / 空输出 → 降级退兜底文案', async () => {
    const { service, llm } = setup({ reply: '   ' });
    expect(
      await service.generate({
        sceneKey: 'staff_script',
        staff: STAFF,
        systemPrompt: '人设',
        userContent: '内容',
        fallbackText: '兜底',
      }),
    ).toEqual({ text: '兜底', degraded: true });

    llm.chat.mockRejectedValueOnce(new Error('network'));
    expect(
      await service.generate({
        sceneKey: 'staff_script',
        staff: STAFF,
        systemPrompt: '人设',
        userContent: '内容',
        fallbackText: '兜底',
      }),
    ).toEqual({ text: '兜底', degraded: true });
  });
});
