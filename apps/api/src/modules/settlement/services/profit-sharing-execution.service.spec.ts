import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationException } from '../../../core/exceptions';
import { WechatPayApiError } from '../../payment/services/wechat-pay-partner-client.service';
import {
  buildOutOrderNo,
  buildOutReturnNo,
  parseProfitSharingBillText,
  ProfitSharingExecutionService,
  resolvePayeeSubMchid,
} from './profit-sharing-execution.service';

const NOW = new Date('2026-12-20T12:00:00+08:00');
const BRAND = '1900000100';
const STORE_MCH = '1900000200';
const BRAND_NAME = '品牌主子公司有限公司';

function matchCondition(value: any, cond: any): boolean {
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return value instanceof Date && value?.getTime?.() === cond.getTime();
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    if ('in' in cond && !cond.in.includes(value)) return false;
    if ('not' in cond) {
      if (cond.not === null ? value === null || value === undefined : value === cond.not) {
        return false;
      }
    }
    if ('gt' in cond && !(value > cond.gt)) return false;
    if ('gte' in cond && !(value >= cond.gte)) return false;
    if ('lt' in cond && !(value < cond.lt)) return false;
    if ('lte' in cond && !(value <= cond.lte)) return false;
    if ('contains' in cond) {
      if (
        !String(value ?? '')
          .toLowerCase()
          .includes(String(cond.contains).toLowerCase())
      ) {
        return false;
      }
    }
    return true;
  }
  return value === cond;
}

function matchRow(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as any[]).some((c) => matchRow(row, c));
    if (key === 'AND') return (cond as any[]).every((c) => matchRow(row, c));
    return matchCondition(row[key], cond);
  });
}

function matchUnique(row: any, where: any): boolean {
  return Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'billDate_billType') {
      return row.billDate === value.billDate && row.billType === value.billType;
    }
    return row[key] === value;
  });
}

function createTable(name: string, defaults: () => Record<string, any> = () => ({})) {
  const rows: any[] = [];
  let seq = 0;
  const table: any = {
    rows,
    findMany: vi.fn(async (args: any = {}) => {
      let out = rows.filter((r) => matchRow(r, args.where)).map((r) => ({ ...r }));
      if (args.skip) out = out.slice(args.skip);
      if (args.take) out = out.slice(0, args.take);
      return out;
    }),
    findUnique: vi.fn(async (args: any) => {
      const found = rows.find((r) => matchUnique(r, args.where));
      return found ? { ...found } : null;
    }),
    findFirst: vi.fn(async (args: any) => {
      const found = rows.find((r) => matchRow(r, args.where));
      return found ? { ...found } : null;
    }),
    create: vi.fn(async (args: any) => {
      const row = { id: args.data.id ?? `${name}-${++seq}`, ...defaults(), ...args.data };
      rows.push(row);
      return { ...row };
    }),
    update: vi.fn(async (args: any) => {
      const row = rows.find((r) => matchUnique(r, args.where));
      if (!row) throw new Error(`${name} not found: ${JSON.stringify(args.where)}`);
      for (const [key, value] of Object.entries(args.data ?? {})) {
        if (
          value &&
          typeof value === 'object' &&
          !(value instanceof Date) &&
          !Array.isArray(value) &&
          'increment' in (value as any)
        ) {
          row[key] = (row[key] ?? 0) + (value as any).increment;
        } else {
          row[key] = value;
        }
      }
      return { ...row };
    }),
    count: vi.fn(async (args: any = {}) => rows.filter((r) => matchRow(r, args.where)).length),
  };
  return table;
}

function createClient() {
  return {
    isReady: vi.fn(() => true),
    getSpMchId: vi.fn(() => '1900000001'),
    brandProfitSharingRequest: vi.fn(async () => ({
      brand_mchid: BRAND,
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: 'PS1',
      order_id: 'wx_ps_1',
      status: 'FINISHED',
      receivers: [
        { type: 'MERCHANT_ID', account: '1900000111', amount: 1000, result: 'SUCCESS' },
        { type: 'MERCHANT_ID', account: '1900000112', amount: 500, result: 'SUCCESS' },
      ],
    })),
    brandProfitSharingQuery: vi.fn(async () => ({ status: 'FINISHED', receivers: [] })),
    brandProfitSharingUnfreeze: vi.fn(async () => ({
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: 'PU1',
      order_id: 'wx_unfreeze_1',
    })),
    brandProfitSharingReturn: vi.fn(async () => ({
      sub_mchid: BRAND,
      order_id: 'wx_ps_1',
      out_order_no: 'PS1',
      out_return_no: 'PR1',
      return_mchid: '1900000111',
      amount: 100,
      return_no: 'wx_return_1',
      result: 'SUCCESS',
    })),
    brandProfitSharingReturnQuery: vi.fn(async () => ({
      result: 'SUCCESS',
      return_no: 'wx_return_1',
    })),
    brandProfitSharingRemainAmount: vi.fn(),
    brandProfitSharingMaxRatio: vi.fn(),
    brandProfitSharingBillApply: vi.fn(async () => ({
      hash_type: 'SHA1',
      hash_value: 'abc',
      download_url: 'https://api.mch.weixin.qq.com/v3/billdownload/file?token=x',
    })),
    brandProfitSharingBillDownload: vi.fn(async () => ({
      text: '',
      sha1: 'abc',
      sha256: 'sha256-x',
    })),
    standardProfitSharingRequest: vi.fn(async () => ({
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: 'PS1',
      order_id: 'wx_ps_1',
      status: 'FINISHED',
      receivers: [{ type: 'MERCHANT_ID', account: '1900000111', amount: 1000, result: 'SUCCESS' }],
    })),
    standardProfitSharingQuery: vi.fn(async () => ({ status: 'FINISHED', receivers: [] })),
    standardProfitSharingUnfreeze: vi.fn(async () => ({
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: 'PU1',
      order_id: 'wx_unfreeze_1',
    })),
    standardProfitSharingReturn: vi.fn(async () => ({
      sub_mchid: BRAND,
      order_id: 'wx_ps_1',
      out_order_no: 'PS1',
      out_return_no: 'PR1',
      return_mchid: '1900000111',
      amount: 100,
      return_no: 'wx_return_1',
      result: 'SUCCESS',
    })),
    standardProfitSharingReturnQuery: vi.fn(async () => ({
      result: 'SUCCESS',
      return_no: 'wx_return_1',
    })),
    standardProfitSharingBillApply: vi.fn(async () => ({
      hash_type: 'SHA1',
      hash_value: 'abc',
      download_url: 'https://api.mch.weixin.qq.com/v3/billdownload/file?token=x',
    })),
    standardProfitSharingBillDownload: vi.fn(async () => ({
      text: '',
      sha1: 'abc',
      sha256: 'sha256-x',
    })),
  };
}

function createHarness(settingsMap: Record<string, string> = {}) {
  const settingsValues: Record<string, string> = {
    WX_PAY_MODE: 'partner',
    WX_PAY_BRAND_SHARING_ENABLED: 'true',
    WX_PAY_SUB_MCH_ID: BRAND,
    WX_PAY_SP_BRAND_MCH_NAME: BRAND_NAME,
    PROFIT_SHARING_ENABLED: 'true',
    PROFIT_SHARING_AFTERSALE_DAYS: '7',
    PROFIT_SHARING_MAX_RETRY: '3',
    PROFIT_SHARING_BILL_ENABLED: 'false',
    PROFIT_SHARING_AUTO_EXECUTE: 'true',
    ...settingsMap,
  };
  const prisma: any = {
    order: createTable('order', () => ({
      status: 'COMPLETED',
      profitSharable: true,
      refundedAt: null,
      confirmedAt: new Date(NOW.getTime() - 10 * 24 * 3600 * 1000),
    })),
    profitSharingLedger: createTable('ledger', () => ({ status: 'PENDING' })),
    merchant: createTable('merchant'),
    dealer: createTable('dealer'),
    store: createTable('store'),
    profitSharingOrder: createTable('pso', () => ({
      status: 'PENDING',
      retryCount: 0,
      completedAt: null,
      lastQueriedAt: null,
      lastErrorCode: null,
      lastErrorMsg: null,
      rawResponse: null,
      recordedAt: new Date(NOW.getTime() - 1000),
    })),
    profitSharingReturn: createTable('psr', () => ({
      status: 'PENDING',
      returnOrderNo: null,
      failReason: null,
      rawResponse: null,
      createdAt: new Date(NOW.getTime() - 1000),
      updatedAt: new Date(NOW.getTime() - 1000),
    })),
    profitSharingBill: createTable('psb', () => ({
      status: 'APPLIED',
      billType: 'PROFIT_SHARING',
      downloadUrl: null,
      sha256: null,
      summary: null,
      appliedAt: null,
      downloadedAt: null,
      checkedAt: null,
      error: null,
      createdAt: new Date(NOW.getTime() - 1000),
      updatedAt: new Date(NOW.getTime() - 1000),
    })),
    profitSharingBatch: createTable('batch', () => ({
      status: 'DRAFT',
      settlementMethod: null,
      settledAt: null,
      settledBy: null,
      settleNote: null,
      createdAt: new Date(NOW.getTime() - 1000),
      updatedAt: new Date(NOW.getTime() - 1000),
    })),
    profitSharingBatchItem: createTable('item', () => ({
      removedAt: null,
      amountFen: 0,
      createdAt: new Date(NOW.getTime() - 1000),
    })),
  };
  const settings = {
    get: vi.fn((key: string) => settingsValues[key]),
    getVersion: vi.fn(() => 1),
  };
  const client = createClient();
  const service = new ProfitSharingExecutionService(prisma, settings as any, client as any);
  return { service, prisma, settings, client };
}

