import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as jwt from 'jsonwebtoken';
import { UnauthorizedException } from '@nestjs/common';
import {
  EXAMPLE_STAFF_TICKET_PAYLOAD,
  STAFF_TICKET_KEY_SUFFIX,
  StaffTicketPayloadSchema,
} from '@meiliclub/shared';
import { StaffSessionService, StaffTicketExchangeException } from './staff-session.service';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';

/**
 * 员工票换会话行为测试。票构造与 mono 侧签票逐字互为镜像：
 * jwt.sign(payload, appSecret + '|' + STAFF_TICKET_KEY_SUFFIX, { algorithm: 'HS256' })。
 * 密钥拼接或 claims 任一侧漂移，这里直接 401，联调前就能发现。
 */

const APP_ID = 'meiliclub-test';
const APP_SECRET = 'test-channel-secret';
const FULL_KEY = `${APP_SECRET}|${STAFF_TICKET_KEY_SUFFIX}`;

/** 用 mono 侧同款方式签一张票（payload 用契约固定向量改时间字段） */
function signTicket(overrides: Partial<Record<string, unknown>> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const base = StaffTicketPayloadSchema.parse({
    ...EXAMPLE_STAFF_TICKET_PAYLOAD,
    iat: now,
    exp: now + 120,
    jti: 'jti-test-0001',
    aud: APP_ID,
  });
  return jwt.sign({ ...base, ...overrides }, FULL_KEY, { algorithm: 'HS256' });
}

function buildService(
  opts: {
    shadow?: Record<string, unknown>;
    upsertRow?: Record<string, unknown>;
    employee?: Record<string, unknown> | null;
    storeStaffs?: Array<Record<string, unknown>>;
    pairingError?: Error;
  } = {},
) {
  const upsert = vi.fn().mockResolvedValue({
    id: 'acct_1',
    staffExtId: 12,
    name: '张小丽',
    scope: 'STORE',
    dealerId: 88,
    dealerName: '罗丽芬滨江银泰店',
    brandName: '罗丽芬',
    isActive: true,
    wecomUserid: null,
    identities: [{ type: 'expert', extId: 301 }],
    ...opts.upsertRow,
  });
  const findUnique = vi.fn().mockResolvedValue(opts.shadow ?? { isActive: true, name: '张小丽' });
  const employeeFindUnique = vi.fn(async () => {
    if (opts.pairingError) throw opts.pairingError;
    return opts.employee ?? null;
  });
  const storeStaffFindMany = vi.fn(async () => opts.storeStaffs ?? []);
  const storeStaffUpdateMany = vi.fn(async () => ({ count: 1 }));
  const settings = {
    get: (k: string) =>
      k === 'ITEMCODE_APP_ID' ? APP_ID : k === 'ITEMCODE_APP_SECRET' ? APP_SECRET : undefined,
  };
  const redis = { isAvailable: () => false, setIfAbsent: vi.fn() };
  const service = new StaffSessionService(
    {
      staffAccount: { upsert, findUnique },
      employee: { findUnique: employeeFindUnique },
      storeStaff: { findMany: storeStaffFindMany, updateMany: storeStaffUpdateMany },
    } as any,
    settings as any,
    redis as any,
  );
  return {
    service,
    upsert,
    findUnique,
    redis,
    employeeFindUnique,
    storeStaffFindMany,
    storeStaffUpdateMany,
  };
}

