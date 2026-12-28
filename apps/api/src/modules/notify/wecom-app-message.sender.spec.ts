import { describe, expect, it, vi } from 'vitest';
import {
  ItemcodeApiError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../itemcode/services/itemcode-client.service';
import {
  WecomAppMessageSender,
  WECOM_CARD_PAGEPATH_SUFFIX,
  WECOM_TEXT_MAX_BYTES,
  buildCardFallbackError,
  buildStaffCardPagePath,
  buildStaffTextContent,
  classifyWecomSendFailure,
  isCardFallbackTextError,
  shouldFallbackToText,
  truncateWecomText,
} from './wecom-app-message.sender';

function buildSender(
  settingsMap: Record<string, string | undefined>,
  monoClient?: { sendStaffWecomNotify: ReturnType<typeof vi.fn> } | null,
) {
  const getAccessToken = vi.fn().mockResolvedValue('token-1');
  const sendMessage = vi.fn().mockResolvedValue({ errcode: 0, errmsg: 'ok' });
  const settings = { get: (k: string) => settingsMap[k] };
  const sender = new WecomAppMessageSender(
    settings as any,
    {
      getAccessToken,
      sendMessage,
    } as any,
    monoClient === null ? undefined : (monoClient as any),
  );
  return { sender, getAccessToken, sendMessage, settings, monoClient };
}

const CONFIGURED = {
  WX_WORK_CORP_ID: 'corp-1',
  WX_WORK_SECRET: 'test-secret',
  WX_WORK_AGENT_ID: '1000002',
};

describe('WecomAppMessageSender.sendStaffCard', () => {
  it('template_card payload 形状与 pagepath 正确（text_notice，点击跳小程序）', async () => {
    const { sender, getAccessToken, sendMessage } = buildSender(CONFIGURED);

    const result = await sender.sendStaffCard('zhangxl', {
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客（滨江店）',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=user_1',
    });

    expect(result).toEqual({ status: 'SENT' });
    expect(getAccessToken).toHaveBeenCalledWith('corp-1', 'test-secret');
    expect(sendMessage).toHaveBeenCalledWith('token-1', {
      touser: 'zhangxl',
      msgtype: 'template_card',
      agentid: 1000002,
      template_card: {
        card_type: 'text_notice',
        main_title: { title: '新顾客绑定' },
        sub_title_text: '顾客「小美」已绑定为您的新顾客（滨江店）',
        card_action: {
          type: 2,
          appid: 'wx379969ae538733fc',
          pagepath: 'pages/customer/detail?id=user_1',
        },
      },
      enable_duplicate_check: 1,
    });
  });

  it('带 https avatarUrl → template_card.source.icon_url；非 https 不输出 source', async () => {
    const withAvatar = buildSender(CONFIGURED);
    await withAvatar.sender.sendStaffCard('zhangxl', {
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=u1',
      avatarUrl: 'https://cdn.example.com/images/contact-avatar/a.jpg',
    });
    expect(withAvatar.sendMessage.mock.calls[0][1].template_card).toMatchObject({
      card_type: 'text_notice',
      source: { icon_url: 'https://cdn.example.com/images/contact-avatar/a.jpg' },
    });

    const httpAvatar = buildSender(CONFIGURED);
    await httpAvatar.sender.sendStaffCard('zhangxl', {
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=u1',
      avatarUrl: 'http://wx.qlogo.cn/mmhead/a.jpg',
    });
    expect(httpAvatar.sendMessage.mock.calls[0][1].template_card.source).toBeUndefined();
  });

  it('pagepath 常量：当前无后缀，query 保留在末尾', () => {
    expect(WECOM_CARD_PAGEPATH_SUFFIX).toBe('');
    expect(buildStaffCardPagePath('pages/customer/detail?id=u1')).toBe(
      'pages/customer/detail?id=u1',
    );
  });

  it('未配置 WX_WORK 三键 → SKIPPED_WECOM_NOT_CONFIGURED，不调企微', async () => {
    const { sender, getAccessToken, sendMessage } = buildSender({});
    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(result).toEqual({ status: 'SKIPPED', error: 'SKIPPED_WECOM_NOT_CONFIGURED' });
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('缺 wecomUserid → SKIPPED', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    const result = await sender.sendStaffCard('', { title: 't', body: 'b', appid: 'a', page: 'p' });
    expect(result.status).toBe('SKIPPED');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('invaliduser / unlicenseduser / errcode 81013 → SKIPPED（记原因）', async () => {
    const cases = [
      new Error('企业微信 API 错误: invaliduser (errcode: 60111)'),
      new Error('企业微信 API 错误: unlicenseduser (errcode: 48002)'),
      new Error('企业微信 API 错误: userid not found (errcode: 81013)'),
    ];
    for (const err of cases) {
      const { sender, sendMessage } = buildSender(CONFIGURED);
      sendMessage.mockRejectedValueOnce(err);
      const result = await sender.sendStaffCard('zhangxl', {
        title: 't',
        body: 'b',
        appid: 'a',
        page: 'p',
      });
      expect(result.status).toBe('SKIPPED');
      expect(result.error).toContain(err.message.split('：')[0]);
    }
  });

  it('其余错误（网络/5xx）→ FAILED', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage.mockRejectedValueOnce(new Error('企业微信 API 错误: system busy (errcode: -1)'));
    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(result.status).toBe('FAILED');
    expect(result.error).toContain('errcode: -1');
  });

  it('81013 → SKIPPED 且不降级纯文本（只发一次）', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage.mockRejectedValueOnce(
      new Error('企业微信 API 错误: userid not found (errcode: 81013)'),
    );
    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(result.status).toBe('SKIPPED');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][1].msgtype).toBe('template_card');
  });

  it('90207（template_card 被拒）→ 降级纯文本并 SENT', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage
      .mockRejectedValueOnce(
        new Error('企业微信 API 错误: invalid miniprogram appid (errcode: 90207)'),
      )
      .mockResolvedValueOnce({ errcode: 0, errmsg: 'ok' });

    const result = await sender.sendStaffCard('zhangxl', {
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客（滨江店）',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=user_1',
    });

    expect(result.status).toBe('SENT');
    expect(result.error).toContain('FALLBACK_TEXT');
    expect(result.error).toContain('errcode=90207');
    expect(result.error).toContain('wx379969ae538733fc');
    expect(result.error).toContain('pages/customer/detail?id=user_1');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0][1].msgtype).toBe('template_card');
    expect(sendMessage.mock.calls[1][1]).toEqual({
      touser: 'zhangxl',
      msgtype: 'text',
      agentid: 1000002,
      text: {
        content:
          '新顾客绑定\n顾客「小美」已绑定为您的新顾客（滨江店）\n查看详情：pages/customer/detail?id=user_1',
      },
    });
  });

  it('90207 以返回体 errcode 形式出现同样降级纯文本', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage
      .mockResolvedValueOnce({ errcode: 90207, errmsg: 'invalid miniprogram appid' })
      .mockResolvedValueOnce({ errcode: 0, errmsg: 'ok' });
    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(result.status).toBe('SENT');
    expect(result.error).toContain('errcode=90207');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1][1].msgtype).toBe('text');
  });

  it('isCardFallbackTextError：仅识别降级标记前缀', () => {
    expect(isCardFallbackTextError('FALLBACK_TEXT: 卡片被拒')).toBe(true);
    expect(isCardFallbackTextError('invalid miniprogram appid')).toBe(false);
    expect(isCardFallbackTextError(null)).toBe(false);
    expect(
      buildCardFallbackError({ errcode: 90206, errmsg: 'x', appid: 'wx1', page: 'p' }),
    ).toMatch(/^FALLBACK_TEXT: .*errcode=90206/);
    expect(
      buildCardFallbackError({ errcode: null, errmsg: 'x'.repeat(600), appid: 'wx1', page: 'p' })
        .length,
    ).toBeLessThanOrEqual(500);
  });

  it('降级纯文本也失败 → FAILED', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage
      .mockRejectedValueOnce(
        new Error('企业微信 API 错误: invalid miniprogram appid (errcode: 90207)'),
      )
      .mockRejectedValueOnce(new Error('企业微信 API 错误: system busy (errcode: -1)'));

    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });

    expect(result.status).toBe('FAILED');
    expect(result.error).toContain('errcode: -1');
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('降级纯文本返回 errcode≠0 → 按 classify 归类', async () => {
    const { sender, sendMessage } = buildSender(CONFIGURED);
    sendMessage
      .mockRejectedValueOnce(
        new Error('企业微信 API 错误: invalid miniprogram appid (errcode: 90207)'),
      )
      .mockResolvedValueOnce({ errcode: 81013, errmsg: 'userid not found' });
    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(result.status).toBe('SKIPPED');
  });

  it('classifyWecomSendFailure：无 errcode 的网络错误归 FAILED', () => {
    expect(classifyWecomSendFailure(new Error('fetch failed'))).toEqual({
      status: 'FAILED',
      error: 'fetch failed',
    });
  });

  it('shouldFallbackToText：覆盖 90207/90206/40058，不误伤 81013', () => {
    expect(shouldFallbackToText(new Error('企业微信 API 错误: x (errcode: 90207)'))).toBe(true);
    expect(shouldFallbackToText(new Error('企业微信 API 错误: x (errcode: 90206)'))).toBe(true);
    expect(shouldFallbackToText(new Error('企业微信 API 错误: x (errcode: 40058)'))).toBe(true);
    expect(shouldFallbackToText(new Error('企业微信 API 错误: x (errcode: 81013)'))).toBe(false);
    expect(shouldFallbackToText(new Error('fetch failed'))).toBe(false);
  });

  it('纯文本文案超长按字节截断到企微上限内', () => {
    const long = '新'.repeat(2000);
    const content = buildStaffTextContent({ title: '标题', body: long, page: 'pages/x' });
    expect(Buffer.byteLength(content, 'utf8')).toBeLessThanOrEqual(WECOM_TEXT_MAX_BYTES);
    expect(content.endsWith('…')).toBe(true);
    expect(truncateWecomText('short')).toBe('short');
  });
});