function seedOrderAndLedger(
  ctx: ReturnType<typeof createHarness>,
  overrides: { order?: any; ledger?: any } = {},
) {
  const order = {
    id: 'o1',
    orderNo: 'WS20261216AAAAAA',
    status: 'COMPLETED',
    profitSharable: true,
    paySubMchid: BRAND,
    totalAmountFen: 10000,
    paidTransactionId: 'tx1',
    confirmedAt: new Date(NOW.getTime() - 10 * 24 * 3600 * 1000),
    refundedAt: null,
    refundAmountFen: null,
    ...overrides.order,
  };
  const ledger = {
    id: 'l1',
    orderId: 'o1',
    orderNo: order.orderNo,
    status: 'PENDING',
    payeeType: 'BRAND',
    calcBaseFen: 10000,
    dealerAmountFen: 1000,
    storeAmountFen: 500,
    brandAmountFen: 8500,
    dealerMerchantId: 'm-d',
    storeMerchantId: 'm-s',
    dealerId: 'dl1',
    storeId: 'st1',
    dealerExternalId: 201,
    storeExternalId: 101,
    ...overrides.ledger,
  };
  ctx.prisma.order.rows.push(order);
  ctx.prisma.profitSharingLedger.rows.push(ledger);
  ctx.prisma.merchant.rows.push(
    { id: 'm-d', dealerId: 'dl1', subMchid: '1900000111', merchantFullName: '经销商甲有限公司' },
    { id: 'm-s', storeId: 'st1', subMchid: '1900000112', merchantFullName: '门店乙有限公司' },
  );
  return { order, ledger };
}

describe('ProfitSharingExecutionService 开关门禁', () => {
  it('开关关闭：引擎空跑，不查订单不调微信', async () => {
    const ctx = createHarness({ PROFIT_SHARING_ENABLED: 'false' });
    const res = await ctx.service.runScan(NOW);
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('PROFIT_SHARING_DISABLED');
    expect(ctx.prisma.order.findMany).not.toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
  });

  it('开关开启但 WX_PAY_MODE=direct：按未开启处理，引擎不执行', async () => {
    const ctx = createHarness({ WX_PAY_MODE: 'direct' });
    const res = await ctx.service.runScan(NOW);
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('WX_PAY_MODE_NOT_PARTNER');
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const status = ctx.service.getEngineStatus();
    expect(status).toMatchObject({
      enabled: true,
      wxPayMode: 'direct',
      partnerMode: false,
      effectiveEnabled: false,
    });
  });

  it('开关开启且 partner：生效', () => {
    const ctx = createHarness();
    expect(ctx.service.isActive()).toBe(true);
    expect(ctx.service.getEngineStatus()).toMatchObject({
      enabled: true,
      partnerMode: true,
      effectiveEnabled: true,
      afterSaleDays: 7,
      maxRetry: 3,
      billEnabled: false,
      partnerClientReady: true,
    });
  });
});

describe('ProfitSharingExecutionService 候选扫描与分账请求', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  it('三方应结 > 0：先落 REQUESTED 再请求分账，响应 FINISHED → FINISHED', async () => {
    const { order } = seedOrderAndLedger(ctx);
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ skipped: false, scanned: 1, requested: 1, unfrozen: 0, failed: 0 });

    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FINISHED');
    expect(record.orderId).toBe('o1');
    expect(record.brandMchid).toBe(BRAND);
    expect(record.amountFen).toBe(10000);
    expect(record.completedAt).toBeInstanceOf(Date);
    expect(record.outOrderNo.startsWith('PS')).toBe(true);
    expect(record.outOrderNo.length).toBeLessThanOrEqual(32);
    expect(record.outOrderNo).toBe(buildOutOrderNo('PS', order));

    // 先落库（create）再调用微信
    expect(ctx.prisma.profitSharingOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'REQUESTED', orderId: 'o1' }),
    });
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledWith({
      brandMchid: BRAND,
      subMchid: BRAND,
      transactionId: 'tx1',
      outOrderNo: record.outOrderNo,
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '经销商甲有限公司',
          amount: 1000,
          description: `经销分账-${order.orderNo}`,
        },
        {
          type: 'MERCHANT_ID',
          account: '1900000112',
          name: '门店乙有限公司',
          amount: 500,
          description: `门店分账-${order.orderNo}`,
        },
      ],
      finish: true,
    });
    expect(
      (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0].receivers.some(
        (r: any) => r.account === BRAND,
      ),
    ).toBe(false);
  });

  it('响应 PROCESSING → 保持 REQUESTED，等轮询查询终态', async () => {
    seedOrderAndLedger(ctx);
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'PROCESSING',
      receivers: [{ account: '1900000111', result: 'PENDING' }],
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('REQUESTED');

    const outOrderNo = ctx.prisma.profitSharingOrder.rows[0].outOrderNo;
    ctx.client.brandProfitSharingQuery.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: '1900000111', result: 'SUCCESS' },
        { account: '1900000112', result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingQuery).toHaveBeenCalledWith({
      subMchid: BRAND,
      transactionId: 'tx1',
      outOrderNo,
    });
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
    expect(ctx.prisma.profitSharingOrder.rows[0].lastQueriedAt).toBeInstanceOf(Date);
  });

  it('接收方 CLOSED → FAILED 记错误并 retryCount+1', async () => {
    seedOrderAndLedger(ctx);
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: '1900000111', result: 'SUCCESS' },
        { account: '1900000112', result: 'CLOSED', fail_reason: 'NO_RELATION' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    expect(record.lastErrorCode).toBe('NO_RELATION');
    expect(record.lastErrorMsg).toContain('1900000112');
    expect(record.retryCount).toBe(1);
  });

  it('接收方商户号缺失 → 标 FAILED 且不发起请求', async () => {
    seedOrderAndLedger(ctx);
    ctx.prisma.merchant.rows.find((m: any) => m.id === 'm-s').subMchid = null;
    const res = await ctx.service.runScan(NOW);
    expect(res.failed).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    expect(record.lastErrorCode).toBe('RECEIVER_MCHID_MISSING');
    expect(record.lastErrorMsg).toContain('接收方商户号缺失');
  });

  it('接收方不得为出资品牌商户号（红线）', async () => {
    seedOrderAndLedger(ctx);
    ctx.prisma.merchant.rows.find((m: any) => m.id === 'm-d').subMchid = BRAND;
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'RECEIVER_IS_BRAND',
    });
  });

  it('未过售后期不扫描（confirmedAt + AFTERSALE_DAYS > now）', async () => {
    seedOrderAndLedger(ctx, {
      order: { confirmedAt: new Date(NOW.getTime() - 2 * 24 * 3600 * 1000) },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res.scanned).toBe(0);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
  });

  it('已存在记录（FINISHED/REQUESTED 等）不重复创建', async () => {
    seedOrderAndLedger(ctx);
    await ctx.service.runScan(NOW);
    await ctx.service.runScan(NOW);
    expect(ctx.prisma.profitSharingOrder.rows).toHaveLength(1);
    expect(ctx.prisma.profitSharingOrder.create).toHaveBeenCalledTimes(1);
  });

  it('单条外部调用失败不中断整轮扫描', async () => {
    seedOrderAndLedger(ctx, { order: { id: 'o1', orderNo: 'WS1', paidTransactionId: 'tx1' } });
    seedOrderAndLedger(ctx, {
      order: { id: 'o2', orderNo: 'WS2', paidTransactionId: 'tx2' },
      ledger: { id: 'l2', orderId: 'o2', orderNo: 'WS2' },
    });
    ctx.prisma.merchant.rows.push(
      { id: 'm-d2', subMchid: '1900000111', merchantFullName: '经销商甲' },
      { id: 'm-s2', subMchid: '1900000112', merchantFullName: '门店乙' },
    );
    ctx.prisma.profitSharingLedger.rows[1].dealerMerchantId = 'm-d2';
    ctx.prisma.profitSharingLedger.rows[1].storeMerchantId = 'm-s2';
    ctx.client.brandProfitSharingRequest
      .mockRejectedValueOnce(new WechatPayApiError(400, 'PARAM_ERROR', '参数错误'))
      .mockResolvedValueOnce({
        status: 'FINISHED',
        receivers: [
          { account: '1900000111', result: 'SUCCESS' },
          { account: '1900000112', result: 'SUCCESS' },
        ],
      } as any);
    const res = await ctx.service.runScan(NOW);
    expect(res.scanned).toBe(2);
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(2);
    expect(ctx.prisma.profitSharingOrder.rows.map((r: any) => r.status).sort()).toEqual([
      'FAILED',
      'FINISHED',
    ]);
  });
});