describe('StaffSessionService.exchange', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('有效票 → 签出 type=staff 会话，影子 upsert 按票 claims 刷新', async () => {
    const { service, upsert } = buildService();
    const result = await service.exchange(signTicket());

    expect(result.staff).toMatchObject({
      name: '张小丽',
      scope: 'STORE',
      dealerName: '罗丽芬滨江银泰店',
      brandName: '罗丽芬',
    });
    // 手机号不回传（拆分方案三条底线）
    expect(JSON.stringify(result)).not.toContain('13800000001');
    const decoded = jwt.verify(
      result.token,
      process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET,
    ) as any;
    expect(decoded.type).toBe('staff');
    expect(decoded.staffExtId).toBe(12);
    expect(decoded.tier).toBe('STORE');
    // expireAt 与会话 exp 一致（毫秒）
    expect(result.expireAt).toBe(decoded.exp * 1000);
    // 影子 upsert：staffExtId 为票 staff.extId
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { staffExtId: 12 },
        update: expect.objectContaining({ isActive: true, scope: 'STORE' }),
      }),
    );
  });

  it('过期票 → 401「无效或已过期」', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    await expect(service.exchange(signTicket({ iat: now - 300, exp: now - 180 }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('aud 与凭据 appId 不符 → 401（跨系统票据拒绝）', async () => {
    const { service } = buildService();
    await expect(service.exchange(signTicket({ aud: 'other-app' }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('密钥拼接错误（无域分离后缀）→ 401', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const wrongKeyTicket = jwt.sign(
      { ...EXAMPLE_STAFF_TICKET_PAYLOAD, iat: now, exp: now + 120, aud: APP_ID },
      APP_SECRET, // 少拼 '|staff-ticket:v1'
      { algorithm: 'HS256' },
    );
    await expect(service.exchange(wrongKeyTicket)).rejects.toThrow(UnauthorizedException);
  });

  it('jti 防重放：同一张票第二次换会话 → 401', async () => {
    const { service } = buildService();
    const ticket = signTicket();
    await service.exchange(ticket);
    await expect(service.exchange(ticket)).rejects.toThrow(UnauthorizedException);
  });

  it('凭据未配置 → 401（服务未就绪）', async () => {
    const settings = { get: () => undefined };
    const service = new StaffSessionService(
      { staffAccount: { upsert: vi.fn(), findUnique: vi.fn() } } as any,
      settings as any,
      { isAvailable: () => false } as any,
    );
    await expect(service.exchange(signTicket())).rejects.toThrow(UnauthorizedException);
  });

  it('Redis 可用时走 SET NX；重复 jti 被 Redis 拒绝', async () => {
    const upsert = vi.fn().mockResolvedValue({ id: 'acct_1' });
    const setIfAbsent = vi
      .fn<(key: string, v: string, ttl: number) => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const redis = { isAvailable: () => true, setIfAbsent };
    const service = new StaffSessionService(
      { staffAccount: { upsert, findUnique: vi.fn() } } as any,
      { get: (k: string) => (k === 'ITEMCODE_APP_ID' ? APP_ID : APP_SECRET) } as any,
      redis as any,
    );
    const ticket = signTicket({ jti: 'jti-redis-1' });
    await service.exchange(ticket);
    expect(setIfAbsent).toHaveBeenCalledWith('staff:jti:jti-redis-1', '1', expect.any(Number));
    await expect(service.exchange(ticket)).rejects.toThrow(UnauthorizedException);
  });
});

describe('StaffSessionService.exchange identities（P1 角色化）', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('美导票 → staff.identities ["guide"]（取自影子行，票同源）', async () => {
    const { service } = buildService({
      upsertRow: { identities: [{ type: 'guide', extId: 401 }] },
    });
    const result = await service.exchange(
      signTicket({ identities: [{ type: 'guide', extId: 401 }], scope: 'SELF' }),
    );
    expect(result.staff.identities).toEqual(['guide']);
  });

  it('契约固定向量（expert 票）→ staff.identities ["expert"]', async () => {
    const { service } = buildService();
    const result = await service.exchange(signTicket());
    expect(result.staff.identities).toEqual(['expert']);
  });

  it('店长无业务身份 → 空数组', async () => {
    const { service } = buildService({ upsertRow: { identities: [] } });
    const result = await service.exchange(signTicket({ identities: [] }));
    expect(result.staff.identities).toEqual([]);
  });
});

describe('StaffSessionService.getSessionAccount', () => {
  it('影子停用 → null（守卫据此 401）', async () => {
    const { service } = buildService({ shadow: { isActive: false, name: '张小丽' } });
    expect(await service.getSessionAccount('acct_1')).toBeNull();
  });

  it('60 秒缓存：第二次读不再查库', async () => {
    const { service, findUnique } = buildService();
    await service.getSessionAccount('acct_1');
    await service.getSessionAccount('acct_1');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});

// ============================================
// 2026-12-11 生产加固：401 结构化错误码映射 + 验签时钟容忍
// 错误码表 = shared STAFF_TICKET_ERROR_CODES（两仓契约）
// ============================================

/** 取 exchange 抛出的异常（期望 401；成功则测试自身报错） */
async function exchangeError(
  service: StaffSessionService,
  ticket: string,
): Promise<StaffTicketExchangeException> {
  try {
    await service.exchange(ticket);
  } catch (e) {
    return e as StaffTicketExchangeException;
  }
  throw new Error('期望 exchange 抛 401，实际成功');
}

describe('StaffSessionService.exchange 错误码映射', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('凭据未配置 → EXCHANGE_NOT_CONFIGURED', async () => {
    const service = new StaffSessionService(
      { staffAccount: { upsert: vi.fn(), findUnique: vi.fn() } } as any,
      { get: () => undefined } as any,
      { isAvailable: () => false } as any,
    );
    const err = await exchangeError(service, signTicket());
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.errorCode).toBe('EXCHANGE_NOT_CONFIGURED');
  });

  it('过期票（超容忍窗）→ TICKET_EXPIRED', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const err = await exchangeError(service, signTicket({ iat: now - 300, exp: now - 180 }));
    expect(err.errorCode).toBe('TICKET_EXPIRED');
  });

  it('aud 与凭据 appId 不符 → TICKET_INVALID', async () => {
    const { service } = buildService();
    const err = await exchangeError(service, signTicket({ aud: 'other-app' }));
    expect(err.errorCode).toBe('TICKET_INVALID');
  });

  it('密钥拼接错误（无域分离后缀）→ TICKET_INVALID', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const wrongKeyTicket = jwt.sign(
      { ...EXAMPLE_STAFF_TICKET_PAYLOAD, iat: now, exp: now + 120, aud: APP_ID },
      APP_SECRET, // 少拼 '|staff-ticket:v1'
      { algorithm: 'HS256' },
    );
    const err = await exchangeError(service, wrongKeyTicket);
    expect(err.errorCode).toBe('TICKET_INVALID');
  });

  it('签名合法但载荷缺字段（zod 校验失败）→ TICKET_INVALID', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const badPayloadTicket = jwt.sign(
      // 只留最小 claims，缺 staff/org/roles 等 schema 必填字段
      {
        v: 1,
        iss: 'luolifen-itemcode',
        aud: APP_ID,
        jti: 'jti-bad-payload',
        iat: now,
        exp: now + 120,
      },
      FULL_KEY,
      { algorithm: 'HS256' },
    );
    const err = await exchangeError(service, badPayloadTicket);
    expect(err.errorCode).toBe('TICKET_INVALID');
  });

  it('jti 重复兑换 → TICKET_REUSED', async () => {
    const { service } = buildService();
    const ticket = signTicket({ jti: 'jti-reuse-map' });
    await service.exchange(ticket);
    const err = await exchangeError(service, ticket);
    expect(err.errorCode).toBe('TICKET_REUSED');
  });

  it('影子行已停用 → ACCOUNT_DISABLED', async () => {
    const { service } = buildService({ shadow: { isActive: false, name: '张小丽' } });
    const err = await exchangeError(service, signTicket({ jti: 'jti-disabled' }));
    expect(err.errorCode).toBe('ACCOUNT_DISABLED');
  });
});

describe('StaffSessionService.exchange clockTolerance（跨机时钟容忍 30 秒）', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('exp 在容忍窗内（20 秒前过期）→ 正常换出会话', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const result = await service.exchange(signTicket({ iat: now - 140, exp: now - 20 }));
    expect(result.token).toBeTruthy();
  });

  it('exp 超出容忍窗（45 秒前过期）→ TICKET_EXPIRED', async () => {
    const { service } = buildService();
    const now = Math.floor(Date.now() / 1000);
    const err = await exchangeError(service, signTicket({ iat: now - 165, exp: now - 45 }));
    expect(err.errorCode).toBe('TICKET_EXPIRED');
  });
});

