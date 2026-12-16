import { describe, expect, it, vi } from 'vitest';
import * as crypto from 'crypto';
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
});
