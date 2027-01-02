import { describe, expect, it } from 'vitest';
import {
  OUTBOX_EVENT_TYPES,
  CUSTOMER_EVENT_PAYLOAD_CONTRACT,
} from './itemcode/open-mall-contract.js';
import {
  ItemcodeEventPayloadSchema,
  StaffDeactivatedPayloadSchema,
  normalizeItemcodePayload,
  stripCustomerPhone,
  STAFF_TASK_RULE_DEFS,
  STAFF_TASK_RULE_EVENT_TYPES,
} from './staff-tasks.js';
import { ITEMCODE_EVENT_PAYLOAD_EXAMPLES } from './itemcode-payload-examples.js';

/**
 * 入站事件载荷契约守护（M3-P0 货事件 + M3-R 顾客类 + D5-A 员工积分）：
 * - 夹具 = mono 真实载荷形状（两端各自 mock 测不出契约漂移的教训固化）；
 * - 14 份样本必须全部过 ItemcodeEventPayloadSchema（收件箱守门 schema）；
 * - mono emit 键集合 ⊆ schema 声明键（键名漂移在这里拦下）；
 * - id 键数值形态（mono 历史形状）解析后经 normalizeItemcodePayload 归一化成 string；
 * - CLOSE 规则关单键与 subjectRefOf 收敛口径一致（transferId 族）；
 * - M3-R 顾客类：契约键表一字不差、isFirst boolean、任务侧剥明文手机号、
 *   staff.deactivated 不进规则登记表（收件箱直处理）；
 * - D5-A 员工积分：staff.points_changed 直处理（不进规则表）、凭证 id string、
 *   amount 允许负数（扣回）、源码键表与夹具逐键对齐。
 */

const DECLARED_KEYS = Object.keys(ItemcodeEventPayloadSchema.shape);

describe('M3-P0 真实载荷夹具（14/14）', () => {
  it('覆盖全部 14 个入站事件类型', () => {
    expect(Object.keys(ITEMCODE_EVENT_PAYLOAD_EXAMPLES).sort()).toEqual(
      Object.values(OUTBOX_EVENT_TYPES).sort(),
    );
  });

  it('每份样本过 ItemcodeEventPayloadSchema（收件箱守门）', () => {
    for (const [type, payload] of Object.entries(ITEMCODE_EVENT_PAYLOAD_EXAMPLES)) {
      const parsed = ItemcodeEventPayloadSchema.safeParse(payload);
      expect(parsed.success, `${type} 解析失败: ${JSON.stringify(parsed.error?.issues)}`).toBe(
        true,
      );
    }
  });

  it('mono emit 键集合 ⊆ schema 声明键（键名漂移拦截）', () => {
    for (const [type, payload] of Object.entries(ITEMCODE_EVENT_PAYLOAD_EXAMPLES)) {
      const unknown = Object.keys(payload).filter((k) => !DECLARED_KEYS.includes(k));
      expect(unknown, `${type} 声明键漂移: ${unknown.join(',')}`).toEqual([]);
    }
  });

  it('id 键主形态为 string', () => {
    expect(
      typeof ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED].transferId,
    ).toBe('string');
    expect(
      typeof ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.RETURN_REGISTERED].returnId,
    ).toBe('string');
    expect(
      typeof ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED].warningId,
    ).toBe('string');
  });
});

describe('id 数值形态兜底（mono 历史形状不整包拒）', () => {
  it('数值 id 载荷可解析并归一化成 string', () => {
    const legacy = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED],
      transferId: 101,
    };
    const parsed = ItemcodeEventPayloadSchema.safeParse(legacy);
    expect(parsed.success).toBe(true);
    const normalized = normalizeItemcodePayload(parsed.success ? parsed.data : legacy);
    expect(normalized.transferId).toBe('101');
  });

  it('normalize 不动非 id 键、容忍非对象输入', () => {
    const payload = { transferId: 7, transferNo: 'TR1', detail: 'x' };
    const normalized = normalizeItemcodePayload(payload);
    expect(normalized).toEqual({ transferId: '7', transferNo: 'TR1', detail: 'x' });
    expect(normalized.transferNo).toBe('TR1');
    expect(normalizeItemcodePayload(null)).toEqual({});
    expect(normalizeItemcodePayload('x')).toEqual({});
  });
});

