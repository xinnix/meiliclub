import { describe, expect, it, vi } from 'vitest';
import {
  SegmentQueryService,
  buildMemberFromWhere,
  buildSegmentCondition,
  buildSingleCondition,
} from './segment-query.service';
import {
  SegmentCompileService,
  buildCompileMessages,
  stripCodeFence,
} from './segment-compile.service';
import { buildSegmentCsv, csvCell, sanitizeExportFilename } from './segment-export';
import { buildSegmentWarnings } from './segment-warnings';
import { CustomerSegmentSpecSchema } from '@meiliclub/shared';

/**
 * 客户分群（F11）：DSL→SQL 条件编译（每条件型形状断言）/ V2 条件组树 /
 * NL→DSL 编译（校验-修复循环 / 场景停用拒绝 / prompt 维度白名单注入）/ CSV 导出。
 * LLM 只产配置不执行；真实 PG 回归见 segment-query.integration.spec.ts。
 */

const parse = (conditions: unknown[]) => CustomerSegmentSpecSchema.parse({ conditions });

describe('buildSegmentCondition', () => {
  it('keyword → Contact + User 双侧昵称/手机/unionid/openid ILIKE', () => {
    const sql = buildSegmentCondition(parse([{ type: 'keyword', keyword: '王女士' }]));
    expect(sql.sql).toMatch(/c\.nickname ILIKE/);
    expect(sql.sql).toMatch(/c\.phone ILIKE/);
    expect(sql.sql).toMatch(/u\.nickname ILIKE/);
    expect(sql.sql).toMatch(/u\.phone ILIKE/);
    expect(sql.sql).toMatch(/u\.unionid ILIKE/);
    expect(sql.sql).toMatch(/u\.openid ILIKE/);
    expect(sql.sql).toMatch(/c\.union_id ILIKE/);
    expect(sql.sql).toMatch(/c\.open_id ILIKE/);
    expect(sql.values).toContain('%王女士%');
  });

  it('tag any → 各 name 之间 OR（P0 修复：原实现忽略 match 恒按 AND）', () => {
    const any = buildSegmentCondition(parse([{ type: 'tag', names: ['美白', '干性肤质'] }]));
    expect(any.sql).toMatch(/jsonb_array_elements\(c\.tags\)/);
    expect((any.sql.match(/EXISTS/g) ?? []).length).toBe(2);
    expect(any.sql).toMatch(/\) OR EXISTS/);
    expect(any.sql).not.toMatch(/\) AND EXISTS/);
  });

  it('tag all → 每 name 一个 EXISTS 且 AND 连接', () => {
    const all = buildSegmentCondition(parse([{ type: 'tag', names: ['a', 'b'], match: 'all' }]));
    expect((all.sql.match(/EXISTS/g) ?? []).length).toBe(2);
    expect(all.sql).toMatch(/\) AND EXISTS/);
    expect(all.sql).not.toMatch(/\) OR EXISTS/);
  });

  it('tag any + sources → 来源过滤下推到每个 EXISTS', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'tag', names: ['a', 'b'], match: 'any', sources: ['MANUAL'] }]),
    );
    expect((sql.sql.match(/tg->>'source' IN/g) ?? []).length).toBe(2);
    expect(sql.values).toContain('MANUAL');
  });

  it('purchase → 订单按 contactId/userId 双口径归人 + order_items 明细匹配 + 时间窗', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', productKeyword: '美白', withinDays: 30 }]),
    );
    expect(sql.sql).toMatch(
      /o\.contact_id = c\.id OR \(c\.user_id IS NOT NULL AND o\.user_id = c\.user_id\)/,
    );
    expect(sql.sql).toMatch(/FROM order_items oi/);
    expect(sql.sql).toMatch(/JOIN products p ON p\.id = oi\.product_id/);
    expect(sql.sql).toMatch(/NOT EXISTS \(SELECT 1 FROM order_items oi2/);
    expect(sql.sql).toMatch(/LEFT JOIN product_categories pc/);
    expect(sql.sql).toMatch(/'PAID', 'SHIPPED', 'COMPLETED'/);
    expect(sql.sql).toMatch(/interval '1 day'/);
    expect(sql.values).toContain('%美白%');
  });

  it('purchase 品类 → 同时兼容 Product.category 文本与 ProductCategory.name', () => {
    const sql = buildSegmentCondition(parse([{ type: 'purchase', category: '美白提亮' }]));
    expect(sql.sql).toMatch(/p\.category ILIKE/);
    expect(sql.sql).toMatch(/pc\.name ILIKE/);
  });

  it('purchase 不限商品 → 不 JOIN products、不产生空括号（兑换单不再被 INNER JOIN 排除）', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', exclude: true, withinDays: 90, minCount: 1 }]),
    );
    expect(sql.sql).not.toMatch(/AND \(\)/);
    expect(sql.sql).not.toMatch(/JOIN products p ON p\.id = o\.product_id/);
    expect(sql.sql).not.toMatch(/product_categories/);
    expect(sql.sql).toMatch(/< /);
    expect(sql.sql).toMatch(/interval '1 day'/);
  });

  it('purchase 订单来源/门店过滤 → source::text IN + store_id/attribution_store_id', () => {
    const sql = buildSegmentCondition(
      parse([
        {
          type: 'purchase',
          minCount: 2,
          orderSources: ['MINIAPP', 'STORE'],
          storeIds: ['store_1', 'store_2'],
        },
      ]),
    );
    expect(sql.sql).toMatch(/o\.source::text IN/);
    expect(sql.sql).toMatch(/o\.store_id IN/);
    expect(sql.sql).toMatch(/o\.attribution_store_id IN/);
    expect(sql.values).toEqual(expect.arrayContaining(['MINIAPP', 'STORE', 'store_1', 'store_2']));
  });

  it('purchase exclude=true → NOT 语义（< minCount）', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', category: '美白提亮', exclude: true }]),
    );
    expect(sql.sql).toMatch(/< /);
  });

  it('purchase maxCount → BETWEEN（新客/首购语义）', () => {
    const sql = buildSegmentCondition(
      parse([{ type: 'purchase', minCount: 1, maxCount: 1, withinDays: 30 }]),
    );
    expect(sql.sql).toMatch(/BETWEEN/);
  });

  it('purchase minOrderFen → 单笔金额下限（高客单语义）', () => {
    const sql = buildSegmentCondition(parse([{ type: 'purchase', minOrderFen: 10000 }]));
    expect(sql.sql).toMatch(/total_amount_fen >=/);
    expect(sql.values).toContain(10000);
  });

  it('paidAmount → 全渠道订单聚合口径（非 Contact.paidAmountFen 字段）', () => {
    const sql = buildSegmentCondition(parse([{ type: 'paidAmount', minFen: 50000 }]));
    expect(sql.sql).toMatch(/SUM\(o\.total_amount_fen - COALESCE\(o\.refund_amount_fen, 0\)\)/);
    expect(sql.sql).toMatch(
      /o\.contact_id = c\.id OR \(c\.user_id IS NOT NULL AND o\.user_id = c\.user_id\)/,
    );
    expect(sql.sql).not.toMatch(/c\.paid_amount_fen/);
    expect(sql.values).toContain(50000);
  });

  it('pointsBalance/totalPaidFen 未归并按 0 计（COALESCE 明确 NULL 语义）', () => {
    const sql = buildSegmentCondition(
      parse([
        { type: 'pointsBalance', min: 0 },
        { type: 'totalPaidFen', max: 10000 },
      ]),
    );
    expect(sql.sql).toMatch(/COALESCE\(u\.points_balance, 0\) >=/);
    expect(sql.sql).toMatch(/COALESCE\(u\.total_paid_fen, 0\) <=/);
  });

  it('storeBinding → channel_bindings ACTIVE 按 userId 关联，bound=false 取 NOT EXISTS', () => {
    const bound = buildSegmentCondition(
      parse([{ type: 'storeBinding', bound: true, storeIds: ['s1'], staffIds: ['st1'] }]),
    );
    expect(bound.sql).toMatch(/FROM channel_bindings cb/);
    expect(bound.sql).toMatch(/cb\.user_id = c\.user_id/);
    expect(bound.sql).toMatch(/cb\.status = 'ACTIVE'/);
    expect(bound.sql).toMatch(/cb\.store_id IN/);
    expect(bound.sql).toMatch(/cb\.store_staff_id IN/);
    const unbound = buildSegmentCondition(parse([{ type: 'storeBinding', bound: false }]));
    expect(unbound.sql).toMatch(/NOT EXISTS/);
  });

  it('utm / createdAt / coupon / memberLevel 编译形状', () => {
    const utm = buildSingleCondition({ type: 'utm', field: 'campaign', values: ['双十一'] });
    expect(utm.sql).toMatch(/c\.utm_campaign IN/);
    const created = buildSingleCondition({
      type: 'createdAt',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-06-01T00:00:00.000Z',
    });
    expect(created.sql).toMatch(/c\.created_at >=/);
    expect(created.sql).toMatch(/c\.created_at <=/);
    const redeemed = buildSingleCondition({
      type: 'coupon',
      state: 'REDEEMED',
      templateIds: ['tpl_1'],
      withinDays: 30,
    });
    expect(redeemed.sql).toMatch(/FROM coupons cp/);
    expect(redeemed.sql).toMatch(/cp\.contact_id = c\.id/);
    expect(redeemed.sql).toMatch(/cp\.template_id IN/);
    expect(redeemed.sql).toMatch(/cp\.redeemed_at >= now\(\)/);
    const unused = buildSingleCondition({ type: 'coupon', state: 'UNUSED' });
    expect(unused.sql).toMatch(/cp\.status = 'ISSUED'/);
    const level = buildSingleCondition({ type: 'memberLevel', levelIds: ['lv_1'] });
    expect(level.sql).toMatch(/u\.level_id IN/);
  });

  it('gender → 企微整型映射（MALE=1/FEMALE=2/UNKNOWN=0）', () => {
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'FEMALE' }])).values).toContain(2);
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'MALE' }])).values).toContain(1);
    expect(buildSegmentCondition(parse([{ type: 'gender', value: 'UNKNOWN' }])).values).toContain(
      0,
    );
  });

  it('lastActiveWithin → GREATEST(Contact.lastActiveAt, User.lastLoginAt) 口径；negate 取反向', () => {
    const active = buildSegmentCondition(parse([{ type: 'lastActiveWithin', days: 30 }]));
    expect(active.sql).toMatch(/GREATEST\(c\.last_active_at, u\."lastLoginAt"\) >= now\(\)/);
    const silent = buildSegmentCondition(
      parse([{ type: 'lastActiveWithin', days: 90, negate: true }]),
    );
    expect(silent.sql).toMatch(/GREATEST\(c\.last_active_at, u\."lastLoginAt"\) < now\(\)/);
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

  it('V2 条件组：顶层 OR + 嵌套 AND + tag any 正确编译（旧 filterSpec 仍走 AND 平面）', () => {
    const v2 = CustomerSegmentSpecSchema.parse({
      version: 2,
      root: {
        combinator: 'OR',
        children: [
          {
            combinator: 'AND',
            children: [
              { type: 'gender', value: 'FEMALE' },
              { type: 'purchase', productKeyword: '面霜', minCount: 1, exclude: false },
            ],
          },
          { type: 'tag', names: ['敏感肌', '干性肤质'], match: 'any' },
        ],
      },
    });
    const sql = buildSegmentCondition(v2);
    // 顶层 OR 连接 AND 子组与 tag 组；tag 内部 any 也是 OR
    expect(sql.sql).toMatch(/\) OR \(/);
    expect(sql.sql).toMatch(/c\.gender =/);
    expect(sql.values).toEqual(expect.arrayContaining([2, '%面霜%', '敏感肌', '干性肤质']));
  });

  it('同类型条件在 V2 中可重复（买过 A 且 买过 B）', () => {
    const v2 = CustomerSegmentSpecSchema.parse({
      version: 2,
      root: {
        combinator: 'AND',
        children: [
          { type: 'purchase', productKeyword: '面霜', minCount: 1, exclude: false },
          { type: 'purchase', productKeyword: '精华', minCount: 1, exclude: false },
        ],
      },
    });
    const sql = buildSegmentCondition(v2);
    expect((sql.sql.match(/FROM orders o/g) ?? []).length).toBe(2);
    expect(sql.values).toEqual(expect.arrayContaining(['%面霜%', '%精华%']));
  });

  it('buildMemberFromWhere 固定基表与 ARCHIVED 过滤', () => {
    const from = buildMemberFromWhere({ sql: 'c.gender = 2', values: [] } as never);
    expect(from.sql).toMatch(/FROM contacts c/);
    expect(from.sql).toMatch(/LEFT JOIN users u ON u\.id = c\.user_id/);
    expect(from.sql).toMatch(/c\.status <> 'ARCHIVED'/);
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
    const count = await service.countMembers({
      conditions: [{ type: 'gender', value: 'FEMALE' }],
    });
    expect(count).toBe(7);
    // tagged template mock：首参是外层模板静态 strings（嵌套 Sql 与插值不在其中）
    const sqlText = (prisma.$queryRaw.mock.calls[0][0] as unknown as string[]).join('');
    expect(sqlText).toMatch(/COUNT\(\*\)::int/);
    expect(() => service.parseSpec({ conditions: [{ type: 'age', value: 30 }] })).toThrow();
  });

  it('preview 返回三口径统计与数据质量 warnings（性别存量未回填）', async () => {
    const prisma: any = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: 'c1' }])
        .mockResolvedValueOnce([{ total: 10, reachableCount: 3, couponableCount: 4 }])
        .mockResolvedValueOnce([{ total: 10, known: 0 }]),
    };
    const service = new SegmentQueryService(prisma);
    const res = await service.preview({ conditions: [{ type: 'gender', value: 'FEMALE' }] }, 1, 5);
    expect(res.total).toBe(10);
    expect(res.reachableCount).toBe(3);
    expect(res.couponableCount).toBe(4);
    expect(res.items).toHaveLength(1);
    expect(res.warnings.some((w) => w.includes('性别回填'))).toBe(true);
  });

  it('memberUserIds 返回归并 userId 列表并带 total/truncated', async () => {
    const prisma: any = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ userId: 'u1' }, { userId: 'u2' }])
        .mockResolvedValueOnce([{ total: 5, reachableCount: 1, couponableCount: 5 }]),
    };
    const service = new SegmentQueryService(prisma);
    const res = await service.memberUserIds({
      conditions: [{ type: 'gender', value: 'FEMALE' }],
    });
    expect(res).toEqual({ userIds: ['u1', 'u2'], total: 5, truncated: true });
  });

  it('exportCsv 汇总行数/total/truncated 并输出带 BOM 的 CSV', async () => {
    const prisma: any = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([
          {
            contactId: 'c1',
            mergeStatus: 'MERGED',
            nickname: '王女士',
            gender: 2,
            phone: '13800000000',
            ownerName: '小美',
            tags: [{ name: '敏感肌', source: 'MANUAL' }],
            externalUserId: 'ext1',
            userId: 'u1',
            intentLevel: 'HIGH',
            paidTotalFen: 129600,
            pointsBalance: 100,
            lastActiveAt: new Date('2026-12-01T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
          },
        ])
        .mockResolvedValueOnce([{ total: 2, reachableCount: 1, couponableCount: 1 }]),
    };
    const service = new SegmentQueryService(prisma);
    const res = await service.exportCsv({ conditions: [{ type: 'gender', value: 'FEMALE' }] });
    expect(res.rowCount).toBe(1);
    expect(res.total).toBe(2);
    expect(res.truncated).toBe(true);
    expect(res.csv.startsWith('\uFEFF')).toBe(true);
    expect(res.csv).toContain('王女士');
    expect(res.csv).toContain('敏感肌');
    expect(res.csv).toContain('1296.00');
  });
});

