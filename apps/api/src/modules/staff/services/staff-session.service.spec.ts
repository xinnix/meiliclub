import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as jwt from 'jsonwebtoken';
import { UnauthorizedException } from '@nestjs/common';
import {
  EXAMPLE_STAFF_TICKET_PAYLOAD,
  STAFF_TICKET_KEY_SUFFIX,
  StaffTicketPayloadSchema,
} from '@meiliclub/shared';
import { StaffSessionService } from './staff-session.service';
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
  opts: { shadow?: Record<string, unknown>; upsertRow?: Record<string, unknown> } = {},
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
    identities: [{ type: 'expert', extId: 301 }],
    ...opts.upsertRow,
  });
  const findUnique = vi.fn().mockResolvedValue(opts.shadow ?? { isActive: true, name: '张小丽' });
  const settings = {
    get: (k: string) =>
      k === 'ITEMCODE_APP_ID' ? APP_ID : k === 'ITEMCODE_APP_SECRET' ? APP_SECRET : undefined,
  };
  const redis = { isAvailable: () => false, setIfAbsent: vi.fn() };
  const service = new StaffSessionService(
    { staffAccount: { upsert, findUnique } } as any,
    settings as any,
    redis as any,
  );
  return { service, upsert, findUnique, redis };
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
