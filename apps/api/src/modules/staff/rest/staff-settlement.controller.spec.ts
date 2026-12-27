import { describe, expect, it, vi } from 'vitest';
import { ValidationException } from '../../../core/exceptions';
import { StaffSettlementController } from './staff-settlement.controller';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary');

function setup() {
  const service: any = {
    listBatchesForStaff: vi.fn(async (_staff: any, query: any) => ({ list: [], total: 0, query })),
    getBatchForStaff: vi.fn(async (_staff: any, id: string) => ({ batch: { id }, items: [] })),
    submitBatchInvoiceForStaff: vi.fn(async (_staff: any, id: string, body: any) => ({
      id,
      invoiceNo: body.invoiceNo,
    })),
    getLedgerDetailForStaff: vi.fn(async (_staff: any, id: string) => ({ id })),
    listLedgersForStaff: vi.fn(async (_staff: any, query: any) => ({
      list: [],
      total: 0,
      page: query?.page ?? 1,
      pageSize: query?.pageSize ?? 20,
      summary: {
        pendingAmountFen: 0,
        inBatchAmountFen: 0,
        settledAmountFen: 0,
        pendingOrderCount: 0,
      },
    })),
  };
  const fileStorage: any = {
    upload: vi.fn(async (file: any, dir: string) => ({
      url: `https://api.example.com/${dir}/uploaded-${file.originalname}`,
    })),
  };
  const controller = new StaffSettlementController(service, fileStorage);
  return { controller, service, fileStorage };
}

const STAFF = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE' as const,
  dealerId: 101,
  name: '店长',
  identities: [],
};

describe('StaffSettlementController', () => {
  it('GET batches：解析 query 并委托 service；非法 query 抛 ValidationException', async () => {
    const { controller, service } = setup();
    await controller.listBatches(STAFF, { status: 'DRAFT', page: '2', pageSize: '10' });
    expect(service.listBatchesForStaff).toHaveBeenCalledWith(STAFF, {
      status: 'DRAFT',
      page: 2,
      pageSize: 10,
    });
    expect(() => controller.listBatches(STAFF, { status: 'UNKNOWN' })).toThrow(ValidationException);
  });

  it('GET batches/:id 与 POST batches/:id/invoice 委托 service', async () => {
    const { controller, service } = setup();
    await controller.getBatch(STAFF, 'b1');
    expect(service.getBatchForStaff).toHaveBeenCalledWith(STAFF, 'b1');
    const body = { invoiceNo: 'FP-001' };
    await controller.submitInvoice(STAFF, 'b1', body);
    expect(service.submitBatchInvoiceForStaff).toHaveBeenCalledWith(STAFF, 'b1', body);
  });

  it('POST invoice-media：PNG/JPEG/WEBP 通过并落 settlement-invoices 目录，返回 url', async () => {
    for (const [buffer, mimetype] of [
      [PNG, 'image/png'],
      [JPEG, 'image/jpeg'],
      [WEBP, 'image/webp'],
    ] as const) {
      const { controller, fileStorage } = setup();
      const res = await controller.uploadInvoiceMedia({
        buffer,
        mimetype,
        size: buffer.length,
        originalname: 'invoice.bin',
      });
      expect(res).toEqual({
        url: 'https://api.example.com/settlement-invoices/uploaded-invoice.bin',
      });
      expect(fileStorage.upload).toHaveBeenCalledWith(
        expect.objectContaining({ mimetype }),
        'settlement-invoices',
      );
    }
  });

  it('POST invoice-media：缺文件 / 非允许 MIME / 超 5MB / 魔数不符 → ValidationException', async () => {
    const { controller, fileStorage } = setup();
    await expect(controller.uploadInvoiceMedia(undefined)).rejects.toBeInstanceOf(
      ValidationException,
    );
    await expect(
      controller.uploadInvoiceMedia({ buffer: PNG, mimetype: 'image/gif', size: 10 }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      controller.uploadInvoiceMedia({
        buffer: PNG,
        mimetype: 'image/png',
        size: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    await expect(
      controller.uploadInvoiceMedia({
        buffer: Buffer.from('<html>not image</html>'),
        mimetype: 'image/png',
        size: 21,
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(fileStorage.upload).not.toHaveBeenCalled();
  });

  it('GET ledger/:id 保留原只读详情入口', async () => {
    const { controller, service } = setup();
    await controller.getLedgerDetail(STAFF, 'l1');
    expect(service.getLedgerDetailForStaff).toHaveBeenCalledWith(STAFF, 'l1');
  });

  it('GET ledgers：coerce 解析 query 并委托 service；缺省查询透传空对象由 service 兜底默认值', async () => {
    const { controller, service } = setup();
    await controller.listLedgers(STAFF, {});
    expect(service.listLedgersForStaff).toHaveBeenCalledWith(STAFF, {});

    await controller.listLedgers(STAFF, {
      status: 'IN_BATCH',
      page: '2',
      pageSize: '50',
    });
    expect(service.listLedgersForStaff).toHaveBeenLastCalledWith(STAFF, {
      status: 'IN_BATCH',
      page: 2,
      pageSize: 50,
    });
  });

  it('GET ledgers：非法 status / page / pageSize → ValidationException', () => {
    const { controller, service } = setup();
    expect(() => controller.listLedgers(STAFF, { status: 'UNKNOWN' })).toThrow(ValidationException);
    expect(() => controller.listLedgers(STAFF, { page: '0' })).toThrow(ValidationException);
    expect(() => controller.listLedgers(STAFF, { pageSize: '51' })).toThrow(ValidationException);
    expect(() => controller.listLedgers(STAFF, { pageSize: '-1' })).toThrow(ValidationException);
    expect(service.listLedgersForStaff).not.toHaveBeenCalled();
  });
});