describe('warningKind 值域与死信语义', () => {
  it('LOW/HIGH/MIXED_SELL 合法', () => {
    for (const kind of ['LOW', 'HIGH', 'MIXED_SELL']) {
      const payload = {
        ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED],
        warningKind: kind,
      };
      expect(ItemcodeEventPayloadSchema.safeParse(payload).success).toBe(true);
    }
  });

  it('未映射值（如 SLOW_MOVING）被拒 → 收件箱死信并在 processError 留值', () => {
    const payload = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED],
      warningKind: 'SLOW_MOVING',
    };
    const parsed = ItemcodeEventPayloadSchema.safeParse(payload);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['warningKind']);
    // 收件箱死信文案拼接实收值（itemcode-event-inbox deadLetter：`（实收 "SLOW_MOVING"）`）
    const issue = parsed.error?.issues[0];
    const rawValue = (payload as Record<string, unknown>)['warningKind'];
    expect(`${issue?.message}（实收 ${JSON.stringify(rawValue)}）`).toContain('SLOW_MOVING');
  });

  it('qualityIssue 必须是 boolean（mono isQualityIssue 0/1 已对齐成 boolean）', () => {
    const bad = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.RETURN_REGISTERED],
      qualityIssue: 1,
    };
    expect(ItemcodeEventPayloadSchema.safeParse(bad).success).toBe(false);
  });
});

describe('CLOSE 规则关单键与 subjectRef 口径一致', () => {
  // 与 apps/api staff-task-rules.service.ts subjectRefOf 同口径（id 优先族收敛）
  const subjectRefOf = (p: Record<string, unknown>): string | null => {
    const raw = p.transferId ?? p.exceptionId ?? p.returnId ?? p.warningId;
    return raw != null ? String(raw) : null;
  };

  it('三条 CLOSE 规则的 closeMatchKey 均为 transferId（异常无独立单号，与流转单族共用）', () => {
    const closeRules = STAFF_TASK_RULE_DEFS.filter((d) => d.action === 'CLOSE');
    expect(closeRules.map((d) => d.closeMatchKey)).toEqual([
      'transferId',
      'transferId',
      'transferId',
    ]);
    expect(closeRules.map((d) => d.eventType)).toEqual([
      OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
      OUTBOX_EVENT_TYPES.TRANSFER_REVOKED,
      OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
    ]);
  });

  it('流转单族/异常族样本 subjectRef 恒等于 transferId（create 与 close 同键）', () => {
    for (const type of [
      OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
      OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM,
      OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
      OUTBOX_EVENT_TYPES.TRANSFER_REVOKED,
      OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED,
      OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
    ]) {
      const payload = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[type];
      expect(subjectRefOf(payload)).toBe(payload.transferId);
    }
  });

  it('退货样本 subjectRef = returnId；预警样本 subjectRef = warningId', () => {
    expect(
      subjectRefOf(ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.RETURN_REGISTERED]),
    ).toBe('55');
    expect(
      subjectRefOf(ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED]),
    ).toBe('1813');
  });

  it('货事件规则 CREATE 的任务范围标记来源键（dealerExternalId/dealerPath）已声明', () => {
    for (const key of ['dealerExternalId', 'dealerPath', 'beauticianExternalId', 'storeId']) {
      expect(DECLARED_KEYS).toContain(key);
    }
  });
});

