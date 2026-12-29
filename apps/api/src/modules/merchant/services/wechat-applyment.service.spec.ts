import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as crypto from 'crypto';
import axios from 'axios';
import { Wechatpay } from 'wechatpay-axios-plugin';
import { WechatApplymentService } from './wechat-applyment.service';

describe('连锁品牌分账接收方接口（POST /v3/brand/profitsharing/receivers/add）', () => {
  it('SDK 路由代理解析出官方路径与 POST 方法', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const wxpay: any = new Wechatpay({
      mchid: '1900000108',
      serial: 'SERIAL_NO',
      privateKey,
      certs: { PUB_KEY_ID_TEST: publicKey },
    });
    const requests: Array<Record<string, unknown>> = [];
    wxpay.client.request = vi.fn(
      async (pathname: string, method: string, data: unknown, config: unknown) => {
        requests.push({ pathname, method, data, config });
        return { data: {} };
      },
    );

    await wxpay.v3.brand.profitsharing.receivers.add.post({
      brand_mchid: '1900000108',
      appid: 'wx1234567890abcdef',
      type: 'MERCHANT_ID',
      account: '1900000900',
      name: '厦门经销商有限公司',
      relation_type: 'DISTRIBUTOR',
    });

    expect(requests).toEqual([
      {
        // SDK 内部 baseURL 为 https://api.mch.weixin.qq.com/，相对路径拼出官方
        // POST https://api.mch.weixin.qq.com/v3/brand/profitsharing/receivers/add
        pathname: 'v3/brand/profitsharing/receivers/add',
        method: 'post',
        data: {
          brand_mchid: '1900000108',
          appid: 'wx1234567890abcdef',
          type: 'MERCHANT_ID',
          account: '1900000900',
          name: '厦门经销商有限公司',
          relation_type: 'DISTRIBUTOR',
        },
        config: undefined,
      },
    ]);
  });

  it('addBrandProfitSharingReceiver 按官方契约传明文 name 且不带 Wechatpay-Serial 头', async () => {
    const settings: any = {
      getVersion: vi.fn(() => 1),
      get: vi.fn(() => ''),
    };
    const service = new WechatApplymentService(settings);
    const post = vi.fn(async () => ({ data: {} }));
    // 跳过 ensureSdk 重建：版本一致时直接复用注入的假 SDK 实例
    (service as any).cfgVersion = 1;
    (service as any).isConfigured = true;
    (service as any).wxpay = {
      v3: { brand: { profitsharing: { receivers: { add: { post } } } } },
    };

    await service.addBrandProfitSharingReceiver({
      brandMchid: '1900000108',
      appid: 'wx1234567890abcdef',
      account: '1900000900',
      name: '厦门经销商有限公司',
      relationType: 'DISTRIBUTOR',
    });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({
      brand_mchid: '1900000108',
      appid: 'wx1234567890abcdef',
      type: 'MERCHANT_ID',
      account: '1900000900',
      name: '厦门经销商有限公司',
      relation_type: 'DISTRIBUTOR',
    });
    // 仅 1 个入参（请求体），不传 headers，因此不会携带 Wechatpay-Serial
    expect(post.mock.calls[0]).toHaveLength(1);
  });

  it('addStandardProfitSharingReceiver：name RSAES-OAEP 加密、带 Wechatpay-Serial 头、CUSTOM 带 custom_relation', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const values: Record<string, string> = {
      WX_PAY_SP_MCH_ID: '1900000108',
      WX_PAY_SP_API_KEY: 'v3key',
      WX_PAY_SP_SERIAL_NO: 'SP_SERIAL_NO',
      WX_PAY_SP_PRIVATE_KEY_PEM: privateKey,
      WX_PAY_SP_PUBLIC_KEY_ID: 'PUB_KEY_ID_TEST',
      WX_PAY_SP_PUBLIC_KEY_PEM: publicKey,
    };
    const settings: any = {
      getVersion: vi.fn(() => 1),
      get: vi.fn((key: string) => values[key] ?? ''),
    };
    const service = new WechatApplymentService(settings);
    const post = vi.fn(async () => ({ data: {} }));
    (service as any).cfgVersion = 1;
    (service as any).isConfigured = true;
    (service as any).publicKeyId = 'PUB_KEY_ID_TEST';
    (service as any).wxpay = {
      v3: { profitsharing: { receivers: { add: { post } } } },
    };

    await service.addStandardProfitSharingReceiver({
      subMchid: '1900000108',
      appid: 'wx1234567890abcdef',
      account: '1900000900',
      name: '厦门经销商有限公司',
      relationType: 'CUSTOM',
      customRelation: '区域代理',
    });

    expect(post).toHaveBeenCalledTimes(1);
    const [body, config] = post.mock.calls[0] as unknown as [any, any];
    expect(body).toMatchObject({
      sub_mchid: '1900000108',
      appid: 'wx1234567890abcdef',
      type: 'MERCHANT_ID',
      account: '1900000900',
      relation_type: 'CUSTOM',
      custom_relation: '区域代理',
    });
    expect(body.name).not.toBe('厦门经销商有限公司');
    expect(typeof body.name).toBe('string');
    expect(body.name.length).toBeGreaterThan(20);
    expect(config).toEqual({ headers: { 'Wechatpay-Serial': 'PUB_KEY_ID_TEST' } });
  });
});

describe('WechatApplymentService 私钥 PEM 加固', () => {
  const MALFORMED_PRIVATE_PEM = [
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    'AAAA',
    ['-----END', 'PRIVATE KEY-----'].join(' '),
  ].join('\n');

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  function createService(overrides: Record<string, string> = {}) {
    const values: Record<string, string> = {
      WX_PAY_SP_MCH_ID: '1900000200',
      WX_PAY_SP_API_KEY: 'test-api-v3-key-0123456789ab',
      WX_PAY_SP_SERIAL_NO: 'SP_SERIAL_NO',
      WX_PAY_SP_PRIVATE_KEY_PEM: privateKey,
      WX_PAY_SP_PUBLIC_KEY_ID: 'PUB_KEY_ID_TEST',
      WX_PAY_SP_PUBLIC_KEY_PEM: publicKey,
      ...overrides,
    };
    const settings: any = {
      getVersion: vi.fn(() => 1),
      get: vi.fn((key: string) => values[key] ?? ''),
    };
    return new WechatApplymentService(settings);
  }

  beforeEach(() => {
    // 合法初始化会异步补拉平台证书，阻断外网请求
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { data: [] } } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('畸形私钥 PEM 下 onModuleInit 不抛异常，保持未配置状态', () => {
    const service = createService({ WX_PAY_SP_PRIVATE_KEY_PEM: MALFORMED_PRIVATE_PEM });

    expect(() => service.onModuleInit()).not.toThrow();
    expect(service.isReady()).toBe(false);
    expect((service as any).wxpay).toBeNull();
  });

  it('单行 \\n 转义的合法私钥可成功初始化', () => {
    const service = createService({
      WX_PAY_SP_PRIVATE_KEY_PEM: privateKey.trim().replace(/\r?\n/g, '\\n'),
    });

    expect(() => service.onModuleInit()).not.toThrow();
    expect(service.isReady()).toBe(true);
    expect(service.getSensitiveSerial()).toBe('PUB_KEY_ID_TEST');
  });
});
