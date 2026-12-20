import * as crypto from 'crypto';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Decorator, Formatter, Rsa } from 'wechatpay-axios-plugin';
import { WechatPayService } from './wechat-pay.service';
import { WechatPayPartnerClient } from './wechat-pay-partner-client.service';

/**
 * 微信支付双模式（direct / partner）单测：
 * - 用真实 RSA 密钥对测试签名/验签与调起支付签名；
 * - 用真实 AES-256-GCM 加密构造回调通知报文；
 * - 拦截 SDK `Decorator.request` 只校验请求路径/方法/载荷，不发任何外网请求；
 * - 拦截 axios.get，阻止平台证书自动下载触网。
 */

interface KeyPair {
  publicKey: string;
  privateKey: string;
}

function generateKeyPair(): KeyPair {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

const directMerchant = generateKeyPair();
const directPlatform = generateKeyPair();
const partnerMerchant = generateKeyPair();
const partnerPlatform = generateKeyPair();

const DIRECT_APP_ID = 'wx_direct_app';
const DIRECT_MCH_ID = '1900000001';
const DIRECT_API_KEY = '0123456789abcdef0123456789abcdef';
const DIRECT_PLATFORM_SERIAL = 'PUB_KEY_ID_DIRECT';

const SP_APP_ID = 'wx_sp_app';
const SP_MCH_ID = '1900000200';
const SUB_MCH_ID = '1900000100';
const SUB_APP_ID = 'wx_sub_app';
const SP_API_KEY = 'fedcba9876543210fedcba9876543210';
const SP_PLATFORM_SERIAL = 'PUB_KEY_ID_SP';

const NOTIFY_URL = 'https://api.example.com/payments/wechat/callback';
const REFUND_NOTIFY_URL = 'https://api.example.com/payments/wechat/refund-callback';

interface RecordedRequest {
  /** 模板占位符已按 config 替换后的真实路径 */
  path: string;
  method: string;
  data: any;
  config: any;
}

let requests: RecordedRequest[] = [];

function createSettings(values: Record<string, string>) {
  let version = 1;
  const map = new Map(Object.entries(values));
  const settings: any = {
    get: vi.fn((key: string) => map.get(key)),
    getVersion: vi.fn(() => version),
  };
  return {
    settings,
    set(key: string, value: string) {
      map.set(key, value);
      version++;
    },
  };
}

function createService(values: Record<string, string>) {
  const { settings, set } = createSettings(values);
  const partnerClient = new WechatPayPartnerClient(settings);
  const service = new WechatPayService(settings, partnerClient);
  return { service, partnerClient, settings, set };
}

function directSettings(extra: Record<string, string> = {}) {
  return {
    WX_PAY_APP_ID: DIRECT_APP_ID,
    WX_PAY_MCH_ID: DIRECT_MCH_ID,
    WX_PAY_API_KEY: DIRECT_API_KEY,
    WX_PAY_SERIAL_NO: 'DIRECT_MCH_SERIAL',
    WX_PAY_PRIVATE_KEY_PEM: directMerchant.privateKey,
    WX_PAY_PUBLIC_KEY_ID: DIRECT_PLATFORM_SERIAL,
    WX_PAY_PUBLIC_KEY_PEM: directPlatform.publicKey,
    WX_PAY_NOTIFY_URL: NOTIFY_URL,
    WX_PAY_REFUND_NOTIFY_URL: REFUND_NOTIFY_URL,
    ...extra,
  };
}

function partnerSettings(extra: Record<string, string> = {}) {
  return {
    WX_PAY_MODE: 'partner',
    WX_PAY_APP_ID: SP_APP_ID,
    WX_PAY_SUB_MCH_ID: SUB_MCH_ID,
    WX_PAY_NOTIFY_URL: NOTIFY_URL,
    WX_PAY_REFUND_NOTIFY_URL: REFUND_NOTIFY_URL,
    WX_PAY_SP_MCH_ID: SP_MCH_ID,
    WX_PAY_SP_API_KEY: SP_API_KEY,
    WX_PAY_SP_SERIAL_NO: 'SP_MCH_SERIAL',
    WX_PAY_SP_PRIVATE_KEY_PEM: partnerMerchant.privateKey,
    WX_PAY_SP_PUBLIC_KEY_ID: SP_PLATFORM_SERIAL,
    WX_PAY_SP_PUBLIC_KEY_PEM: partnerPlatform.publicKey,
    ...extra,
  };
}

/** 真实 AES-256-GCM 加密（密文 + 16 字节 auth tag 拼 base64，与微信支付规范一致） */
function encryptResource(payload: unknown, apiKey: string, aad = 'transaction') {
  const nonce = 'abcdef123456';
  const cipher = crypto.createCipheriv(
    'aes-256-gcm',
    Buffer.from(apiKey, 'utf8'),
    Buffer.from(nonce, 'utf8'),
  );
  cipher.setAAD(Buffer.from(aad));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    algorithm: 'AEAD_AES_256_GCM',
    ciphertext: encrypted.toString('base64'),
    associated_data: aad,
    nonce,
    original_type: 'transaction',
  };
}

