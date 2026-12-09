import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffPerformanceDraftService } from './staff-performance-draft.service';
import type { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { StaffMonoClientService } from './staff-mono-client.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M4-C 口述业绩草稿（staff_performance_draft）：验收钉三条——
 * - 正常口述 → 字段齐（码/产品/笔数/顾客/备注）；
 * - 含糊口述 → 缺字段说明（missing）与口径提示（issues：多笔逐码/产品未命中）；
 * - 两次重试仍不过 → degraded 空草稿 + 问题清单（不抛错，页面照常手动填）。
 * 另钉：范围服务端注入（产品字典按会话 staffExtId 拉，入参无范围键）、
 * 手机号不进模型（prompt 无 phone）、重试第二次带首错反馈、审计有痕。
 */

const STAFF: StaffIdentity = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'SELF',
  dealerId: 88,
  name: '美导小美',
  identities: ['guide'],
};

/** 场景解析产物基形（resolve mock 用；overrides.resolved 逐键覆盖） */
type ResolvedOverride = Partial<Record<string, unknown>>;

/** 依赖组（mock 全部变参签名，mock.calls 才有元素类型可断言） */
interface DraftDeps {
  agentResolver: { resolve: ReturnType<typeof vi.fn> };
  llmClient: { chatJson: ReturnType<typeof vi.fn> };
  monoClient: { query: ReturnType<typeof vi.fn> };
  audit: { recordRun: ReturnType<typeof vi.fn> };
}