describe('ProfitSharingExecutionService 解冻路径与重试', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  it('无渠道/三方应结 = 0：走解冻 finish-order，成功 → UNFROZEN，使用不同单号前缀', async () => {
    seedOrderAndLedger(ctx, {
      ledger: { dealerAmountFen: 0, storeAmountFen: 0, brandAmountFen: 10000 },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res.unfrozen).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.outOrderNo.startsWith('PU')).toBe(true);
    expect(record.status).toBe('UNFROZEN');
    expect(ctx.client.brandProfitSharingUnfreeze).toHaveBeenCalledWith({
      subMchid: BRAND,
      transactionId: 'tx1',
      outOrderNo: record.outOrderNo,
      description: '分账完结-WS20261216AAAAAA',
    });
  });

  it('解冻失败 → UNFREEZE_FAILED，重试复用同一 outOrderNo', async () => {
    seedOrderAndLedger(ctx, {
      ledger: { dealerAmountFen: 0, storeAmountFen: 0, brandAmountFen: 10000 },
    });
    ctx.client.brandProfitSharingUnfreeze.mockRejectedValueOnce(
      new WechatPayApiError(500, 'SYSTEM_ERROR', '系统异常'),
    );
    await ctx.service.runScan(NOW);
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('UNFREEZE_FAILED');
    expect(record.retryCount).toBe(1);
    const outOrderNo = record.outOrderNo;

    ctx.client.brandProfitSharingUnfreeze.mockResolvedValueOnce({
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: outOrderNo,
      order_id: 'wx_unfreeze_2',
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.prisma.profitSharingOrder.rows).toHaveLength(1);
    expect(ctx.client.brandProfitSharingUnfreeze).toHaveBeenCalledTimes(2);
    expect((ctx.client.brandProfitSharingUnfreeze as any).mock.calls[1][0].outOrderNo).toBe(
      outOrderNo,
    );
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('UNFROZEN');
  });

  it('失败重试复用同一 outOrderNo 与接收方快照；达 maxRetry 不再重试', async () => {
    seedOrderAndLedger(ctx);
    ctx.client.brandProfitSharingRequest.mockRejectedValueOnce(
      new WechatPayApiError(500, 'SYSTEM_ERROR', '系统异常'),
    );
    await ctx.service.runScan(NOW);
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    expect(record.retryCount).toBe(1);
    const outOrderNo = record.outOrderNo;
    const receiversSnapshot = record.receivers;

    ctx.client.brandProfitSharingRequest.mockClear();
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: '1900000111', result: 'SUCCESS' },
        { account: '1900000112', result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(1);
    expect((ctx.client.brandProfitSharingRequest as any).mock.calls[0][0].outOrderNo).toBe(
      outOrderNo,
    );
    expect((ctx.client.brandProfitSharingRequest as any).mock.calls[0][0].receivers).toEqual(
      receiversSnapshot.map((r: any) => ({
        type: r.type,
        account: r.account,
        name: r.name,
        amount: r.amountFen,
        description: r.description,
      })),
    );
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');

    // 达上限：另一个失败记录 retryCount=3 不再自动重试
    const ctx2 = createHarness();
    seedOrderAndLedger(ctx2);
    ctx2.prisma.profitSharingOrder.rows.push({
      id: 'r-fail',
      orderId: 'o1',
      orderNo: 'WS20261216AAAAAA',
      outOrderNo: 'PSFIXED-1',
      transactionId: 'tx1',
      brandMchid: BRAND,
      spMchid: '1900000001',
      amountFen: 10000,
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '经销商甲',
          amountFen: 1000,
          description: 'd',
        },
      ],
      status: 'FAILED',
      retryCount: 3,
      recordedAt: new Date(),
    });
    await ctx2.service.runScan(NOW);
    expect(ctx2.client.brandProfitSharingRequest).not.toHaveBeenCalled();
  });

  it('配置缺失型失败重试时重新解析接收方并复用原 outOrderNo', async () => {
    seedOrderAndLedger(ctx);
    ctx.prisma.merchant.rows.find((m: any) => m.id === 'm-s').subMchid = null;
    await ctx.service.runScan(NOW);
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    const outOrderNo = record.outOrderNo;

    // 管理员补全商户号
    ctx.prisma.merchant.rows.find((m: any) => m.id === 'm-s').subMchid = '1900000112';
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(1);
    expect((ctx.client.brandProfitSharingRequest as any).mock.calls[0][0].outOrderNo).toBe(
      outOrderNo,
    );
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
  });

  it('轮询查单异常：保留 REQUESTED 并记录错误，不清空状态', async () => {
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'r1',
      orderId: 'o1',
      orderNo: 'WS1',
      outOrderNo: 'PS1',
      transactionId: 'tx1',
      brandMchid: BRAND,
      spMchid: '1900000001',
      amountFen: 10000,
      receivers: [],
      status: 'REQUESTED',
      retryCount: 0,
      recordedAt: new Date(),
    });
    ctx.client.brandProfitSharingQuery.mockRejectedValueOnce(
      new WechatPayApiError(429, 'FREQUENCY_LIMITED', '频率过高'),
    );
    await ctx.service.pollPendingOrders(NOW);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('REQUESTED');
    expect(ctx.prisma.profitSharingOrder.rows[0].lastErrorCode).toBe('FREQUENCY_LIMITED');
  });
});

