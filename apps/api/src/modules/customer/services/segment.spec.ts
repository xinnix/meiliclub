import { describe, expect, it, vi } from 'vitest';
import { SegmentQueryService, buildSegmentCondition } from './segment-query.service';
import {
  SegmentCompileService,
  buildCompileMessages,
  stripCodeFence,
} from './segment-compile.service';
import { CustomerSegmentSpecSchema } from '@wesale/shared';

/**
 * 客户分群（F11）：DSL→SQL 条件编译（每条件型形状断言）/ NL→DSL 编译
 * （校验-修复循环 / 场景停用拒绝 / prompt 维度白名单注入）。LLM 只产配置不执行。
 */

const parse = (conditions: unknown[]) => CustomerSegmentSpecSchema.parse({ conditions });

describe('buildSegmentCondition', () => {
  it('keyword → 昵称/手机 ILIKE', () => {
    const sql = buildSegmentCondition(parse([{ type: 'keyword', keyword: '王女士' }]));
    expect(sql.sql).toMatch(/c\.nickname ILIKE/);
    expect(sql.sql).toMatch(/c\.phone ILIKE/);
    expect(sql.values).toContain('%王女士%');
  });

  it('tag any → jsonb EXISTS 单条件；all → 每 name 一个 EXISTS', () => {
    const any = buildSegmentCondition(parse([{ type: 'tag', names: ['美白', '干性肤质'] }]));
    expect(any.sql).toMatch(/jsonb_array_elements\(c\.tags\)/);
    expect((any.sql.match(/EXISTS/g) ?? []).length).toBe(2);

    const all = buildSegmentCondition(parse([{ type: 'tag', names: ['a', 'b'], match: 'all' }]));
    expect((all.sql.match(/ AND /g) ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it('purchase → orders⨝products 已支付口径 + 时间窗', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', productKeyword: '美白', withinDays: 30 }]),
    );
    expect(sql.sql).toMatch(/FROM orders o JOIN products p/);
    expect(sql.sql).toMatch(/'PAID', 'SHIPPED', 'COMPLETED'/);
    expect(sql.sql).toMatch(/interval '1 day'/);
    expect(sql.values).toContain('%美白%');
  });

  it('purchase exclude=true → NOT 语义（< minCount）', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', category: '美白提亮', exclude: true }]),
    );
    expect(sql.sql).toMatch(/< /);
  });

  it('gender → 企微整型映射（MALE=1/FEMALE=2/UNKNOWN=0）', () => {
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'FEMALE' }])).values).toContain(2);
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'MALE' }])).values).toContain(1);
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'UNKNOWN' }])).values).toContain(
      0,
    );
  });

  it('lastActiveWithin negate → 沉默语义（< now()-N）', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'lastActiveWithin', days: 90, negate: true }]),
    );
    expect(sql.sql).toMatch(/c\.last_active_at < now\(\)/);
  });

  it('mergeStatus 双值 → TRUE 恒真；单值 → u.id 判空', () => {
    expect(
      buildSegmentCondition(parse([{ type: 'mergeStatus', values: ['MERGED', 'CONTACT_ONLY'] }]))
        .sql,
    ).toMatch(/TRUE/);
    expect(buildSegmentCondition(parse([{ type: 'mergeStatus', values: ['MERGED'] }])).sql).toMatch(
      /u\.id IS NOT NULL/,
    );
    expect(
      buildSegmentCondition(parse([{ type: 'mergeStatus', values: ['CONTACT_ONLY'] }])).sql,
    ).toMatch(/u\.id IS NULL/);
  });

  it('intentLevel → ::text IN', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'intentLevel', values: ['HIGH', 'CLOSING'] }]),
    );
    expect(sql.sql).toMatch(/c\.intent_level::text IN/);
    expect(sql.values).toContain('HIGH');
  });
});