function build(overrides: { resolved?: ResolvedOverride } = {}) {
  const resolvedBase = {
    sceneKey: 'staff_performance_draft',
    enabled: true,
    apiUrl: 'https://llm.example',
    apiKey: 'sk-test',
    model: 'test-model',
    llmConfigId: null,
    temperature: 0.1,
    thinkingParam: null,
    personaPrompt: undefined,
    fallbackText: undefined,
    toolAllowlist: null,
    loopParams: null,
    profile: null,
    source: 'global',
  };
  const raw: DraftDeps = {
    agentResolver: {
      resolve: vi.fn(async (..._args: unknown[]) => ({ ...resolvedBase, ...overrides.resolved })),
    },
    llmClient: {
      chatJson: vi.fn(async (..._args: unknown[]) => '{}'),
    },
    monoClient: {
      query: vi.fn(async (..._args: unknown[]) => ({
        page: 1,
        size: 100,
        total: 2,
        rows: [{ name: '罗丽芬焕颜精华液 30ml' }, { name: '罗丽芬水光面膜 25ml' }],
      })),
    },
    audit: {
      recordRun: vi.fn(async (..._args: unknown[]) => 'run_1'),
    },
  };
  const service = new StaffPerformanceDraftService(
    raw.agentResolver as unknown as AgentResolverService,
    raw.llmClient as unknown as LlmClientService,
    raw.monoClient as unknown as StaffMonoClientService,
    raw.audit as unknown as StaffAgentAuditService,
  );
  return { service, raw };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('staff-performance-draft.service', () => {
  it('正常口述 → 字段齐、degraded=false；产品简称对回字典全名；产品字典按会话 staffExtId 拉取', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: '8863081512345678',
        productName: '焕颜精华液',
        quantity: 1,
        customerName: '王女士',
        note: '上午到店',
      }),
    );
    const res = await service.draft(STAFF, {
      text: '今天上午给王女士做了一支焕颜精华液，码8863081512345678',
    });
    expect(raw.monoClient.query).toHaveBeenCalledWith('products', 12, { size: 100 });
    expect(res.degraded).toBe(false);
    expect(res.draft.codeValue).toBe('8863081512345678');
    expect(res.draft.productName).toBe('罗丽芬焕颜精华液 30ml');
    expect(res.draft.customerName).toBe('王女士');
    expect(res.missing).toEqual([]);
    expect(res.issues).toEqual([]);
  });

  it('含糊口述（没提码）→ missing 提示补码；多笔 → issues 提示逐码登记', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: null,
        productName: '罗丽芬水光面膜 25ml',
        quantity: 3,
        customerName: '李女士',
        note: null,
      }),
    );
    const res = await service.draft(STAFF, { text: '给李女士做了三支水光面膜' });
    expect(res.degraded).toBe(false);
    expect(res.draft.codeValue).toBeNull();
    expect(res.missing.some((m) => m.includes('产品码'))).toBe(true);
    expect(res.issues.some((i) => i.includes('逐码登记'))).toBe(true);
  });

  it('口述码与页面已扫码不一致 → 以页面为准并提示', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: '111',
        productName: null,
        quantity: null,
        customerName: null,
        note: null,
      }),
    );
    const res = await service.draft(STAFF, { text: '码111', code: '222' });
    expect(res.draft.codeValue).toBe('222');
    expect(res.issues.some((i) => i.includes('以页面为准'))).toBe(true);
  });

  it('页面已扫码但模型没抄到码 → 草稿回填页面码，missing 不再提示补码', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: null,
        productName: '罗丽芬水光面膜 25ml',
        quantity: null,
        customerName: '李女士',
        note: null,
      }),
    );
    const res = await service.draft(STAFF, {
      text: '给李女士做了水光面膜',
      code: '8863081512345678',
    });
    expect(res.draft.codeValue).toBe('8863081512345678');
    expect(res.missing.some((m) => m.includes('产品码'))).toBe(false);
    expect(res.issues).toEqual([]);
  });

  it('第一次输出解析失败 → 第二次 prompt 带首错反馈；第二次成功出草稿', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce('不是 JSON').mockResolvedValueOnce(
      JSON.stringify({
        codeValue: '8863081512345678',
        productName: null,
        quantity: null,
        customerName: null,
        note: null,
      }),
    );
    const res = await service.draft(STAFF, { text: '码8863081512345678' });
    expect(raw.llmClient.chatJson).toHaveBeenCalledTimes(2);
    const retryMessages = raw.llmClient.chatJson.mock.calls[1][0].messages as Array<{
      role: string;
      content: string;
    }>;
    expect(retryMessages.some((m) => m.content.includes('上面的输出有问题'))).toBe(true);
    expect(res.degraded).toBe(false);
    expect(res.draft.codeValue).toBe('8863081512345678');
    expect(res.missing.some((m) => m.includes('产品'))).toBe(true);
  });

  it('两次都不过 → degraded=true 空草稿 + 问题清单（HTTP 200 可交付，不抛错）', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValue('仍然不是 JSON');
    const res = await service.draft(STAFF, { text: '随便说说' });
    expect(raw.llmClient.chatJson).toHaveBeenCalledTimes(2);
    expect(res.degraded).toBe(true);
    expect(res.draft.codeValue).toBeNull();
    expect(res.issues.length).toBeGreaterThan(0);
    expect(res.issues[0]).toContain('手动填写');
  });

  it('场景未启用 → degraded 草稿（不调模型不调 mono），审计 DEGRADED', async () => {
    const { service, raw } = build({ resolved: { enabled: false } });
    const res = await service.draft(STAFF, { text: '今天给王女士做了一支精华' });
    expect(res.degraded).toBe(true);
    expect(raw.llmClient.chatJson).not.toHaveBeenCalled();
    expect(raw.monoClient.query).not.toHaveBeenCalled();
    expect(raw.audit.recordRun).toHaveBeenCalledTimes(1);
    expect(raw.audit.recordRun.mock.calls[0][0].status).toBe('DEGRADED');
  });

  it('产品字典拉取失败 → 草稿继续（空字典），issues 提示产品名未命中不出现', async () => {
    const { service, raw } = build();
    raw.monoClient.query.mockRejectedValueOnce(new Error('mono down'));
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: null,
        productName: '焕颜精华',
        quantity: null,
        customerName: null,
        note: null,
      }),
    );
    const res = await service.draft(STAFF, { text: '给王女士做了一支焕颜精华' });
    expect(res.degraded).toBe(false);
    expect(res.draft.productName).toBe('焕颜精华');
    expect(res.issues.every((i) => !i.includes('未在产品库'))).toBe(true);
  });

  it('手机号不进模型：口述里的手机号 prompt 前被抹去；模型回显字段也被清洗（16 位码不受影响）', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: '8863081512345678',
        productName: null,
        quantity: null,
        customerName: '13900000001',
        note: '联系13900000002',
      }),
    );
    const res = await service.draft(STAFF, { text: '顾客手机号13900000001，码8863081512345678' });
    for (const call of raw.llmClient.chatJson.mock.calls) {
      const serialized = JSON.stringify(call[0].messages);
      expect(serialized).not.toContain('13900000001');
      expect(serialized).not.toContain('phone');
    }
    // 16 位产品码不被手机号规则误伤；回显的号码被清洗
    expect(res.draft.codeValue).toBe('8863081512345678');
    expect(res.draft.customerName).not.toContain('13900000001');
    expect(res.draft.note).not.toContain('13900000002');
    // mono 查询只取产品字典（GET-only 只读端点，不触业绩/顾客查询）
    expect(raw.monoClient.query.mock.calls.every((c) => c[0] === 'products')).toBe(true);
  });

  it('审计有痕：SUCCESS 落 run，actions 带 draft_performance EXECUTED 行，result 含草稿 JSON', async () => {
    const { service, raw } = build();
    raw.llmClient.chatJson.mockResolvedValueOnce(
      JSON.stringify({
        codeValue: '8863081512345678',
        productName: null,
        quantity: null,
        customerName: null,
        note: null,
      }),
    );
    await service.draft(STAFF, { text: '码8863081512345678' });
    expect(raw.audit.recordRun).toHaveBeenCalledTimes(1);
    const draft = raw.audit.recordRun.mock.calls[0][0];
    expect(draft.sceneKey).toBe('staff_performance_draft');
    expect(draft.status).toBe('SUCCESS');
    expect(draft.staff).toEqual(STAFF);
    expect(draft.actions[0].toolName).toBe('draft_performance');
    expect(draft.actions[0].status).toBe('EXECUTED');
    expect(draft.actions[0].result).toContain('8863081512345678');
  });
});
