import { describe, it, expect } from 'vitest';
import {
  CustomerSegmentSpecSchema,
  CustomerSegmentCompileOutputSchema,
  KfPipelineDocSchema,
  KF_DEFAULT_PIPELINE_STEPS,
  LoginSchema,
  RegisterSchema,
  RefreshTokenSchema,
  CreateUserSchema,
  UpdateUserSchema,
  CreateRoleSchema,
  UpdateRoleSchema,
  AssignRoleSchema,
  BatchAssignRolesSchema,
  ResetPasswordSchema,
  CreateLiveCodeSchema,
  UpdateLiveCodeSchema,
  SalesLlmResponseSchema,
  CopilotIntentAnalysisSchema,
  CopilotUserTagsSchema,
  CreateAgentProfileSchema,
  parseSalesLlmResponse,
  parseCopilotIntent,
  parseCopilotUserTags,
  CreateAgentTriggerSchema,
  UpdateAgentTriggerSchema,
  GenerateTaskRunOutputSchema,
  ProfileRefreshRunOutputSchema,
  SummaryReportRunOutputSchema,
  CreateContentStyleTemplateSchema,
  parseContentStyleTextConfig,
  parseContentStyleSnapshot,
  parseXhsVisualTheme,
} from './index';

const CreateStyleTemplateSafe = (v: unknown) => CreateContentStyleTemplateSchema.safeParse(v);

describe('Auth Schemas', () => {
  describe('LoginSchema', () => {
    it('accepts valid login', () => {
      expect(LoginSchema.parse({ username: 'admin', password: 'pass123' })).toEqual({
        username: 'admin',
        password: 'pass123',
      });
    });

    it('rejects empty username', () => {
      expect(() => LoginSchema.parse({ username: '', password: 'pass' })).toThrow();
    });

    it('rejects empty password', () => {
      expect(() => LoginSchema.parse({ username: 'admin', password: '' })).toThrow();
    });
  });

  describe('RegisterSchema', () => {
    it('accepts valid registration', () => {
      const result = RegisterSchema.parse({
        username: 'testuser',
        email: 'test@example.com',
        password: 'password123',
      });
      expect(result.username).toBe('testuser');
      expect(result.email).toBe('test@example.com');
    });

    it('rejects short username', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'ab', email: 'a@b.com', password: 'password123' }),
      ).toThrow();
    });

    it('rejects invalid email', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'test', email: 'invalid', password: 'password123' }),
      ).toThrow();
    });

    it('rejects short password', () => {
      expect(() =>
        RegisterSchema.parse({ username: 'test', email: 'a@b.com', password: 'short' }),
      ).toThrow();
    });
  });

  describe('RefreshTokenSchema', () => {
    it('accepts valid token', () => {
      expect(RefreshTokenSchema.parse({ refreshToken: 'abc123' })).toEqual({
        refreshToken: 'abc123',
      });
    });
  });
});

describe('User Management Schemas', () => {
  describe('CreateUserSchema', () => {
    it('accepts valid input', () => {
      const result = CreateUserSchema.parse({
        username: 'newuser',
        email: 'new@example.com',
        password: 'securepass123',
      });
      expect(result.username).toBe('newuser');
    });

    it('rejects short username', () => {
      expect(() =>
        CreateUserSchema.parse({ username: 'ab', email: 'a@b.com', password: 'password123' }),
      ).toThrow();
    });
  });

  describe('UpdateUserSchema', () => {
    it('accepts partial update', () => {
      expect(UpdateUserSchema.parse({ isActive: false })).toEqual({ isActive: false });
    });

    it('accepts empty object', () => {
      expect(UpdateUserSchema.parse({})).toEqual({});
    });
  });

  describe('AssignRoleSchema', () => {
    it('accepts valid input', () => {
      expect(AssignRoleSchema.parse({ userId: '1', roleId: '2' })).toEqual({
        userId: '1',
        roleId: '2',
      });
    });
  });

  describe('BatchAssignRolesSchema', () => {
    it('accepts arrays', () => {
      expect(BatchAssignRolesSchema.parse({ userIds: ['1', '2'], roleIds: ['3', '4'] })).toEqual({
        userIds: ['1', '2'],
        roleIds: ['3', '4'],
      });
    });
  });

  describe('ResetPasswordSchema', () => {
    it('accepts valid input', () => {
      expect(ResetPasswordSchema.parse({ userId: '1', newPassword: 'newpass123' })).toEqual({
        userId: '1',
        newPassword: 'newpass123',
      });
    });

    it('rejects short password', () => {
      expect(() => ResetPasswordSchema.parse({ userId: '1', newPassword: 'short' })).toThrow();
    });
  });
});

