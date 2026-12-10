import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketingGrantNotifyService } from './marketing-grant-notify.service';

const INPUT = {
  grantId: 'g1',
  userId: 'u1',
  couponToken: 'tok123',
  templateName: '新人礼券',
  coverImage: 'images/x.png',
  expireAt: new Date('2027-01-09T00:00:00+08:00'),
};

function buildPrisma() {
  return {
    contact: { findFirst: vi.fn() },
    conversationSession: { findFirst: vi.fn() },
    couponGrant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    user: { findUnique: vi.fn() },
  };
}

function buildDeps() {
  const prisma = buildPrisma();
  const settings = {
    get: vi.fn((key: string): string => {
      if (key === 'MINIAPP_APPID') return 'wxapp123';
      if (key === 'SUBSCRIBE_TMPL_COUPON') return ''; // 缺省空 = 订阅链路静默跳过
      return '';
    }),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('at1'),
    uploadTempImage: vi.fn().mockResolvedValue({ media_id: 'media1' }),
    sendKfMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const wechat = { sendSubscribeMessage: vi.fn().mockResolvedValue({ ok: true }) };
  return { prisma, settings, wecomApi, wechat };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new MarketingGrantNotifyService(
    deps.prisma as any,
    deps.settings as any,
    deps.wecomApi as any,
    deps.wechat as any,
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

describe('MarketingGrantNotifyService KF 窗口卡片（命中优先，best-effort 降级）', () => {
  it('窗口命中 → KF send_msg miniprogram 卡片直达 redeem 页 + NOTIFIED 回执，不再走订阅兜底', async () => {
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
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
  });

  it('send_msg 失败 → 降级走订阅兜底，订阅成功同样回执 NOTIFIED', async () => {
    const deps = buildDeps();
    stubHappyPath(deps);
    deps.wecomApi.sendKfMessage.mockResolvedValue({ errcode: 95018, errmsg: 'window closed' });
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'oX1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : 'wxapp123',
    );
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wechat.sendSubscribeMessage).toHaveBeenCalledWith(
      'oX1',
      'tmpl1',
      expect.anything(),
      'pages/coupons/index',
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
  });
});

describe('MarketingGrantNotifyService 订阅消息兜底（二期 item 43）', () => {
  /** KF 全 miss（无关联客户），走订阅兜底链路 */
  function stubKfMiss(deps: ReturnType<typeof buildDeps>) {
    deps.prisma.contact.findFirst.mockResolvedValue(null);
  }

  it('KF 未命中 + 模板已配置 + 有 openid → 订阅消息（thing1 截断 20 字 / time2 到期日期 / page 券包页）', async () => {
    const deps = buildDeps();
    stubKfMiss(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'oX1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await svc.notifyGrant({
      ...INPUT,
      templateName: '超过二十个字符的很长券名称会被截断到二十字为止哦',
    });
    expect(deps.wechat.sendSubscribeMessage).toHaveBeenCalledWith(
      'oX1',
      'tmpl1',
      {
        thing1: { value: '超过二十个字符的很长券名称会被截断到二十' },
        time2: { value: '2027-01-09' },
      },
      'pages/coupons/index',
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
  });

  it('模板未配置（缺省空）→ 静默跳过留 PENDING，不查用户不发消息', async () => {
    const deps = buildDeps();
    stubKfMiss(deps);
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('用户无 openid → 留 PENDING（弹窗承接），不调微信', async () => {
    const deps = buildDeps();
    stubKfMiss(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ openid: null });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { openid: true },
    });
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('订阅发送失败（43101 未授权等）→ 降级不抛错留 PENDING', async () => {
    const deps = buildDeps();
    stubKfMiss(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'oX1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    deps.wechat.sendSubscribeMessage.mockResolvedValue({
      ok: false,
      errcode: 43101,
      errmsg: 'user refused',
    });
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('订阅链路抛错（网络异常等）→ 降级不炸调用方', async () => {
    const deps = buildDeps();
    stubKfMiss(deps);
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'oX1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    deps.wechat.sendSubscribeMessage.mockRejectedValue(new Error('network down'));
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });
});

describe('MarketingGrantNotifyService KF 通道存量降级语义（不回归）', () => {
  it('无关联企微客户且模板未配置 → 跳过通知留 PENDING', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue(null);
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('不在 48h 交互窗口 → 跳过 KF（弹窗承接口径：KF 会话内 48h 有 origin=CUSTOMER 消息）', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue(null);
    const svc = buildService(deps);
    await expect(svc.notifyGrant(INPUT)).resolves.toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    // 窗口判定口径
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

  it('MINIAPP_APPID 未配置 → KF 跳过；模板未配置 → 整体留 PENDING', async () => {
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
