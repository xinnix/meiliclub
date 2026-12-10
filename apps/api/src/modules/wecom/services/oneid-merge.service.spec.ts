import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OneidMergeService } from './oneid-merge.service';

/**
 * OneID 归并语义：
 * - unionid 写入幂等（变化才回写）
 * - 仅空写：contact.userId 已有值时不覆盖（OneID 1:1）
 * - 无匹配 User 不动 Contact
 */
function createService() {
  const contact = {
    findUnique: vi.fn(async () => null),
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  };
  const user = {
    findUnique: vi.fn(async () => null),
  };
  const prisma: any = { contact, user };
  const settings: any = { get: vi.fn(() => 'secret_demo') };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 'token_demo'),
    getExternalContact: vi.fn(async () => ({ external_contact: null })),
    getKfCustomers: vi.fn(async () => ({ customer_list: [] })),
  };
  const service = new OneidMergeService(prisma, settings, wecomApi);
  return { service, prisma, contact, user, settings, wecomApi };
}

describe('OneidMergeService.applyMerge', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('unionid 为空时不做任何事', async () => {
    const result = await ctx.service.applyMerge('c1', null);
    expect(result).toBeNull();
    expect(ctx.prisma.contact.findUnique).not.toHaveBeenCalled();
  });

  it('Contact 不存在时返回 null', async () => {
    ctx.contact.findUnique.mockResolvedValue(null);
    const result = await ctx.service.applyMerge('c-missing', 'union-1');
    expect(result).toBeNull();
  });

  it('匹配 User 且未归并：写 unionid + 仅空写 userId', async () => {
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: null, userId: null });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1' });

    const result = await ctx.service.applyMerge('c1', 'union-1');

    expect(result).toBe('u1');
    expect(ctx.contact.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { unionId: 'union-1' },
    });
    // 仅空写：where 带 userId: null
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', userId: null },
      data: { userId: 'u1' },
    });
  });

  it('已归并的 Contact 不覆盖（OneID 1:1），unionid 变化仍回写', async () => {
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: 'union-old', userId: 'u0' });
    const result = await ctx.service.applyMerge('c1', 'union-new');

    expect(result).toBe('u0');
    expect(ctx.contact.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { unionId: 'union-new' },
    });
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
    expect(ctx.user.findUnique).not.toHaveBeenCalled();
  });

  it('unionid 无匹配 User 时不写 userId', async () => {
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: 'union-1', userId: null });
    ctx.user.findUnique.mockResolvedValue(null);

    const result = await ctx.service.applyMerge('c1', 'union-1');

    expect(result).toBeNull();
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
  });

  it('unionid 未变化时不重复回写', async () => {
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: 'union-1', userId: 'u1' });
    const result = await ctx.service.applyMerge('c1', 'union-1');

    expect(result).toBe('u1');
    expect(ctx.contact.update).not.toHaveBeenCalled();
  });
});

describe('OneidMergeService KF 兜底通道', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('fetchKfUnionId 返回 customer_list[0].unionid', async () => {
    ctx.wecomApi.getKfCustomers.mockResolvedValue({
      customer_list: [{ external_userid: 'wo1', unionid: 'union-kf' }],
    });
    const result = await ctx.service.fetchKfUnionId('corp_demo', 'wo1');
    expect(result).toBe('union-kf');
  });

  it('API 失败降级 null 不抛错', async () => {
    ctx.wecomApi.getKfCustomers.mockRejectedValue(new Error('boom'));
    const result = await ctx.service.fetchKfUnionId('corp_demo', 'wo1');
    expect(result).toBeNull();
  });

  it('syncExternalContact：详情含 unionid 时归并对应 Contact', async () => {
    ctx.wecomApi.getExternalContact.mockResolvedValue({
      external_contact: { unionid: 'union-1' },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1' });
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: null, userId: null });
    ctx.user.findUnique.mockResolvedValue({ id: 'u1' });

    await ctx.service.syncExternalContact('corp_demo', 'wo1');

    expect(ctx.contact.findFirst).toHaveBeenCalledWith({
      where: { OR: [{ externalUserId: 'wo1' }, { openId: 'wo1' }] },
      select: { id: true },
    });
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', userId: null },
      data: { userId: 'u1' },
    });
  });
});

describe('OneidMergeService.syncExternalContact（B1 phone 补桥）', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('phone 为空 → 仅空写落 Contact.phone（无 unionid 也独立落库）', async () => {
    ctx.wecomApi.getExternalContact.mockResolvedValue({
      external_contact: { phone: '13800138000' },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1' });

    await ctx.service.syncExternalContact('corp_demo', 'wo1');

    // 仅空写：where 带 phone: null
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', phone: null },
      data: { phone: '13800138000' },
    });
    // 无 unionid 不做归并
    expect(ctx.user.findUnique).not.toHaveBeenCalled();
  });

  it('已有 phone → 不覆盖（只填空）', async () => {
    ctx.wecomApi.getExternalContact.mockResolvedValue({
      external_contact: { phone: '13800138000', unionid: 'union-1' },
    });
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1' });
    ctx.contact.findUnique.mockResolvedValue({ id: 'c1', unionId: null, userId: 'u0' });

    await ctx.service.syncExternalContact('corp_demo', 'wo1');

    // 唯一的 updateMany 是 phone 仅空写（where 带 phone:null）；userId 已有 → 归并层不触发
    expect(ctx.contact.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', phone: null },
      data: { phone: '13800138000' },
    });
    expect(ctx.contact.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { unionId: 'union-1' },
    });
  });

  it('phone 缺失取 remark_phone；两者都有时 phone 优先', async () => {
    ctx.contact.findFirst.mockResolvedValue({ id: 'c1' });

    ctx.wecomApi.getExternalContact.mockResolvedValue({
      external_contact: { remark_phone: '13900139000' },
    });
    await ctx.service.syncExternalContact('corp_demo', 'wo1');
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', phone: null },
      data: { phone: '13900139000' },
    });

    ctx.wecomApi.getExternalContact.mockResolvedValue({
      external_contact: { phone: '13800138000', remark_phone: '13900139000' },
    });
    await ctx.service.syncExternalContact('corp_demo', 'wo2');
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { id: 'c1', phone: null },
      data: { phone: '13800138000' },
    });
  });

  it('接口失败不影响建档主流程（降级无写入不抛错）', async () => {
    ctx.wecomApi.getExternalContact.mockRejectedValue(new Error('api down'));

    await expect(ctx.service.syncExternalContact('corp_demo', 'wo1')).resolves.toBeUndefined();
    expect(ctx.contact.findFirst).not.toHaveBeenCalled();
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
    expect(ctx.contact.update).not.toHaveBeenCalled();
  });

  it('backfillContactPhone：phone 空则零操作', async () => {
    await ctx.service.backfillContactPhone('c1', null);
    await ctx.service.backfillContactPhone('c1', undefined);
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
  });
});