describe('Role Management Schemas', () => {
  describe('CreateRoleSchema', () => {
    it('accepts valid input with defaults', () => {
      const result = CreateRoleSchema.parse({ name: 'Editor', slug: 'editor' });
      expect(result.level).toBe(100);
    });

    it('rejects empty name', () => {
      expect(() => CreateRoleSchema.parse({ name: '', slug: 'editor' })).toThrow();
    });
  });

  describe('UpdateRoleSchema', () => {
    it('accepts partial update', () => {
      expect(UpdateRoleSchema.parse({ name: 'New Name' })).toEqual({ name: 'New Name' });
    });
  });
});

describe('LiveCode Schemas', () => {
  describe('CreateLiveCodeSchema', () => {
    it('accepts minimal input with defaults', () => {
      const result = CreateLiveCodeSchema.parse({ name: '618 包裹卡' });
      expect(result.state).toBeUndefined();
      expect(result.memberUserids).toEqual([]);
      expect(result.autoTags).toEqual([]);
    });

    it('normalizes string autoTags to objects', () => {
      const result = CreateLiveCodeSchema.parse({ name: '门店立牌', autoTags: ['来自门店'] });
      expect(result.autoTags).toEqual([{ name: '来自门店' }]);
    });

    it('accepts object autoTags as-is', () => {
      const result = CreateLiveCodeSchema.parse({
        name: '门店立牌',
        autoTags: [{ name: '来自门店', tagId: 'etTAG1' }],
      });
      expect(result.autoTags).toEqual([{ name: '来自门店', tagId: 'etTAG1' }]);
    });

    it('accepts welcomeStrategyId (nullable)', () => {
      expect(
        CreateLiveCodeSchema.parse({ name: '618 包裹卡', welcomeStrategyId: 'tpl1' })
          .welcomeStrategyId,
      ).toBe('tpl1');
      expect(UpdateLiveCodeSchema.parse({ welcomeStrategyId: null }).welcomeStrategyId).toBeNull();
    });

    it('rejects name over 50 chars', () => {
      expect(() => CreateLiveCodeSchema.parse({ name: 'x'.repeat(51) })).toThrow();
    });
  });

  describe('UpdateLiveCodeSchema', () => {
    it('normalizes string autoTags and accepts partial update', () => {
      const result = UpdateLiveCodeSchema.parse({ name: '新名称', autoTags: ['VIP'] });
      expect(result).toEqual({ name: '新名称', autoTags: [{ name: 'VIP' }] });
    });
  });
});

