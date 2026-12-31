import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  EXAMPLE_DEALERS_PAGE,
  EXAMPLE_EXPERTS_PAGE,
  EXAMPLE_PRODUCTS_PAGE,
} from '@meiliclub/shared';
import { ItemcodeDictSyncService } from './itemcode-dict-sync.service';
import { ItemcodeClientService } from './itemcode-client.service';

/** PrismaService 测试替身：记录 upsert/updateMany/update 调用 */
function makePrisma() {
  return {
    itemcodeSyncCursor: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      upsert: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
    dealer: {
      upsert: vi.fn(async () => ({})),
      findUnique: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    store: {
      upsert: vi.fn(async () => ({})),
      findUnique: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    storeStaff: {
      upsert: vi.fn(async (args: any) => ({
        id: `staff-local-${args?.where?.externalId ?? 0}`,
        ...(args?.create ?? {}),
      })),
      findUnique: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    channelBinding: {
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    itemcodeProduct: {
      upsert: vi.fn(async () => ({})),
      findUnique: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    product: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  } as unknown as any;
}

function makeClient(pages: Array<{ items: any[]; hasMore: boolean }>, enabled = true) {
  let page = 0;
  const dictPage = vi.fn(async () => {
    const p = pages[Math.min(page, pages.length - 1)];
    page++;
    return p;
  });
  const client = {
    isEnabled: () => enabled,
    configGaps: () => [],
    dictPage,
  } as unknown as any;
  // 绑定真实的分页遍历逻辑（游标协议由 client.service.spec 单测覆盖，
  // 这里复用同一实现，保证「续传断言」测的是真实行为）
  client.iterateDictPages = ItemcodeClientService.prototype.iterateDictPages.bind(client);
  return client as ItemcodeClientService & { dictPage: ReturnType<typeof vi.fn> };
}

function makeService(prisma = makePrisma(), client = makeClient([EXAMPLE_DEALERS_PAGE])) {
  return new ItemcodeDictSyncService(prisma, client);
}

describe('itemcode-dict-sync 增量同步', () => {
  let prisma: any;

  beforeEach(() => {
    prisma = makePrisma();
  });

  it('dealers 按 isStore 拆分：经销商行 upsert 到 Dealer，门店行 upsert 到 Store', async () => {
    const svc = makeService(prisma);
    const outcome = await svc.syncIncremental('dealers');

    expect(outcome.upserts).toBe(2);
    expect(prisma.dealer.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.store.upsert).toHaveBeenCalledTimes(1);
    // 门店行的上级在源端是 externalId=12（页内经销商），解析为 Dealer 本地行 id
    const storeCall = prisma.store.upsert.mock.calls[0][0];
    expect(storeCall.where).toEqual({ externalId: 88 });
    expect(storeCall.update.dealerId).toBeNull(); // makePrisma 的 dealer.findUnique 返回 null → 暂置空，由全量校对兜底
    // 经销商行 isActive 按源端 status='1' 判定
    const dealerCall = prisma.dealer.upsert.mock.calls[0][0];
    expect(dealerCall.update.isActive).toBe(true);
  });

  it('游标逐页推进：持久化最后一行的 (updateTime, externalId)', async () => {
    const svc = makeService(prisma);
    await svc.syncIncremental('dealers');

    expect(prisma.itemcodeSyncCursor.upsert).toHaveBeenCalledWith({
      where: { dictType: 'DEALERS' },
      create: { dictType: 'DEALERS', cursorUpdateTime: '2026-11-28 10:00:00', cursorId: 88 },
      update: { cursorUpdateTime: '2026-11-28 10:00:00', cursorId: 88 },
    });
    expect(prisma.itemcodeSyncCursor.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { dictType: 'DEALERS' },
        data: expect.objectContaining({ lastStatus: 'OK' }),
      }),
    );
  });

  it('已有游标时从游标续传（把游标传给客户端）', async () => {
    prisma.itemcodeSyncCursor.findUnique.mockResolvedValue({
      dictType: 'DEALERS',
      cursorUpdateTime: '2026-11-27 09:00:00',
      cursorId: 50,
    });
    const client = makeClient([{ items: EXAMPLE_DEALERS_PAGE.items, hasMore: false }]);
    const dictPageSpy = client.dictPage as ReturnType<typeof vi.fn>;
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('dealers');

    expect(dictPageSpy).toHaveBeenCalledWith('dealers', {
      updatedSince: '2026-11-27 09:00:00',
      cursorId: 50,
      pageSize: 500,
    });
  });

  it('experts 解析归属门店（dealerExternalId → 本地 Store）', async () => {
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncIncremental('experts');

    expect(outcome.upserts).toBe(1);
    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.update.storeId).toBe('store-local-1');
    expect(call.update.storeExternalId).toBe(88);
    expect(call.update.phone).toBe('13800000001');
  });

  it('experts 字典带 personExtId → 写入 StoreStaff.personExtId（create/update）', async () => {
    const item = { ...EXAMPLE_EXPERTS_PAGE.items[0], personExtId: 701 };
    const client = makeClient([{ items: [item], hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.create.personExtId).toBe(701);
    expect(call.update.personExtId).toBe(701);
  });

  it('旧字典无 personExtId → 不写该字段（保持原值）', async () => {
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.create.personExtId).toBeUndefined();
    expect(call.update.personExtId).toBeUndefined();
  });

  it('experts 字典带 wecomUserid → 写入 StoreStaff.wecomUserid（create/update）', async () => {
    const item = { ...EXAMPLE_EXPERTS_PAGE.items[0], wecomUserid: 'wangxl' };
    const client = makeClient([{ items: [item], hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.create.wecomUserid).toBe('wangxl');
    expect(call.update.wecomUserid).toBe('wangxl');
  });

  it('旧字典无 wecomUserid → 不写该字段（保持原值）', async () => {
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.create.wecomUserid).toBeUndefined();
    expect(call.update.wecomUserid).toBeUndefined();
  });

  it('experts 换店对账清理跨店 ACTIVE 绑定：清空 storeStaffId/staffWecomAddedAt，保留 storeId 为空的绑定', async () => {
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    prisma.channelBinding.updateMany.mockResolvedValue({ count: 2 });
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncIncremental('experts');

    expect(outcome.upserts).toBe(1);
    expect(prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        storeStaffId: 'staff-local-301',
        AND: [{ storeId: { not: null } }, { storeId: { not: 'store-local-1' } }],
      },
      data: { storeStaffId: null, staffWecomAddedAt: null },
    });
  });

  it('experts 美容师无所属门店（新 storeId=null）：清理其所有非空门店 ACTIVE 绑定', async () => {
    prisma.store.findUnique.mockResolvedValue(null);
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('experts');

    expect(prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        storeStaffId: 'staff-local-301',
        AND: [{ storeId: { not: null } }],
      },
      data: { storeStaffId: null, staffWecomAddedAt: null },
    });
  });

  it('experts 清理跨店绑定失败时不中断字典同步', async () => {
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    prisma.channelBinding.updateMany.mockRejectedValue(new Error('transient db error'));
    const client = makeClient([{ items: EXAMPLE_EXPERTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncIncremental('experts');

    expect(outcome.upserts).toBe(1);
    expect(prisma.storeStaff.upsert).toHaveBeenCalledTimes(1);
  });

  it('products 全字段 upsert（货号/积分/电商标记）', async () => {
    const client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('products');

    const call = prisma.itemcodeProduct.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ externalId: 501 });
    expect(call.update.catNumber).toBe('LLF-2026-001');
    expect(call.update.isEcommerce).toBe(true);
    expect(call.update.salePoint).toBe(20);
    expect(call.update.price).toBe(29900);
  });

  it('products 同步联动已引入商城的商品：名称/售价跟随源端，已有封面不覆盖', async () => {
    prisma.product.findFirst.mockResolvedValue({
      id: 'mall-1',
      status: 'ACTIVE',
      name: '旧名称',
      coverImage: 'https://cdn.example.com/old.jpg',
      priceFen: 10000,
    });
    const client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    await svc.syncIncremental('products');

    // 名称+售价跟随（源端 price 29900 分即 priceFen 29900，单位一致直取）+ 源端启用不降状态；封面已有 → 不写
    expect(prisma.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { itemcodeExternalId: 501, deletedAt: null } }),
    );
    expect(prisma.product.update).toHaveBeenCalledTimes(1);
    expect(prisma.product.update).toHaveBeenCalledWith({
      where: { id: 'mall-1' },
      data: { name: '罗丽芬焕颜精华液 30ml', priceFen: 29900 },
    });
  });

  it('products 联动：名称/售价/状态均无变化时不产生写入', async () => {
    prisma.product.findFirst.mockResolvedValue({
      id: 'mall-same',
      status: 'ACTIVE',
      name: '罗丽芬焕颜精华液 30ml',
      coverImage: 'https://cdn.example.com/p501.jpg',
      priceFen: 29900,
    });
    const client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    await new ItemcodeDictSyncService(prisma, client).syncIncremental('products');

    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it('products 联动：商城尚无封面时补源图；未引入的字典行不触碰商城', async () => {
    // 封面为空 + 名称/售价一致 → 只补封面一次
    prisma.product.findFirst.mockResolvedValueOnce({
      id: 'mall-2',
      status: 'DRAFT',
      name: '罗丽芬焕颜精华液 30ml',
      coverImage: null,
      priceFen: 29900,
    });
    let client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    await new ItemcodeDictSyncService(prisma, client).syncIncremental('products');
    expect(prisma.product.update).toHaveBeenCalledTimes(1);
    expect(prisma.product.update).toHaveBeenCalledWith({
      where: { id: 'mall-2' },
      data: { coverImage: 'https://cdn.example.com/p501.jpg' },
    });

    // 未引入（findFirst → null）→ 不触发任何商城写入
    prisma.product.update.mockClear();
    client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    await new ItemcodeDictSyncService(prisma, client).syncIncremental('products');
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it('products 联动：源端停用 → 上架中的商城商品自动下架（DRAFT/已下架不动）', async () => {
    const deactivated = {
      ...EXAMPLE_PRODUCTS_PAGE.items[0],
      status: '0',
      name: '罗丽芬焕颜精华液 30ml',
    };
    prisma.product.findFirst
      .mockResolvedValueOnce({
        id: 'mall-live',
        status: 'ACTIVE',
        name: deactivated.name,
        coverImage: 'x',
        priceFen: 29900,
      })
      .mockResolvedValueOnce({
        id: 'mall-draft',
        status: 'DRAFT',
        name: deactivated.name,
        coverImage: 'x',
        priceFen: 29900,
      })
      .mockResolvedValueOnce({
        id: 'mall-archived',
        status: 'ARCHIVED',
        name: deactivated.name,
        coverImage: 'x',
        priceFen: 29900,
      });
    const client = makeClient([
      {
        items: [
          deactivated,
          { ...deactivated, externalId: 502 },
          { ...deactivated, externalId: 503 },
        ],
        hasMore: false,
      },
    ]);
    await new ItemcodeDictSyncService(prisma, client).syncIncremental('products');

    // 仅 ACTIVE 草稿行触发自动下架；DRAFT 不在售、ARCHIVED 已下架，均不动
    expect(prisma.product.update).toHaveBeenCalledTimes(1);
    expect(prisma.product.update).toHaveBeenCalledWith({
      where: { id: 'mall-live' },
      data: { status: 'ARCHIVED' },
    });
  });

  it('客户端失败 → 游标记 ERROR + lastError，异常上抛', async () => {
    const client = makeClient([]);
    (client.dictPage as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('中台不可达'));
    const svc = new ItemcodeDictSyncService(prisma, client);
    await expect(svc.syncIncremental('dealers')).rejects.toThrow('中台不可达');

    expect(prisma.itemcodeSyncCursor.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastStatus: 'ERROR',
          lastError: expect.stringContaining('中台不可达'),
        }),
      }),
    );
  });

  it('未启用时跳过，不调用客户端', async () => {
    const client = makeClient([], false);
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncIncremental('dealers');

    expect(outcome.skippedReason).toContain('未启用');
    expect(client.dictPage).not.toHaveBeenCalled();
  });

  it('同类型同步进行中时单飞跳过', async () => {
    const client = makeClient([{ items: EXAMPLE_DEALERS_PAGE.items, hasMore: false }]);
    (client.dictPage as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return EXAMPLE_DEALERS_PAGE;
    });
    const svc = new ItemcodeDictSyncService(prisma, client);

    const first = svc.syncIncremental('dealers');
    const second = await svc.syncFullCheck('dealers');
    await first;

    expect(second.skippedReason).toContain('已在进行');
  });
});