/** 构造带真实签名的微信回调请求（body + 4 个验签头） */
function buildSignedCallback(
  eventType: string,
  payload: unknown,
  opts: {
    apiKey: string;
    serial: string;
    privateKey: string;
    timestamp?: number;
  },
) {
  const resource = encryptResource(payload, opts.apiKey);
  const body = JSON.stringify({
    id: 'EV-0001',
    create_time: '2026-12-16T10:00:00+08:00',
    resource_type: 'encrypt-resource',
    event_type: eventType,
    summary: '支付成功',
    resource,
  });
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const nonce = 'callbackNonce123456';
  const signature = Rsa.sign(
    Formatter.joinedByLineFeed(String(timestamp), nonce, body),
    opts.privateKey,
  );
  return {
    body,
    headers: {
      'wechatpay-timestamp': String(timestamp),
      'wechatpay-nonce': nonce,
      'wechatpay-signature': signature,
      'wechatpay-serial': opts.serial,
    },
  };
}

function directPayPayload(overrides: Record<string, unknown> = {}) {
  return {
    appid: DIRECT_APP_ID,
    mchid: DIRECT_MCH_ID,
    out_trade_no: 'WS20261216AAAAAA',
    transaction_id: 'wx_tx_direct_001',
    trade_type: 'JSAPI',
    trade_state: 'SUCCESS',
    trade_state_desc: '支付成功',
    bank_type: 'OTHERS',
    attach: 'order_direct_1',
    success_time: '2026-12-16T10:00:00+08:00',
    payer: { openid: 'o_direct_user' },
    amount: { total: 9900, payer_total: 9900, currency: 'CNY', payer_currency: 'CNY' },
    ...overrides,
  };
}

function partnerPayPayload(overrides: Record<string, unknown> = {}) {
  return {
    sp_appid: SP_APP_ID,
    sp_mchid: SP_MCH_ID,
    sub_mchid: SUB_MCH_ID,
    out_trade_no: 'WS20261216BBBBBB',
    transaction_id: 'wx_tx_partner_001',
    trade_type: 'JSAPI',
    trade_state: 'SUCCESS',
    trade_state_desc: '支付成功',
    bank_type: 'OTHERS',
    attach: 'order_partner_1',
    success_time: '2026-12-16T10:00:00+08:00',
    payer: { sp_openid: 'o_sp_user' },
    amount: { total: 100, payer_total: 100, currency: 'CNY', payer_currency: 'CNY' },
    ...overrides,
  };
}