describe('LLM 出参契约 Schemas', () => {
  describe('SalesLlmResponseSchema', () => {
    it('合法全量出参原样通过', () => {
      const result = SalesLlmResponseSchema.safeParse({
        reply: '你好呀',
        newState: 'PRODUCT_MATCH',
        intentLevel: 'HIGH',
        sendPaymentLink: true,
        escalateToHuman: false,
        confidence: 0.85,
        recommendedProductId: 'SKU001',
        escalationReason: null,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.recommendedProductId).toBe('SKU001');
        expect(result.data.escalationReason).toBeUndefined();
      }
    });

    it('newState 白名单外 → GREETING', () => {
      const result = SalesLlmResponseSchema.parse({
        reply: 'x',
        newState: 'NONSENSE',
      });
      expect(result.newState).toBe('GREETING');
    });

    it('intentLevel 白名单外 → UNKNOWN', () => {
      const result = SalesLlmResponseSchema.parse({ reply: 'x', intentLevel: 'EXTREME' });
      expect(result.intentLevel).toBe('UNKNOWN');
    });

    it('confidence clamp [0,1]：1.5→1 / -0.2→0 / 非数字→0.5', () => {
      expect(SalesLlmResponseSchema.parse({ reply: 'x', confidence: 1.5 }).confidence).toBe(1);
      expect(SalesLlmResponseSchema.parse({ reply: 'x', confidence: -0.2 }).confidence).toBe(0);
      expect(
        SalesLlmResponseSchema.parse({ reply: 'x', confidence: 'high' as any }).confidence,
      ).toBe(0.5);
      expect(SalesLlmResponseSchema.parse({ reply: 'x' }).confidence).toBe(0.5);
    });

    it('布尔字段宽松收敛："yes"/1 → false（=== true 才为 true）', () => {
      const result = SalesLlmResponseSchema.parse({
        reply: 'x',
        sendPaymentLink: 'yes',
        escalateToHuman: 1,
      });
      expect(result.sendPaymentLink).toBe(false);
      expect(result.escalateToHuman).toBe(false);
    });

    it('reply 缺失/空串 → safeParse 失败（调用方 throw 走 fallback）', () => {
      expect(SalesLlmResponseSchema.safeParse({ newState: 'GREETING' }).success).toBe(false);
      expect(SalesLlmResponseSchema.safeParse({ reply: '' }).success).toBe(false);
    });

    it('parseSalesLlmResponse：成功返回恒有值契约，失败返回 null', () => {
      const ok = parseSalesLlmResponse({ reply: 'x', newState: 'NONSENSE', confidence: 2 });
      expect(ok).toEqual({
        reply: 'x',
        newState: 'GREETING',
        intentLevel: 'UNKNOWN',
        sendPaymentLink: false,
        escalateToHuman: false,
        confidence: 1,
        recommendedProductId: undefined,
        escalationReason: undefined,
        references: [],
      });
      expect(parseSalesLlmResponse({ newState: 'GREETING' })).toBeNull();
    });

    it('references：非 http(s) 项过滤、截断 5 条、缺省收敛空数组', () => {
      const parsed = parseSalesLlmResponse({
        reply: 'x',
        references: [
          'https://shop.example.com/a',
          'ftp://bad.example.com/b', // 非 http(s) → 过滤
          'not-a-url',
          'https://shop.example.com/c',
        ],
      });
      expect(parsed?.references).toEqual([
        'https://shop.example.com/a',
        'https://shop.example.com/c',
      ]);
      expect(parseSalesLlmResponse({ reply: 'x' })?.references).toEqual([]);
    });
  });

  describe('CopilotIntentAnalysisSchema', () => {
    it('合法出参通过，psychology clamp 保留原值', () => {
      const result = CopilotIntentAnalysisSchema.parse({
        category: 'OBJECTION_PRICE',
        psychology: { anxiety: 1.5, priceSensitivity: 0.8, trust: -0.2 },
      });
      expect(result.category).toBe('OBJECTION_PRICE');
      expect(result.psychology.anxiety).toBe(1);
      expect(result.psychology.priceSensitivity).toBe(0.8);
      expect(result.psychology.trust).toBe(0);
    });

    it('category 白名单外 → GENERAL', () => {
      expect(CopilotIntentAnalysisSchema.parse({ category: 'NONSENSE' }).category).toBe('GENERAL');
    });

    it('psychology 缺失/形状错误 → 全 0.5', () => {
      expect(CopilotIntentAnalysisSchema.parse({}).psychology).toEqual({
        anxiety: 0.5,
        priceSensitivity: 0.5,
        trust: 0.5,
      });
      expect(
        CopilotIntentAnalysisSchema.parse({ psychology: { anxiety: 'high' } }).psychology,
      ).toEqual({ anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 });
    });
  });

  describe('CopilotUserTagsSchema', () => {
    it('正常萃取 + 非字符串项过滤 + 12 字截断 + 最多 6 个', () => {
      const result = CopilotUserTagsSchema.parse({
        tags: ['咖啡爱好者', 42, null, '  注重品质  ', 'x'.repeat(20)],
      });
      expect(result.tags).toEqual(['咖啡爱好者', '注重品质', 'x'.repeat(12)]);
    });

    it('超过 6 个截断到 6 个', () => {
      const tags = Array.from({ length: 9 }, (_, i) => `标签${i}`);
      expect(CopilotUserTagsSchema.parse({ tags }).tags).toHaveLength(6);
    });

    it('非数组/缺失 → []', () => {
      expect(CopilotUserTagsSchema.parse({ tags: 'nope' }).tags).toEqual([]);
      expect(CopilotUserTagsSchema.parse({}).tags).toEqual([]);
    });
  });

  describe('CreateAgentProfileSchema（sceneKey 枚举收敛）', () => {
    it('5 个已知 sceneKey 通过', () => {
      for (const sceneKey of [
        'kf_reception',
        'welcome_msg',
        'copilot_copy',
        'contact_tags',
        'moment_post',
      ]) {
        expect(CreateAgentProfileSchema.safeParse({ sceneKey, name: 'x' }).success).toBe(true);
      }
    });

    it('未知 sceneKey（即使符合 snake_case）→ 拒绝', () => {
      expect(CreateAgentProfileSchema.safeParse({ sceneKey: 'new_scene', name: 'x' }).success).toBe(
        false,
      );
    });

    it('非法形状 sceneKey → 拒绝', () => {
      expect(CreateAgentProfileSchema.safeParse({ sceneKey: 'Bad-Key', name: 'x' }).success).toBe(
        false,
      );
    });
  });

  describe('parse 帮助函数（null 降级）', () => {
    it('parseCopilotIntent：合法返回恒有值契约，失败返回 null', () => {
      expect(parseCopilotIntent({ category: 'NONSENSE', psychology: { anxiety: 9 } })).toEqual({
        category: 'GENERAL',
        psychology: { anxiety: 1, priceSensitivity: 0.5, trust: 0.5 },
      });
      expect(parseCopilotIntent('not an object')).toBeNull();
    });

    it('parseCopilotUserTags：字段级失败降级 []，顶层结构非法返回 null', () => {
      expect(parseCopilotUserTags({ tags: ['a', 1, 'b'] })).toEqual(['a', 'b']);
      expect(parseCopilotUserTags({ tags: 'nope' })).toEqual([]); // 字段级 catch
      expect(parseCopilotUserTags('not an object')).toBeNull(); // 顶层结构非法
    });
  });
});

