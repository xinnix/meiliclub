import { describe, expect, it, vi } from 'vitest';
import { serviceCategoryRouter } from './service-category.router';

function createCaller(prismaOverrides: Record<string, any> = {}) {
  const prisma: any = {
    serviceCategory: {
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'c_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      updateMany: vi.fn(async () => ({ count: 0 })),
      ...prismaOverrides.serviceCategory,
    },
  };
  const caller = serviceCategoryRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: [
        'skinServiceItem:read',
        'skinServiceItem:create',
        'skinServiceItem:update',
        'skinServiceItem:delete',
      ],
      roles: [],
    },
  } as any);
  return { caller: caller as any, prisma };
}

describe('serviceCategory router', () => {
  it('getMany 只查未软删分类并附带父级名与服务数', async () => {
    const { caller, prisma } = createCaller({
      serviceCategory: {
        findMany: vi.fn(async () => [{ id: 'c1', name: '补水保湿' }]),
        count: vi.fn(async () => 1),
      },
    });
    const res = await caller.getMany({ page: 1, pageSize: 10, search: '补水' });
    expect(prisma.serviceCategory.findMany.mock.calls[0][0]).toMatchObject({
      where: { deletedAt: null, name: { contains: '补水', mode: 'insensitive' } },
      include: {
        parent: { select: { id: true, name: true } },
        _count: { select: { serviceItems: { where: { deletedAt: null } } } },
      },
    });
    expect(res.total).toBe(1);
  });

  it('create 一级分类：parentId 为 null', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { name: '面部护理', sort: 0 } });
    expect(prisma.serviceCategory.create).toHaveBeenCalledWith({
      data: { name: '面部护理', sort: 0, status: 'ACTIVE', parentId: null },
    });
  });

  it('create 二级分类：校验上级存在且是一级', async () => {
    const { caller } = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c_face', parentId: null })),
      },
    });
    await caller.create({ data: { name: '补水保湿', parentId: 'c_face', sort: 1 } });
  });

  it('create 拒绝三级分类（上级本身是二级）', async () => {
    const { caller } = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c_child', parentId: 'c_face' })),
      },
    });
    await expect(
      caller.create({ data: { name: '三级', parentId: 'c_child', sort: 0 } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('create 拒绝不存在的上级分类', async () => {
    const { caller } = createCaller();
    await expect(
      caller.create({ data: { name: '二级', parentId: 'nope', sort: 0 } }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('update 拒绝将自己设为子级', async () => {
    const { caller } = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', parentId: null, _count: { children: 0 } })),
      },
    });
    await expect(caller.update({ id: 'c1', data: { parentId: 'c1' } })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('update 有下级分类时不能挂到上级下（防三级）', async () => {
    const { caller } = createCaller({
      serviceCategory: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'c1', parentId: null, _count: { children: 2 } })
          .mockResolvedValueOnce({ id: 'c_face', parentId: null }),
      },
    });
    await expect(caller.update({ id: 'c1', data: { parentId: 'c_face' } })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('delete 有下级分类时拒绝；无下级时软删', async () => {
    const { caller, prisma } = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', _count: { children: 1 } })),
      },
    });
    await expect(caller.delete({ id: 'c1' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(prisma.serviceCategory.update).not.toHaveBeenCalled();

    const ok = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', _count: { children: 0 } })),
      },
    });
    await ok.caller.delete({ id: 'c1' });
    expect(ok.prisma.serviceCategory.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it('deleteMany 若含带子级的分类则整体拒绝', async () => {
    const { caller, prisma } = createCaller({
      serviceCategory: {
        findFirst: vi.fn(async () => ({ id: 'c1', name: '面部护理' })),
      },
    });
    await expect(caller.deleteMany({ ids: ['c1', 'c2'] })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(prisma.serviceCategory.updateMany).not.toHaveBeenCalled();
  });

  it('缺少权限时 FORBIDDEN', async () => {
    const prisma: any = { serviceCategory: { findMany: vi.fn(), count: vi.fn() } };
    const caller = serviceCategoryRouter.createCaller({
      prisma,
      user: { id: 'u', permissions: [], roles: [] },
    } as any);
    await expect((caller as any).getMany({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