describe('ProfitSharingExecutionService 退款联动与分账回退', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  function seedFinished(
    overrides: { refundAmountFen?: number; status?: string; totalAmountFen?: number } = {},
  ) {
    const totalAmountFen = overrides.totalAmountFen ?? 10000;
    ctx.prisma.order.rows.push({
      id: 'o1',
      orderNo: 'WS1',
      status: 'REFUNDED',
      totalAmountFen,
      refundAmountFen: overrides.refundAmountFen ?? totalAmountFen,
      confirmedAt: new Date(NOW.getTime() - 30 * 24 * 3600 * 1000),
    });
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'ps1',
      orderId: 'o1',
      orderNo: 'WS1',
      outOrderNo: 'PS1',
      transactionId: 'tx1',
      brandMchid: BRAND,
      spMchid: '1900000001',
      amountFen: totalAmountFen,
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '经销商甲',
          amountFen: 1000,
          description: 'd',
          beneficiary: 'DEALER',
        },
        {
          type: 'MERCHANT_ID',
          account: '1900000112',
          name: '门店乙',
          amountFen: 500,
          description: 's',
          beneficiary: 'STORE',
        },
      ],
      status: overrides.status ?? 'FINISHED',
      retryCount: 0,
      recordedAt: new Date(),
    });
  }

  it('全额退款且尚未 REQUESTED（PENDING/FAILED）→ CANCELLED，不再分账', async () => {
    seedFinished({ status: 'FAILED' });
    const res = await ctx.service.handleRefundForOrder('o1');
    expect(res.cancelled).toBe(true);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('CANCELLED');
    expect(ctx.client.brandProfitSharingReturn).not.toHaveBeenCalled();
  });

  it('已 FINISHED 后全额退款：为每个受益方生成回退并调用 /returnorders', async () => {
    seedFinished();
    const res = await ctx.service.handleRefundForOrder('o1');
    expect(res.created).toBe(2);
    const returns = ctx.prisma.profitSharingReturn.rows;
    expect(returns).toHaveLength(2);
    expect(returns.map((r: any) => r.amountFen).sort((a: number, b: number) => a - b)).toEqual([
      500, 1000,
    ]);
    for (const r of returns) {
      expect(r.outReturnNo.startsWith('PR')).toBe(true);
      expect(r.status).toBe('SUCCESS');
      expect(r.returnOrderNo).toBe('wx_return_1');
    }
    expect(ctx.client.brandProfitSharingReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        subMchid: BRAND,
        outOrderNo: 'PS1',
        returnMchid: '1900000111',
        amount: 1000,
      }),
    );
  });

  it('部分退款按比例向下取整（floor），不超过各方已分金额', async () => {
    seedFinished({ refundAmountFen: 3000 });
    await ctx.service.handleRefundForOrder('o1');
    const amounts = ctx.prisma.profitSharingReturn.rows
      .map((r: any) => r.amountFen)
      .sort((a: number, b: number) => a - b);
    // 1000 * 3000 / 10000 = 300；500 * 3000 / 10000 = 150
    expect(amounts).toEqual([150, 300]);
  });

  it('已有 SUCCESS/PROCESSING 回退扣减，累计不超过已分金额', async () => {
    seedFinished({ refundAmountFen: 10000 });
    ctx.prisma.profitSharingReturn.rows.push({
      id: 'old',
      outReturnNo: 'PROLD1',
      profitSharingOrderId: 'ps1',
      outOrderNo: 'PS1',
      orderId: 'o1',
      receiverAccount: '1900000111',
      amountFen: 600,
      description: 'old',
      status: 'SUCCESS',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await ctx.service.handleRefundForOrder('o1');
    const forDealer = ctx.prisma.profitSharingReturn.rows.filter(
      (r: any) => r.receiverAccount === '1900000111',
    );
    // 已退 600，本次只能再回退 1000-600=400
    expect(forDealer.map((r: any) => r.amountFen).sort((a: number, b: number) => a - b)).toEqual([
      400, 600,
    ]);
    const forStore = ctx.prisma.profitSharingReturn.rows.filter(
      (r: any) => r.receiverAccount === '1900000112',
    );
    expect(forStore[0].amountFen).toBe(500);
  });

  it('同退款事件幂等：同 outReturnNo 已存在则不重复建单', async () => {
    seedFinished();
    const outReturnNo = buildOutReturnNo('ps1', '1900000111', 10000);
    ctx.prisma.profitSharingReturn.rows.push({
      id: 'dup',
      outReturnNo,
      profitSharingOrderId: 'ps1',
      outOrderNo: 'PS1',
      orderId: 'o1',
      receiverAccount: '1900000111',
      amountFen: 1000,
      description: 'dup',
      status: 'SUCCESS',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await ctx.service.handleRefundForOrder('o1');
    expect(
      ctx.prisma.profitSharingReturn.rows.filter((r: any) => r.receiverAccount === '1900000111'),
    ).toHaveLength(1);
  });

  it('回退接口失败落 FAILED + 记录原因，不抛出阻塞退款', async () => {
    seedFinished();
    ctx.client.brandProfitSharingReturn.mockRejectedValue(
      new WechatPayApiError(403, 'NO_AUTH', '回退方未开通分账回退功能'),
    );
    const res = await ctx.service.handleRefundForOrder('o1');
    expect(res.created).toBe(2);
    const returns = ctx.prisma.profitSharingReturn.rows;
    expect(returns.every((r: any) => r.status === 'FAILED')).toBe(true);
    expect(returns[0].failReason).toContain('NO_AUTH');
  });

  it('回退补扫：已退款订单与 FINISHED 记录缺回退时补建', async () => {
    seedFinished();
    const created = await ctx.service.backfillRefundReturns(NOW);
    expect(created).toBe(2);
    expect(ctx.prisma.profitSharingReturn.rows).toHaveLength(2);
    // 再次补扫幂等
    expect(await ctx.service.backfillRefundReturns(NOW)).toBe(0);
  });

  it('手动发起回退：校验接收方与可回退余额，复用幂等单号', async () => {
    seedFinished();
    await expect(
      ctx.service.createManualReturn({
        profitSharingOrderId: 'ps1',
        receiverAccount: '9999999999',
        amountFen: 100,
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      ctx.service.createManualReturn({
        profitSharingOrderId: 'ps1',
        receiverAccount: '1900000111',
        amountFen: 1001,
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    const created = await ctx.service.createManualReturn({
      profitSharingOrderId: 'ps1',
      receiverAccount: '1900000111',
      amountFen: 300,
    });
    expect(created.status).toBe('SUCCESS');
    expect(created.outReturnNo).toBe(
      buildOutReturnNo('ps1', '1900000111', 300, 'manual:手动分账回退-WS1'),
    );
  });

  it('查询分账回退：PROCESSING 回退查询后更新 SUCCESS', async () => {
    seedFinished();
    ctx.prisma.profitSharingReturn.rows.push({
      id: 'ret1',
      outReturnNo: 'PR1',
      profitSharingOrderId: 'ps1',
      outOrderNo: 'PS1',
      orderId: 'o1',
      receiverAccount: '1900000111',
      amountFen: 100,
      description: 'x',
      status: 'PROCESSING',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const updated = await ctx.service.queryReturnById('ret1');
    expect(updated.status).toBe('SUCCESS');
    expect(ctx.client.brandProfitSharingReturnQuery).toHaveBeenCalledWith({
      subMchid: BRAND,
      outReturnNo: 'PR1',
      outOrderNo: 'PS1',
    });
  });
});

describe('ProfitSharingExecutionService 每日分账账单', () => {
  const CSV = ['`单号,`金额', '`P1,`10.00', '`汇总,`金额', '`合计,`10.00'].join('\n');

  it('账单文本解析：明细行数 + 金额（元→分）', () => {
    expect(parseProfitSharingBillText(CSV)).toEqual({
      parsed: true,
      detailCount: 1,
      amountFen: 1000,
    });
    expect(parseProfitSharingBillText('not a bill').parsed).toBe(false);
    expect(parseProfitSharingBillText('').parsed).toBe(false);
  });

  it('手动核对：申请→下载→解析→与本地 FINISHED 汇总比对，无差异 CHECKED', async () => {
    const ctx = createHarness();
    const billDate = '2026-12-19';
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'ps1',
      orderId: 'o1',
      orderNo: 'WS1',
      outOrderNo: 'PS1',
      transactionId: 'tx1',
      brandMchid: BRAND,
      spMchid: '1900000001',
      amountFen: 2000,
      receivers: [
        { type: 'MERCHANT_ID', account: '1900000111', amountFen: 1000, description: 'd' },
      ],
      status: 'FINISHED',
      completedAt: new Date('2026-12-19T15:00:00+08:00'),
      retryCount: 0,
      recordedAt: new Date(),
    });
    ctx.client.brandProfitSharingBillDownload.mockResolvedValue({
      text: CSV,
      sha1: 'abc',
      sha256: 'sha256-x',
    } as any);
    const res = await ctx.service.runBillCheck(billDate, NOW);
    expect(res.status).toBe('CHECKED');
    expect(res.sha256).toBe('sha256-x');
    expect(res.summary).toMatchObject({
      local: { finishedCount: 1, receiverAmountFen: 1000, orderAmountFen: 2000 },
      bill: { parsed: true, detailCount: 1, amountFen: 1000 },
      differences: [],
    });
    expect(ctx.client.brandProfitSharingBillApply).toHaveBeenCalledWith({
      billDate,
      subMchid: BRAND,
      tarType: 'GZIP',
    });
  });

  it('账单差异写入 summary.differences 并告警', async () => {
    const ctx = createHarness();
    const billDate = '2026-12-19';
    ctx.client.brandProfitSharingBillDownload.mockResolvedValue({
      text: ['`单号,`金额', '`P1,`10.00', '`P2,`10.00', '`汇总,`金额', '`合计,`20.00'].join('\n'),
      sha1: 'abc',
      sha256: 'sha256-x',
    } as any);
    const res = await ctx.service.runBillCheck(billDate, NOW);
    expect(res.status).toBe('CHECKED');
    expect(res.summary.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'detailCount', local: 0, bill: 2 }),
        expect.objectContaining({ field: 'amountFen', local: 0, bill: 2000 }),
      ]),
    );
    expect(res.error).toContain('对账差异');
  });

  it('账单解析失败降级：保留下载摘要与错误，不抛错', async () => {
    const ctx = createHarness();
    ctx.client.brandProfitSharingBillDownload.mockResolvedValue({
      text: 'garbage',
      sha1: 'abc',
      sha256: 'sha256-y',
    } as any);
    const res = await ctx.service.runBillCheck('2026-12-19', NOW);
    expect(res.status).toBe('DOWNLOADED');
    expect(res.sha256).toBe('sha256-y');
    expect(res.error).toBeTruthy();
    expect(res.summary.bill.parsed).toBe(false);
  });

  it('同日同类型已有 CHECKED 记录跳过，不重复申请', async () => {
    const ctx = createHarness();
    ctx.prisma.profitSharingBill.rows.push({
      id: 'b1',
      billDate: '2026-12-19',
      billType: 'PROFIT_SHARING',
      status: 'CHECKED',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const res = await ctx.service.runBillCheck('2026-12-19', NOW);
    expect(res.id).toBe('b1');
    expect(ctx.client.brandProfitSharingBillApply).not.toHaveBeenCalled();
  });

  it('申请榜单失败落 FAILED + error，不抛错', async () => {
    const ctx = createHarness();
    ctx.client.brandProfitSharingBillApply.mockRejectedValue(
      new WechatPayApiError(400, 'NO_STATEMENT_EXIST', '账单文件不存在'),
    );
    const res = await ctx.service.runBillCheck('2026-12-19', NOW);
    expect(res.status).toBe('FAILED');
    expect(res.error).toContain('NO_STATEMENT_EXIST');
  });

  it('开关关闭时账单流程跳过', async () => {
    const ctx = createHarness({ PROFIT_SHARING_ENABLED: 'false' });
    const res = await ctx.service.runBillCheck('2026-12-19', NOW);
    expect(res.skipped).toBe(true);
    expect(ctx.client.brandProfitSharingBillApply).not.toHaveBeenCalled();
  });
});

describe('ProfitSharingExecutionService 门店收款（批 4C）', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  function seedStoreOrder(
    ctx2: ReturnType<typeof createHarness>,
    amounts: {
      brand: number;
      dealer: number;
      store: number;
      base?: number;
      payeeType?: string;
      feeRateBps?: number;
      feeAmountFen?: number;
    } = {
      brand: 3000,
      dealer: 2000,
      store: 5000,
    },
  ) {
    const base = amounts.base ?? 10000;
    return seedOrderAndLedger(ctx2, {
      order: { paySubMchid: STORE_MCH },
      ledger: {
        payeeType: amounts.payeeType ?? 'STORE',
        calcBaseFen: base,
        feeRateBps: amounts.feeRateBps ?? 0,
        feeAmountFen: amounts.feeAmountFen ?? 0,
        brandAmountFen: amounts.brand,
        dealerAmountFen: amounts.dealer,
        storeAmountFen: amounts.store,
      },
    });
  }

  it('resolvePayeeSubMchid：优先 payeeSubMchid，老记录空时回落 brandMchid', () => {
    expect(resolvePayeeSubMchid({ payeeSubMchid: STORE_MCH, brandMchid: BRAND })).toBe(STORE_MCH);
    expect(resolvePayeeSubMchid({ payeeSubMchid: null, brandMchid: BRAND })).toBe(BRAND);
    expect(resolvePayeeSubMchid({ brandMchid: BRAND })).toBe(BRAND);
  });

  it('STORE 30/20/50：brand_mchid=品牌主、sub_mchid=门店，receivers=BRAND+DEALER，finish=true', async () => {
    const { order } = seedStoreOrder(ctx);
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      brand_mchid: BRAND,
      sub_mchid: STORE_MCH,
      status: 'FINISHED',
      receivers: [
        { account: BRAND, result: 'SUCCESS' },
        { account: '1900000111', result: 'SUCCESS' },
      ],
    } as any);
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 1, unfrozen: 0, failed: 0 });

    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.brandMchid).toBe(BRAND);
    expect(record.payeeSubMchid).toBe(STORE_MCH);
    expect(record.status).toBe('FINISHED');

    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledWith({
      brandMchid: BRAND,
      subMchid: STORE_MCH,
      transactionId: 'tx1',
      outOrderNo: record.outOrderNo,
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: BRAND,
          name: BRAND_NAME,
          amount: 3000,
          description: `品牌抽成分账-${order.orderNo}`,
        },
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '经销商甲有限公司',
          amount: 2000,
          description: `经销分账-${order.orderNo}`,
        },
      ],
      finish: true,
    });
    // 门店 = 余款方，不进 receivers
    const sent = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(sent.receivers.some((r: any) => r.account === STORE_MCH)).toBe(false);
    expect(sent.receivers.reduce((s: number, r: any) => s + r.amount, 0)).toBe(5000);
  });

  it('STORE 无 BRAND 规则（brand=0）：仅 DEALER 接收方，sub_mchid=门店', async () => {
    const { order } = seedStoreOrder(ctx, { brand: 0, dealer: 2000, store: 8000 });
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [{ account: '1900000111', result: 'SUCCESS' }],
    } as any);
    await ctx.service.runScan(NOW);
    const call = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(call.brandMchid).toBe(BRAND);
    expect(call.subMchid).toBe(STORE_MCH);
    expect(call.receivers).toEqual([
      {
        type: 'MERCHANT_ID',
        account: '1900000111',
        name: '经销商甲有限公司',
        amount: 2000,
        description: `经销分账-${order.orderNo}`,
      },
    ]);
  });

  it('STORE 无经销商且无 BRAND 规则：无 receivers → 解冻回门店', async () => {
    seedStoreOrder(ctx, { brand: 0, dealer: 0, store: 10000 });
    const res = await ctx.service.runScan(NOW);
    expect(res.unfrozen).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingUnfreeze).toHaveBeenCalledWith({
      subMchid: STORE_MCH,
      transactionId: 'tx1',
      outOrderNo: ctx.prisma.profitSharingOrder.rows[0].outOrderNo,
      description: '分账完结-WS20261216AAAAAA',
    });
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      brandMchid: BRAND,
      payeeSubMchid: STORE_MCH,
      status: 'UNFROZEN',
    });
  });

  it('STORE 品牌全称 WX_PAY_SP_BRAND_MCH_NAME 缺失 → FAILED 记录，不发起请求', async () => {
    ctx = createHarness({ WX_PAY_SP_BRAND_MCH_NAME: '' });
    seedStoreOrder(ctx);
    const res = await ctx.service.runScan(NOW);
    expect(res.failed).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'RECEIVER_NAME_MISSING',
      brandMchid: BRAND,
      payeeSubMchid: STORE_MCH,
    });
    expect(record.lastErrorMsg).toContain('WX_PAY_SP_BRAND_MCH_NAME');
  });

  it('STORE 顶格超限自检：brand+dealer 超过 cap → FAILED CAP_EXCEEDED，不发起请求', async () => {
    seedStoreOrder(ctx, { brand: 3000, dealer: 3000, store: 4000 });
    const res = await ctx.service.runScan(NOW);
    expect(res.failed).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    expect(record.lastErrorCode).toBe('CAP_EXCEEDED');
    expect(record.payeeSubMchid).toBe(STORE_MCH);
  });

  it('STORE 顶格 50%（5000/10000）通过自检', async () => {
    seedStoreOrder(ctx, { brand: 3000, dealer: 2000, store: 5000 });
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: BRAND, result: 'SUCCESS' },
        { account: '1900000111', result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(1);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
  });

  it('扣费后自检按可分配基数：50% 顶格（distributable=9940 → 4970）通过，手续费不进 receivers', async () => {
    seedStoreOrder(ctx, {
      base: 10000,
      feeRateBps: 60,
      feeAmountFen: 60,
      brand: 3000,
      dealer: 1970,
      store: 4970,
    });
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: BRAND, result: 'SUCCESS' },
        { account: '1900000111', result: 'SUCCESS' },
      ],
    } as any);
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 1, failed: 0 });
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(1);
    const sent = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(sent.receivers.map((r: any) => r.amount)).toEqual([3000, 1970]);
    // 手续费 60 不进 receivers（由余款方 finish 解冻回收）
    expect(sent.receivers.some((r: any) => r.amount === 60)).toBe(false);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
  });

  it('STORE 经销商商户号 = 出资方门店商户号 → RECEIVER_IS_BRAND 拒绝', async () => {
    seedStoreOrder(ctx);
    ctx.prisma.merchant.rows.find((m: any) => m.id === 'm-d').subMchid = STORE_MCH;
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.lastErrorCode).toBe('RECEIVER_IS_BRAND');
    expect(record.lastErrorMsg).toContain('出资方收款商户号');
  });

  it('WX_PAY_SUB_MCH_ID 缺失 → FAILED CONFIG_ERROR，不发起请求', async () => {
    ctx = createHarness({ WX_PAY_SUB_MCH_ID: '' });
    seedStoreOrder(ctx);
    const res = await ctx.service.runScan(NOW);
    expect(res.failed).toBe(1);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingUnfreeze).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    expect(record.lastErrorCode).toBe('CONFIG_ERROR');
    expect(record.lastErrorMsg).toContain('WX_PAY_SUB_MCH_ID');
    expect(record.payeeSubMchid).toBe(STORE_MCH);
  });

  it('配置失败重试：补齐品牌全称后按 STORE 重解析接收方并复用原 outOrderNo', async () => {
    ctx = createHarness({ WX_PAY_SP_BRAND_MCH_NAME: '' });
    seedStoreOrder(ctx);
    await ctx.service.runScan(NOW);
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record.status).toBe('FAILED');
    const outOrderNo = record.outOrderNo;

    // 管理员补全品牌全称（平台参数）
    ctx.settings.get.mockImplementation((key: string) => {
      const map: Record<string, string> = {
        WX_PAY_MODE: 'partner',
        WX_PAY_BRAND_SHARING_ENABLED: 'true',
        WX_PAY_SUB_MCH_ID: BRAND,
        WX_PAY_SP_BRAND_MCH_NAME: BRAND_NAME,
        PROFIT_SHARING_ENABLED: 'true',
        PROFIT_SHARING_AFTERSALE_DAYS: '7',
        PROFIT_SHARING_MAX_RETRY: '3',
        PROFIT_SHARING_BILL_ENABLED: 'false',
      };
      return map[key];
    });
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: BRAND, result: 'SUCCESS' },
        { account: '1900000111', result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingRequest).toHaveBeenCalledTimes(1);
    const call = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(call.outOrderNo).toBe(outOrderNo);
    expect(call.brandMchid).toBe(BRAND);
    expect(call.subMchid).toBe(STORE_MCH);
    expect(call.receivers.map((r: any) => r.account)).toEqual([BRAND, '1900000111']);
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
  });

  it('轮询查单：STORE 记录用 payeeSubMchid=门店；老记录 payeeSubMchid 为空回落 brandMchid', async () => {
    ctx.prisma.profitSharingOrder.rows.push(
      {
        id: 'r-store',
        orderId: 'o1',
        orderNo: 'WS1',
        outOrderNo: 'PS-STORE',
        transactionId: 'tx1',
        brandMchid: BRAND,
        payeeSubMchid: STORE_MCH,
        spMchid: '1900000001',
        amountFen: 10000,
        receivers: [],
        status: 'REQUESTED',
        retryCount: 0,
        recordedAt: new Date(),
      },
      {
        id: 'r-legacy',
        orderId: 'o2',
        orderNo: 'WS2',
        outOrderNo: 'PS-LEGACY',
        transactionId: 'tx2',
        brandMchid: BRAND,
        payeeSubMchid: null,
        spMchid: '1900000001',
        amountFen: 10000,
        receivers: [],
        status: 'REQUESTED',
        retryCount: 0,
        recordedAt: new Date(),
      },
    );
    ctx.client.brandProfitSharingQuery.mockResolvedValue({ status: 'FINISHED', receivers: [] });
    await ctx.service.pollPendingOrders(NOW);
    const calls = (ctx.client.brandProfitSharingQuery as any).mock.calls.map((c: any) => c[0]);
    expect(calls).toEqual(
      expect.arrayContaining([
        { subMchid: STORE_MCH, transactionId: 'tx1', outOrderNo: 'PS-STORE' },
        { subMchid: BRAND, transactionId: 'tx2', outOrderNo: 'PS-LEGACY' },
      ]),
    );
  });

  it('BRAND 收款回归：WX_PAY_SUB_MCH_ID=品牌=order.paySubMchid，请求 sub_mchid=品牌、receivers=DEALER+STORE', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: BRAND },
      ledger: {
        payeeType: 'BRAND',
        calcBaseFen: 10000,
        brandAmountFen: 8500,
        dealerAmountFen: 1000,
        storeAmountFen: 500,
      },
    });
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [
        { account: '1900000111', result: 'SUCCESS' },
        { account: '1900000112', result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    const call = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(call.brandMchid).toBe(BRAND);
    expect(call.subMchid).toBe(BRAND);
    expect(call.finish).toBe(true);
    expect(call.receivers.map((r: any) => r.account)).toEqual(['1900000111', '1900000112']);
    expect(call.receivers.some((r: any) => r.account === BRAND)).toBe(false);
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      brandMchid: BRAND,
      payeeSubMchid: BRAND,
    });
  });

  it('BRAND 无 receivers → 解冻 sub_mchid=品牌', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: BRAND },
      ledger: { payeeType: 'BRAND', dealerAmountFen: 0, storeAmountFen: 0, brandAmountFen: 10000 },
    });
    await ctx.service.runScan(NOW);
    expect(ctx.client.brandProfitSharingUnfreeze).toHaveBeenCalledWith(
      expect.objectContaining({ subMchid: BRAND }),
    );
  });

  describe('门店收款回退', () => {
    function seedFinishedStore(ctx2: ReturnType<typeof createHarness>) {
      ctx2.prisma.order.rows.push({
        id: 'o1',
        orderNo: 'WS1',
        status: 'REFUNDED',
        totalAmountFen: 10000,
        refundAmountFen: 10000,
        confirmedAt: new Date(NOW.getTime() - 30 * 24 * 3600 * 1000),
      });
      ctx2.prisma.profitSharingOrder.rows.push({
        id: 'ps-store',
        orderId: 'o1',
        orderNo: 'WS1',
        outOrderNo: 'PS1',
        transactionId: 'tx1',
        brandMchid: BRAND,
        payeeSubMchid: STORE_MCH,
        spMchid: '1900000001',
        amountFen: 10000,
        receivers: [
          {
            type: 'MERCHANT_ID',
            account: BRAND,
            name: BRAND_NAME,
            amountFen: 3000,
            description: 'b',
            beneficiary: 'BRAND',
          },
          {
            type: 'MERCHANT_ID',
            account: '1900000111',
            name: '经销商甲',
            amountFen: 2000,
            description: 'd',
            beneficiary: 'DEALER',
          },
        ],
        status: 'FINISHED',
        retryCount: 0,
        recordedAt: new Date(),
      });
    }

    it('STORE 全额退款回退：sub_mchid=门店，return_mchid=品牌/经销商，beneficiary=BRAND 落库', async () => {
      seedFinishedStore(ctx);
      const res = await ctx.service.handleRefundForOrder('o1');
      expect(res.created).toBe(2);
      const returns = ctx.prisma.profitSharingReturn.rows;
      expect(returns).toHaveLength(2);
      expect(
        returns
          .map((r: any) => ({
            account: r.receiverAccount,
            beneficiary: r.beneficiary,
            amount: r.amountFen,
          }))
          .sort((a: any, b: any) => b.amount - a.amount),
      ).toEqual([
        { account: BRAND, beneficiary: 'BRAND', amount: 3000 },
        { account: '1900000111', beneficiary: 'DEALER', amount: 2000 },
      ]);
      const calls = (ctx.client.brandProfitSharingReturn as any).mock.calls.map((c: any) => c[0]);
      expect(calls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            subMchid: STORE_MCH,
            returnMchid: BRAND,
            amount: 3000,
            outOrderNo: 'PS1',
          }),
          expect.objectContaining({
            subMchid: STORE_MCH,
            returnMchid: '1900000111',
            amount: 2000,
            outOrderNo: 'PS1',
          }),
        ]),
      );
      expect(returns.every((r: any) => r.status === 'SUCCESS')).toBe(true);
    });

    it('STORE 手动回退：beneficiary 支持 BRAND，sub_mchid=门店', async () => {
      seedFinishedStore(ctx);
      const created = await ctx.service.createManualReturn({
        profitSharingOrderId: 'ps-store',
        receiverAccount: BRAND,
        amountFen: 100,
        beneficiary: 'BRAND',
      });
      expect(created.status).toBe('SUCCESS');
      expect(created.beneficiary).toBe('BRAND');
      expect(ctx.client.brandProfitSharingReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          subMchid: STORE_MCH,
          returnMchid: BRAND,
          amount: 100,
        }),
      );
    });

    it('STORE 回退查单：sub_mchid=门店；BRAND 记录回归用品牌', async () => {
      seedFinishedStore(ctx);
      ctx.prisma.profitSharingReturn.rows.push(
        {
          id: 'ret-store',
          outReturnNo: 'PR-STORE',
          profitSharingOrderId: 'ps-store',
          outOrderNo: 'PS1',
          orderId: 'o1',
          receiverAccount: BRAND,
          amountFen: 100,
          description: 'x',
          status: 'PROCESSING',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'ret-brand',
          outReturnNo: 'PR-BRAND',
          profitSharingOrderId: 'ps-brand',
          outOrderNo: 'PS2',
          orderId: 'o2',
          receiverAccount: '1900000111',
          amountFen: 100,
          description: 'x',
          status: 'PROCESSING',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      );
      ctx.prisma.profitSharingOrder.rows.push({
        id: 'ps-brand',
        orderId: 'o2',
        orderNo: 'WS2',
        outOrderNo: 'PS2',
        transactionId: 'tx2',
        brandMchid: BRAND,
        payeeSubMchid: null,
        spMchid: '1900000001',
        amountFen: 10000,
        receivers: [],
        status: 'FINISHED',
        retryCount: 0,
        recordedAt: new Date(),
      });
      await ctx.service.queryReturnById('ret-store');
      await ctx.service.queryReturnById('ret-brand');
      expect(ctx.client.brandProfitSharingReturnQuery).toHaveBeenCalledWith({
        subMchid: STORE_MCH,
        outReturnNo: 'PR-STORE',
        outOrderNo: 'PS1',
      });
      expect(ctx.client.brandProfitSharingReturnQuery).toHaveBeenCalledWith({
        subMchid: BRAND,
        outReturnNo: 'PR-BRAND',
        outOrderNo: 'PS2',
      });
    });
  });
});

