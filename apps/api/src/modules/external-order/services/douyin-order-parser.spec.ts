import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parseDouyinOrders } from './douyin-order-parser';

/** 构造抖店导出样式的 xlsx buffer（一行表头 + 数据行） */
async function buildWorkbook(headers: string[], dataRows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('订单');
  sheet.addRow(headers);
  for (const row of dataRows) sheet.addRow(row);
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

describe('parseDouyinOrders', () => {
  it('新版抖店订单报表列名（2026-10 口径）全列解析正确', async () => {
    const buf = await buildWorkbook(
      [
        '主订单编号',
        '子订单编号',
        '选购商品',
        '收件人',
        '收件人手机号',
        '商品数量',
        '订单应付金额',
        '支付完成时间',
        '订单状态',
      ],
      [
        [
          '\t6918349794046062009',
          '\t6918349794046127545',
          '罗丽芬眼霜',
          '***',
          '***',
          1,
          '538.2',
          '2026-10-09 14:22:14',
          '已发货',
        ],
      ],
    );
    const { rows, failed, fatal } = await parseDouyinOrders(buf);
    expect(fatal).toBeUndefined();
    expect(failed).toHaveLength(0);
    expect(rows).toHaveLength(1);
    expect(rows[0].externalOrderNo).toBe('6918349794046127545');
    expect(rows[0].parentOrderNo).toBe('6918349794046062009');
    expect(rows[0].skuName).toBe('罗丽芬眼霜');
    expect(rows[0].paidAmountFen).toBe(53820);
    expect(rows[0].orderedAt?.toISOString()).toBe('2026-10-09T06:22:14.000Z');
    expect(rows[0].statusText).toBe('已发货');
    expect(rows[0].phoneMasked).toBe(true);
  });

  it('partial 多命中时取最短表头，不误命中福袋采购订单派生列', async () => {
    const buf = await buildWorkbook(
      [
        '主订单编号',
        '子订单编号',
        '选购商品',
        '福袋采购订单商品名称',
        '订单应付金额',
        '福袋采购订单订单应付金额',
        '订单状态',
      ],
      // 福袋列放在前面且带值：验证最短命中策略而非列序
      [['691', '691-1', '真商品', '福袋商品', '99', '999', '已完成']],
    );
    const { rows, failed } = await parseDouyinOrders(buf);
    expect(failed).toHaveLength(0);
    expect(rows[0].skuName).toBe('真商品');
    expect(rows[0].paidAmountFen).toBe(9900);
  });

  it('旧口径列名（订单编号/实付金额/付款时间）仍兼容', async () => {
    const buf = await buildWorkbook(
      ['订单编号', '实付金额', '付款时间', '订单状态'],
      [['692', '59.90', '2026-10-01 10:00:00', '交易完成']],
    );
    const { rows, failed, fatal } = await parseDouyinOrders(buf);
    expect(fatal).toBeUndefined();
    expect(failed).toHaveLength(0);
    expect(rows[0].externalOrderNo).toBe('692');
    expect(rows[0].parentOrderNo).toBe('692');
    expect(rows[0].paidAmountFen).toBe(5990);
    expect(rows[0].orderedAt).toBeDefined();
  });

  it('金额列完全缺失 → 整文件 fatal', async () => {
    const buf = await buildWorkbook(['订单编号', '订单状态'], [['692', '已完成']]);
    const { fatal } = await parseDouyinOrders(buf);
    expect(fatal).toContain('实付金额');
  });

  it('单行金额不可解析进 failed，不影响其余行', async () => {
    const buf = await buildWorkbook(
      ['订单编号', '实付金额', '订单状态'],
      [
        ['692', 'abc', '已完成'],
        ['693', '10', '已完成'],
      ],
    );
    const { rows, failed } = await parseDouyinOrders(buf);
    expect(rows.map((r) => r.externalOrderNo)).toEqual(['693']);
    expect(failed).toHaveLength(1);
  });
});
