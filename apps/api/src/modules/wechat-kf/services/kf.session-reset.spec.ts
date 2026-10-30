import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * batchPersistMessages 核心行为：
 * - turnCount 只随客户消息（origin=CUSTOMER）增长
 * - 超过 KF_SESSION_TTL_MINUTES 未活跃 → 会话重置（GREETING/UNKNOWN/turnCount=0/resetAt）
 */

const OPEN_KF_ID = 'wkTest';
const EXT_ID = 'woTest';

function msg(msgid: string, origin: number, extra: Record<string, any> = {}) {
  return {
    msgid,
    open_kfid: OPEN_KF_ID,
    external_userid: EXT_ID,
    send_time: Math.floor(Date.now() / 1000),
    origin,
    msgtype: 'text',
    text: { content: `m-${msgid}` },
    ...extra,
  };
}

function createService(opts: { existing?: any; inserted?: any[]; ttlMinutes?: string } = {}) {
  const updatedSession: any = { data: null };
  const tx = {
    contact: { upsert: vi.fn().mockResolvedValue({ id: 'contact1' }) },
    conversationSession: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue(opts.existing ?? null),
      update: vi.fn().mockImplementation(({ data }: any) => {
        updatedSession.data = data;
        return { id: 'session1', ...opts.existing, ...data };
      }),
      create: vi.fn().mockResolvedValue({ id: 'session1' }),
    },
    conversationMessage: {
      createMany: vi.fn().mockResolvedValue({ count: opts.inserted?.length ?? 0 }),
      findMany: vi.fn().mockResolvedValue(opts.inserted ?? []),
    },
    kfSyncCursor: { upsert: vi.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: vi.fn((fn: any) => fn(tx)) };
  const settings = {
    get: vi.fn((key: string) => (key === 'KF_SESSION_TTL_MINUTES' ? opts.ttlMinutes : undefined)),
  };

  const service = new WechatKfService(
    null as any, // kfApiService
    settings as any,
    prisma as any,
    null as any, // redisService
    null as any, // salesLlmService
    null as any, // knowledge
    null as any, // kfIntentService
    null as any, // kfAgentService
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory（空记忆卡不注入）
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    null as any, // replyActions（batchPersist 路径不触达出站动作层）
    null as any, // compliance（正常回复无违规词，不触达拦截）
    null as any, // pipelineInterpreter（KF_PIPELINE_ENABLED 未开，不触达）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, tx, updatedSession };
}

describe('WechatKfService.batchPersistMessages 的 turnCount 与会话重置', () => {
  afterEach(() => vi.restoreAllMocks());

  /** 汇集所有 conversationSession.update 的 data */
  function allUpdateData(tx: any): any[] {
    return tx.conversationSession.update.mock.calls.map((c: any) => c[0].data);
  }

  it('混合消息批次：turnCount 只累计客户消息数', async () => {
    const { service, tx } = createService({
      existing: { id: 'session1', lastActiveAt: new Date() },
      inserted: [
        { kfMsgId: 'a', sessionId: 'session1', origin: 'CUSTOMER' },
        { kfMsgId: 'b', sessionId: 'session1', origin: 'CUSTOMER' },
        { kfMsgId: 'c', sessionId: 'session1', origin: 'SERVICER' },
      ],
    });

    await service['batchPersistMessages'](
      [msg('a', 3), msg('b', 3), msg('c', 5)],
      OPEN_KF_ID,
      'cursor1',
    );

    const turnCountUpdates = allUpdateData(tx).filter((d) => 'turnCount' in d);
    expect(turnCountUpdates).toHaveLength(1);
    expect(turnCountUpdates[0].turnCount).toEqual({ increment: 2 });
  });

  it('超过 TTL 未活跃 → update 携带重置（state/turnCount/resetAt）', async () => {
    const { service, tx } = createService({
      existing: {
        id: 'session1',
        state: 'CLOSING',
        turnCount: 9,
        lastActiveAt: new Date(Date.now() - 13 * 3600_000),
      },
      ttlMinutes: '720',
      inserted: [{ kfMsgId: 'a', sessionId: 'session1', origin: 'CUSTOMER' }],
    });

    await service['batchPersistMessages']([msg('a', 3)], OPEN_KF_ID, 'cursor1');

    const data = allUpdateData(tx).find((d) => 'resetAt' in d);
    expect(data).toBeDefined();
    expect(data.state).toBe('GREETING');
    expect(data.intentLevel).toBe('UNKNOWN');
    expect(data.turnCount).toBe(0);
    expect(data.resetAt).toBeInstanceOf(Date);
  });

  it('未过期 → 无重置字段，turnCount 正常累计', async () => {
    const { service, tx } = createService({
      existing: {
        id: 'session1',
        state: 'PRODUCT_MATCH',
        turnCount: 1,
        lastActiveAt: new Date(Date.now() - 3600_000),
      },
      ttlMinutes: '720',
      inserted: [{ kfMsgId: 'a', sessionId: 'session1', origin: 'CUSTOMER' }],
    });

    await service['batchPersistMessages']([msg('a', 3)], OPEN_KF_ID, 'cursor1');

    const datas = allUpdateData(tx);
    expect(datas.every((d) => d.state === undefined && d.resetAt === undefined)).toBe(true);
    expect(datas.some((d) => JSON.stringify(d.turnCount) === '{"increment":1}')).toBe(true);
  });

  it('新会话（无 existing）→ create + turnCount 增量更新，无重置字段', async () => {
    const { service, tx } = createService({
      inserted: [{ kfMsgId: 'a', sessionId: 'session1', origin: 'CUSTOMER' }],
    });

    await service['batchPersistMessages']([msg('a', 3)], OPEN_KF_ID, 'cursor1');

    expect(tx.conversationSession.create).toHaveBeenCalled();
    const datas = allUpdateData(tx);
    expect(datas.every((d) => d.state === undefined && d.resetAt === undefined)).toBe(true);
    expect(datas.some((d) => JSON.stringify(d.turnCount) === '{"increment":1}')).toBe(true);
  });
});
