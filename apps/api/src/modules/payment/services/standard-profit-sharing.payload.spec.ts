import { describe, expect, it } from 'vitest';
import { STANDARD_PROFIT_SHARING_RELATION_TYPES } from '@meiliclub/shared';
import {
  buildStandardProfitSharingReceiverBody,
  buildStandardProfitSharingRequestBody,
  buildStandardProfitSharingReturnBody,
  buildStandardProfitSharingUnfreezeBody,
} from './standard-profit-sharing.payload';

describe('普通服务商分账请求体构造', () => {
  it('接收方 11 枚举关系类型齐全', () => {
    expect([...STANDARD_PROFIT_SHARING_RELATION_TYPES].sort()).toEqual(
      [
        'SERVICE_PROVIDER',
        'STORE',
        'STAFF',
        'STORE_OWNER',
        'PARTNER',
        'HEADQUARTER',
        'BRAND',
        'DISTRIBUTOR',
        'USER',
        'SUPPLIER',
        'CUSTOM',
      ].sort(),
    );
  });

  it('添加接收方：sub_mchid/appid/type/account/加密 name/relation_type，CUSTOM 带 custom_relation', () => {
    const body = buildStandardProfitSharingReceiverBody(
      {
        subMchid: '1900000108',
        appid: 'wx1234567890abcdef',
        subAppid: 'wxsub123',
        type: 'MERCHANT_ID',
        account: '1900000900',
        name: '厦门经销商有限公司',
        relationType: 'CUSTOM',
        customRelation: '区域代理',
      },
      (plain) => `ENC(${plain})`,
    );
    expect(body).toEqual({
      sub_mchid: '1900000108',
      appid: 'wx1234567890abcdef',
      sub_appid: 'wxsub123',
      type: 'MERCHANT_ID',
      account: '1900000900',
      name: 'ENC(厦门经销商有限公司)',
      relation_type: 'CUSTOM',
      custom_relation: '区域代理',
    });
  });

  it('添加接收方：非 CUSTOM 不输出 custom_relation，无 subAppid 不输出 sub_appid', () => {
    const body = buildStandardProfitSharingReceiverBody(
      {
        subMchid: '1900000108',
        appid: 'wx1234567890abcdef',
        type: 'MERCHANT_ID',
        account: '1900000900',
        name: '门店',
        relationType: 'STORE',
        customRelation: 'ignored',
      },
      (plain) => `ENC(${plain})`,
    );
    expect(body.custom_relation).toBeUndefined();
    expect(body.sub_appid).toBeUndefined();
    expect(body.relation_type).toBe('STORE');
  });

  it('请求分账：sub_mchid + unfreeze_unsplit + 接收方 name 加密；appid 仅个人 openid 时输出', () => {
    const base = {
      subMchid: '1900000108',
      transactionId: 'tx1',
      outOrderNo: 'PS1',
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '经销商甲有限公司',
          amount: 1000,
          description: '经销分账',
        },
      ],
      unfreezeUnsplit: true,
    };
    const merchantOnly = buildStandardProfitSharingRequestBody(base, (p) => `ENC(${p})`);
    expect(merchantOnly).toEqual({
      sub_mchid: '1900000108',
      transaction_id: 'tx1',
      out_order_no: 'PS1',
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: 'ENC(经销商甲有限公司)',
          amount: 1000,
          description: '经销分账',
        },
      ],
      unfreeze_unsplit: true,
    });
    expect(merchantOnly.appid).toBeUndefined();

    const withOpenId = buildStandardProfitSharingRequestBody(
      {
        ...base,
        appid: 'wx1234567890abcdef',
        subAppid: 'wxsub123',
        receivers: [
          {
            type: 'PERSONAL_OPENID',
            account: 'openid-1',
            name: '张三',
            amount: 100,
            description: '用户分账',
          },
        ],
      },
      (p) => `ENC(${p})`,
    );
    expect(withOpenId.appid).toBe('wx1234567890abcdef');
    expect(withOpenId.sub_appid).toBe('wxsub123');
  });

  it('解冻请求体：sub_mchid/transaction_id/out_order_no/description', () => {
    expect(
      buildStandardProfitSharingUnfreezeBody({
        subMchid: '1900000108',
        transactionId: 'tx1',
        outOrderNo: 'PU1',
        description: '分账完结',
      }),
    ).toEqual({
      sub_mchid: '1900000108',
      transaction_id: 'tx1',
      out_order_no: 'PU1',
      description: '分账完结',
    });
  });

  it('回退请求体：固定 out_order_no、支持 order_id', () => {
    expect(
      buildStandardProfitSharingReturnBody({
        subMchid: '1900000108',
        orderId: 'wx_ps_1',
        outOrderNo: 'PS1',
        outReturnNo: 'PR1',
        returnMchid: '1900000111',
        amount: 100,
        description: '退款回退',
      }),
    ).toEqual({
      sub_mchid: '1900000108',
      order_id: 'wx_ps_1',
      out_order_no: 'PS1',
      out_return_no: 'PR1',
      return_mchid: '1900000111',
      amount: 100,
      description: '退款回退',
    });
  });
});