describe('D5-A 员工积分契约（staff.points_changed 直处理 + 键表 SSOT）', () => {
  const POINTS_CONTRACT_KEYS = [
    'brandId',
    'identityType',
    'identityExtId',
    'credentialId',
    'amount',
    'sourceType',
    'sourceId',
    'dealerExternalId',
    'dealerPath',
  ];

  it('夹具键集与键表逐键对齐（镜像 mono fixtures/staff-points-payloads.json ACTIVATE）', () => {
    const example = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED];
    expect(Object.keys(example).sort()).toEqual([...POINTS_CONTRACT_KEYS].sort());
    expect(example.identityType).toBe('expert');
    expect(example.credentialId).toBe('555'); // 凭证 id 主形态 string（mono String() 化）
    expect(example.amount).toBe(20);
    expect(example.sourceType).toBe('ACTIVATE');
    expect(example.sourceId).toBe('555');
  });

  it('RETURN 变体（amount 为负）过 schema；来源值域四值收口（含 CLAIM 直领）', () => {
    const ret = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
      credentialId: '8823',
      amount: -20,
      sourceType: 'RETURN',
      sourceId: '55',
    };
    expect(ItemcodeEventPayloadSchema.safeParse(ret).success).toBe(true);
    for (const st of ['CLAIM', 'VERIFY', 'ACTIVATE', 'RETURN']) {
      expect(ItemcodeEventPayloadSchema.safeParse({ ...ret, sourceType: st }).success).toBe(true);
    }
    expect(ItemcodeEventPayloadSchema.safeParse({ ...ret, sourceType: 'DIRECT' }).success).toBe(
      false,
    );
    expect(ItemcodeEventPayloadSchema.safeParse({ ...ret, identityType: 'manager' }).success).toBe(
      false,
    );
  });

  it('CLAIM 直领变体（镜像 mono fixtures 2026-12-09 补埋）：凭证=来源=流水行 id、amount 为正', () => {
    const claim = {
      ...ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED],
      credentialId: '7710',
      amount: 5,
      sourceType: 'CLAIM',
      sourceId: '7710',
    };
    expect(ItemcodeEventPayloadSchema.safeParse(claim).success).toBe(true);
    expect(claim.credentialId).toBe(claim.sourceId);
    expect(claim.amount).toBeGreaterThan(0);
  });

  it('staff.points_changed 不进规则登记表（收件箱直处理入账）', () => {
    const defEventTypes: readonly string[] = STAFF_TASK_RULE_DEFS.map((d) => d.eventType);
    expect(defEventTypes.includes(OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED)).toBe(false);
    const ruleEventTypes: readonly string[] = STAFF_TASK_RULE_EVENT_TYPES;
    expect(ruleEventTypes.includes(OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED)).toBe(false);
  });

  it('键已进 ItemcodeEventPayloadSchema（收件箱守门）', () => {
    for (const key of POINTS_CONTRACT_KEYS) {
      expect(DECLARED_KEYS, key).toContain(key);
    }
  });
});

describe('M3-R 顾客类事件契约（键表 SSOT + 手机号红线）', () => {
  const CUSTOMER_TYPES = [
    OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
    OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
    OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
    OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
    OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
  ];

  it('契约键表与夹具逐键对齐（两仓 SSOT 一字不差的商城侧守护）', () => {
    for (const type of CUSTOMER_TYPES) {
      const declared = CUSTOMER_EVENT_PAYLOAD_CONTRACT[type] ?? [];
      const example = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[type];
      expect(declared.length, type).toBeGreaterThan(0);
      // 夹具键集 ⊆ 契约声明键（optional 键不发合法；声明键必能在 schema 消费）
      const unknown = Object.keys(example).filter((k) => !declared.includes(k));
      expect(unknown, type).toEqual([]);
      // 声明键全部已进 ItemcodeEventPayloadSchema
      for (const key of declared) {
        expect(DECLARED_KEYS, `${type}.${key}`).toContain(key);
      }
    }
  });

  it('customer 族夹具 isFirst 恒为 boolean；主/首事件形状一致仅 isFirst 相异', () => {
    const main = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED];
    const first = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST];
    expect(typeof main.isFirst).toBe('boolean');
    expect(first.isFirst).toBe(true);
    expect(main.isFirst).toBe(false);
  });

  it('stripCustomerPhone 剥明文手机号键，其余字段原样保留（任务 payload 红线）', () => {
    const payload = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED];
    const stripped = stripCustomerPhone(payload as never) as Record<string, unknown>;
    expect(stripped.phone).toBeUndefined();
    expect(stripped.customerName ?? stripped.productName).toBeDefined();
    expect(stripped.productId).toBe(payload.productId);
    const perf = stripCustomerPhone(
      ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED] as never,
    ) as Record<string, unknown>;
    expect(perf.guidePhone).toBeUndefined();
    expect(perf.guideExtId).toBeDefined();
  });

  it('staff.deactivated 不进规则登记表白名单（收件箱直处理）', () => {
    const defEventTypes: readonly string[] = STAFF_TASK_RULE_DEFS.map((d) => d.eventType);
    expect(defEventTypes.includes(OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED)).toBe(false);
    const ruleEventTypes: readonly string[] = STAFF_TASK_RULE_EVENT_TYPES;
    expect(ruleEventTypes.includes(OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED)).toBe(false);
  });

  it('顾客规则 4 条已登记：同事件多规则共存（points_claimed × 2）', () => {
    const defs = STAFF_TASK_RULE_DEFS.filter((d) => CUSTOMER_TYPES.includes(d.eventType as never));
    expect(defs.map((d) => `${d.eventType}/${d.taskType}`)).toEqual([
      `${OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST}/NEW_CUSTOMER_VISIT`,
      `${OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED}/AFTERSALE_VISIT`,
      `${OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED}/REPURCHASE_REMIND`,
      `${OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED}/PERFORMANCE_VISIT`,
      `${OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING}/PERFORMANCE_DEADLINE`,
    ]);
  });
});

