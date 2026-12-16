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
          storeStaff: { externalId: 301 },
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

  it('buildAttributionBackfillPatch：无主单补全四项；已冻结其他门店的订单不混写他店 externalId/dealerExternalId，仅补美容师', () => {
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

    // STORE 单已冻结门店 st_pos：不覆盖门店/经销商，仅补美容师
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
    ).toEqual({ beauticianExternalId: 701 });

    // STORE 单已冻结本地门店 st_pos（无 externalId/dealer）：不能混入用户绑定的他店 st_user 的 externalId/dealer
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
});