describe('ProfitSharingExecutionService 美容师份额线下结算与 cap 自检', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  it('BRAND 收款含美容师份额：不自动发起分账也不解冻，记 BEAUTICIAN_OFFLINE_SETTLEMENT 且不进重试队列', async () => {
    seedOrderAndLedger(ctx, {
      ledger: {
        dealerAmountFen: 1000,
        storeAmountFen: 500,
        beauticianAmountFen: 300,
        beauticianRateBps: 300,
        beauticianExternalId: 301,
        brandAmountFen: 8200,
      },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 0, unfrozen: 0, failed: 1 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingUnfreeze).not.toHaveBeenCalled();
    const record = ctx.prisma.profitSharingOrder.rows[0];
    expect(record).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'BEAUTICIAN_OFFLINE_SETTLEMENT',
      retryCount: 3,
    });
    expect(record.lastErrorMsg).toContain('线下结算');
  });

  it('STORE 收款含美容师份额：同样整单跳过，不把美容师份额误算给品牌/门店', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: STORE_MCH },
      ledger: {
        payeeType: 'STORE',
        brandAmountFen: 1500,
        dealerAmountFen: 1000,
        storeAmountFen: 7000,
        beauticianAmountFen: 500,
        beauticianRateBps: 500,
        beauticianExternalId: 301,
      },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 0, unfrozen: 0, failed: 1 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'BEAUTICIAN_OFFLINE_SETTLEMENT',
      retryCount: 3,
    });
  });

  it('BRAND 收款 cap 自检计入美容师：dealer+store+beautician > 上限 → CAP_EXCEEDED 不发起', async () => {
    seedOrderAndLedger(ctx, {
      ledger: {
        dealerAmountFen: 2000,
        storeAmountFen: 2000,
        beauticianAmountFen: 1500,
        brandAmountFen: 4500,
      },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ requested: 0, failed: 1 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'CAP_EXCEEDED',
    });
    expect(ctx.prisma.profitSharingOrder.rows[0].lastErrorMsg).toContain('美容师');
  });

  it('STORE 收款 cap 自检计入美容师：brand+dealer+beautician > 上限 → CAP_EXCEEDED 不发起', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: STORE_MCH },
      ledger: {
        payeeType: 'STORE',
        brandAmountFen: 3000,
        dealerAmountFen: 2000,
        storeAmountFen: 4500,
        beauticianAmountFen: 500,
      },
    });
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ requested: 0, failed: 1 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.prisma.profitSharingOrder.rows[0]).toMatchObject({
      status: 'FAILED',
      lastErrorCode: 'CAP_EXCEEDED',
    });
  });
});

