import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

function makeDeps() {
  const prisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    userRefreshToken: {
      create: vi.fn(async () => ({})),
    },
  };
  const jwtService = { sign: vi.fn(() => 'access-token') };
  const wechatService = { code2Session: vi.fn() };
  const oneidMerge = { mergeContactsByUnionid: vi.fn(async () => ({})) };
  const eventService = { emit: vi.fn(async () => ({})) };
  const service = new AuthService(
    prisma as any,
    jwtService as any,
    wechatService as any,
    oneidMerge as any,
    {} as any,
    eventService as any,
  );
  return { service, prisma, wechatService, oneidMerge };
}

describe('AuthService.loginWithWechat - unionid 归一', () => {
  it('unionid 已被另一 openid 账号持有时接管主账号登录（不建号、不回填、触发 OneID 归并）', async () => {
    const { service, prisma, wechatService, oneidMerge } = makeDeps();
    wechatService.code2Session.mockResolvedValue({
      openid: 'openid-mini',
      sessionKey: 'sk-new',
      unionid: 'u1',
    });
    const holder = { id: 'holder-id', openid: 'openid-h5', unionid: 'u1' };
    prisma.user.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.unionid === 'u1') return holder;
      return null; // openid-mini 无账号
    });
    prisma.user.update.mockImplementation(async ({ where, data }: any) => ({
      ...holder,
      ...data,
    }));

    const result = await service.loginWithWechat('code');

    // 登录落到持有 unionid 的主账号
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'holder-id' } }),
    );
    expect(result.user.id).toBe('holder-id');
    // 不创建新账号（避免重复建号 + unionid 唯一约束冲突）
    expect(prisma.user.create).not.toHaveBeenCalled();
    // OneID Contact 归并仍触发
    expect(oneidMerge.mergeContactsByUnionid).toHaveBeenCalledWith('holder-id', 'u1');
  });

  it('unionid 无人持有、openid 账号已存在时正常回填 unionid', async () => {
    const { service, prisma, wechatService, oneidMerge } = makeDeps();
    wechatService.code2Session.mockResolvedValue({
      openid: 'o1',
      sessionKey: 'sk',
      unionid: 'u2',
    });
    prisma.user.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.unionid === 'u2') return null; // unionid 无人持有
      return { id: 'me', openid: 'o1', unionid: null };
    });
    prisma.user.update.mockImplementation(async ({ where, data }: any) => ({
      id: where.id,
      ...data,
    }));

    const result = await service.loginWithWechat('code');

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'me' },
        data: expect.objectContaining({ unionid: 'u2' }),
      }),
    );
    expect(result.user.id).toBe('me');
    expect(oneidMerge.mergeContactsByUnionid).toHaveBeenCalledWith('me', 'u2');
  });

  it('unionid 持有者即本 openid 账号时正常登录（幂等，不重复接管）', async () => {
    const { service, prisma, wechatService, oneidMerge } = makeDeps();
    wechatService.code2Session.mockResolvedValue({
      openid: 'o1',
      sessionKey: 'sk',
      unionid: 'u2',
    });
    const me = { id: 'me', openid: 'o1', unionid: 'u2' };
    prisma.user.findUnique.mockResolvedValue(me);
    prisma.user.update.mockImplementation(async ({ where, data }: any) => ({
      ...me,
      ...data,
    }));

    const result = await service.loginWithWechat('code');

    expect(result.user.id).toBe('me');
    expect(prisma.user.create).not.toHaveBeenCalled();
    // unionid 已在本账号上：无需回填，也不再触发归并
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ unionid: 'u2' }),
      }),
    );
    expect(oneidMerge.mergeContactsByUnionid).not.toHaveBeenCalled();
  });
});
