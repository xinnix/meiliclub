import { describe, expect, it } from 'vitest';
import {
  buildBrandProfitSharingRequestBody,
  buildBrandProfitSharingReturnBody,
  buildBrandProfitSharingUnfreezeBody,
  evaluateBrandProfitSharingResponse,
  evaluateBrandProfitSharingReturnResponse,
} from './brand-profit-sharing.payload';

describe('连锁品牌分账请求体（官方文档字段逐字一致）', () => {
  it('请求分账请求体：snake_case 字段 + 接收方 name 走加密回调', () => {
    const encrypt = (plaintext: string) => `ENC(${plaintext})`;
    const body = buildBrandProfitSharingRequestBody(
      {
        brandMchid: '1900000108',
        subMchid: '1900000109',
        transactionId: '4208450740201411110007820472',
        outOrderNo: 'P20150806125346',
        receivers: [
          {
            type: 'MERCHANT_ID',
            account: '1900000110',
            name: '经销商有限公司',
            amount: 190,
            description: '分给商户1900000110',
          },
        ],
        finish: true,
      },
      encrypt,
    );

    expect(body).toEqual({
      brand_mchid: '1900000108',
      sub_mchid: '1900000109',
      transaction_id: '4208450740201411110007820472',
      out_order_no: 'P20150806125346',
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000110',
          amount: 190,
          description: '分给商户1900000110',
          name: 'ENC(经销商有限公司)',
        },
      ],
      finish: true,
    });
  });

  it('解冻剩余资金请求体', () => {
    expect(
      buildBrandProfitSharingUnfreezeBody({
        subMchid: '1900000109',
        transactionId: '4208450740201411110007820472',
        outOrderNo: 'P20150806125346',
        description: '分账完结',
      }),
    ).toEqual({
      sub_mchid: '1900000109',
      transaction_id: '4208450740201411110007820472',
      out_order_no: 'P20150806125346',
      description: '分账完结',
    });
  });

  it('分账回退请求体', () => {
    expect(
      buildBrandProfitSharingReturnBody({
        subMchid: '1900000109',
        outOrderNo: 'P20150806125346',
        outReturnNo: 'R20190516001',
        returnMchid: '86693852',
        amount: 10,
        description: '分账回退',
      }),
    ).toEqual({
      sub_mchid: '1900000109',
      out_order_no: 'P20150806125346',
      out_return_no: 'R20190516001',
      return_mchid: '86693852',
      amount: 10,
      description: '分账回退',
    });
  });
});

describe('连锁品牌分账响应解析', () => {
  it('FINISHED 且全部 SUCCESS → FINISHED', () => {
    const res = evaluateBrandProfitSharingResponse({
      status: 'FINISHED',
      receivers: [
        { account: '1900000109', result: 'SUCCESS', amount: 10 },
        { account: '1900000110', result: 'SUCCESS', amount: 20 },
      ],
    });
    expect(res).toEqual({ status: 'FINISHED' });
  });

  it('PROCESSING / 接收方 PENDING → PROCESSING', () => {
    expect(
      evaluateBrandProfitSharingResponse({
        status: 'PROCESSING',
        receivers: [{ account: '1900000109', result: 'PENDING' }],
      }),
    ).toEqual({ status: 'PROCESSING' });
  });

  it('接收方 CLOSED → FAILED 并携带 fail_reason', () => {
    const res = evaluateBrandProfitSharingResponse({
      status: 'FINISHED',
      receivers: [
        { account: '1900000109', result: 'SUCCESS' },
        { account: '1900000110', result: 'CLOSED', fail_reason: 'NO_RELATION' },
      ],
    });
    expect(res.status).toBe('FAILED');
    expect(res.errorCode).toBe('NO_RELATION');
    expect(res.errorMsg).toContain('1900000110');
  });

  it('status=FINISHED 但存在非 SUCCESS 接收方 → FAILED', () => {
    const res = evaluateBrandProfitSharingResponse({
      status: 'FINISHED',
      receivers: [{ account: '1900000109', result: 'PENDING' }],
    });
    expect(res.status).toBe('FAILED');
    expect(res.errorCode).toBe('RECEIVER_NOT_SUCCESS');
  });

  it('回退响应三态', () => {
    expect(evaluateBrandProfitSharingReturnResponse({ result: 'SUCCESS' })).toEqual({
      status: 'SUCCESS',
    });
    expect(evaluateBrandProfitSharingReturnResponse({ result: 'PROCESSING' })).toEqual({
      status: 'PROCESSING',
    });
    expect(
      evaluateBrandProfitSharingReturnResponse({ result: 'FAIL', fail_reason: 'ACCOUNT_ABNORMAL' }),
    ).toEqual({ status: 'FAILED', failReason: 'ACCOUNT_ABNORMAL' });
  });
});
