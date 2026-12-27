import { afterEach, describe, expect, it, vi } from 'vitest';
import { QWX_OAUTH_STATE_TTL_SECONDS, StaffQywxOAuthService } from './staff-qywx-oauth.service';

function makeService(opts: { employee?: any; storeStaffs?: any[]; redis?: any }) {
  const employeeFindUnique = vi.fn(async () => opts.employee ?? null);
  const storeStaffFindMany = vi.fn(async () => opts.storeStaffs ?? []);
  const prisma: any = {
    employee: { findUnique: employeeFindUnique },
    storeStaff: { findMany: storeStaffFindMany },
  };
  const redis: any = opts.redis ?? {
    isAvailable: () => false,
    setIfAbsent: vi.fn(async () => true),
  };
  const service = new StaffQywxOAuthService(prisma, redis);
  return { service, prisma, redis, employeeFindUnique, storeStaffFindMany };
}

describe('StaffQywxOAuthService state 签名/过期/重放', () => {
  const originalSecret = process.env.STAFF_OAUTH_STATE_SECRET;
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.STAFF_OAUTH_STATE_SECRET;
    else process.env.STAFF_OAUTH_STATE_SECRET = originalSecret;
  });

  it('createState → verifyState 通过，payload 含 nonce 与约 10 分钟 exp', () => {
    const { service } = makeService({});
    const now = 1_760_000_000_000;
    const state = service.createState(now);
    const res = service.verifyState(state, now);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nonce).toMatch(/^[a-f0-9]{32}$/);
      expect(res.exp).toBe(Math.floor(now / 1000) + QWX_OAUTH_STATE_TTL_SECONDS);
    }
  });

  it('每次生成的 state nonce 不同', () => {
    const { service } = makeService({});
    const a = service.createState(1_760_000_000_000);
    const b = service.createState(1_760_000_000_000);
    expect(a).not.toBe(b);
  });

  it('过期 state → STATE_EXPIRED', () => {
    const { service } = makeService({});
    const now = 1_760_000_000_000;
    const state = service.createState(now);
    const res = service.verifyState(state, now + QWX_OAUTH_STATE_TTL_SECONDS * 1000);
    expect(res).toMatchObject({ ok: false, reason: 'STATE_EXPIRED' });
  });

  it('篡改 payload / 签名 / 缺 state / 格式错误 → STATE_INVALID', () => {
    const { service } = makeService({});
    const now = 1_760_000_000_000;
    const state = service.createState(now);
    const [payload, sig] = state.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ v: 1, nonce: 'attacker', exp: Math.floor(now / 1000) + 9999 }),
    ).toString('base64url');
    for (const bad of [
      `${tamperedPayload}.${sig}`,
      `${payload}.${sig.slice(0, -2)}xx`,
      'not-a-state',
      '.',
      '',
      undefined,
      'a.b.c',
    ]) {
      expect(service.verifyState(bad as any, now)).toMatchObject({
        ok: false,
        reason: 'STATE_INVALID',
      });
    }
  });

  it('密钥不同签的 state 验不过', () => {
    process.env.STAFF_OAUTH_STATE_SECRET = 'secret-a';
    const { service } = makeService({});
    const state = service.createState(1_760_000_000_000);
    process.env.STAFF_OAUTH_STATE_SECRET = 'secret-b';
    expect(service.verifyState(state, 1_760_000_000_000)).toMatchObject({
      ok: false,
      reason: 'STATE_INVALID',
    });
  });

  it('一次性 nonce（内存兜底）：首次消费成功，重放 → STATE_REPLAYED', async () => {
    const { service } = makeService({});
    const state = service.createState();
    await expect(service.verifyAndConsumeState(state)).resolves.toMatchObject({ ok: true });
    await expect(service.verifyAndConsumeState(state)).resolves.toMatchObject({
      ok: false,
      reason: 'STATE_REPLAYED',
    });
  });

  it('Redis 可用时走 SET NX：setIfAbsent 返回 false 视为重放', async () => {
    const setIfAbsent = vi.fn(async (_key: string, _value?: any, _ttl?: number) => false);
    const redis = { isAvailable: () => true, setIfAbsent };
    const { service } = makeService({ redis });
    const state = service.createState();
    await expect(service.verifyAndConsumeState(state)).resolves.toMatchObject({
      ok: false,
      reason: 'STATE_REPLAYED',
    });
    expect(setIfAbsent).toHaveBeenCalledTimes(1);
    expect(String(setIfAbsent.mock.calls[0][0])).toContain('staff:qywx-oauth:nonce:');
  });

  it('state 校验失败/过期不消费 nonce（不写 Redis）', async () => {
    const setIfAbsent = vi.fn(async (_key: string, _value?: any, _ttl?: number) => true);
    const redis = { isAvailable: () => true, setIfAbsent };
    const { service } = makeService({ redis });
    await expect(
      service.verifyAndConsumeState(service.createState(Date.now() - 3600_000)),
    ).resolves.toMatchObject({ ok: false, reason: 'STATE_EXPIRED' });
    await expect(service.verifyAndConsumeState('bad.state')).resolves.toMatchObject({
      ok: false,
      reason: 'STATE_INVALID',
    });
    expect(setIfAbsent).not.toHaveBeenCalled();
  });
});

