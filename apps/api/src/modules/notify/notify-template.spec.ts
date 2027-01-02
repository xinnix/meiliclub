import { describe, expect, it } from 'vitest';
import {
  buildStaffProfitSharingDetailPage,
  getNotifyRule,
  NOTIFY_RULES,
  type NotifyRuleDef,
} from './notify-template';

function settingsOf(map: Record<string, string> = {}) {
  return { get: (key: string) => map[key] } as any;
}

describe('notify-template STAFF.PROFIT_SHARING_RECORDED', () => {
  const rule = NOTIFY_RULES['STAFF.PROFIT_SHARING_RECORDED'];

  it('注册新通知类型：渠道/接收人/开关键', () => {
    expect(rule).toBeDefined();
    expect(rule.bizType).toBe('STAFF.PROFIT_SHARING_RECORDED');
    expect(rule.channel).toBe('WECOM_APP');
    expect(rule.recipientType).toBe('STAFF');
    expect(rule.enabledSettingKey).toBe('NOTIFY_PROFIT_SHARING_ENABLED');
    expect(getNotifyRule('STAFF.PROFIT_SHARING_RECORDED')).toBe(rule);
  });

  it('buildCard：标题/金额格式/角色与状态文案/page 路径', () => {
    const card = rule.buildCard({
      vars: {
        ledgerId: 'ledger_1',
        orderNo: 'WS20261223AAA',
        role: 'DEALER',
        amountFen: 12345,
        status: 'PENDING',
      },
      settings: settingsOf(),
    });
    expect(card).toEqual({
      title: '分账已记账',
      body: '订单 WS20261223AAA 分账已记账，您分得 ¥123.45（经销商 · 待结算）',
      appid: 'wx379969ae538733fc',
      page: 'pages/settlement/detail?id=ledger_1&as=DEALER',
    });
  });

  it('buildCard：STORE / SETTLED_OFFLINE / VOID 文案映射', () => {
    const storeSettled = rule.buildCard({
      vars: {
        ledgerId: 'l2',
        orderNo: 'WS2',
        role: 'STORE',
        amountFen: 500,
        status: 'SETTLED_OFFLINE',
      },
      settings: settingsOf(),
    });
    expect(storeSettled.body).toBe('订单 WS2 分账已记账，您分得 ¥5.00（门店 · 已线下结算）');
    expect(storeSettled.page).toBe('pages/settlement/detail?id=l2&as=STORE');

    const voided = rule.buildCard({
      vars: {
        ledgerId: 'l3',
        orderNo: 'WS3',
        role: 'DEALER',
        amountFen: 0,
        status: 'VOID',
      },
      settings: settingsOf(),
    });
    expect(voided.body).toBe('订单 WS3 分账已记账，您分得 ¥0.00（经销商 · 已作废）');
  });

  it('buildCard：BEAUTICIAN 角色文案映射为「美容师」', () => {
    const card = rule.buildCard({
      vars: {
        ledgerId: 'l4',
        orderNo: 'WS5',
        role: 'BEAUTICIAN',
        amountFen: 300,
        status: 'PENDING',
      },
      settings: settingsOf(),
    });
    expect(card.body).toBe('订单 WS5 分账已记账，您分得 ¥3.00（美容师 · 待结算）');
    expect(card.page).toBe('pages/settlement/detail?id=l4&as=BEAUTICIAN');
  });

  it('page 地址拼接合法 role 的 as 参数，缺失或非法 role 不追加', () => {
    expect(buildStaffProfitSharingDetailPage('l1', 'DEALER')).toBe(
      'pages/settlement/detail?id=l1&as=DEALER',
    );
    expect(buildStaffProfitSharingDetailPage('l1', 'STORE')).toBe(
      'pages/settlement/detail?id=l1&as=STORE',
    );
    expect(buildStaffProfitSharingDetailPage('l1', 'BEAUTICIAN')).toBe(
      'pages/settlement/detail?id=l1&as=BEAUTICIAN',
    );
    expect(buildStaffProfitSharingDetailPage('l1')).toBe('pages/settlement/detail?id=l1');
    expect(buildStaffProfitSharingDetailPage('l1', '')).toBe('pages/settlement/detail?id=l1');
    expect(buildStaffProfitSharingDetailPage('l1', 'UNKNOWN')).toBe(
      'pages/settlement/detail?id=l1',
    );
    const card = rule.buildCard({
      vars: { ledgerId: 'l5', orderNo: 'WS6', amountFen: 1, status: 'PENDING' },
      settings: settingsOf(),
    });
    expect(card.page).toBe('pages/settlement/detail?id=l5');
  });

  it('page 中 ledgerId 做 encodeURIComponent 编码', () => {
    expect(buildStaffProfitSharingDetailPage('a b/c?d')).toBe(
      'pages/settlement/detail?id=a%20b%2Fc%3Fd',
    );
    const card = rule.buildCard({
      vars: { ledgerId: 'id+1=2', orderNo: 'WS4', role: 'STORE', amountFen: 1, status: 'PENDING' },
      settings: settingsOf(),
    });
    expect(card.page).toBe('pages/settlement/detail?id=id%2B1%3D2&as=STORE');
  });

  it('appid 读取平台参数 NOTIFY_STAFF_MINIAPP_APPID，缺省用默认值', () => {
    const custom = rule.buildCard({
      vars: { ledgerId: 'l1', orderNo: 'WS1', role: 'DEALER', amountFen: 100, status: 'PENDING' },
      settings: settingsOf({ NOTIFY_STAFF_MINIAPP_APPID: 'wx_custom' }),
    });
    expect(custom.appid).toBe('wx_custom');
  });
});

