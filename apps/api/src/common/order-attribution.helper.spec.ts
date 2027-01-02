import { describe, expect, it, vi } from 'vitest';
import {
  buildAttributionBackfillPatch,
  buildStoreOrderAttributionSnapshot,
  resolveOrderAttributionSnapshot,
} from './order-attribution.helper';

describe('order-attribution.helper', () => {
  it('buildStoreOrderAttributionSnapshot：从门店与经销商冻结快照，美容师留 null，profitSharable 恒 false', () => {
    expect(
      buildStoreOrderAttributionSnapshot({
        id: 'st_1',
        externalId: 1001,
        dealer: { externalId: 2001 },
      }),
    ).toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 1001,
      dealerExternalId: 2001,
      beauticianExternalId: null,
      profitSharable: false,
    });

    expect(buildStoreOrderAttributionSnapshot({ id: 'st_2' })).toEqual({
      attributionStoreId: 'st_2',
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('resolveOrderAttributionSnapshot：无 binding 或 mock 缺失时安全降级为全 null', async () => {
    const emptyClient = {} as any;
    await expect(resolveOrderAttributionSnapshot(emptyClient, { userId: 'u1' })).resolves.toEqual({
      attributionStoreId: null,
      storeExternalId: null,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('resolveOrderAttributionSnapshot：dealerExternalId 优先 binding 快照，缺失时回落 store.dealer.externalId', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async () => ({
          storeId: 'st_1',
          dealerExternalId: null,
          store: { id: 'st_1', externalId: 101, dealer: { externalId: 201 } },
          storeStaff: { externalId: 301, isActive: true, storeId: 'st_1' },
        })),
      },
    };

    const result = await resolveOrderAttributionSnapshot(client, { userId: 'u1' });
    expect(result).toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 101,
      dealerExternalId: 201,
      beauticianExternalId: 301,
      profitSharable: false,
    });
  });

  it('resolveOrderAttributionSnapshot：离职/停用 StoreStaff（isActive=false）不再冻结进新单，门店快照不受影响', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async (args: any) => {
          expect(args.select.storeStaff.select.isActive).toBe(true);
          return {
            storeId: 'st_1',
            dealerExternalId: 202,
            store: { id: 'st_1', externalId: 102, dealer: { externalId: 202 } },
            storeStaff: { externalId: 302, isActive: false, storeId: 'st_1' },
          };
        }),
      },
    };

    await expect(resolveOrderAttributionSnapshot(client, { userId: 'u1' })).resolves.toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 102,
      dealerExternalId: 202,
      beauticianExternalId: null,
      profitSharable: false,
    });

    // 带 store 参数时：门店/经销商以 store 为准，离职美容师同样为 null
    await expect(
      resolveOrderAttributionSnapshot(client, {
        userId: 'u1',
        store: { id: 'st_pos', externalId: 902, dealer: { externalId: 802 } },
      }),
    ).resolves.toEqual({
      attributionStoreId: 'st_pos',
      storeExternalId: 902,
      dealerExternalId: 802,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('resolveOrderAttributionSnapshot：storeStaff 为 null（无美容师槽位）时美容师为 null', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async () => ({
          storeId: 'st_1',
          dealerExternalId: null,
          store: { id: 'st_1', externalId: 103, dealer: { externalId: null } },
          storeStaff: null,
        })),
      },
    };
    await expect(resolveOrderAttributionSnapshot(client, { userId: 'u1' })).resolves.toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 103,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('buildAttributionBackfillPatch：无主单补全四项；已冻结其他门店的订单不混写他店 externalId/dealerExternalId，也不补跨店美容师', () => {
    const snapshot = {
      attributionStoreId: 'st_user',
      storeExternalId: 901,
      dealerExternalId: 801,
      beauticianExternalId: 701,
    };

    // 无主 KF 单：全量空写补全
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: null,
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: null,
        },
        snapshot,
      ),
    ).toEqual(snapshot);

    // STORE 单已冻结门店 st_pos（与快照门店 st_user 不同店）：不覆盖门店/经销商，跨店美容师不补
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: 'st_pos',
          storeExternalId: 101,
          dealerExternalId: 201,
          beauticianExternalId: null,
        },
        snapshot,
      ),
    ).toEqual({});

    // STORE 单已冻结本地门店 st_pos（无 externalId/dealer）：不能混入用户绑定的他店 st_user 的 externalId/dealer/美容师
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: 'st_pos',
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: null,
        },
        snapshot,
      ),
    ).toEqual({});

    // 已冻结同店（st_user）但缺美容师：仅补美容师
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: 'st_user',
          storeExternalId: 901,
          dealerExternalId: 801,
          beauticianExternalId: null,
        },
        snapshot,
      ),
    ).toEqual({ beauticianExternalId: 701 });

    // 全部已冻结时不生成任何补丁
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: 'st_pos',
          storeExternalId: 101,
          dealerExternalId: 201,
          beauticianExternalId: 301,
        },
        snapshot,
      ),
    ).toEqual({});
  });
  it('resolveOrderAttributionSnapshot：跨店美容师（storeStaff.storeId ≠ binding.storeId）不写入快照', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async (args: any) => {
          expect(args.select.storeStaff.select.storeId).toBe(true);
          return {
            storeId: 'st_1',
            dealerExternalId: null,
            store: { id: 'st_1', externalId: 101, dealer: { externalId: null } },
            storeStaff: { externalId: 301, isActive: true, storeId: 'st_other' },
          };
        }),
      },
    };

    await expect(resolveOrderAttributionSnapshot(client, { userId: 'u1' })).resolves.toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 101,
      dealerExternalId: null,
      beauticianExternalId: null,
      profitSharable: false,
    });
  });

  it('resolveOrderAttributionSnapshot：storeStaff.storeId 为空（无门店美容师）不写入快照', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async () => ({
          storeId: 'st_1',
          dealerExternalId: null,
          store: { id: 'st_1', externalId: 101, dealer: { externalId: null } },
          storeStaff: { externalId: 301, isActive: true, storeId: null },
        })),
      },
    };

    await expect(resolveOrderAttributionSnapshot(client, { userId: 'u1' })).resolves.toMatchObject({
      attributionStoreId: 'st_1',
      beauticianExternalId: null,
    });
  });

  it('resolveOrderAttributionSnapshot：传 opts.store 时生效门店以 opts.store 为准，不得带入 binding 其他店美容师', async () => {
    const client: any = {
      channelBinding: {
        findFirst: vi.fn(async () => ({
          storeId: 'st_1',
          dealerExternalId: 9,
          store: { id: 'st_1', externalId: 101, dealer: { externalId: 9 } },
          storeStaff: { externalId: 301, isActive: true, storeId: 'st_1' },
        })),
      },
    };

    // opts.store 与 binding 不同店 → 美容师清空
    await expect(
      resolveOrderAttributionSnapshot(client, {
        userId: 'u1',
        store: { id: 'st_pos', externalId: 902, dealer: { externalId: 802 } },
      }),
    ).resolves.toEqual({
      attributionStoreId: 'st_pos',
      storeExternalId: 902,
      dealerExternalId: 802,
      beauticianExternalId: null,
      profitSharable: false,
    });

    // opts.store 与 binding 同店 → 美容师保留
    await expect(
      resolveOrderAttributionSnapshot(client, {
        userId: 'u1',
        store: { id: 'st_1', externalId: 101, dealer: { externalId: 9 } },
      }),
    ).resolves.toEqual({
      attributionStoreId: 'st_1',
      storeExternalId: 101,
      dealerExternalId: 9,
      beauticianExternalId: 301,
      profitSharable: false,
    });
  });

  it('buildAttributionBackfillPatch：快照无归属门店时不补美容师', () => {
    expect(
      buildAttributionBackfillPatch(
        {
          attributionStoreId: null,
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: null,
        },
        {
          attributionStoreId: null,
          storeExternalId: null,
          dealerExternalId: null,
          beauticianExternalId: 701,
        },
      ),
    ).toEqual({});
  });
});