describe('StaffSessionService.exchange 企微身份回填（staff.qywxUserId → wecomUserid）', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('票 staff 内带 qywxUserId → upsert 写入 StaffAccount.wecomUserid', async () => {
    const { service, upsert } = buildService();
    await service.exchange(
      signTicket({
        jti: 'jti-qywx-1',
        staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, qywxUserId: 'zhangxl' },
      }),
    );
    const args = upsert.mock.calls[0][0];
    expect(args.create.wecomUserid).toBe('zhangxl');
    expect(args.update.wecomUserid).toBe('zhangxl');
  });

  it('旧票 staff 内无 qywxUserId → 不写 wecomUserid（不清空既有值）', async () => {
    const { service, upsert } = buildService();
    await service.exchange(signTicket({ jti: 'jti-qywx-2' }));
    const args = upsert.mock.calls[0][0];
    expect(args.create.wecomUserid).toBeUndefined();
    expect(args.update.wecomUserid).toBeUndefined();
  });
});

describe('StaffSessionService.exchange 人员主档回填（staff.personExtId → personExtId）', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('票 staff 内带 personExtId → upsert 写入 StaffAccount.personExtId', async () => {
    const { service, upsert } = buildService();
    await service.exchange(
      signTicket({
        jti: 'jti-person-1',
        staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, personExtId: 701 },
      }),
    );
    const args = upsert.mock.calls[0][0];
    expect(args.create.personExtId).toBe(701);
    expect(args.update.personExtId).toBe(701);
  });

  it('旧票 staff 内无 personExtId → 不写 personExtId（保持原值）', async () => {
    const { service, upsert } = buildService();
    await service.exchange(signTicket({ jti: 'jti-person-2' }));
    const args = upsert.mock.calls[0][0];
    expect(args.create.personExtId).toBeUndefined();
    expect(args.update.personExtId).toBeUndefined();
  });
});

