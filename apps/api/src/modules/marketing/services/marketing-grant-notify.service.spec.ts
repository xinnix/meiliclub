import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketingGrantNotifyService } from './marketing-grant-notify.service';

const INPUT = {
  grantId: 'g1',
  userId: 'u1',
  couponToken: 'tok123',
  templateName: '新人礼券',
  coverImage: 'images/x.png',
};

function buildPrisma() {
  return {
    contact: { findFirst: vi.fn() },
    conversationSession: { findFirst: vi.fn() },
    couponGrant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
}

function buildDeps() {
  const prisma = buildPrisma();
  const settings = { get: vi.fn((key: string) => (key === 'MINIAPP_APPID' ? 'wxapp123' : '')) };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('at1'),
    uploadTempImage: vi.fn().mockResolvedValue({ media_id: 'media1' }),
    sendKfMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  return { prisma, settings, wecomApi };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new MarketingGrantNotifyService(
    deps.prisma as any,
    deps.settings as any,
    deps.wecomApi as any,
  );
}

/** 默认链路：有客户 + 在 48h 窗口；fetch 封面下载 mock */
function stubHappyPath(deps: ReturnType<typeof buildDeps>) {
  deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
  deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MarketingGrantNotifyService KF 窗口卡片（best-effort 降级）', () => {
  it('无关联企微客户 → 跳过通知留 PENDING', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue(null);
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('不在 48h 交互窗口 → 跳过通知留 PENDING（弹窗承接）', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue(null);
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
    // 窗口判定口径：KF 会话内 48h 内有 origin=CUSTOMER 消息
    expect(deps.prisma.conversationSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          contactId: 'ct1',
          channel: 'WECHAT_KF',
          messages: {
            some: { origin: 'CUSTOMER', sendTime: { gte: expect.any(Date) } },
          },
        }),
      }),
    );
  });

  it('窗口命中 → KF send_msg miniprogram 卡片直达 redeem 页 + NOTIFIED 回执', async () => {
    const deps = buildDeps();
    stubHappyPath(deps);
    const svc = buildService(deps);
    await svc.notifyGrant(INPUT);
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith('at1', {
      touser: 'ext1',
      open_kfid: 'kf1',
      msgtype: 'miniprogram',
      miniprogram: {
        appid: 'wxapp123',
        title: '专属好礼：新人礼券',
        thumb_media_id: 'media1',
        pagepath: 'pages/coupon/redeem.html?token=tok123',
      },
    });
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
  });

  it('send_msg 失败 → 降级不抛错、留 PENDING', async () => {
    const deps = buildDeps();
    stubHappyPath(deps);
    deps.wecomApi.sendKfMessage.mockResolvedValue({ errcode: 95018, errmsg: 'window closed' });
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('MINIAPP_APPID 未配置 → 跳过通知', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'MINIAPP_APPID' ? undefined : '',
    );
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });
});