describe('WecomAppMessageSender.sendStaffCard（mono 模式）', () => {
  const MONO_SETTINGS = {
    NOTIFY_WECOM_DELIVERY_MODE: 'mono',
    ITEMCODE_BRAND_ID: '1',
    NOTIFY_BRAND_NAME: '美丽俱乐部',
  };

  it('成功透传：调用 monoClient.sendStaffWecomNotify（不碰本地企微），完整传参', async () => {
    const sendStaffWecomNotify = vi.fn().mockResolvedValue({ status: 'SENT' });
    const { sender, getAccessToken, sendMessage } = buildSender(MONO_SETTINGS, {
      sendStaffWecomNotify,
    });

    const result = await sender.sendStaffCard('zhangxl', {
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客（滨江店）',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=user_1',
      avatarUrl: 'https://cdn.example.com/images/contact-avatar/a.jpg',
    });

    expect(result).toEqual({ status: 'SENT' });
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(sendStaffWecomNotify).toHaveBeenCalledWith({
      wecomUserId: 'zhangxl',
      msgType: 'template_card',
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客（滨江店）',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=user_1',
      brandId: 1,
      brandName: '美丽俱乐部',
      avatarUrl: 'https://cdn.example.com/images/contact-avatar/a.jpg',
    });
  });

  it('FALLBACK_TEXT 透传：mono 返回 SENT + FALLBACK_TEXT error 原样透传', async () => {
    const sendStaffWecomNotify = vi.fn().mockResolvedValue({
      status: 'SENT',
      error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)，已降级纯文本发送',
    });
    const { sender } = buildSender(
      { NOTIFY_WECOM_DELIVERY_MODE: ' mono ', ITEMCODE_BRAND_ID: '0', NOTIFY_BRAND_NAME: '  ' },
      { sendStaffWecomNotify },
    );

    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: '',
      page: '',
    });

    expect(result).toEqual({
      status: 'SENT',
      error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)，已降级纯文本发送',
    });
    expect(sendStaffWecomNotify).toHaveBeenCalledWith({
      wecomUserId: 'zhangxl',
      msgType: 'template_card',
      title: 't',
      body: 'b',
    });
  });

  it('缺一物一码配置（ItemcodeConfigError）→ SKIPPED，不抛异常', async () => {
    const sendStaffWecomNotify = vi
      .fn()
      .mockRejectedValue(new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）'));
    const { sender } = buildSender(MONO_SETTINGS, { sendStaffWecomNotify });

    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });

    expect(result).toEqual({
      status: 'SKIPPED',
      error: '一物一码对接未启用（ITEMCODE_ENABLED 未开启）',
    });
  });

  it('网络错误或 403 Scope 错误 → FAILED（支持重试），不抛异常', async () => {
    const scopeErr = new ItemcodeApiError('缺少 write:staff_notify', 'SCOPE_DENIED', 403);
    scopeErr.name = 'ItemcodeScopeError';
    const sendStaffWecomNotify = vi
      .fn()
      .mockRejectedValueOnce(scopeErr)
      .mockRejectedValueOnce(new ItemcodeNetworkError('ECONNRESET'));
    const { sender } = buildSender(MONO_SETTINGS, { sendStaffWecomNotify });

    const r1 = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(r1).toEqual({ status: 'FAILED', error: '缺少 write:staff_notify' });

    const r2 = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });
    expect(r2).toEqual({ status: 'FAILED', error: 'ECONNRESET' });
  });

  it('缺 monoClient → SKIPPED_MONO_CLIENT_UNAVAILABLE', async () => {
    const { sender, getAccessToken, sendMessage } = buildSender(MONO_SETTINGS, null);

    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'a',
      page: 'p',
    });

    expect(result).toEqual({ status: 'SKIPPED', error: 'SKIPPED_MONO_CLIENT_UNAVAILABLE' });
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('未设置模式或显式 direct → 走默认直连本品牌企微，不调 monoClient', async () => {
    const sendStaffWecomNotify = vi.fn();
    const { sender, getAccessToken, sendMessage } = buildSender(
      { ...CONFIGURED, NOTIFY_WECOM_DELIVERY_MODE: 'direct' },
      { sendStaffWecomNotify },
    );

    const result = await sender.sendStaffCard('zhangxl', {
      title: 't',
      body: 'b',
      appid: 'wx1',
      page: 'pages/index/today',
    });

    expect(result).toEqual({ status: 'SENT' });
    expect(getAccessToken).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendStaffWecomNotify).not.toHaveBeenCalled();
  });
});
