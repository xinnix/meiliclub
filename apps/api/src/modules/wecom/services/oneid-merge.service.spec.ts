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