describe('StaffQywxOAuthService 本地人员匹配', () => {
  it('授权 mobile 优先；Employee 按 wecomUserid 查询带入 employeeId', async () => {
    const { service, employeeFindUnique, storeStaffFindMany } = makeService({
      employee: { id: 'emp-1', phone: '13900000000' },
      storeStaffs: [{ externalId: 301 }],
    });
    const res = await service.matchLocalIdentity('zhangxl', '13800000001');
    expect(res).toEqual({ mobile: '13800000001', employeeId: 'emp-1', matchedExpertId: 301 });
    expect(employeeFindUnique).toHaveBeenCalledWith({
      where: { wecomUserid: 'zhangxl' },
      select: { id: true, phone: true },
    });
    expect(storeStaffFindMany).toHaveBeenCalledWith({
      where: { phone: '13800000001', isActive: true },
      select: { externalId: true },
    });
  });

  it('授权 mobile 缺失 → 回退 Employee.phone（规范化 +86）；StoreStaff 仍按该手机号匹配', async () => {
    const { service, storeStaffFindMany } = makeService({
      employee: { id: 'emp-1', phone: '+86 138-0000-0001' },
      storeStaffs: [{ externalId: 301 }],
    });
    const res = await service.matchLocalIdentity('zhangxl', undefined);
    expect(res).toEqual({ mobile: '13800000001', employeeId: 'emp-1', matchedExpertId: 301 });
    expect(storeStaffFindMany).toHaveBeenCalledWith({
      where: { phone: '13800000001', isActive: true },
      select: { externalId: true },
    });
  });

  it('StoreStaff 命中多条 → 不带 matchedExpertId（唯一才带）', async () => {
    const { service } = makeService({
      employee: null,
      storeStaffs: [{ externalId: 301 }, { externalId: 302 }],
    });
    const res = await service.matchLocalIdentity('zhangxl', '13800000001');
    expect(res).toEqual({ mobile: '13800000001', employeeId: null });
  });

  it('StoreStaff 未命中 → 不带 matchedExpertId；无有效手机号 → mobile=null 不查 StoreStaff', async () => {
    const s1 = makeService({ employee: null, storeStaffs: [] });
    await expect(s1.service.matchLocalIdentity('zhangxl', '13800000001')).resolves.toEqual({
      mobile: '13800000001',
      employeeId: null,
    });

    const s2 = makeService({ employee: { id: 'emp-1', phone: '12345' }, storeStaffs: [] });
    await expect(s2.service.matchLocalIdentity('zhangxl', undefined)).resolves.toEqual({
      mobile: null,
      employeeId: 'emp-1',
    });
    expect(s2.storeStaffFindMany).not.toHaveBeenCalled();
  });
});