describe('ProfitSharingExecutionService 规则声明/实际收款主体差异（执行仍以 ledger.payeeType 为准）', () => {
  let ctx: ReturnType<typeof createHarness>;
  beforeEach(() => {
    ctx = createHarness();
  });

  it('规则声明 STORE 但实际回落 BRAND：按 BRAND 口径解析接收方（仅 DEALER，品牌余款），记录告警', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: BRAND },
      ledger: {
        payeeType: 'BRAND',
        calcBaseFen: 10000,
        brandAmountFen: 8000,
        dealerAmountFen: 2000,
        storeAmountFen: 0,
        ruleSnapshot: {
          unfailed: true,
          unattributed: false,
          storeCoupon: false,
          payeeType: 'BRAND',
          declaredPayeeType: 'STORE',
          capBps: 5000,
          rule: {
            id: 'r-store',
            scope: 'DEFAULT',
            payeeType: 'STORE',
            dealerRateBps: 2000,
            storeRateBps: 0,
            beauticianRateBps: 0,
            brandRateBps: 0,
          },
          computedAt: NOW.toISOString(),
        },
      },
    });
    const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [{ account: '1900000111', result: 'SUCCESS' }],
    } as any);

    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ requested: 1, failed: 0 });
    const call = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(call.subMchid).toBe(BRAND);
    expect(call.receivers).toEqual([
      expect.objectContaining({ account: '1900000111', amount: 2000 }),
    ]);
    expect(call.receivers.some((r: any) => r.account === STORE_MCH)).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('规则声明=STORE 实际=BRAND'));
  });

  it('规则声明 STORE 且实际 STORE（快照一致）：品牌+经销商为接收方，门店余款', async () => {
    seedOrderAndLedger(ctx, {
      order: { paySubMchid: STORE_MCH },
      ledger: {
        payeeType: 'STORE',
        calcBaseFen: 10000,
        brandAmountFen: 1000,
        dealerAmountFen: 2000,
        storeAmountFen: 7000,
        ruleSnapshot: {
          unattributed: false,
          storeCoupon: false,
          payeeType: 'STORE',
          declaredPayeeType: 'STORE',
          capBps: 5000,
          rule: {
            id: 'r-store',
            scope: 'DEFAULT',
            payeeType: 'STORE',
            dealerRateBps: 2000,
            storeRateBps: 0,
            beauticianRateBps: 0,
            brandRateBps: 1000,
          },
          computedAt: NOW.toISOString(),
        },
      },
    });
    const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});
    ctx.client.brandProfitSharingRequest.mockResolvedValue({
      status: 'FINISHED',
      receivers: [],
    } as any);

    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ requested: 1, failed: 0 });
    const call = (ctx.client.brandProfitSharingRequest as any).mock.calls[0][0];
    expect(call.subMchid).toBe(STORE_MCH);
    expect(call.receivers.map((r: any) => r.account)).toEqual([BRAND, '1900000111']);
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('规则声明'));
  });
});