describe('OneidMergeService.mergeByPhone（手机号归并通道）', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('phone 匹配仅空写反写 userId + 已关联 Contact 补写 phone（只填空）', async () => {
    const merged = await ctx.service.mergeByPhone('u1', '13800138000');

    expect(merged).toBe(1);
    expect(ctx.contact.updateMany).toHaveBeenCalledTimes(2);
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { phone: '13800138000', userId: null },
      data: { userId: 'u1' },
    });
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', phone: null },
      data: { phone: '13800138000' },
    });
  });

  it('phone 为空时不做任何事', async () => {
    expect(await ctx.service.mergeByPhone('u1', null)).toBe(0);
    expect(await ctx.service.mergeByPhone('u1', '')).toBe(0);
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
  });
});

describe('OneidMergeService.mergeContactsByUnionid（unionid 反向通道）', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('按 unionId 批量仅空写反写 userId（where 带 userId:null，OneID 1:1）', async () => {
    const merged = await ctx.service.mergeContactsByUnionid('u1', 'union-1');

    expect(merged).toBe(1);
    expect(ctx.contact.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.contact.updateMany).toHaveBeenCalledWith({
      where: { unionId: 'union-1', userId: null },
      data: { userId: 'u1' },
    });
  });

  it('userId 或 unionId 为空时零操作', async () => {
    expect(await ctx.service.mergeContactsByUnionid('u1', null)).toBe(0);
    expect(await ctx.service.mergeContactsByUnionid('u1', undefined)).toBe(0);
    expect(await ctx.service.mergeContactsByUnionid('', 'union-1')).toBe(0);
    expect(ctx.contact.updateMany).not.toHaveBeenCalled();
  });

  it('count=0（无匹配）时返回 0', async () => {
    ctx.contact.updateMany.mockResolvedValue({ count: 0 });
    const merged = await ctx.service.mergeContactsByUnionid('u1', 'union-none');
    expect(merged).toBe(0);
  });
});

describe('OneidMergeService.syncKfBatchUnionId（KF sync 批量通道）', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService();
  });

  it('批量拉 unionid → 逐个归并；请求过的 openId 全部进冷却（24h 内不重打）', async () => {
    ctx.prisma.contact.findMany.mockResolvedValue([
      { id: 'c1', openId: 'wo1' },
      { id: 'c2', openId: 'wo2' },
    ]);
    ctx.wecomApi.getKfCustomers.mockResolvedValue({
      customer_list: [
        { external_userid: 'wo1', unionid: 'union-1' },
        { external_userid: 'wo2', unionid: null }, // 取不到也进冷却
      ],
    });
    ctx.contact.findUnique.mockImplementation((async ({ where }: any) =>
      where.id === 'c1' ? { id: 'c1', unionId: null, userId: null } : null) as any);
    ctx.user.findUnique.mockResolvedValue({ id: 'u1' });

    const merged = await ctx.service.syncKfBatchUnionId(['wo1', 'wo2']);

    expect(merged).toBe(1);
    expect(ctx.wecomApi.getKfCustomers).toHaveBeenCalledWith('token_demo', ['wo1', 'wo2']);
    // 冷却：同样的请求第二次调用不再发 API
    await ctx.service.syncKfBatchUnionId(['wo1', 'wo2']);
    expect(ctx.wecomApi.getKfCustomers).toHaveBeenCalledTimes(1);
  });

  it('无配置（corpId/secret 缺失）或无候选时零调用', async () => {
    ctx.settings.get.mockImplementation((k: string) => (k === 'WX_WORK_CORP_ID' ? '' : 'secret'));
    expect(await ctx.service.syncKfBatchUnionId(['wo1'])).toBe(0);
    expect(ctx.wecomApi.getKfCustomers).not.toHaveBeenCalled();

    ctx.settings.get.mockReturnValue('ok');
    ctx.prisma.contact.findMany.mockResolvedValue([]);
    expect(await ctx.service.syncKfBatchUnionId(['wo1'])).toBe(0);
    expect(ctx.wecomApi.getAccessToken).not.toHaveBeenCalled();
  });

  it('API 失败降级返回 0 不抛出（best-effort）', async () => {
    ctx.prisma.contact.findMany.mockResolvedValue([{ id: 'c1', openId: 'wo1' }]);
    ctx.wecomApi.getAccessToken.mockRejectedValue(new Error('token down'));
    await expect(ctx.service.syncKfBatchUnionId(['wo1'])).resolves.toBe(0);
  });
});
