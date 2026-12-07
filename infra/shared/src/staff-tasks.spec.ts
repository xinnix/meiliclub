import { describe, expect, it } from 'vitest';
import {
  AgentProfileSceneKeySchema,
  EVENT_CATALOG,
  ITEMCODE_EVENT_ALIASES,
  ITEMCODE_EVENT_TYPES,
  LlmSceneKeyLabels,
  STAFF_LOCAL_RULE_EVENTS,
  STAFF_TASK_RULE_DEFS,
  normalizeItemcodeEventType,
} from './index.js';

/**
 * D1 契约守护（推进计划 §六 陷阱 2/3/9）：
 * - 货事件类型必须先登记进 EVENT_CATALOG，否则 EventService.emit 静默丢弃；
 * - 新场景 key 三处（枚举 / 对照表 / seed）齐全；
 * - 规范键 = OUTBOX_EVENT_TYPES，itemcode.* 约定名只作兼容别名。
 */
describe('D1 事件目录登记（陷阱 2：未登记静默丢弃）', () => {
  it('八条规范货事件键全部登记', () => {
    for (const type of ITEMCODE_EVENT_TYPES) {
      expect(EVENT_CATALOG[type], `缺登记: ${type}`).toBeDefined();
      expect(EVENT_CATALOG[type].source).toBe('itemcode');
    }
  });

  it('六条 itemcode.* 任务书约定名也全部登记（跨仓兼容，不静默丢弃）', () => {
    for (const type of Object.keys(ITEMCODE_EVENT_ALIASES)) {
      expect(EVENT_CATALOG[type], `缺登记: ${type}`).toBeDefined();
    }
  });

  it('本地两条顾客事件仍在目录内（立即生效）', () => {
    for (const type of STAFF_LOCAL_RULE_EVENTS) {
      expect(EVENT_CATALOG[type]).toBeDefined();
    }
  });

  it('别名归一化到规范键；规范键直通；未知返回 null', () => {
    expect(normalizeItemcodeEventType('itemcode.transfer.dispatched')).toBe('transfer.dispatched');
    expect(normalizeItemcodeEventType('transfer.dispatched')).toBe('transfer.dispatched');
    expect(normalizeItemcodeEventType('itemcode.return.registered')).toBe('return.registered');
    expect(normalizeItemcodeEventType('unknown.event')).toBeNull();
  });

  it('规则白名单 = 本地两条 + 八条规范键，事件类型唯一', () => {
    const keys = STAFF_TASK_RULE_DEFS.map((d) => d.eventType);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of [...STAFF_LOCAL_RULE_EVENTS, ...ITEMCODE_EVENT_TYPES]) {
      expect(keys).toContain(t);
    }
    // 别名不单独建规则行（入口归一化）
    for (const alias of Object.keys(ITEMCODE_EVENT_ALIASES)) expect(keys).not.toContain(alias);
  });
});

describe('D1 场景 key 三处登记（陷阱 3）', () => {
  it('staff_today / staff_script 在场景枚举内', () => {
    expect(AgentProfileSceneKeySchema.safeParse('staff_today').success).toBe(true);
    expect(AgentProfileSceneKeySchema.safeParse('staff_script').success).toBe(true);
  });

  it('对照表 LlmSceneKeyLabels 覆盖每个场景键', () => {
    for (const key of AgentProfileSceneKeySchema.options) {
      expect(LlmSceneKeyLabels[key], `缺标签: ${key}`).toBeTruthy();
    }
    expect(LlmSceneKeyLabels.staff_today).toBe('员工端早报');
  });
});