describe('SegmentQueryService', () => {
  const makeService = () => {
    const prisma: any = {
      $queryRaw: vi.fn().mockResolvedValue([{ count: 7 }]),
    };
    return { service: new SegmentQueryService(prisma), prisma };
  };

  it('countMembers 走 COUNT(*)::int 且先过 DSL 校验（脏数据拦截）', async () => {
    const { service, prisma } = makeService();
    const count = await service.countMembers({ conditions: [{ type: 'gender', value: 'FEMALE' }] });
    expect(count).toBe(7);
    // tagged template mock：首参是外层模板静态 strings（嵌套 Sql 与插值不在其中）
    const sqlText = (prisma.$queryRaw.mock.calls[0][0] as unknown as string[]).join('');
    expect(sqlText).toMatch(/COUNT\(\*\)::int/);
    expect(() => service.parseSpec({ conditions: [{ type: 'age', value: 30 }] })).toThrow();
  });
});

describe('SegmentCompileService', () => {
  const VALID_OUTPUT = JSON.stringify({
    name: '美白女客',
    spec: {
      conditions: [
        { type: 'purchase', productKeyword: '美白' },
        { type: 'gender', value: 'FEMALE' },
      ],
    },
    warnings: ['暂不支持按年龄筛选'],
    assumptions: ['近期=30 天'],
  });

  function makeService(chatJsonImpl: (payload: any) => Promise<string>) {
    const agentResolver: any = {
      resolve: vi.fn().mockResolvedValue({
        enabled: true,
        apiUrl: 'http://llm',
        apiKey: 'key',
        model: 'm',
        temperature: 0.2,
        thinkingParam: undefined,
        personaPrompt: undefined,
        llmConfigId: null,
      }),
    };
    const llmClient: any = {
      isConfigured: vi.fn().mockReturnValue(true),
      chatJson: vi.fn(chatJsonImpl),
    };
    const industryContext: any = { getSection: vi.fn().mockReturnValue('') };
    const service = new SegmentCompileService(agentResolver, llmClient, industryContext);
    return { service, agentResolver, llmClient, industryContext };
  }

  it('一次成功：返回 {name, spec, warnings, assumptions}', async () => {
    const { service, llmClient } = makeService(async () => VALID_OUTPUT);
    const out = await service.compile('近期购买美白套装的女性客户');
    expect(out.name).toBe('美白女客');
    expect(out.spec.conditions).toHaveLength(2);
    expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
  });

  it('首次非法 → zod issues 回喂重试，第二次成功', async () => {
    let calls = 0;
    const { service, llmClient } = makeService(async () => {
      calls++;
      return calls === 1
        ? JSON.stringify({ name: 'x', spec: { conditions: [{ type: 'age', value: 30 }] } })
        : VALID_OUTPUT;
    });
    const out = await service.compile('测试');
    expect(out.name).toBe('美白女客');
    expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
    const retryMsg = (llmClient.chatJson.mock.calls[1][0] as any).messages.at(-1).content as string;
    expect(retryMsg).toMatch(/未通过结构校验/);
  });

  it('三连失败 throw', async () => {
    const { service } = makeService(async () => 'not json at all');
    await expect(service.compile('测试')).rejects.toThrow(/连续 3 次/);
  });

  it('场景停用拒绝', async () => {
    const { service } = makeService(async () => VALID_OUTPUT);
    (service as any).agentResolver.resolve = vi.fn().mockResolvedValue({ enabled: false });
    await expect(service.compile('测试')).rejects.toThrow(/未启用/);
  });
});

describe('buildCompileMessages', () => {
  it('prompt 注入维度白名单表 + 不变式 + 领域语境 + 人设层序', () => {
    const msgs = buildCompileMessages('测试描述', '## 领域语境\n美妆行业', '人设内容');
    const system = msgs[0].content;
    expect(system).toMatch(/封闭集/);
    expect(system).toMatch(/purchase/);
    expect(system).toMatch(/年龄.*无任何数据源|无任何数据源/s);
    expect(system).toMatch(/美妆行业/);
    expect(system).toMatch(/人设内容/);
    // 层序：领域语境在人设之前
    expect(system.indexOf('美妆行业')).toBeLessThan(system.indexOf('人设内容'));
    expect(msgs[1]).toEqual({ role: 'user', content: '测试描述' });
  });
});

describe('stripCodeFence', () => {
  it('剥离 ```json 围栏；纯 JSON 原样', () => {
    expect(stripCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}');
  });
});
