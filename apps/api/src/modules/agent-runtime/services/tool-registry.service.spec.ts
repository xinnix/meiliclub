import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ToolRegistryService } from './tool-registry.service';
import type { AgentToolDef } from '../tools/types';

function makeDef(overrides: Partial<AgentToolDef> = {}): AgentToolDef {
  return {
    name: 'demo_tool',
    label: '演示',
    platform: 'meiliclub',
    description: '演示工具',
    inputSchema: z.object({ q: z.string() }),
    execute: async (args) => ({ echo: args as Record<string, unknown> }),
    ...overrides,
  };
}

describe('ToolRegistryService', () => {
  let registry: ToolRegistryService;
  const ctx = { adminId: 'admin_1' };

  beforeEach(() => {
    registry = new ToolRegistryService();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('register/list：登记后可枚举；重名拒绝', () => {
    registry.register([makeDef(), makeDef({ name: 'another' })]);
    expect(registry.list().map((d) => d.name)).toEqual(['demo_tool', 'another']);
    expect(() => registry.register([makeDef()])).toThrow('工具名重复: demo_tool');
  });

  it('toToolSpecs：输出 OpenAI function 规格（zod → JSON Schema）', () => {
    registry.register([makeDef()]);
    const specs = registry.toToolSpecs();
    expect(specs[0].type).toBe('function');
    expect(specs[0].function.name).toBe('demo_tool');
    const params = specs[0].function.parameters as any;
    expect(params.type).toBe('object');
    expect(params.properties.q.type).toBe('string');
  });

  it('execute：入参校验失败 → isError 结果（不 throw 断流）', async () => {
    registry.register([makeDef()]);
    const r = await registry.execute('demo_tool', { q: 123 }, ctx);
    expect(r.ok).toBe(false);
    expect(r.result.isError).toBe(true);
    expect(r.content).toContain('参数校验失败');
  });

  it('execute：未知工具 → isError 结果', async () => {
    const r = await registry.execute('nope', {}, ctx);
    expect(r.ok).toBe(false);
    expect(r.content).toContain('未知工具');
  });

  it('execute：成功 → content 为 JSON 字符串 + 结构化 result', async () => {
    registry.register([makeDef()]);
    const r = await registry.execute('demo_tool', { q: 'hi' }, ctx);
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.content)).toEqual({ echo: { q: 'hi' } });
    expect(r.result).toEqual({ echo: { q: 'hi' } });
  });

  it('execute：工具抛错 → isError 结果（错误消息透传给 LLM）', async () => {
    registry.register([
      makeDef({
        execute: async () => {
          throw new Error('db down');
        },
      }),
    ]);
    const r = await registry.execute('demo_tool', { q: 'x' }, ctx);
    expect(r.ok).toBe(false);
    expect(r.content).toContain('db down');
  });

  it('toToolSpecs(allow)：白名单过滤；undefined/省略 = 全量（存量行为）', () => {
    registry.register([makeDef(), makeDef({ name: 'other_tool' })]);
    expect(registry.toToolSpecs().map((s) => s.function.name)).toEqual(['demo_tool', 'other_tool']);
    expect(registry.toToolSpecs(['other_tool']).map((s) => s.function.name)).toEqual([
      'other_tool',
    ]);
    expect(registry.toToolSpecs([])).toEqual([]); // 空白名单 = 全部过滤（全禁语义）
  });

  it('execute(allow)：白名单外工具 → isError 拒绝，不触达 handler（防 LLM 幻觉调用的双保险）', async () => {
    const handler = vi.fn(async (args) => ({ echo: args as Record<string, unknown> }));
    registry.register([makeDef({ execute: handler })]);

    const denied = await registry.execute('demo_tool', { q: 'x' }, ctx, ['other_tool']);
    expect(denied.ok).toBe(false);
    expect(denied.result.isError).toBe(true);
    expect(denied.content).toContain('不在当前场景授权清单内');
    expect(handler).not.toHaveBeenCalled();

    const allowed = await registry.execute('demo_tool', { q: 'x' }, ctx, ['demo_tool']);
    expect(allowed.ok).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
