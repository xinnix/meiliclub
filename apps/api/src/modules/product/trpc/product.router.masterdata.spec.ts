import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MasterDataGuardService } from '../../masterdata/master-data-guard.service';
import { setMasterDataGuardService } from '../../../trpc/trpc';
import { productRouter } from './product.router';

function setModes(values: Record<string, string>) {
  const settings: any = { get: (key: string) => values[key] };
  setMasterDataGuardService(new MasterDataGuardService(settings));
}

const SYNCED_PRODUCT = {
  id: 'p1',
  name: '同步商品',
  slug: 'sync-product',
  priceFen: 10000,
  coverImage: 'images/cover.png',
  status: 'ACTIVE',
  stock: 10,
  itemcodeExternalId: 501,
  deletedAt: null,
};

function createCaller(productOverrides: Record<string, any> = {}) {
  const product = {
    findUnique: vi.fn(async () => ({ ...SYNCED_PRODUCT })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    ...productOverrides,
  };
  const prisma: any = { product };
  const caller = productRouter.createCaller({
    prisma,
    user: { id: 'admin1', permissions: ['product:read', 'product:update'], roles: [] },
  } as any);
  return { caller: caller as any, product };
}

const expectReadonly = (promise: Promise<unknown>, details: Record<string, unknown>) =>
  expect(promise).rejects.toMatchObject({
    code: 'CONFLICT',
    message: expect.stringContaining('该数据由上游 Mono 主数据同步维护，后台只读'),
    cause: {
      errorCode: 'MASTER_DATA_READONLY',
      details: expect.objectContaining(details),
    },
  });

beforeEach(() => {
  setModes({ MASTER_DATA_SOURCE: 'LOCAL' });
});

describe('product 主数据写保护（PRODUCT_DICT）', () => {
  it('LOCAL：同步商品受管字段可改', async () => {
    const { caller, product } = createCaller();
    await caller.update({ id: 'p1', data: { name: '新名称' } });
    expect(product.update).toHaveBeenCalledTimes(1);
  });

  it('MONO：同步商品（itemcodeExternalId 非空）改 name/priceFen/coverImage/status 拒绝', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    for (const data of [
      { name: '新名称' },
      { priceFen: 20000 },
      { coverImage: 'images/new.png' },
      { status: 'ARCHIVED' as const },
    ]) {
      const { caller, product } = createCaller();
      await expectReadonly(caller.update({ id: 'p1', data }), {
        domain: 'PRODUCT_DICT',
        action: 'update',
      });
      expect(product.update).not.toHaveBeenCalled();
    }
  });

  it('MONO：同步商品仅改本地字段（排序/描述/分类等）或未变化的受管字段放行', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, product } = createCaller();
    await caller.update({
      id: 'p1',
      data: { name: '同步商品', sort: 3, description: '本地描述' },
    });
    expect(product.update).toHaveBeenCalledTimes(1);
  });

  it('MONO：本地商品（itemcodeExternalId 为空）不受 PRODUCT_DICT 托管影响', async () => {
    setModes({ MASTER_DATA_SOURCE: 'MONO' });
    const { caller, product } = createCaller({
      findUnique: vi.fn(async () => ({
        ...SYNCED_PRODUCT,
        id: 'local1',
        itemcodeExternalId: null,
      })),
    });
    await caller.update({ id: 'local1', data: { name: '本地改名' } });
    expect(product.update).toHaveBeenCalledTimes(1);
  });

  it('分域覆盖：总模式 MONO 但 PRODUCT_DICT 显式 LOCAL 时放行', async () => {
    setModes({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_PRODUCT_DICT: 'LOCAL',
    });
    const { caller, product } = createCaller();
    await caller.update({ id: 'p1', data: { name: '新名称' } });
    expect(product.update).toHaveBeenCalledTimes(1);
  });
});