describe('ProfitSharingExecutionService 手动放行驱动（autoExecute=false）与批次终态回流', () => {
  function seedSingleShareDone(ctx: ReturnType<typeof createHarness>) {
    const seeded = seedOrderAndLedger(ctx, {
      ledger: {
        dealerAmountFen: 3000,
        storeAmountFen: 0,
        brandAmountFen: 7000,
        storeMerchantId: null,
      },
    });
    ctx.prisma.profitSharingBatch.rows.push({
      id: 'b1',
      batchNo: 'PB20261220-0001',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      status: 'EXECUTING',
      settlementMethod: 'WX_PROFIT_SHARING',
      settledBy: 'admin1',
      settleNote: '微信放行',
      settledAt: null,
    });
    ctx.prisma.profitSharingBatchItem.rows.push({
      id: 'i1',
      batchId: 'b1',
      ledgerId: seeded.ledger.id,
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      amountFen: 3000,
      removedAt: null,
    });
    return seeded;
  }

  it('autoExecute 默认 false：getEngineStatus 暴露 autoExecute=false', () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: undefined as any });
    // harness 默认显式 true；删掉设置项模拟旧配置缺省
    ctx.settings.get.mockImplementation((key: string) =>
      key === 'PROFIT_SHARING_AUTO_EXECUTE' ? undefined : 'true',
    );
    expect(ctx.service.isAutoExecute()).toBe(false);
    expect(ctx.service.getEngineStatus()).toMatchObject({ autoExecute: false });
  });

  it('未放行流水（无 EXECUTING+WX 批次）不会被扫描发起分账', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedOrderAndLedger(ctx);
    ctx.prisma.profitSharingBatch.rows.push({
      id: 'b-draft',
      batchNo: 'PB-D',
      status: 'INVOICED',
      settlementMethod: null,
    });
    ctx.prisma.profitSharingBatchItem.rows.push({
      id: 'i-draft',
      batchId: 'b-draft',
      ledgerId: 'l1',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      amountFen: 1000,
      removedAt: null,
    });
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ skipped: false, scanned: 0, requested: 0 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
  });

  it('仅 OFFLINE 放行批次不会被微信自动扫描发起（settlementMethod 非 WX）', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedOrderAndLedger(ctx);
    ctx.prisma.profitSharingBatch.rows.push({
      id: 'b-off',
      batchNo: 'PB-O',
      status: 'EXECUTING',
      settlementMethod: 'OFFLINE',
    });
    ctx.prisma.profitSharingBatchItem.rows.push({
      id: 'i-off',
      batchId: 'b-off',
      ledgerId: 'l1',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      amountFen: 1000,
      removedAt: null,
    });
    const res = await ctx.service.runScan(NOW);
    expect(res.requested).toBe(0);
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
  });

  it('EXECUTING+WX 批次内流水被扫描发起；FINISHED 回流批次 SETTLED 且全份额结清流水置 SETTLED_OFFLINE', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedSingleShareDone(ctx);
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 1, failed: 0 });
    const batch = ctx.prisma.profitSharingBatch.rows.find((b: any) => b.id === 'b1');
    expect(batch.status).toBe('SETTLED');
    expect(batch.settledAt).toBeInstanceOf(Date);
    const ledger = ctx.prisma.profitSharingLedger.rows.find((l: any) => l.id === 'l1');
    expect(ledger.status).toBe('SETTLED_OFFLINE');
    expect(ledger.settledBy).toBe('admin1');
  });

  it('executeReleasedLedgers 定向触发：只扫描指定流水对应订单', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedSingleShareDone(ctx);
    // 第二单也在 EXECUTING 批次，但不传入 ledgerIds
    const order2 = {
      ...ctx.prisma.order.rows[0],
      id: 'o2',
      orderNo: 'WS20261216BBBBBB',
      paidTransactionId: 'tx2',
      confirmedAt: new Date(NOW.getTime() - 8 * 24 * 3600 * 1000),
    };
    ctx.prisma.order.rows.push(order2);
    ctx.prisma.profitSharingLedger.rows.push({
      ...ctx.prisma.profitSharingLedger.rows[0],
      id: 'l2',
      orderId: 'o2',
      orderNo: order2.orderNo,
      status: 'PENDING',
    });
    ctx.prisma.profitSharingBatch.rows.push({
      id: 'b2',
      batchNo: 'PB20261220-0002',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      status: 'EXECUTING',
      settlementMethod: 'WX_PROFIT_SHARING',
      settledBy: 'admin1',
      settleNote: null,
      settledAt: null,
    });
    ctx.prisma.profitSharingBatchItem.rows.push({
      id: 'i2',
      batchId: 'b2',
      ledgerId: 'l2',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      amountFen: 3000,
      removedAt: null,
    });
    const res = await ctx.service.executeReleasedLedgers(['l2'], NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 1, failed: 0 });
    const l1 = ctx.prisma.profitSharingLedger.rows.find((l: any) => l.id === 'l1');
    const l2 = ctx.prisma.profitSharingLedger.rows.find((l: any) => l.id === 'l2');
    expect(l1.status).toBe('PENDING');
    expect(l2.status).toBe('SETTLED_OFFLINE');
  });

  it('syncBatchStatus：执行记录 FAILED → PARTIAL_FAILED；重试 FINISHED 后回 SETTLED 并结清流水', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedSingleShareDone(ctx);
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'pso1',
      orderId: 'o1',
      status: 'FAILED',
      retryCount: 0,
    });
    const failed = await ctx.service.syncBatchStatus('b1', NOW);
    expect(failed.status).toBe('PARTIAL_FAILED');
    expect(ctx.prisma.profitSharingLedger.rows[0].status).toBe('PENDING');

    ctx.prisma.profitSharingOrder.rows[0].status = 'FINISHED';
    const settled = await ctx.service.syncBatchStatus('b1', NOW);
    expect(settled.status).toBe('SETTLED');
    expect(ctx.prisma.profitSharingLedger.rows[0].status).toBe('SETTLED_OFFLINE');
  });

  it('syncBatchStatus：PARTIAL_FAILED 且记录回到 REQUESTED → 恢复 EXECUTING；VOID 流水 → PARTIAL_FAILED', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'false' });
    seedSingleShareDone(ctx);
    ctx.prisma.profitSharingBatch.rows[0].status = 'PARTIAL_FAILED';
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'pso1',
      orderId: 'o1',
      status: 'REQUESTED',
      retryCount: 0,
    });
    const running = await ctx.service.syncBatchStatus('b1', NOW);
    expect(running.status).toBe('EXECUTING');

    ctx.prisma.profitSharingLedger.rows[0].status = 'VOID';
    ctx.prisma.profitSharingOrder.rows[0].status = 'FINISHED';
    const voided = await ctx.service.syncBatchStatus('b1', NOW);
    expect(voided.status).toBe('PARTIAL_FAILED');
  });

  it('autoExecute=true：保持旧自动扫描行为（无需批次即可发起）', async () => {
    const ctx = createHarness({ PROFIT_SHARING_AUTO_EXECUTE: 'true' });
    seedOrderAndLedger(ctx);
    const res = await ctx.service.runScan(NOW);
    expect(res).toMatchObject({ scanned: 1, requested: 1, failed: 0 });
  });
});