describe('itemcode-dict-sync 美容师门店不可变护栏', () => {
  const expert = EXAMPLE_EXPERTS_PAGE.items[0];

  function existingStaff(overrides: Record<string, unknown> = {}) {
    return {
      id: 'staff-local-301',
      storeId: 'store-local-1',
      storeExternalId: 88,
      storeName: expert.storeName,
      isActive: true,
      ...overrides,
    };
  }

  it('在职跨店：保留旧门店三字段、其余字段照常更新、不清理绑定并打 warn', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-2', externalId: 89 });
    prisma.storeStaff.findUnique.mockResolvedValue(existingStaff());
    const item = {
      ...expert,
      dealerExternalId: 89,
      storeName: '新门店',
      phone: '13900000009',
    };
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [item], hasMore: false }]),
    );
    const warnSpy = vi.spyOn((svc as any).logger, 'warn').mockImplementation(() => {});

    const outcome = await svc.syncIncremental('experts');

    expect(outcome.upserts).toBe(1);
    expect(prisma.storeStaff.findUnique).toHaveBeenCalledWith({
      where: { externalId: expert.externalId },
      select: { id: true, storeId: true, storeExternalId: true, storeName: true, isActive: true },
    });
    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.update.storeId).toBe('store-local-1');
    expect(call.update.storeExternalId).toBe(88);
    expect(call.update.storeName).toBe(expert.storeName);
    expect(call.update.phone).toBe('13900000009');
    expect(call.update.name).toBe(expert.name);
    expect(call.update.status).toBe('1');
    expect(call.update.isActive).toBe(true);
    expect(prisma.channelBinding.updateMany).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const msg = warnSpy.mock.calls[0][0] as string;
    expect(msg).toContain('在职美容师门店变更被忽略');
    expect(msg).toContain(`externalId=${expert.externalId}`);
    expect(msg).toContain('store-local-1');
    expect(msg).toContain('store-local-2');
    expect(msg).toContain('staff-local-301');
  });

  it('先停用再入职换店：放行换店、isActive=true 并清理旧店跨店 ACTIVE 绑定', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique
      .mockResolvedValueOnce({ id: 'store-local-1', externalId: 88 })
      .mockResolvedValueOnce({ id: 'store-local-2', externalId: 89 });
    prisma.storeStaff.findUnique
      .mockResolvedValueOnce(existingStaff())
      .mockResolvedValueOnce(existingStaff({ isActive: false }));
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [{ ...expert, status: '0' }], hasMore: false }]),
    );

    // 第一步：字典 status=0 → 现有行置 isActive=false
    await svc.syncIncremental('experts');
    const deactivateCall = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(deactivateCall.update.isActive).toBe(false);

    // 第二步：重新同步 status=1 + 新门店 → 再入职放行
    const rehired = { ...expert, dealerExternalId: 89, storeName: '新门店' };
    const svc2 = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [rehired], hasMore: false }]),
    );
    const logSpy = vi.spyOn((svc2 as any).logger, 'log').mockImplementation(() => {});
    await svc2.syncIncremental('experts');

    const rehireCall = prisma.storeStaff.upsert.mock.calls[1][0];
    expect(rehireCall.update.storeId).toBe('store-local-2');
    expect(rehireCall.update.storeExternalId).toBe(89);
    expect(rehireCall.update.storeName).toBe('新门店');
    expect(rehireCall.update.isActive).toBe(true);
    expect(prisma.channelBinding.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        storeStaffId: 'staff-local-301',
        AND: [{ storeId: { not: null } }, { storeId: { not: 'store-local-2' } }],
      },
      data: { storeStaffId: null, staffWecomAddedAt: null },
    });
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes('离职后再入职换店放行'))).toBe(true);
  });

  it('同店在职：门店字段不变，其余字段正常更新并照常清理跨店绑定', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    prisma.storeStaff.findUnique.mockResolvedValue(existingStaff());
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [{ ...expert, phone: '13900000009' }], hasMore: false }]),
    );
    const warnSpy = vi.spyOn((svc as any).logger, 'warn').mockImplementation(() => {});

    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.update.storeId).toBe('store-local-1');
    expect(call.update.storeExternalId).toBe(88);
    expect(call.update.storeName).toBe(expert.storeName);
    expect(call.update.phone).toBe('13900000009');
    expect(call.update.isActive).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(prisma.channelBinding.updateMany).toHaveBeenCalledTimes(1);
  });

  it('新行新增：正常写入门店映射（findUnique → null）', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [expert], hasMore: false }]),
    );

    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.create.storeId).toBe('store-local-1');
    expect(call.create.storeExternalId).toBe(88);
    expect(call.create.storeName).toBe(expert.storeName);
    expect(call.update.storeId).toBe('store-local-1');
    expect(call.update.isActive).toBe(true);
    expect(prisma.channelBinding.updateMany).toHaveBeenCalledTimes(1);
  });

  it('停用（status=0）：现有行正常置 isActive=false', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    prisma.storeStaff.findUnique.mockResolvedValue(existingStaff());
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [{ ...expert, status: '0' }], hasMore: false }]),
    );
    const warnSpy = vi.spyOn((svc as any).logger, 'warn').mockImplementation(() => {});

    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.update.isActive).toBe(false);
    expect(call.update.status).toBe('0');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('离职态再入职且门店相同：正常恢复 active', async () => {
    const prisma = makePrisma();
    prisma.store.findUnique.mockResolvedValue({ id: 'store-local-1', externalId: 88 });
    prisma.storeStaff.findUnique.mockResolvedValue(existingStaff({ isActive: false }));
    const svc = new ItemcodeDictSyncService(
      prisma,
      makeClient([{ items: [expert], hasMore: false }]),
    );

    await svc.syncIncremental('experts');

    const call = prisma.storeStaff.upsert.mock.calls[0][0];
    expect(call.update.isActive).toBe(true);
    expect(call.update.storeId).toBe('store-local-1');
    expect(call.update.storeExternalId).toBe(88);
    expect(prisma.channelBinding.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('itemcode-dict-sync 全量校对', () => {
  it('源端缺失的本地生效行置失效：dealers 失效 Dealer、软删 Store；experts/products 置 isActive=false', async () => {
    const prisma = makePrisma();
    const client = makeClient([{ items: EXAMPLE_DEALERS_PAGE.items, hasMore: false }]);
    prisma.dealer.updateMany.mockResolvedValue({ count: 1 });
    prisma.store.updateMany.mockResolvedValue({ count: 1 });
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncFullCheck('dealers');

    expect(outcome.deactivated).toBe(2);
    expect(prisma.dealer.updateMany).toHaveBeenCalledWith({
      where: { externalId: { notIn: [12, 88] }, isActive: true },
      data: { isActive: false },
    });
    // 门店软删只作用于同步行（externalId 非空且不在 seen 集合），不碰人工录入门店
    expect(prisma.store.updateMany).toHaveBeenCalledWith({
      where: { externalId: { not: null, notIn: [12, 88] } },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it('products 全量校对：源端已删行除字典置失效外，关联上架中商城商品自动下架', async () => {
    const prisma = makePrisma();
    const client = makeClient([{ items: EXAMPLE_PRODUCTS_PAGE.items, hasMore: false }]);
    prisma.itemcodeProduct.updateMany.mockResolvedValue({ count: 2 });
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    const svc = new ItemcodeDictSyncService(prisma, client);
    const outcome = await svc.syncFullCheck('products');

    expect(prisma.itemcodeProduct.updateMany).toHaveBeenCalledWith({
      where: { externalId: { notIn: [501] }, isActive: true },
      data: { isActive: false },
    });
    // 弱关联同步行过滤（not: null）+ 只动上架中的未删商品
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: {
        itemcodeExternalId: { not: null, notIn: [501] },
        deletedAt: null,
        status: 'ACTIVE',
      },
      data: { status: 'ARCHIVED' },
    });
    expect(outcome.deactivated).toBe(3); // 字典 2 + 商城 1
  });
});

describe('itemcode-dict-sync 状态视图', () => {
  it('游标行的 dictType 归一为契约小写（前端标签键），未同步的字典补 NEVER 默认行', async () => {
    const prisma = makePrisma();
    prisma.itemcodeSyncCursor.findMany.mockResolvedValue([
      {
        dictType: 'DEALERS',
        cursorUpdateTime: '2026-11-28 10:00:00',
        cursorId: 88,
        lastIncrSyncAt: new Date(),
        lastFullCheckAt: null,
        lastStatus: 'OK',
        lastError: null,
        lastCount: 2,
      },
    ]);
    const client = makeClient([]);
    const svc = new ItemcodeDictSyncService(prisma, client);
    const view = await svc.statusView();

    expect(view.enabled).toBe(true);
    expect(view.cursors).toHaveLength(3);
    expect(view.cursors.map((c) => c.dictType)).toEqual(['dealers', 'experts', 'products']);
    expect(view.cursors[0].lastStatus).toBe('OK');
    expect(view.cursors[0].cursorId).toBe(88);
    expect(view.cursors[1].lastStatus).toBe('NEVER');
  });
});
