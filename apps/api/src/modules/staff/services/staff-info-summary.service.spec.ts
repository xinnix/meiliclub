import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StaffInfoSummaryService } from './staff-info-summary.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M5-N2 资讯 AI 总结单测：场景关闭/LLM 失败 → 503 且**不写缓存**（可重试）；
 * 成功 → 条件落缓存（aiSummary: null 才写）+ 产物带 generatedAt；
 * 并发首读（条件写 count=0）→ 读回已落库那份。
 */
const STAFF: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE',
  dealerId: 3,
  name: '张小丽',
  identities: [],
};

const ARTICLE = { id: 'a1', title: '标题', content: '正文', category: '产品知识' };

const RESOLVED = {
  enabled: true,
  apiUrl: 'https://llm.example',
  apiKey: 'k',
  model: 'test-model',
  temperature: null,
  thinkingParam: null,
  llmConfigId: null,
};

function goodJson() {
  return JSON.stringify({ points: ['要点一', '要点二', '要点三'], takeaway: '和你有关的一句话' });
}

describe('StaffInfoSummaryService 资讯 AI 总结（M5-N2）', () => {
  function setup() {
    const prisma = {
      article: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: vi.fn(async () => ({ aiSummary: null })),
      },
    };
    const agentResolver = { resolve: vi.fn(async () => RESOLVED) };
    const llmClient = { chatJson: vi.fn(async () => goodJson()) };
    const audit = { recordRun: vi.fn(async () => 'run1') };
    return {
      service: new StaffInfoSummaryService(
        prisma as any,
        agentResolver as any,
        llmClient as any,
        audit as any,
      ),
      prisma,
      agentResolver,
      llmClient,
      audit,
    };
  }

  it('成功：JSON 出参解析 → 条件落缓存（aiSummary null 才写）→ 产物带 generatedAt/model', async () => {
    const { service, prisma, llmClient, audit } = setup();
    const res = await service.generate(STAFF, ARTICLE);
    expect(res.points).toEqual(['要点一', '要点二', '要点三']);
    expect(res.takeaway).toBe('和你有关的一句话');
    expect(res.model).toBe('test-model');
    expect(typeof res.generatedAt).toBe('string');
    expect(prisma.article.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', aiSummary: null },
      data: { aiSummary: expect.objectContaining({ points: ['要点一', '要点二', '要点三'] }) },
    });
    expect(llmClient.chatJson).toHaveBeenCalledWith(
      expect.objectContaining({
        trace: expect.objectContaining({
          sceneKey: 'staff_info_digest',
          refType: 'article',
          refId: 'a1',
        }),
      }),
    );
    expect(audit.recordRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SUCCESS', sceneKey: 'staff_info_digest' }),
    );
  });

  it('场景关闭（enabled=false）→ 503 且不写缓存不调模型', async () => {
    const { service, prisma, agentResolver, llmClient, audit } = setup();
    agentResolver.resolve.mockResolvedValueOnce({ ...RESOLVED, enabled: false });
    await expect(service.generate(STAFF, ARTICLE)).rejects.toThrow(ServiceUnavailableException);
    expect(llmClient.chatJson).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
    expect(audit.recordRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'ERROR' }));
  });

  it('LLM 调用失败 → 503 且不写缓存（下次可重试）', async () => {
    const { service, prisma, llmClient } = setup();
    llmClient.chatJson.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.generate(STAFF, ARTICLE)).rejects.toThrow(ServiceUnavailableException);
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });

  it('出参畸形 JSON / 结构不符 → 503 且不写缓存', async () => {
    const { service, prisma, llmClient } = setup();
    llmClient.chatJson.mockResolvedValueOnce('不是 JSON');
    await expect(service.generate(STAFF, ARTICLE)).rejects.toThrow(ServiceUnavailableException);
    expect(prisma.article.updateMany).not.toHaveBeenCalled();

    llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({ points: ['只有一条'], takeaway: 'x' }),
    );
    await expect(service.generate(STAFF, ARTICLE)).rejects.toThrow(ServiceUnavailableException);
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });

  it('并发首读（条件写 count=0）→ 读回已落库那份', async () => {
    const { service, prisma } = setup();
    const written = { points: ['a', 'b', 'c'], takeaway: '并发方写入', generatedAt: 't0' };
    prisma.article.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.article.findUnique.mockResolvedValueOnce({ aiSummary: written });
    await expect(service.generate(STAFF, ARTICLE)).resolves.toEqual(written);
  });
});