describe('StaffSessionService.exchange 企微登录即配对（wecomUserid → Employee + expert extId → StoreStaff）', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  function qywxTicket(jti: string, identities = [{ type: 'expert', extId: 301 }]) {
    return signTicket({
      jti,
      identities,
      staff: { ...EXAMPLE_STAFF_TICKET_PAYLOAD.staff, qywxUserId: 'zhangxl' },
    });
  }

  it('企微登录命中 Employee 且 StoreStaff 未配对 → 写入 employeeId，登录成功', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'zhangxl', identities: [{ type: 'expert', extId: 301 }] },
      employee: { id: 'emp_1', wecomUserid: 'zhangxl' },
      storeStaffs: [{ id: 'st_1', externalId: 301, employeeId: null }],
    });
    const result = await ctx.service.exchange(qywxTicket('jti-pair-ok'));

    expect(result.token).toBeTruthy();
    expect(ctx.employeeFindUnique).toHaveBeenCalledWith({
      where: { wecomUserid: 'zhangxl' },
      select: { id: true, wecomUserid: true },
    });
    expect(ctx.storeStaffFindMany).toHaveBeenCalledWith({
      where: { externalId: { in: [301] } },
      select: { id: true, externalId: true, employeeId: true },
    });
    expect(ctx.storeStaffUpdateMany).toHaveBeenCalledWith({
      where: { id: 'st_1', employeeId: null },
      data: { employeeId: 'emp_1' },
    });
  });

  it('StoreStaff 已被其他员工占用 → 不覆盖，登录成功', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'zhangxl', identities: [{ type: 'expert', extId: 301 }] },
      employee: { id: 'emp_1', wecomUserid: 'zhangxl' },
      storeStaffs: [{ id: 'st_1', externalId: 301, employeeId: 'emp_other' }],
    });
    const result = await ctx.service.exchange(qywxTicket('jti-pair-occupied'));

    expect(result.token).toBeTruthy();
    expect(ctx.storeStaffUpdateMany).not.toHaveBeenCalled();
  });

  it('wecomUserid 未命中 Employee → 跳过配对，登录成功', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'unknown_wx', identities: [{ type: 'expert', extId: 301 }] },
      employee: null,
    });
    const result = await ctx.service.exchange(qywxTicket('jti-pair-no-emp'));

    expect(result.token).toBeTruthy();
    expect(ctx.storeStaffFindMany).not.toHaveBeenCalled();
    expect(ctx.storeStaffUpdateMany).not.toHaveBeenCalled();
  });

  it('identities 非 expert（仅 guide）→ 不触发配对', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'zhangxl', identities: [{ type: 'guide', extId: 401 }] },
      employee: { id: 'emp_1', wecomUserid: 'zhangxl' },
      storeStaffs: [{ id: 'st_1', externalId: 401, employeeId: null }],
    });
    const result = await ctx.service.exchange(
      qywxTicket('jti-pair-guide', [{ type: 'guide', extId: 401 }]),
    );

    expect(result.token).toBeTruthy();
    expect(ctx.employeeFindUnique).not.toHaveBeenCalled();
    expect(ctx.storeStaffFindMany).not.toHaveBeenCalled();
    expect(ctx.storeStaffUpdateMany).not.toHaveBeenCalled();
  });

  it('配对内部抛错 → 静默失败（只 warn），换会话仍成功', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'zhangxl', identities: [{ type: 'expert', extId: 301 }] },
      pairingError: new Error('db down'),
    });
    const result = await ctx.service.exchange(qywxTicket('jti-pair-err'));

    expect(result.token).toBeTruthy();
    expect(ctx.storeStaffUpdateMany).not.toHaveBeenCalled();
  });

  it('同一 expert 命中多条 StoreStaff → 歧义跳过不猜', async () => {
    const ctx = buildService({
      upsertRow: { wecomUserid: 'zhangxl', identities: [{ type: 'expert', extId: 301 }] },
      employee: { id: 'emp_1', wecomUserid: 'zhangxl' },
      storeStaffs: [
        { id: 'st_1', externalId: 301, employeeId: null },
        { id: 'st_2', externalId: 302, employeeId: null },
      ],
    });
    const result = await ctx.service.exchange(
      qywxTicket('jti-pair-ambiguous', [
        { type: 'expert', extId: 301 },
        { type: 'expert', extId: 302 },
      ]),
    );

    expect(result.token).toBeTruthy();
    expect(ctx.storeStaffUpdateMany).not.toHaveBeenCalled();
  });
});
