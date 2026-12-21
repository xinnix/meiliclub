import { describe, expect, it, vi } from 'vitest';
import {
  WecomAppMessageSender,
  WECOM_CARD_PAGEPATH_SUFFIX,
  buildStaffCardPagePath,
  classifyWecomSendFailure,
} from './wecom-app-message.sender';

function buildSender(settingsMap: Record<string, string | undefined>) {
  const getAccessToken = vi.fn().mockResolvedValue('token-1');
  const sendMessage = vi.fn().mockResolvedValue({ errcode: 0, errmsg: 'ok' });
  const settings = { get: (k: string) => settingsMap[k] };
  const sender = new WecomAppMessageSender(
    settings as any,
    {
      getAccessToken,
      sendMessage,
    } as any,
  );
  return { sender, getAccessToken, sendMessage, settings };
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

  it('classifyWecomSendFailure：无 errcode 的网络错误归 FAILED', () => {
    expect(classifyWecomSendFailure(new Error('fetch failed'))).toEqual({
      status: 'FAILED',
      error: 'fetch failed',
    });
  });
});
