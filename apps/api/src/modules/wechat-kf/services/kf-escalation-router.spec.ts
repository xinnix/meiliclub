import { describe, expect, it } from 'vitest';
import { extractLeadingJsonObject } from './kf-escalation-router.service';

/**
 * extractLeadingJsonObject：LLM 输出清洗——提取首个平衡的 JSON 对象字面量。
 * 背景：交接摘要 chatJson 偶发在 JSON 后夹带说明文字（2026-10-15 实测
 * 「Unexpected non-whitespace character after JSON at position 554」），直接 JSON.parse 失败。
 */

describe('extractLeadingJsonObject', () => {
  it('纯 JSON 原样返回', () => {
    const s = '{"a":1,"b":"二"}';
    expect(extractLeadingJsonObject(s)).toBe(s);
  });

  it('JSON 后跟说明文字 → 截取到平衡的收括号', () => {
    const s = '{"a":1} 以上就是交接摘要，请查收。';
    expect(extractLeadingJsonObject(s)).toBe('{"a":1}');
  });

  it('JSON 前有前缀（markdown 栅栏/文字）→ 从首个 { 开始截取', () => {
    const s = '```json\n{"a":1}\n```';
    expect(extractLeadingJsonObject(s)).toBe('{"a":1}');
  });

  it('字符串内的括号/引号不参与深度计数', () => {
    const s = '{"k":"包含 } 和 { 以及 \\" 转义","n":2} 尾部垃圾';
    expect(extractLeadingJsonObject(s)).toBe('{"k":"包含 } 和 { 以及 \\" 转义","n":2}');
  });

  it('嵌套对象取最外层平衡点', () => {
    const s = '{"outer":{"inner":1}}尾';
    expect(extractLeadingJsonObject(s)).toBe('{"outer":{"inner":1}}');
  });

  it('无起始 { → 原样返回（让 JSON.parse 抛原始错误）', () => {
    expect(extractLeadingJsonObject('不是 JSON')).toBe('不是 JSON');
  });

  it('对象未闭合 → 返回从 { 起的剩余部分（让 JSON.parse 抛截断错误）', () => {
    expect(extractLeadingJsonObject('前缀 {"a":1')).toBe('{"a":1');
  });
});
