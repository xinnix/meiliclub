import { describe, expect, it, vi } from 'vitest';
import { buildTruncationHint, truncateByBytes, AibotChatService } from './aibot-chat.service';
import type { BossAgentChatEvent } from '@meiliclub/shared';

/**
 * 经营洞察机器人核心链路单测。
 * 重点覆盖三处「官方硬约束」的本地防护：
 * 1. utf8 字节截断（20480 字节上限，中文 3 字节 → 不能按字符数截）
 * 2. 截断提示（避免老板误以为数据就这么多）
 * 3. 异常/未发 done 时也必须 finish=true（否则企微侧流式消息挂 10 分钟）
 */

describe('truncateByBytes', () => {
  it('未超限原样返回', () => {
    expect(truncateByBytes('近 7 天 4 单', 20_480)).toBe('近 7 天 4 单');
  });

  it('空串安全', () => {
    expect(truncateByBytes('', 100)).toBe('');
  });

  it('中文按 utf8 字节截断（不是字符数）', () => {
    // 每个汉字 3 字节，100 字节 → 最多 33 个汉字（再减预留空间）
    const text = '一'.repeat(200);
    const out = truncateByBytes(text, 300);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(300);
    expect(out.length).toBeLessThan(200);
  });

  it('截断后字节数不超上限（含 4 字节 emoji）', () => {
    const text = '😀'.repeat(50) + '汉字'.repeat(200);
    const out = truncateByBytes(text, 500);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(500);
  });
});

describe('buildTruncationHint', () => {
  it('未截断时不加提示', () => {
    expect(buildTruncationHint('abc', 'abc')).toBe('abc');
  });

  it('截断时追加后台查看提示', () => {
    const out = buildTruncationHint('abcdef', 'abc');
    expect(out).toContain('abc');
    expect(out).toContain('已截断');
  });
});