describe('ProfitSharingExecutionService 普通服务商分账（WX_PAY_BRAND_SHARING_ENABLED=false）', () => {
  const standardSettings = (extra: Record<string, string> = {}) => ({
    WX_PAY_BRAND_SHARING_ENABLED: 'false',
    WX_PAY_APP_ID: 'wx1234567890abcdef',
    WX_PAY_SUB_MCH_ID: BRAND,
    ...extra,
  });

  it('引擎状态暴露 brandSharingEnabled=false', () => {
    const ctx = createHarness(standardSettings());
    expect(ctx.service.isBrandSharingEnabled()).toBe(false);
    expect(ctx.service.getEngineStatus()).toMatchObject({
      enabled: true,
      partnerMode: true,
      effectiveEnabled: true,
      brandSharingEnabled: false,
    });
  });

  it('请求分账走 /v3/profitsharing/orders 参数体：sub_mchid 取 order.paySubMchid，unfreezeUnsplit=true，不调品牌接口', async () => {
    const ctx = createHarness(standardSettings());
    seedOrderAndLedger(ctx, { order: { paySubMchid: '1900000999' } });

    const res = await ctx.service.runScan(NOW);

    expect(res).toMatchObject({ scanned: 1, requested: 1, failed: 0 });
    expect(ctx.client.brandProfitSharingRequest).not.toHaveBeenCalled();
    expect(ctx.client.standardProfitSharingRequest).toHaveBeenCalledTimes(1);
    const call = (ctx.client.standardProfitSharingRequest as any).mock.calls[0][0];
    expect(call).toMatchObject({
      subMchid: '1900000999',
      transactionId: 'tx1',
      unfreezeUnsplit: true,
    });
    expect(call.outOrderNo).toMatch(/^PSWS20261216AAAAAA-/);
    expect(call.receivers).toEqual([
      expect.objectContaining({ type: 'MERCHANT_ID', account: '1900000111', amount: 1000 }),
      expect.objectContaining({ type: 'MERCHANT_ID', account: '1900000112', amount: 500 }),
    ]);
    // MERCHANT_ID 接收方无需 appid
    expect(call.appid).toBeUndefined();
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('FINISHED');
  });

  it('order.paySubMchid 为空时回落 WX_PAY_SUB_MCH_ID', async () => {
    const ctx = createHarness(standardSettings({ WX_PAY_SUB_MCH_ID: '1900000777' }));
    seedOrderAndLedger(ctx, { order: { paySubMchid: null } });

    await ctx.service.runScan(NOW);

    expect(ctx.client.standardProfitSharingRequest).toHaveBeenCalledWith(
      expect.objectContaining({ subMchid: '1900000777' }),
    );
  });

  it('历史 STORE 流水在普通模式回落品牌口径（DEALER+STORE 接收方）并记告警', async () => {
    const ctx = createHarness(standardSettings());
    seedOrderAndLedger(ctx, { ledger: { payeeType: 'STORE' } });
    const warnSpy = vi.spyOn((ctx.service as any).logger, 'warn').mockImplementation(() => {});

    const res = await ctx.service.runScan(NOW);

    expect(res).toMatchObject({ requested: 1, failed: 0 });
    expect(ctx.client.standardProfitSharingRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        subMchid: BRAND,
        receivers: [
          expect.objectContaining({ account: '1900000111', amount: 1000 }),
          expect.objectContaining({ account: '1900000112', amount: 500 }),
        ],
      }),
    );
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('[分账收款主体回落]'));
    warnSpy.mockRestore();
  });

  it('解冻走 /v3/profitsharing/orders/unfreeze：无 receivers 时', async () => {
    const ctx = createHarness(standardSettings());
    seedOrderAndLedger(ctx, {
      ledger: { dealerAmountFen: 0, storeAmountFen: 0, brandAmountFen: 10000 },
    });

    const res = await ctx.service.runScan(NOW);

    expect(res).toMatchObject({ unfrozen: 1 });
    expect(ctx.client.brandProfitSharingUnfreeze).not.toHaveBeenCalled();
    expect(ctx.client.standardProfitSharingUnfreeze).toHaveBeenCalledWith(
      expect.objectContaining({ subMchid: BRAND, transactionId: 'tx1' }),
    );
    expect(ctx.prisma.profitSharingOrder.rows[0].status).toBe('UNFROZEN');
  });

  it('退款回退走 /v3/profitsharing/return-orders 与查询接口', async () => {
    const ctx = createHarness(standardSettings());
    seedOrderAndLedger(ctx);
    ctx.client.standardProfitSharingRequest.mockResolvedValue({
      sub_mchid: BRAND,
      transaction_id: 'tx1',
      out_order_no: 'PS1',
      order_id: 'wx_ps_1',
      status: 'FINISHED',
      receivers: [
        { type: 'MERCHANT_ID', account: '1900000111', amount: 1000, result: 'SUCCESS' },
        { type: 'MERCHANT_ID', account: '1900000112', amount: 500, result: 'SUCCESS' },
      ],
    } as any);
    await ctx.service.runScan(NOW);
    ctx.prisma.order.rows[0].status = 'REFUNDED';
    ctx.prisma.order.rows[0].refundAmountFen = 10000;

    const res = await ctx.service.handleRefundForOrder('o1');

    expect(res.created).toBe(2);
    expect(ctx.client.brandProfitSharingReturn).not.toHaveBeenCalled();
    expect(ctx.client.standardProfitSharingReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        subMchid: BRAND,
        returnMchid: '1900000111',
        amount: 1000,
      }),
    );
    expect(ctx.client.standardProfitSharingReturn).toHaveBeenCalledWith(
      expect.objectContaining({ subMchid: BRAND, returnMchid: '1900000112', amount: 500 }),
    );

    ctx.client.standardProfitSharingReturnQuery.mockResolvedValue({
      result: 'SUCCESS',
      return_no: 'wx_return_1',
    } as any);
    ctx.prisma.profitSharingReturn.rows[0].status = 'PROCESSING';
    await ctx.service.pollPendingReturns(NOW);
    expect(ctx.client.standardProfitSharingReturnQuery).toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingReturnQuery).not.toHaveBeenCalled();
  });

  it('每日分账账单申请/下载走标准接口族', async () => {
    const ctx = createHarness(standardSettings());
    const seeded = seedOrderAndLedger(ctx);
    ctx.prisma.profitSharingOrder.rows.push({
      id: 'ps1',
      orderId: seeded.order.id,
      orderNo: seeded.order.orderNo,
      status: 'FINISHED',
      transactionId: 'tx1',
      outOrderNo: 'PS1',
      receivers: [{ account: '1900000111', amountFen: 1000, beneficiary: 'DEALER' }],
      amountFen: 10000,
      recordedAt: new Date(NOW.getTime() - 1000),
    });

    await ctx.service.runBillCheck('2026-12-19', NOW);

    expect(ctx.client.standardProfitSharingBillApply).toHaveBeenCalledWith(
      expect.objectContaining({ billDate: '2026-12-19' }),
    );
    expect(ctx.client.standardProfitSharingBillDownload).toHaveBeenCalled();
    expect(ctx.client.brandProfitSharingBillApply).not.toHaveBeenCalled();
  });
});