function partnerRefundPayload(overrides: Record<string, unknown> = {}) {
  return {
    sp_mchid: SP_MCH_ID,
    sub_mchid: SUB_MCH_ID,
    out_trade_no: 'WS20261216BBBBBB',
    transaction_id: 'wx_tx_partner_001',
    out_refund_no: 'WSR20261216BBBBBB',
    refund_id: 'wx_refund_001',
    refund_status: 'SUCCESS',
    success_time: '2026-12-16T11:00:00+08:00',
    user_received_account: '支付用户零钱',
    amount: { total: 100, refund: 100, payer_total: 100, payer_refund: 100 },
    ...overrides,
  };
}

beforeEach(() => {
  requests = [];
  vi.spyOn(Decorator.prototype, 'request').mockImplementation(
    async (pathname?: string, method?: string, data?: any, config?: any) => {
      const resolved = (pathname ?? '').replace(/\{([^}]+)\}/g, (tmpl, named) =>
        config && Object.prototype.hasOwnProperty.call(config, named) ? config[named] : tmpl,
      );
      requests.push({
        path: resolved,
        method: (method ?? '').toUpperCase(),
        data,
        config,
      });
      if (resolved.includes('/refunds')) {
        return { data: { refund_id: 'wx_refund_001' } } as any;
      }
      if (resolved.includes('/close')) {
        return { data: {} } as any;
      }
      if (resolved.includes('/out-trade-no/')) {
        return {
          data: {
            trade_state: 'SUCCESS',
            transaction_id: 'wx_tx_query_001',
            success_time: '2026-12-16T10:00:00+08:00',
          },
        } as any;
      }
      if (resolved.includes('/transactions/jsapi')) {
        return { data: { prepay_id: 'wx_prepay_001' } } as any;
      }
      return { data: {} } as any;
    },
  );
  // 平台证书自动下载走原始 axios.get，单测阻断外网
  vi.spyOn(axios, 'get').mockResolvedValue({ data: { data: [] } } as any);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WechatPayService direct 模式（回归）', () => {
  it('未配置 WX_PAY_MODE 时默认 direct，activeSubMchid 为空', () => {
    const { service } = createService(directSettings());
    expect(service.getMode()).toBe('direct');
    expect(service.getActiveSubMchid()).toBeNull();
  });

  it('JSAPI 下单：POST /v3/pay/transactions/jsapi，载荷保持直连字段', async () => {
    const { service } = createService(directSettings());

    const prepayId = await service.createOrder({
      orderId: 'order_direct_1',
      orderNo: 'WS20261216AAAAAA',
      amount: 9900,
      description: '测试商品',
      openid: 'o_direct_user',
    });

    expect(prepayId).toBe('wx_prepay_001');
    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe('v3/pay/transactions/jsapi');
    expect(requests[0].method).toBe('POST');
    expect(requests[0].data).toEqual({
      appid: DIRECT_APP_ID,
      mchid: DIRECT_MCH_ID,
      description: '测试商品',
      out_trade_no: 'WS20261216AAAAAA',
      notify_url: NOTIFY_URL,
      amount: { total: 9900, currency: 'CNY' },
      payer: { openid: 'o_direct_user' },
      attach: 'order_direct_1',
    });
  });

  it('getPayParams：直连 AppID + 直连私钥签名可验签', () => {
    const { service } = createService(directSettings());

    const params = service.getPayParams('wx_prepay_001');

    expect(params.package).toBe('prepay_id=wx_prepay_001');
    expect(params.signType).toBe('RSA');
    const signMessage = Formatter.joinedByLineFeed(
      DIRECT_APP_ID,
      params.timeStamp,
      params.nonceStr,
      params.package,
    );
    expect(Rsa.verify(signMessage, params.paySign, directMerchant.publicKey)).toBe(true);
  });

  it('支付回调：验签 + 解密成功', async () => {
    const { service } = createService(directSettings());
    const { body, headers } = buildSignedCallback('TRANSACTION.SUCCESS', directPayPayload(), {
      apiKey: DIRECT_API_KEY,
      serial: DIRECT_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
    });

    const result = await service.handleCallback(body, headers);

    expect(result).toMatchObject({
      success: true,
      orderId: 'order_direct_1',
      orderNo: 'WS20261216AAAAAA',
      transactionId: 'wx_tx_direct_001',
      amount: 9900,
    });
    expect(result.paidAt).toEqual(new Date('2026-12-16T10:00:00+08:00'));
    expect(result.subMchid).toBeUndefined();
  });

  it('支付回调：篡改报文导致签名不匹配拒收', async () => {
    const { service } = createService(directSettings());
    const { body, headers } = buildSignedCallback('TRANSACTION.SUCCESS', directPayPayload(), {
      apiKey: DIRECT_API_KEY,
      serial: DIRECT_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
    });

    await expect(service.handleCallback(`${body} `, headers)).rejects.toThrow('签名不匹配');
  });

  it('支付回调：时间戳超出 5 分钟窗口拒收', async () => {
    const { service } = createService(directSettings());
    const expiredTs = Math.floor(Date.now() / 1000) - 301;
    const { body, headers } = buildSignedCallback('TRANSACTION.SUCCESS', directPayPayload(), {
      apiKey: DIRECT_API_KEY,
      serial: DIRECT_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
      timestamp: expiredTs,
    });

    await expect(service.handleCallback(body, headers)).rejects.toThrow('时间戳超出允许窗口');
  });

  it('支付回调：缺少验签头拒收', async () => {
    const { service } = createService(directSettings());
    const { body } = buildSignedCallback('TRANSACTION.SUCCESS', directPayPayload(), {
      apiKey: DIRECT_API_KEY,
      serial: DIRECT_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
    });

    await expect(service.handleCallback(body, {})).rejects.toThrow('缺少验签头');
  });

  it('退款：直连调用 /v3/refund/domestic/refunds 且不带 sub_mchid', async () => {
    const { service } = createService(directSettings());

    const refundId = await service.refund({
      orderNo: 'WS20261216AAAAAA',
      refundNo: 'WSR20261216AAAAAA',
      totalAmount: 9900,
      refundAmount: 9900,
      reason: '用户申请退款',
    });

    expect(refundId).toBe('wx_refund_001');
    expect(requests[0].path).toBe('v3/refund/domestic/refunds');
    expect(requests[0].method).toBe('POST');
    expect(requests[0].data).toEqual({
      out_trade_no: 'WS20261216AAAAAA',
      out_refund_no: 'WSR20261216AAAAAA',
      amount: { refund: 9900, total: 9900, currency: 'CNY' },
      reason: '用户申请退款',
      notify_url: REFUND_NOTIFY_URL,
    });
    expect(requests[0].data.sub_mchid).toBeUndefined();
  });

  it('查单与关单：直连路径与 mchid 参数正确', async () => {
    const { service } = createService(directSettings());

    const result = await service.queryOrder('WS20261216AAAAAA');
    expect(result).toEqual({
      status: 'SUCCESS',
      transactionId: 'wx_tx_query_001',
      paidAt: new Date('2026-12-16T10:00:00+08:00'),
    });
    expect(requests[0].path).toBe('v3/pay/transactions/out-trade-no/WS20261216AAAAAA');
    expect(requests[0].method).toBe('GET');
    expect(requests[0].config.params).toEqual({ mchid: DIRECT_MCH_ID });
    expect(requests[0].config.out_trade_no).toBe('WS20261216AAAAAA');

    await service.closeOrder('WS20261216AAAAAA');
    expect(requests[1].path).toBe('v3/pay/transactions/out-trade-no/WS20261216AAAAAA/close');
    expect(requests[1].method).toBe('POST');
    expect(requests[1].data).toEqual({ mchid: DIRECT_MCH_ID });
  });
});

