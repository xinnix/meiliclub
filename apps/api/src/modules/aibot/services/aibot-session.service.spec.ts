import { describe, expect, it, vi } from 'vitest';
import { AibotSessionService } from './aibot-session.service';
import { AIBOT_HISTORY_MAX_TURNS } from '../aibot.constants';

/** 极简 Redis 桩：只实现 get/set/del，setex 语义用内存 Map 模拟 */
function makeRedis() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: vi.fn(async (k: string) => (store.has(k) ? store.get(k) : null)),
    set: vi.fn(async (k: string, v: unknown) => {
      store.set(k, v);
    }),
    del: vi.fn(async (k: string) => {
      store.delete(k);
    }),
  };
}

const mk = () => {
  const redis = makeRedis();
  const svc = new AibotSessionService(redis as any);
  (svc as any).logger = { log: vi.fn(), warn: vi.fn() };
  return { svc, redis };
};

describe('AibotSessionService.buildChatKey', () => {
  it('单聊按人（一人一档）', () => {
    const { svc } = mk();
    expect(svc.buildChatKey({ chattype: 'single', userId: 'xinnix' })).toBe('u:xinnix');
  });

  it('群聊按群（群内共享同一份经营数据上下文）', () => {
    const { svc } = mk();
    expect(svc.buildChatKey({ chattype: 'group', chatid: 'wr123', userId: 'a' })).toBe('g:wr123');
  });

  it('群聊但缺 chatid 时回落按人（不崩）', () => {
    const { svc } = mk();
    expect(svc.buildChatKey({ chattype: 'group', userId: 'a' })).toBe('u:a');
  });
});

describe('AibotSessionService.claimMessage（幂等）', () => {
  it('首次占位返回 true', async () => {
    const { svc } = mk();
    expect(await svc.claimMessage('msg_1')).toBe(true);
  });

  it('同一 msgid 第二次返回 false（企微重投排重）', async () => {
    const { svc } = mk();
    await svc.claimMessage('msg_1');
    expect(await svc.claimMessage('msg_1')).toBe(false);
  });

  it('空 msgid 直接放行（不因缺字段丢弃消息）', async () => {
    const { svc } = mk();
    expect(await svc.claimMessage('')).toBe(true);
  });

  it('Redis 异常时放行（不阻断主链路）', async () => {
    const redis: any = {
      get: vi.fn().mockRejectedValue(new Error('redis down')),
      set: vi.fn(),
    };
    const svc = new AibotSessionService(redis);
    (svc as any).logger = { warn: vi.fn() };
    expect(await svc.claimMessage('msg_x')).toBe(true);
  });
});

describe('AibotSessionService 历史读写', () => {
  it('空历史返回 []', async () => {
    const { svc } = mk();
    expect(await svc.getHistory('u:a')).toEqual([]);
  });

  it('appendTurn 追加一轮问答', async () => {
    const { svc } = mk();
    await svc.appendTurn('u:a', '问1', '答1');
    const h = await svc.getHistory('u:a');
    expect(h).toEqual([
      { role: 'user', content: '问1' },
      { role: 'assistant', content: '答1' },
    ]);
  });

  it('多轮累积并按上限裁剪（保留最近 N 条）', async () => {
    const { svc } = mk();
    for (let i = 0; i < AIBOT_HISTORY_MAX_TURNS; i++) {
      await svc.appendTurn('u:a', `问${i}`, `答${i}`);
    }
    const h = await svc.getHistory('u:a');
    expect(h.length).toBeLessThanOrEqual(AIBOT_HISTORY_MAX_TURNS);
    // 保留的是最近的
    expect(h[h.length - 1].content).toBe(`答${AIBOT_HISTORY_MAX_TURNS - 1}`);
  });

  it('非法历史条目被过滤（脏数据防护）', async () => {
    const { svc, redis } = mk();
    redis.store.set('aibot:hist:u:a', [
      { role: 'user', content: 'ok' },
      { role: 'system', content: '非法角色' },
      { role: 'assistant' },
    ]);
    const h = await svc.getHistory('u:a');
    expect(h).toEqual([{ role: 'user', content: 'ok' }]);
  });

  it('clearHistory 清空', async () => {
    const { svc } = mk();
    await svc.appendTurn('u:a', 'q', 'a');
    await svc.clearHistory('u:a');
    expect(await svc.getHistory('u:a')).toEqual([]);
  });

  it('读取异常降级为空（不炸对话）', async () => {
    const redis: any = { get: vi.fn().mockRejectedValue(new Error('down')) };
    const svc = new AibotSessionService(redis);
    (svc as any).logger = { warn: vi.fn() };
    expect(await svc.getHistory('u:a')).toEqual([]);
  });
});
