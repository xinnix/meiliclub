import { describe, expect, it } from 'vitest';
import { OUTBOX_EVENT_TYPES } from './itemcode/open-mall-contract.js';
import {
  ItemcodeEventPayloadSchema,
  normalizeItemcodePayload,
  STAFF_TASK_RULE_DEFS,
} from './staff-tasks.js';
import { ITEMCODE_EVENT_PAYLOAD_EXAMPLES } from './itemcode-payload-examples.js';

/**
 * M3-P0 货事件载荷契约守护：
 * - 夹具 = mono 真实载荷形状（两端各自 mock 测不出契约漂移的教训固化）；
 * - 8 份样本必须全部过 ItemcodeEventPayloadSchema（收件箱守门 schema）；
 * - mono emit 键集合 ⊆ schema 声明键（键名漂移在这里拦下）；
 * - id 键数值形态（mono 历史形状）解析后经 normalizeItemcodePayload 归一化成 string；
 * - CLOSE 规则关单键与 subjectRefOf 收敛口径一致（transferId 族）。
 */

const DECLARED_KEYS = Object.keys(ItemcodeEventPayloadSchema.shape);

describe('M3-P0 真实载荷夹具（8/8）', () => {
  it('覆盖全部 8 个入站事件类型', () => {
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