describe('WechatPayService partner 模式', () => {
  it('getMode / getActiveSubMchid 返回服务商模式与特约商户号', () => {
    const { service } = createService(partnerSettings());
    expect(service.getMode()).toBe('partner');
    expect(service.getActiveSubMchid()).toBe(SUB_MCH_ID);
  });

  it('方式 A（未配 WX_PAY_SUB_APP_ID）：下单载荷使用 sp_openid、不传 sub_appid / settle_info', async () => {
    const { service } = createService(partnerSettings());

    const prepayId = await service.createOrder({
      orderId: 'order_partner_1',
      orderNo: 'WS20261216BBBBBB',
      amount: 100,
      description: '罗丽芬商品',
      openid: 'o_sp_user',
    });

    expect(prepayId).toBe('wx_prepay_001');
    expect(requests[0].path).toBe('v3/pay/partner/transactions/jsapi');
    expect(requests[0].method).toBe('POST');
    expect(requests[0].data).toEqual({
      sp_appid: SP_APP_ID,
      sp_mchid: SP_MCH_ID,
      sub_mchid: SUB_MCH_ID,
      description: '罗丽芬商品',
      out_trade_no: 'WS20261216BBBBBB',
      notify_url: NOTIFY_URL,
      amount: { total: 100, currency: 'CNY' },
      payer: { sp_openid: 'o_sp_user' },
      attach: 'order_partner_1',
    });
    expect(requests[0].data).not.toHaveProperty('sub_appid');
    expect(requests[0].data).not.toHaveProperty('settle_info');
  });

  it('门店收款：createOrder 传入门店 subMchid 时请求体使用门店商户号', async () => {
    const { service } = createService(partnerSettings());

    await service.createOrder({
      orderId: 'order_partner_3',
      orderNo: 'WS20261216DDDDDD',
      amount: 100,
      description: '罗丽芬商品',
      openid: 'o_sp_user',
      subMchid: '1900000888',
    });

    expect(requests[0].path).toBe('v3/pay/partner/transactions/jsapi');
    expect(requests[0].data.sub_mchid).toBe('1900000888');
  });

  it('门店收款：createOrder 未传 subMchid 时回落 WX_PAY_SUB_MCH_ID', async () => {
    const { service } = createService(partnerSettings());

    await service.createOrder({
      orderId: 'order_partner_4',
      orderNo: 'WS20261216EEEEEE',
      amount: 100,
      description: '罗丽芬商品',
      openid: 'o_sp_user',
    });

    expect(requests[0].data.sub_mchid).toBe(SUB_MCH_ID);
  });

  it('getCollectMode：默认 BRAND，配置 STORE 生效', () => {
    const { service, set } = createService(partnerSettings());
    expect(service.getCollectMode()).toBe('BRAND');
    set('WX_PAY_COLLECT_MODE', 'STORE');
    expect(service.getCollectMode()).toBe('STORE');
    set('WX_PAY_COLLECT_MODE', '  store ');
    expect(service.getCollectMode()).toBe('STORE');
  });

  it('分账红线：仅显式 profitSharing=true 才下发 settle_info.profit_sharing', async () => {
    const { service } = createService(partnerSettings());

    await service.createOrder({
      orderId: 'order_partner_1',
      orderNo: 'WS20261216BBBBBB',
      amount: 100,
      description: '罗丽芬商品',
      openid: 'o_sp_user',
      profitSharing: true,
    });

    expect(requests[0].data.settle_info).toEqual({ profit_sharing: true });
  });

  it('方式 A getPayParams：用 sp_appid + 服务商私钥签名可验签', () => {
    const { service } = createService(partnerSettings());

    const params = service.getPayParams('wx_prepay_001');

    const signMessage = Formatter.joinedByLineFeed(
      SP_APP_ID,
      params.timeStamp,
      params.nonceStr,
      params.package,
    );
    expect(Rsa.verify(signMessage, params.paySign, partnerMerchant.publicKey)).toBe(true);
    expect(Rsa.verify(signMessage, params.paySign, directMerchant.publicKey)).toBe(false);
  });

  it('方式 B（配置 WX_PAY_SUB_APP_ID）：下发 sub_appid + payer.sub_openid', async () => {
    const { service } = createService(partnerSettings({ WX_PAY_SUB_APP_ID: SUB_APP_ID }));

    await service.createOrder({
      orderId: 'order_partner_2',
      orderNo: 'WS20261216CCCCCC',
      amount: 200,
      description: '罗丽芬商品 B',
      openid: 'o_sub_user',
    });

    expect(requests[0].path).toBe('v3/pay/partner/transactions/jsapi');
    expect(requests[0].data).toMatchObject({
      sp_appid: SP_APP_ID,
      sub_appid: SUB_APP_ID,
      sp_mchid: SP_MCH_ID,
      sub_mchid: SUB_MCH_ID,
      payer: { sub_openid: 'o_sub_user' },
    });
    expect(requests[0].data.payer).not.toHaveProperty('sp_openid');

    const params = service.getPayParams('wx_prepay_001');
    const signMessage = Formatter.joinedByLineFeed(
      SUB_APP_ID,
      params.timeStamp,
      params.nonceStr,
      params.package,
    );
    expect(Rsa.verify(signMessage, params.paySign, partnerMerchant.publicKey)).toBe(true);
  });

  it('支付回调：服务商公钥验签 + 服务商 APIv3 密钥解密成功，返回 subMchid', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback('TRANSACTION.SUCCESS', partnerPayPayload(), {
      apiKey: SP_API_KEY,
      serial: SP_PLATFORM_SERIAL,
      privateKey: partnerPlatform.privateKey,
    });

    const result = await service.handleCallback(body, headers);

    expect(result).toMatchObject({
      success: true,
      orderId: 'order_partner_1',
      orderNo: 'WS20261216BBBBBB',
      transactionId: 'wx_tx_partner_001',
      amount: 100,
      subMchid: SUB_MCH_ID,
    });
  });

  it('支付回调：伪造签名（非服务商公钥对应私钥）拒收', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback('TRANSACTION.SUCCESS', partnerPayPayload(), {
      apiKey: SP_API_KEY,
      serial: SP_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
    });

    await expect(service.handleCallback(body, headers)).rejects.toThrow('签名不匹配');
  });

  it('支付回调：sp_mchid 不匹配拒收', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback(
      'TRANSACTION.SUCCESS',
      partnerPayPayload({ sp_mchid: '1999999999' }),
      {
        apiKey: SP_API_KEY,
        serial: SP_PLATFORM_SERIAL,
        privateKey: partnerPlatform.privateKey,
      },
    );

    await expect(service.handleCallback(body, headers)).rejects.toThrow('服务商商户号不匹配');
  });

  it('支付回调：门店收款 sub_mchid（非品牌户）放行，由业务层按订单快照核验', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback(
      'TRANSACTION.SUCCESS',
      partnerPayPayload({ sub_mchid: '1888888888' }),
      {
        apiKey: SP_API_KEY,
        serial: SP_PLATFORM_SERIAL,
        privateKey: partnerPlatform.privateKey,
      },
    );

    const result = await service.handleCallback(body, headers);

    expect(result).toMatchObject({ success: true, subMchid: '1888888888' });
  });

  it('退款回调：验签 + 解密成功，返回回调 sub_mchid', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback('REFUND.SUCCESS', partnerRefundPayload(), {
      apiKey: SP_API_KEY,
      serial: SP_PLATFORM_SERIAL,
      privateKey: partnerPlatform.privateKey,
    });

    const result = await service.handleRefundCallback(body, headers);

    expect(result).toMatchObject({
      orderNo: 'WS20261216BBBBBB',
      refundId: 'wx_refund_001',
      refundNo: 'WSR20261216BBBBBB',
      refundStatus: 'SUCCESS',
      subMchid: SUB_MCH_ID,
      amount: { total: 100, refund: 100, payerTotal: 100, payerRefund: 100 },
    });
    expect(result.refundedAt).toEqual(new Date('2026-12-16T11:00:00+08:00'));
  });

  it('退款回调：伪造签名拒收', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback('REFUND.SUCCESS', partnerRefundPayload(), {
      apiKey: SP_API_KEY,
      serial: SP_PLATFORM_SERIAL,
      privateKey: directPlatform.privateKey,
    });

    await expect(service.handleRefundCallback(body, headers)).rejects.toThrow('签名不匹配');
  });

  it('退款回调：门店收款 sub_mchid（非品牌户）放行并返回，由业务层按订单快照核验', async () => {
    const { service } = createService(partnerSettings());
    const { body, headers } = buildSignedCallback(
      'REFUND.SUCCESS',
      partnerRefundPayload({ sub_mchid: '1888888888' }),
      {
        apiKey: SP_API_KEY,
        serial: SP_PLATFORM_SERIAL,
        privateKey: partnerPlatform.privateKey,
      },
    );

    const result = await service.handleRefundCallback(body, headers);

    expect(result.subMchid).toBe('1888888888');
    expect(result.refundStatus).toBe('SUCCESS');
  });

  it('退款：优先用订单快照 subMchid，缺省回落 WX_PAY_SUB_MCH_ID', async () => {
    const { service } = createService(partnerSettings());

    await service.refund({
      orderNo: 'WS20261216BBBBBB',
      refundNo: 'WSR1',
      totalAmount: 100,
      refundAmount: 100,
      subMchid: '1900000777',
    });
    expect(requests[0].path).toBe('v3/refund/domestic/refunds');
    expect(requests[0].data.sub_mchid).toBe('1900000777');

    await service.refund({
      orderNo: 'WS20261216BBBBBB',
      refundNo: 'WSR2',
      totalAmount: 100,
      refundAmount: 100,
    });
    expect(requests[1].data.sub_mchid).toBe(SUB_MCH_ID);
  });

  it('查单：服务商路径，优先订单快照 subMchid，缺省回落配置', async () => {
    const { service } = createService(partnerSettings());

    const result = await service.queryOrder('WS20261216BBBBBB', { subMchid: '1900000777' });
    expect(result.status).toBe('SUCCESS');
    expect(requests[0].path).toBe('v3/pay/partner/transactions/out-trade-no/WS20261216BBBBBB');
    expect(requests[0].method).toBe('GET');
    expect(requests[0].config.params).toEqual({
      sp_mchid: SP_MCH_ID,
      sub_mchid: '1900000777',
    });
    expect(requests[0].config.out_trade_no).toBe('WS20261216BBBBBB');

    await service.queryOrder('WS20261216CCCCCC');
    expect(requests[1].config.params).toEqual({
      sp_mchid: SP_MCH_ID,
      sub_mchid: SUB_MCH_ID,
    });
  });

  it('关单：服务商路径，优先订单快照 subMchid，缺省回落配置', async () => {
    const { service } = createService(partnerSettings());

    await service.closeOrder('WS20261216BBBBBB', { subMchid: '1900000777' });
    expect(requests[0].path).toBe(
      'v3/pay/partner/transactions/out-trade-no/WS20261216BBBBBB/close',
    );
    expect(requests[0].method).toBe('POST');
    expect(requests[0].data).toEqual({ sp_mchid: SP_MCH_ID, sub_mchid: '1900000777' });

    await service.closeOrder('WS20261216CCCCCC');
    expect(requests[1].data).toEqual({ sp_mchid: SP_MCH_ID, sub_mchid: SUB_MCH_ID });
  });
});

