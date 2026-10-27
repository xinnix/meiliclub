import { describe, it, expect, beforeEach, vi } from 'vitest';
import { router, setWechatKfApiService } from '../../../trpc/trpc';
import { createCaller } from '../../../test/prisma-mock';
import { sessionRouter } from './wechat-kf.router';

/**
 * session.closeSession 回归测试（bug：关闭会话只写本地 state=TIMED_OUT，
 * 未调企微 service_state/trans(4)，kfServiceState 永久滞留 3 显示「人工接待中」）。
 * 断言：trans(4) 被调用 + 本地镜像写 kfServiceState=4 + 清 servicerUserId；
 * 企微 trans 失败不阻断本地关闭（best-effort，与 takeOver 一致）。
 */
describe('wechatKf.session.closeSession', () => {
  const SESSION = {
    id: 'session1',
    openKfId: 'wk_openkf',
    contact: { openId: 'wo_customer' },
  };
  let kfApiMock: any;
  let prisma: any;
  let caller: any;

  beforeEach(() => {
    kfApiMock = {
      transKfServiceState: vi.fn().mockResolvedValue({}),
    };
    setWechatKfApiService(kfApiMock as any);

    const { caller: rootCaller, prisma: prismaMock } = createCaller(
      router({ session: sessionRouter }),
      {
        _extraModels: ['conversationSession', 'contact'],
        // kf:read/write 权限（2026-10-25 收口后 wechat-kf 全部 procedure 均需鉴权）
        user: { id: 'admin1', permissions: ['kf:read', 'kf:write'], roles: [] },
      },
    );
    // createCaller 直接基于最外层 router 建 caller；session 子路由需要再进一层
    caller = (rootCaller as any).session;
    prisma = prismaMock;
  });

  it('调用企微 service_state=4 结束接待，并回写本地镜像 kfServiceState=4、清 servicerUserId', async () => {
    prisma.conversationSession.findUnique.mockResolvedValue({ ...SESSION });
    prisma.conversationSession.update.mockResolvedValue({ ...SESSION, state: 'TIMED_OUT' });

    await caller.closeSession({ id: 'session1' });

    expect(kfApiMock.transKfServiceState).toHaveBeenCalledWith('wk_openkf', 'wo_customer', 4);
    expect(prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 'session1' },
      data: { state: 'TIMED_OUT', kfServiceState: 4, servicerUserId: null },
      include: { contact: true },
    });
  });

  it('企微 trans 失败不阻断本地关闭（best-effort）', async () => {
    kfApiMock.transKfServiceState.mockRejectedValue(new Error('trans errcode 500'));
    prisma.conversationSession.findUnique.mockResolvedValue({ ...SESSION });
    const update = prisma.conversationSession.update.mockResolvedValue({
      ...SESSION,
      state: 'TIMED_OUT',
    });

    await expect(caller.closeSession({ id: 'session1' })).resolves.toBeDefined();
    expect(update).toHaveBeenCalled();
  });

  it('会话不存在时抛错且不调用企微', async () => {
    prisma.conversationSession.findUnique.mockResolvedValue(null);

    await expect(caller.closeSession({ id: 'missing' })).rejects.toThrow('会话不存在');
    expect(kfApiMock.transKfServiceState).not.toHaveBeenCalled();
  });
});