/** 构造被测服务（依赖全部打桩） */
function makeChat(opts: {
  events: BossAgentChatEvent[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  chatThrows?: Error;
}) {
  const pushes: Array<{ streamId: string; content: string; finish: boolean }> = [];
  const appended: Array<{ chatKey: string; user: string; assistant: string }> = [];

  const bossAgent: any = {
    chat: vi.fn(async (_h: unknown, _a: unknown, _s: unknown, onEvent: any) => {
      for (const e of opts.events) onEvent(e);
      if (opts.chatThrows) throw opts.chatThrows;
    }),
  };
  const session: any = {
    getHistory: vi.fn().mockResolvedValue(opts.history ?? []),
    appendTurn: vi.fn(async (chatKey: string, user: string, assistant: string) => {
      appended.push({ chatKey, user, assistant });
    }),
  };
  const settings: any = { get: vi.fn(() => 'true') };
  const sink: any = {
    push: vi.fn(async (streamId: string, content: string, finish: boolean) => {
      pushes.push({ streamId, content, finish });
    }),
  };

  const svc = new AibotChatService(bossAgent, session, settings, sink);
  (svc as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { svc, bossAgent, session, settings, sink, pushes, appended };
}

const BASE = {
  chatKey: 'u:xinnix',
  streamId: 'stream_1',
  userText: '最近 7 天卖得怎么样？',
  admin: { id: 'admin_1', displayName: '辛那克斯' },
  signal: new AbortController().signal,
};

describe('AibotChatService.handleUserMessage', () => {
  it('正常流：delta 累积 → finish=true，且历史落库', async () => {
    const { svc, pushes, appended, session } = makeChat({
      events: [
        { type: 'delta', text: '近 7 天 ' },
        { type: 'delta', text: '4 单，营收 ¥2184.00' },
        { type: 'done', usage: null },
      ],
    });

    await svc.handleUserMessage(BASE);

    // 至少一次 finish，且最后一条是 finish=true
    expect(pushes.some((p) => p.finish)).toBe(true);
    expect(pushes[pushes.length - 1].finish).toBe(true);
    expect(pushes[pushes.length - 1].content).toContain('4 单');

    expect(session.appendTurn).toHaveBeenCalledTimes(1);
    expect(appended[0].assistant).toContain('4 单');
    expect(appended[0].user).toBe(BASE.userText);
  });

  it('历史作为 messages 前缀传给 agent（多轮上下文）', async () => {
    const history = [
      { role: 'user' as const, content: '上周呢' },
      { role: 'assistant' as const, content: '上周 3 单' },
    ];
    const { svc, bossAgent } = makeChat({
      events: [
        { type: 'delta', text: 'ok' },
        { type: 'done', usage: null },
      ],
      history,
    });

    await svc.handleUserMessage(BASE);

    const messages = bossAgent.chat.mock.calls[0][0] as Array<{ role: string; content: string }>;
    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({ role: 'user', content: BASE.userText });
  });

  it('error 事件：以错误文案收尾（仍 finish=true，不挂流）', async () => {
    const { svc, pushes, session } = makeChat({
      events: [{ type: 'error', message: 'AI 配置未启用' }],
    });

    await svc.handleUserMessage(BASE);

    const last = pushes[pushes.length - 1];
    expect(last.finish).toBe(true);
    expect(last.content).toContain('AI 配置未启用');
    // 报错也落历史，便于下一轮带上下文
    expect(session.appendTurn).toHaveBeenCalled();
  });

  it('agent 抛异常：兜底文案 + finish=true（绝不静默挂流）', async () => {
    const { svc, pushes } = makeChat({
      events: [{ type: 'delta', text: '半截' }],
      chatThrows: new Error('上游超时'),
    });

    await svc.handleUserMessage(BASE);

    const last = pushes[pushes.length - 1];
    expect(last.finish).toBe(true);
    expect(last.content).toContain('上游超时');
  });

  it('agent 正常返回但无 done 事件：兜底收尾', async () => {
    const { svc, pushes } = makeChat({
      events: [{ type: 'delta', text: '内容有了但没有 done' }],
    });

    await svc.handleUserMessage(BASE);

    const last = pushes[pushes.length - 1];
    expect(last.finish).toBe(true);
    expect(last.content).toContain('没有 done');
  });

  it('tool_start 在首帧时给出进度提示（避免老板看空白）', async () => {
    const { svc, pushes } = makeChat({
      events: [
        { type: 'tool_start', name: 'query_sales_overview', label: '销售概览' },
        { type: 'tool_end', name: 'query_sales_overview', ok: true, ms: 66 },
        { type: 'delta', text: '近 7 天 4 单' },
        { type: 'done', usage: null },
      ],
    });

    await svc.handleUserMessage(BASE);

    const first = pushes[0];
    expect(first.finish).toBe(false);
    expect(first.content).toContain('正在查销售概览');
  });

  it('未注入 sink 时不崩溃（只记错误日志）', async () => {
    const svc = new AibotChatService(
      { chat: vi.fn() } as any,
      { getHistory: vi.fn(), appendTurn: vi.fn() } as any,
      { get: vi.fn(() => 'true') } as any,
      undefined,
    );
    (svc as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await expect(svc.handleUserMessage(BASE)).resolves.toBeUndefined();
    expect((svc as any).logger.error).toHaveBeenCalled();
  });
});

describe('AibotChatService.isEnabled', () => {
  it('AIBOT_ENABLED=true 才启用', () => {
    const mk = (v: string) =>
      new AibotChatService({} as any, {} as any, { get: () => v } as any, undefined);
    expect(mk('true').isEnabled()).toBe(true);
    expect(mk('TRUE').isEnabled()).toBe(true);
    expect(mk('false').isEnabled()).toBe(false);
    expect(mk('').isEnabled()).toBe(false);
  });
});

/**
 * 边界护栏：maxBytes 小于提示语预留（120 字节）时不得返回空串。
 * 当前唯一调用点是 20480（安全），但该函数是导出工具，防止未来误传小值静默丢全文。
 */
describe('truncateByBytes 小上限护栏', () => {
  it('maxBytes=100（< reserve）不返回空串', () => {
    const out = truncateByBytes('中文测试内容'.repeat(50), 100);
    expect(out.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(100);
  });

  it('maxBytes=0 → 安全返回空串（不死循环）', () => {
    expect(truncateByBytes('abc', 0)).toBe('');
  });
});