describe('WechatPayPartnerClient 公共能力', () => {
  it('isReady / getSpMchId 与 encryptSensitive RSAES-OAEP 可被服务商私钥解密', () => {
    const { partnerClient } = createService(partnerSettings());

    expect(partnerClient.isReady()).toBe(true);
    expect(partnerClient.getSpMchId()).toBe(SP_MCH_ID);

    const { ciphertext, serial } = partnerClient.encryptSensitive('品牌子公司全称');
    expect(serial).toBe(SP_PLATFORM_SERIAL);
    const plaintext = Rsa.decrypt(
      ciphertext,
      Rsa.from(partnerPlatform.privateKey, Rsa.KEY_TYPE_PRIVATE),
    );
    expect(plaintext).toBe('品牌子公司全称');
  });

  it('平台参数版本变化后热更新服务商配置', () => {
    const { service, set } = createService(partnerSettings());
    expect(service.getActiveSubMchid()).toBe(SUB_MCH_ID);

    set('WX_PAY_SUB_MCH_ID', '1900000999');
    expect(service.getActiveSubMchid()).toBe('1900000999');
  });
});

/** 能通过 includes('PRIVATE KEY') 识别但 crypto.createPrivateKey 无法解析的畸形 PEM */
const MALFORMED_PRIVATE_PEM = [
  ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
  'AAAA',
  ['-----END', 'PRIVATE KEY-----'].join(' '),
].join('\n');