describe('KfPipelineDocSchema（接待管线契约）', () => {
  const doc = (steps: unknown[]) => ({ steps });

  it('默认管线（KF_DEFAULT_PIPELINE_STEPS）可通过校验并填充默认值', () => {
    const r = KfPipelineDocSchema.safeParse({ steps: KF_DEFAULT_PIPELINE_STEPS });
    expect(r.success).toBe(true);
    if (r.success) {
      // offTopicReply 位于 branch cases 内；defaults 填充后仍可寻址
      const branch = r.data.steps.find((s) => s.type === 'branch');
      const offTopic = branch?.type === 'branch' && branch.cases[0]?.steps[0];
      expect(offTopic).toMatchObject({ type: 'offTopicReply' });
      const queryFix = r.data.steps.find((s) => s.type === 'queryFix');
      expect(queryFix).toMatchObject({ enabled: false, historyWindow: 6, timeoutMs: 8000 });
    }
  });

  it('拒绝：generate / deliverReply / persistTurn 缺失或多于一个', () => {
    const base = [
      { type: 'intent' },
      { type: 'knowledgeRetrieve' },
      { type: 'generate', mode: 'toolLoopFirst' },
      { type: 'deliverReply' },
      { type: 'persistTurn' },
    ];
    for (const drop of ['generate', 'deliverReply', 'persistTurn']) {
      expect(
        KfPipelineDocSchema.safeParse(doc(base.filter((s) => (s as any).type !== drop))).success,
      ).toBe(false);
    }
    expect(KfPipelineDocSchema.safeParse(doc([...base, { type: 'persistTurn' }])).success).toBe(
      false,
    );
  });

  it('拒绝：顺序不满足 generate < deliverReply < persistTurn', () => {
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'intent' },
          { type: 'deliverReply' },
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'intent' },
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'persistTurn' },
          { type: 'deliverReply' },
        ]),
      ).success,
    ).toBe(false);
  });

  it('拒绝：branch 嵌套 branch、when 空数组、未知步骤类型', () => {
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'intent' },
          {
            type: 'branch',
            cases: [
              {
                when: ['CONSULT'],
                steps: [
                  {
                    type: 'branch',
                    cases: [{ when: ['SALES'], steps: [{ type: 'persistTurn' }] }],
                  },
                ],
              },
            ],
          },
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);

    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'branch', cases: [{ when: [], steps: [{ type: 'offTopicReply' }] }] },
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);

    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'magicStep' },
          { type: 'generate' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);
  });

  it('新步骤不变式：keywordScan ≤1 且在 generate 前；toolCall ≤3 且在 generate 前', () => {
    // 默认管线（keywordScan 前置版）仍通过
    expect(KfPipelineDocSchema.safeParse({ steps: KF_DEFAULT_PIPELINE_STEPS }).success).toBe(true);

    // keywordScan 在 generate 后 → 拒绝
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'keywordScan', keywords: ['转人工'] },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);

    // toolCall 第 4 个 → 拒绝
    const toolCalls = [1, 2, 3, 4].map((i) => ({ type: 'toolCall', tool: `tool_${i}` }));
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          ...toolCalls,
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);

    // 3 个 toolCall 合法
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          ...toolCalls.slice(0, 3),
          { type: 'generate', mode: 'toolLoopFirst' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(true);
  });

  it('拒绝：intent / queryFix 出现在 generate 之后或重复出现', () => {
    const late = (step: any) =>
      doc([
        { type: 'generate', mode: 'toolLoopFirst' },
        step,
        { type: 'deliverReply' },
        { type: 'persistTurn' },
      ]);
    expect(KfPipelineDocSchema.safeParse(late({ type: 'intent' })).success).toBe(false);
    expect(KfPipelineDocSchema.safeParse(late({ type: 'queryFix', enabled: true })).success).toBe(
      false,
    );
    expect(
      KfPipelineDocSchema.safeParse(
        doc([
          { type: 'intent' },
          { type: 'intent' },
          { type: 'generate' },
          { type: 'deliverReply' },
          { type: 'persistTurn' },
        ]),
      ).success,
    ).toBe(false);
  });
});

