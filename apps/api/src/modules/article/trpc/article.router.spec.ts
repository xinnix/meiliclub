import { describe, expect, it, vi } from 'vitest';
import { articleRouter } from './article.router';

function createCaller(prismaOverrides: Record<string, any> = {}) {
  const prisma: any = {
    article: {
      findUnique: vi.fn(async ({ where }: any) => ({ id: where.id, status: 'DRAFT' })),
      create: vi.fn(async ({ data }: any) => ({ id: 'art_new', ...data })),
      update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      ...prismaOverrides.article,
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };
  prisma.$transaction = vi.fn(async (fn: any) => fn(prisma));
  const caller = articleRouter.createCaller({
    prisma,
    user: {
      id: 'admin1',
      permissions: ['article:create', 'article:update'],
      roles: [],
    },
  } as any);
  return { caller: caller as any, prisma };
}

describe('article router 首页弹窗唯一性 (isPopup)', () => {
  it('create 带 isPopup=true：同一事务内先清其它文章，再创建本篇', async () => {
    const { caller, prisma } = createCaller();
    const res = await caller.create({
      data: {
        title: '双旦活动',
        content: '<p>正文</p>',
        isPopup: true,
      },
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.article.updateMany).toHaveBeenCalledWith({
      where: { isPopup: true },
      data: { isPopup: false },
    });
    expect(prisma.article.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.article.create.mock.invocationCallOrder[0],
    );
    expect(res.isPopup).toBe(true);
  });

  it('create 不带 isPopup：不触发事务与清理', async () => {
    const { caller, prisma } = createCaller();
    await caller.create({ data: { title: '普通文章', content: '<p>正文</p>' } });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
    expect(prisma.article.create).toHaveBeenCalledTimes(1);
  });

  it('update 打开 isPopup：排除本篇后清其它文章，再更新本篇', async () => {
    const { caller, prisma } = createCaller();
    const res = await caller.update({ id: 'art_1', data: { isPopup: true } });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.article.updateMany).toHaveBeenCalledWith({
      where: { isPopup: true, id: { not: 'art_1' } },
      data: { isPopup: false },
    });
    expect(prisma.article.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.article.update.mock.invocationCallOrder[0],
    );
    expect(res.isPopup).toBe(true);
  });

  it('update 关闭 isPopup：不动其它文章，也不触发事务', async () => {
    const { caller, prisma } = createCaller();
    await caller.update({ id: 'art_1', data: { isPopup: false } });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
    expect(prisma.article.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'art_1' } }),
    );
  });

  it('update 未带 isPopup：不触发事务与清理', async () => {
    const { caller, prisma } = createCaller();
    await caller.update({ id: 'art_1', data: { title: '改标题' } });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });
});