/** 把正常多行 PEM 压成单行字面量 \n 转义（模拟管理后台单行输入/环境变量误存） */
function toSingleLineEscapedPem(pem: string): string {
  return pem.trim().replace(/\r?\n/g, '\\n');
}

describe('私钥 PEM 加固：畸形配置不阻断启动', () => {
  it('direct 模式：畸形私钥 PEM 下 onModuleInit 不抛异常，保持未配置状态', () => {
    const { service } = createService(
      directSettings({ WX_PAY_PRIVATE_KEY_PEM: MALFORMED_PRIVATE_PEM }),
    );

    expect(() => service.onModuleInit()).not.toThrow();
    expect((service as any).isConfigured).toBe(false);
    expect((service as any).wxpay).toBeNull();
    expect(() => service.getPayParams('wx_prepay_001')).toThrow('微信支付未配置');
  });

  it('direct 模式：单行 \\n 转义的合法私钥可初始化并完成调起支付签名', () => {
    const { service } = createService(
      directSettings({
        WX_PAY_PRIVATE_KEY_PEM: toSingleLineEscapedPem(directMerchant.privateKey),
      }),
    );

    expect(() => service.onModuleInit()).not.toThrow();
    expect((service as any).isConfigured).toBe(true);

    const params = service.getPayParams('wx_prepay_001');
    const signMessage = Formatter.joinedByLineFeed(
      DIRECT_APP_ID,
      params.timeStamp,
      params.nonceStr,
      params.package,
    );
    expect(Rsa.verify(signMessage, params.paySign, directMerchant.publicKey)).toBe(true);
  });

  it('partner 模式：畸形服务商私钥 PEM 下 onModuleInit 不抛异常，isReady 为 false', () => {
    const { partnerClient } = createService(
      partnerSettings({ WX_PAY_SP_PRIVATE_KEY_PEM: MALFORMED_PRIVATE_PEM }),
    );

    expect(() => partnerClient.onModuleInit()).not.toThrow();
    expect(partnerClient.isReady()).toBe(false);
    expect((partnerClient as any).wxpay).toBeNull();
  });

  it('partner 模式：单行 \\n 转义的合法服务商私钥可初始化并完成调起支付签名', () => {
    const { service, partnerClient } = createService(
      partnerSettings({
        WX_PAY_SP_PRIVATE_KEY_PEM: toSingleLineEscapedPem(partnerMerchant.privateKey),
      }),
    );

    expect(() => partnerClient.onModuleInit()).not.toThrow();
    expect(partnerClient.isReady()).toBe(true);

    const params = service.getPayParams('wx_prepay_001');
    const signMessage = Formatter.joinedByLineFeed(
      SP_APP_ID,
      params.timeStamp,
      params.nonceStr,
      params.package,
    );
    expect(Rsa.verify(signMessage, params.paySign, partnerMerchant.publicKey)).toBe(true);
  });
});