describe('AgentTrigger 契约（三期）', () => {
  it('三种 action 各自 create 合法（params 形状绑定 action）', () => {
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'GENERATE_TASK',
        name: '唤醒',
        schedule: 'HOURLY',
        params: { title: '跟进' },
      }).success,
    ).toBe(true);
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'PROFILE_REFRESH',
        name: '画像',
        schedule: 'DAILY_04',
        params: {},
      }).success,
    ).toBe(true);
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'SUMMARY_REPORT',
        name: '日报',
        schedule: 'DAILY_09',
      }).success,
    ).toBe(true);
  });

  it('action↔params 错配拒绝（GENERATE_TASK 缺必填 title）；schedule 枚举外拒绝', () => {
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'GENERATE_TASK',
        name: 'x',
        schedule: 'HOURLY',
        params: {},
      }).success,
    ).toBe(false);
    // SUMMARY_REPORT 收到多余键：zod 默认剥离（宽进严出，非错误）
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'SUMMARY_REPORT',
        name: 'x',
        schedule: 'HOURLY',
        params: { title: 't' },
      }).success,
    ).toBe(true);
    expect(
      CreateAgentTriggerSchema.safeParse({
        action: 'GENERATE_TASK',
        name: 'x',
        schedule: 'EVERY_10MIN',
        params: { title: 't' },
      }).success,
    ).toBe(false);
  });

  it('Update schema 拒绝改 action（字段被剥离，语义上不可改）', () => {
    const r = UpdateAgentTriggerSchema.safeParse({ enabled: false });
    expect(r.success).toBe(true);
    expect((r.data as { action?: string }).action).toBeUndefined();
  });

  it('RunOutput schemas round-trip', () => {
    expect(
      GenerateTaskRunOutputSchema.safeParse({ scanned: 3, created: 2, skippedExisting: 1 }).success,
    ).toBe(true);
    expect(
      ProfileRefreshRunOutputSchema.safeParse({ scanned: 5, refreshed: 4, failed: 1 }).success,
    ).toBe(true);
    expect(
      SummaryReportRunOutputSchema.safeParse({
        window: { since: '2026-10-11T00:00:00Z', until: '2026-10-12T00:00:00Z' },
        metrics: { orders: 12 },
        narrative: null,
      }).success,
    ).toBe(true);
  });
});

