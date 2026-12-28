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

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** webp 魔数（RIFF....WEBP）：detectImageFormat 判为 unknown，模拟商品主图 webp */
const WEBP_BYTES = [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
const HTML_BYTES = Array.from(Buffer.from('<html>404</html>', 'utf8'));

function toArrayBuffer(bytes: number[]): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}

function okImageResponse(bytes: number[]) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'image/png' }),
    arrayBuffer: async () => toArrayBuffer(bytes),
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
  const redis = {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
  };
  return { prisma, settings, wecomApi, wechat, redis };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new MarketingGrantNotifyService(
    deps.prisma as any,
    deps.settings as any,
    deps.wecomApi as any,
    deps.wechat as any,
    deps.redis as any,
  );
}

/** 默认链路：有客户 + 在 48h 窗口；fetch 封面下载 mock（合法 PNG 魔数） */
function stubHappyPath(deps: ReturnType<typeof buildDeps>) {
  deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
  deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okImageResponse(PNG_MAGIC)));
}

/** 公网 SERVER_URL + 商品封面（resolveCardCoverUrl 不走 localhost 回落） */
function usePublicServerUrl(deps: ReturnType<typeof buildDeps>) {
  deps.settings.get.mockImplementation((key: string) => {
    if (key === 'MINIAPP_APPID') return 'wxapp123';
    if (key === 'SUBSCRIBE_TMPL_COUPON') return '';
    if (key === 'SERVER_URL') return 'https://cdn.example.com';
    return '';
  });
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

describe('MarketingGrantNotifyService KF 卡片封面稳健性与媒体缓存', () => {
  it('封面非 PNG/JPEG（webp 魔数）→ 回落默认封面并成功出卡', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okImageResponse(WEBP_BYTES))
      .mockResolvedValueOnce(okImageResponse(PNG_MAGIC));
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await svc.notifyGrant({ ...INPUT, coverImage: 'images/x.webp' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('https://cdn.example.com/images/x.webp');
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://cdn.example.com/images/default-card-cover.png',
    );
    expect(deps.wecomApi.uploadTempImage).toHaveBeenCalledWith(
      'at1',
      expect.any(Buffer),
      'grant-card.png',
    );
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at1',
      expect.objectContaining({
        msgtype: 'miniprogram',
        miniprogram: expect.objectContaining({ thumb_media_id: 'media1' }),
      }),
    );
    // 默认封面 media_id 写独立缓存 key
    expect(deps.redis.set).toHaveBeenCalledWith(
      'marketing:grant:card:thumb_media_id:default',
      'media1',
      expect.any(Number),
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
  });

  it('封面返回 HTML 兜底页（非图片魔数）→ 回落默认封面并成功出卡', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ...okImageResponse(HTML_BYTES),
        headers: new Headers({ 'content-type': 'text/html' }),
      })
      .mockResolvedValueOnce(okImageResponse(PNG_MAGIC));
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://cdn.example.com/images/default-card-cover.png',
    );
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at1',
      expect.objectContaining({ msgtype: 'miniprogram' }),
    );
  });

  it('封面 HTTP 非 2xx → 回落默认封面', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        headers: new Headers(),
        arrayBuffer: async () => toArrayBuffer([]),
      })
      .mockResolvedValueOnce(okImageResponse(PNG_MAGIC));
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://cdn.example.com/images/default-card-cover.png',
    );
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at1',
      expect.objectContaining({ msgtype: 'miniprogram' }),
    );
  });

  it('封面 fetch 抛错（网络异常/超时）→ 回落默认封面', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('The operation was aborted due to timeout'))
      .mockResolvedValueOnce(okImageResponse(PNG_MAGIC));
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await expect(
      svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' }),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://cdn.example.com/images/default-card-cover.png',
    );
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at1',
      expect.objectContaining({ msgtype: 'miniprogram' }),
    );
  });

  it('默认封面也失败 → 降级订阅消息不抛错；订阅未配置时留 PENDING', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await expect(
      svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' }),
    ).resolves.toBeUndefined();

    // 商品封面 + 默认封面各拉一次，均失败即放弃 KF 卡片
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(deps.wecomApi.uploadTempImage).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('默认封面也失败 + 订阅模板已配置 → 降级订阅消息并回执 NOTIFIED', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.settings.get.mockImplementation((key: string) => {
      if (key === 'MINIAPP_APPID') return 'wxapp123';
      if (key === 'SUBSCRIBE_TMPL_COUPON') return 'tmpl1';
      if (key === 'SERVER_URL') return 'https://cdn.example.com';
      return '';
    });
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'oX1' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        headers: new Headers(),
        arrayBuffer: async () => toArrayBuffer([]),
      }),
    );
    const svc = buildService(deps);
    await expect(
      svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' }),
    ).resolves.toBeUndefined();

    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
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

  it('缓存命中时不重复下载/上传 → 直接用缓存 thumb_media_id 出卡', async () => {
    const deps = buildDeps();
    usePublicServerUrl(deps);
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'ct1', externalUserId: 'ext1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.redis.get.mockResolvedValue('cached-media-id');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const svc = buildService(deps);
    await svc.notifyGrant({ ...INPUT, coverImage: 'images/x.png' });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(deps.wecomApi.uploadTempImage).not.toHaveBeenCalled();
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at1',
      expect.objectContaining({
        msgtype: 'miniprogram',
        miniprogram: expect.objectContaining({ thumb_media_id: 'cached-media-id' }),
      }),
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalled();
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