describe('segment-export helpers', () => {
  it('csvCell 转义引号/逗号/换行并防公式注入', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-1', { formulaGuard: false })).toBe('-1');
    expect(csvCell(null)).toBe('');
  });

  it('buildSegmentCsv 输出表头+多行+去重标签', () => {
    const csv = buildSegmentCsv([
      {
        contactId: 'c1',
        mergeStatus: 'CONTACT_ONLY',
        nickname: null,
        gender: 0,
        phone: null,
        ownerName: null,
        tags: [{ name: 'A' }, { name: 'A' }, { name: 'B' }],
        externalUserId: null,
        userId: null,
        intentLevel: 'UNKNOWN',
        paidTotalFen: 0,
        pointsBalance: null,
        lastActiveAt: null,
        createdAt: null,
      },
    ]);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toContain('客户ID');
    expect(lines[1]).toContain('CONTACT_ONLY');
    expect(lines[1]).toContain('A、B');
  });

  it('sanitizeExportFilename 清理非法字符并保留中文', () => {
    const name = sanitizeExportFilename('分群/测试:1');
    expect(name).toMatch(/^分群_测试_1-\d{8}-\d{4}\.csv$/);
  });
});

describe('segment-warnings', () => {
  it('无 gender 条件不查库', async () => {
    const prisma: any = { $queryRaw: vi.fn() };
    const warnings = await buildSegmentWarnings(prisma, {
      conditions: [{ type: 'purchase', minCount: 1, exclude: false }],
    });
    expect(warnings).toEqual([]);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('gender 已知占比低 → 回填建议 warning', async () => {
    const prisma: any = { $queryRaw: vi.fn().mockResolvedValue([{ total: 100, known: 5 }]) };
    const warnings = await buildSegmentWarnings(prisma, {
      conditions: [{ type: 'gender', value: 'FEMALE' }],
    });
    expect(warnings[0]).toMatch(/5\/100/);
    expect(warnings[0]).toMatch(/gender-backfill/);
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
    const tagVocab: any = {
      listActiveForPrompt: vi.fn().mockResolvedValue(['美白', '干性肤质']),
    };
    const prisma: any = {
      $queryRaw: vi.fn().mockResolvedValue([{ total: 100, known: 0 }]),
    };
    const service = new SegmentCompileService(
      agentResolver,
      llmClient,
      industryContext,
      tagVocab,
      prisma,
    );
    return { service, agentResolver, llmClient, industryContext, tagVocab, prisma };
  }

  it('一次成功：返回 {name, spec, warnings, assumptions}；性别筛选追加存量回填 warning', async () => {
    const { service, llmClient } = makeService(async () => VALID_OUTPUT);
    const out = await service.compile('近期购买美白套装的女性客户');
    expect(out.name).toBe('美白女客');
    expect('conditions' in out.spec && out.spec.conditions).toHaveLength(2);
    expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
    expect(out.warnings[0]).toMatch(/性别回填/);
  });

  it('词表注入 prompt；词表外 tag names 追加 warnings', async () => {
    const output = JSON.stringify({
      name: '词表外标签群',
      spec: { conditions: [{ type: 'tag', names: ['美白', '幽灵词'] }] },
      warnings: [],
      assumptions: [],
    });
    const { service, llmClient } = makeService(async () => output);
    const out = await service.compile('美白客户');
    expect(out.warnings.some((w) => w.includes('幽灵词'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('美白'))).toBe(false);
    // 词表进了 system prompt
    const system = (llmClient.chatJson.mock.calls[0][0] as any).messages[0].content as string;
    expect(system).toMatch(/可用标签词表/);
    expect(system).toMatch(/生命周期语义映射表/);
    // 累计消费映射口径已纠正
    expect(system).toMatch(/累计消费.*paidAmount/);
  });

  it('词表取数失败 → 降级空表不阻塞编译', async () => {
    const output = JSON.stringify({
      name: 'x',
      spec: { conditions: [{ type: 'gender', value: 'FEMALE' }] },
      warnings: [],
      assumptions: [],
    });
    const { service } = makeService(async () => output);
    // 覆盖 listActiveForPrompt 抛错
    const broken: any = { listActiveForPrompt: vi.fn().mockRejectedValue(new Error('db down')) };
    (service as any).tagVocab = broken;
    const out = await service.compile('测试');
    expect(out.name).toBe('x');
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
    // 空词表：不注入词表段（## 段头）
    expect(system).not.toMatch(/## 可用标签词表/);
  });

  it('词表非空 → 注入【可用标签词表】段', () => {
    const msgs = buildCompileMessages('测试描述', '', undefined, ['美白', '干性肤质']);
    const system = msgs[0].content;
    expect(system).toMatch(/## 可用标签词表/);
    expect(system).toMatch(/美白、干性肤质/);
  });
});

describe('stripCodeFence', () => {
  it('剥离 ```json 围栏；纯 JSON 原样', () => {
    expect(stripCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}');
  });
});