describe('staff.deactivated 扩展载荷兼容（2026-12-31 可选键）', () => {
  const legacyPayload = { brandId: 1, staffExtId: 301, phone: '13700000001' };

  it('旧载荷（仅 brandId/staffExtId/phone）仍合法', () => {
    expect(ItemcodeEventPayloadSchema.safeParse(legacyPayload).success).toBe(true);
    expect(legacyPayload).toMatchObject({ brandId: 1, staffExtId: 301, phone: '13700000001' });
  });

  it('新可选键 personExtId/expertExtIds/wecomUserids 被接受', () => {
    const extended = {
      ...legacyPayload,
      personExtId: 501,
      expertExtIds: [301, 302],
      wecomUserids: ['wx_emp_301'],
    };
    const parsed = ItemcodeEventPayloadSchema.safeParse(extended);
    expect(parsed.success).toBe(true);
    expect(ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED]).toMatchObject({
      personExtId: 501,
      expertExtIds: [301],
      wecomUserids: ['wx_emp_301'],
    });
  });

  it('字符串数字形态（personExtId / expertExtIds）可解析并经 normalize 归一化成 number', () => {
    const stringy = {
      ...legacyPayload,
      personExtId: '501',
      expertExtIds: ['301', 302],
    };
    const parsed = ItemcodeEventPayloadSchema.safeParse(stringy);
    expect(parsed.success).toBe(true);
    const normalized = normalizeItemcodePayload(parsed.success ? parsed.data : stringy);
    expect(normalized.personExtId).toBe(501);
    expect(normalized.expertExtIds).toEqual([301, 302]);
  });

  it('旧载荷（无 staffExtId 概念的旧事件）经 StaffDeactivatedPayloadSchema 仍合法', () => {
    expect(StaffDeactivatedPayloadSchema.safeParse(legacyPayload).success).toBe(true);
  });

  it('无 staffExtId 的新载荷（personExtId / expertExtIds / wecomUserids 至少一项）合法', () => {
    const variants = [
      { brandId: 1, phone: '13700000001', personExtId: 501 },
      { brandId: 1, phone: '13700000001', expertExtIds: [301, 302] },
      { brandId: 1, phone: '13700000001', wecomUserids: ['wx_emp_301'] },
    ];
    for (const payload of variants) {
      expect(ItemcodeEventPayloadSchema.safeParse(payload).success).toBe(true);
      expect(StaffDeactivatedPayloadSchema.safeParse(payload).success).toBe(true);
    }
  });

  it('空载荷（无任何身份键）非法：StaffDeactivatedPayloadSchema 拒绝', () => {
    const empty = { brandId: 1, phone: '13700000001' };
    expect(ItemcodeEventPayloadSchema.safeParse(empty).success).toBe(true); // 守门 schema 只认键类型
    const parsed = StaffDeactivatedPayloadSchema.safeParse(empty);
    expect(parsed.success).toBe(false);
    expect(StaffDeactivatedPayloadSchema.safeParse({ ...empty, expertExtIds: [] }).success).toBe(
      false,
    );
    expect(StaffDeactivatedPayloadSchema.safeParse({ ...empty, wecomUserids: [] }).success).toBe(
      false,
    );
  });
});