describe('notify-template STAFF.BEAUTICIAN_BOUND', () => {
  const rule = NOTIFY_RULES['STAFF.BEAUTICIAN_BOUND'];

  it('昵称去空格；缺省兜底「新顾客」；头像透传', () => {
    const withAll = rule.buildCard({
      vars: {
        customerId: 'u1',
        customerNickname: '  小美 ',
        customerAvatarUrl: ' https://cdn.example.com/a.jpg ',
        storeName: '滨江店',
      },
      settings: settingsOf(),
    });
    expect(withAll).toEqual({
      title: '新顾客绑定',
      body: '顾客「小美」已绑定为您的新顾客（滨江店）',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=u1',
      avatarUrl: 'https://cdn.example.com/a.jpg',
    });

    const empty = rule.buildCard({
      vars: { customerId: 'u2', customerNickname: '   ', storeName: '' },
      settings: settingsOf(),
    });
    expect(empty.body).toBe('顾客「新顾客」已绑定为您的新顾客');
    expect(empty.avatarUrl).toBeUndefined();
  });
});

describe('notify-template STAFF.BEAUTICIAN_SWITCH_SKIPPED', () => {
  const rule = NOTIFY_RULES['STAFF.BEAUTICIAN_SWITCH_SKIPPED'];

  it('注册新通知类型：渠道/接收人/开关键', () => {
    expect(rule).toBeDefined();
    expect(rule.bizType).toBe('STAFF.BEAUTICIAN_SWITCH_SKIPPED');
    expect(rule.channel).toBe('WECOM_APP');
    expect(rule.recipientType).toBe('STAFF');
    expect(rule.enabledSettingKey).toBe('NOTIFY_BEAUTICIAN_SWITCH_SKIPPED_ENABLED');
    expect(getNotifyRule('STAFF.BEAUTICIAN_SWITCH_SKIPPED')).toBe(rule);
  });

  it('buildCard：标题/原因/原门店与原美容师/后续处理/头像透传', () => {
    const card = rule.buildCard({
      vars: {
        customerId: 'u1',
        customerNickname: ' 小美 ',
        customerAvatarUrl: ' https://cdn.example.com/a.jpg ',
        previousStoreName: ' 滨江老店 ',
        previousStoreStaffName: ' 张小丽 ',
      },
      settings: settingsOf(),
    });
    expect(card).toEqual({
      title: '顾客绑定未切换',
      body: '顾客「小美」扫码添加了你，但该顾客 12 个月内换绑次数已用完（2 次），绑定门店与美容师保持为【滨江老店 / 张小丽】，本次未切换到你的名下；建议引导顾客联系客服或由后台处理。',
      appid: 'wx379969ae538733fc',
      page: 'pages/customer/detail?id=u1',
      avatarUrl: 'https://cdn.example.com/a.jpg',
    });
  });

  it('buildCard：仅原门店/仅原美容师/两者皆空/昵称缺省兜底', () => {
    const onlyStore = rule.buildCard({
      vars: { customerId: 'u1', previousStoreName: '滨江老店' },
      settings: settingsOf(),
    });
    expect(onlyStore.body).toContain('顾客「顾客」扫码添加了你');
    expect(onlyStore.body).toContain('绑定门店与美容师保持为【滨江老店】');

    const onlyStaff = rule.buildCard({
      vars: { customerId: 'u1', previousStoreStaffName: '张小丽' },
      settings: settingsOf(),
    });
    expect(onlyStaff.body).toContain('绑定门店与美容师保持为【张小丽】');

    const none = rule.buildCard({
      vars: { customerId: 'u1' },
      settings: settingsOf(),
    });
    expect(none.body).toContain('绑定门店与美容师保持不变');
    expect(none.avatarUrl).toBeUndefined();
  });

  it('appid 读取平台参数 NOTIFY_STAFF_MINIAPP_APPID，缺省用默认值', () => {
    const card = rule.buildCard({
      vars: { customerId: 'u1' },
      settings: settingsOf({ NOTIFY_STAFF_MINIAPP_APPID: 'wx_custom' }),
    });
    expect(card.appid).toBe('wx_custom');
  });
});
