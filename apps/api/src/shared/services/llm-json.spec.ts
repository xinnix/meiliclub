import { describe, expect, it } from 'vitest';
import { extractJsonPayload, extractLeadingJsonValue } from './llm-json';

// 用例自 kf-escalation-router.spec 的 extractLeadingJsonObject describe 迁移（2026-10-21 上浮共享层）
describe('extractLeadingJsonValue', () => {
  it('纯 JSON 原样返回', () => {
    const s = '{"a":1,"b":[2,3]}';
    expect(extractLeadingJsonValue(s)).toBe(s);
  });

  it('前缀夹带文字 → 提取首个对象', () => {
    const s = '好的，这是结果：{"a":1} 希望有帮助';
    expect(extractLeadingJsonValue(s)).toBe('{"a":1}');
  });

  it('围栏包裹 → 提取对象', () => {
    const s = '```json\n{"a":1}\n```';
    expect(extractLeadingJsonValue(s)).toBe('{"a":1}');
  });

  it('字符串内的 } { 与转义引号不影响平衡判断', () => {
    const s = '{"k":"包含 } 和 { 以及 \\" 转义","n":2}';
    expect(extractLeadingJsonValue(s)).toBe(s);
  });

  it('嵌套对象完整截取', () => {
    const s = '说明 {"outer":{"inner":1}} 尾部';
    expect(extractLeadingJsonValue(s)).toBe('{"outer":{"inner":1}}');
  });

  it('顶层数组也支持', () => {
    const s = '结果如下 [{"a":1},{"b":2}] 完毕';
    expect(extractLeadingJsonValue(s)).toBe('[{"a":1},{"b":2}]');
  });

  it('无括号文本返回 null（不可返回原文，交上层兜底）', () => {
    expect(extractLeadingJsonValue('不是 JSON')).toBeNull();
  });

  it('未闭合（截断）返回 null，不返回半截片段', () => {
    expect(extractLeadingJsonValue('前缀 {"a":1')).toBeNull();
  });
});

describe('extractJsonPayload', () => {
  it('纯 JSON 原样返回（零行为变化）', () => {
    const s = '{"variants":["a"],"hashtags":[]}';
    expect(extractJsonPayload(s)).toBe(s);
  });

  it('JSON 后尾随说明文字（本次事故形态）→ 提取首个 JSON 值', () => {
    const raw = '{"variants":["第一杯半价"],"hashtags":["上新"]}\n以上就是生成的文案，请查收。';
    expect(extractJsonPayload(raw)).toBe('{"variants":["第一杯半价"],"hashtags":["上新"]}');
  });

  it('markdown 围栏包裹 → 剥围栏', () => {
    expect(extractJsonPayload('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('空白 content 原样返回（kf_intent 依赖 parse 抛错触发重试）', () => {
    expect(extractJsonPayload('   \n  ')).toBe('   \n  ');
  });

  it('无括号纯文本原样返回（让调用方 parse 抛原始错误）', () => {
    expect(extractJsonPayload('模型拒答了')).toBe('模型拒答了');
  });

  it('截断的未闭合 JSON 原样返回（保留截断信号）', () => {
    const raw = '{"variants":["a"],"hashtags":';
    expect(extractJsonPayload(raw)).toBe(raw);
  });

  it('围栏内夹带尾随文字 → 围栏剥离失败后走括号提取', () => {
    const raw = '```json\n{"a":1}\n```\n备注：已按主题生成';
    expect(extractJsonPayload(raw)).toBe('{"a":1}');
  });
});