describe('风格模板契约（ContentStyleTemplate）', () => {
  it('parseContentStyleTextConfig：非法/缺字段 → 恒有值默认', () => {
    const cfg = parseContentStyleTextConfig(null);
    expect(cfg).toEqual({
      tone: '',
      audience: '',
      lengthPolicy: 'standard',
      emojiDensity: 'low',
      structurePreference: '',
      bannedElements: [],
    });
    expect(cfg.lengthPolicy).toBe('standard');
  });

  it('parseContentStyleTextConfig：合法输入保留 + 超长 clamp + 数组收敛', () => {
    const longTone = 'a'.repeat(400);
    const cfg = parseContentStyleTextConfig({
      tone: longTone,
      audience: '  C 端消费者  ',
      lengthPolicy: 'rich',
      emojiDensity: 'none',
      structurePreference: '结论前置',
      bannedElements: [' x ', 123, '', '绝对化断言'],
    });
    expect(cfg.tone.length).toBe(300);
    expect(cfg.audience).toBe('C 端消费者');
    expect(cfg.lengthPolicy).toBe('rich');
    expect(cfg.emojiDensity).toBe('none');
    expect(cfg.bannedElements).toEqual(['x', '绝对化断言']);
  });

  it('parseContentStyleTextConfig：非法枚举回默认', () => {
    const cfg = parseContentStyleTextConfig({ lengthPolicy: 'whatever', emojiDensity: 42 });
    expect(cfg.lengthPolicy).toBe('standard');
    expect(cfg.emojiDensity).toBe('low');
  });

  it('parseContentStyleSnapshot：合法快照解析（textConfig 宽容收敛）', () => {
    const snap = parseContentStyleSnapshot({
      templateId: 'tpl1',
      templateName: '暖调杂志',
      visualTheme: 'WARM_MAGAZINE',
      textConfig: { tone: '闺蜜口吻' },
      snapshottedAt: '2026-10-22T00:00:00.000Z',
    });
    expect(snap).not.toBeNull();
    expect(snap!.templateId).toBe('tpl1');
    expect(snap!.visualTheme).toBe('WARM_MAGAZINE');
    expect(snap!.textConfig.tone).toBe('闺蜜口吻');
    expect(snap!.textConfig.lengthPolicy).toBe('standard');
  });

  it('parseContentStyleSnapshot：非对象/非法输入 → null；未知主题回默认', () => {
    expect(parseContentStyleSnapshot(null)).toBeNull();
    expect(parseContentStyleSnapshot('x')).toBeNull();
    const snap = parseContentStyleSnapshot({ templateId: 't', visualTheme: 'NOPE' });
    expect(snap).not.toBeNull();
    expect(snap!.visualTheme).toBe('CLASSIC_BLUE');
    expect(snap!.templateId).toBe('t');
  });

  it('parseXhsVisualTheme：非法 → CLASSIC_BLUE', () => {
    expect(parseXhsVisualTheme('WARM_MAGAZINE')).toBe('WARM_MAGAZINE');
    expect(parseXhsVisualTheme(undefined)).toBe('CLASSIC_BLUE');
    expect(parseXhsVisualTheme(42)).toBe('CLASSIC_BLUE');
  });

  it('CreateContentStyleTemplateSchema：必填校验与默认值', () => {
    const ok = {
      name: '测试模板',
      visualTheme: 'CLASSIC_BLUE',
      textConfig: { tone: '口吻' },
    };
    const r = CreateStyleTemplateSafe(ok);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.textConfig.lengthPolicy).toBe('standard');
      expect(r.data.status).toBe('ACTIVE');
    }
    expect(
      CreateStyleTemplateSafe({ visualTheme: 'CLASSIC_BLUE', textConfig: { tone: 'x' } }).success,
    ).toBe(false);
    expect(
      CreateStyleTemplateSafe({ name: 'x', visualTheme: 'NOPE', textConfig: { tone: 'x' } })
        .success,
    ).toBe(false);
    expect(
      CreateStyleTemplateSafe({ name: 'x', visualTheme: 'CLASSIC_BLUE', textConfig: {} }).success,
    ).toBe(false);
  });
});

describe('Customer Segment DSL (F11)', () => {
  const ok = {
    conditions: [
      { type: 'purchase', productKeyword: '美白', withinDays: 30, minCount: 1, exclude: false },
      { type: 'gender', value: 'FEMALE' },
    ],
  };

  it('合法 spec 通过（AND 平面条件）', () => {
    const r = CustomerSegmentSpecSchema.safeParse(ok);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.conditions).toHaveLength(2);
    }
  });

  it('tag 条件缺省 match/sources 有默认', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [{ type: 'tag', names: ['干性肤质'] }],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.conditions[0]).toMatchObject({ match: 'any' });
    }
  });

  it('同 type 重复拒绝', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [
        { type: 'gender', value: 'FEMALE' },
        { type: 'gender', value: 'MALE' },
      ],
    });
    expect(r.success).toBe(false);
  });

  it('purchase 不限商品通过（生命周期语义）', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [{ type: 'purchase', withinDays: 30 }],
    });
    expect(r.success).toBe(true);
  });

  it('purchase exclude=true 带 maxCount 拒绝（未购买者无单数可言）', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [{ type: 'purchase', exclude: true, maxCount: 2 }],
    });
    expect(r.success).toBe(false);
  });

  it('purchase minCount > maxCount 拒绝', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [{ type: 'purchase', minCount: 5, maxCount: 2 }],
    });
    expect(r.success).toBe(false);
  });

  it('tag sources 空数组拒绝（Prisma.join([]) 防御）', () => {
    const r = CustomerSegmentSpecSchema.safeParse({
      conditions: [{ type: 'tag', names: ['美白'], sources: [] }],
    });
    expect(r.success).toBe(false);
  });

  it('paidAmount 缺 min/max 拒绝', () => {
    const r = CustomerSegmentSpecSchema.safeParse({ conditions: [{ type: 'paidAmount' }] });
    expect(r.success).toBe(false);
  });

  it('conditions 空数组拒绝', () => {
    expect(CustomerSegmentSpecSchema.safeParse({ conditions: [] }).success).toBe(false);
  });

  it('白名单外 type 拒绝（含 mergeStatus=USER_ONLY 与不存在的 age）', () => {
    expect(
      CustomerSegmentSpecSchema.safeParse({
        conditions: [{ type: 'mergeStatus', values: ['USER_ONLY'] }],
      }).success,
    ).toBe(false);
    expect(
      CustomerSegmentSpecSchema.safeParse({ conditions: [{ type: 'age', value: 30 }] }).success,
    ).toBe(false);
  });

  it('编译出参 warnings/assumptions 缺省 catch 为空数组', () => {
    const r = CustomerSegmentCompileOutputSchema.safeParse({
      name: '美白女客',
      spec: ok,
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.warnings).toEqual([]);
      expect(r.data.assumptions).toEqual([]);
    }
  });
});
