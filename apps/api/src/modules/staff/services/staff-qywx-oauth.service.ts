import { Injectable, Logger } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';
import { normalizeWecomMobile } from '../../wecom/services/wecom-api.service';

/** OAuth state 有效期（秒）：约 10 分钟，覆盖用户打开授权页并同意授权的最长停留 */
export const QWX_OAUTH_STATE_TTL_SECONDS = 600;

/** state 校验/消费失败原因（仅用于本地渲染与日志，不回显给企微） */
export type QywxOAuthStateFailure = 'STATE_INVALID' | 'STATE_EXPIRED' | 'STATE_REPLAYED';

// 本包 tsconfig 关 strictNullChecks，字面量判别联合不窄化；统一带齐字段便于调用方读取
export interface QywxOAuthStateResult {
  ok: boolean;
  nonce: string | null;
  exp: number | null;
  reason: QywxOAuthStateFailure | null;
}

export interface LocalIdentityMatch {
  /** 规范化 11 位手机号；授权 mobile 优先，缺失时回退 Employee.phone */
  mobile: string | null;
  employeeId: string | null;
  /** StoreStaff 按手机号唯一且 isActive 命中时的 externalId（user_expert.id） */
  matchedExpertId?: number;
}

interface StatePayload {
  v: number;
  nonce: string;
  exp: number;
}

/** state 签名密钥：新 env → 现有 JWT_SECRET → 开发兜底（域分隔串见 signStatePayload） */
function resolveStateSecret(): string {
  return process.env.STAFF_OAUTH_STATE_SECRET || process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;
}

function signPayload(secret: string, encodedPayload: string): string {
  return createHmac('sha256', secret)
    .update(`staff-qywx-oauth-state:v1:${encodedPayload}`)
    .digest('base64url');
}

/**
 * 员工端企微 OAuth2 授权（snsapi_privateinfo）本地编排：
 * - state 一次性签名串（HMAC + nonce + exp）与重放防护（Redis 优先，不可用时内存兜底）；
 * - 本地人员匹配：Employee.wecomUserid 取 phone 兜底 → StoreStaff 按手机号唯一且 isActive
 *   得 externalId 作为 matchedExpertId（meiliclub 无本地美导表，matchedGuideId 留空）。
 *
 * 企微 API 调用与 mono 写入分别在 WecomApiService / StaffMonoClientService。
 */
@Injectable()
export class StaffQywxOAuthService {
  private readonly logger = new Logger(StaffQywxOAuthService.name);
  /** Redis 不可用时的进程内 nonce 表（仅单实例有效，重启丢失；多实例请保证 Redis 可用） */
  private readonly memoryNonces = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** 生成一次性签名 state：payload.nonce + payload.exp（约 10 分钟） */
  createState(nowMs: number = Date.now()): string {
    const payload: StatePayload = {
      v: 1,
      nonce: randomBytes(16).toString('hex'),
      exp: Math.floor(nowMs / 1000) + QWX_OAUTH_STATE_TTL_SECONDS,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = signPayload(resolveStateSecret(), encoded);
    return `${encoded}.${sig}`;
  }

  /** 验签 + 过期校验（不消费 nonce）；返回 payload 或失败原因 */
  verifyState(state: string | undefined | null, nowMs: number = Date.now()): QywxOAuthStateResult {
    const fail = (reason: QywxOAuthStateFailure): QywxOAuthStateResult => ({
      ok: false,
      nonce: null,
      exp: null,
      reason,
    });
    if (!state || typeof state !== 'string') return fail('STATE_INVALID');
    const parts = state.split('.');
    if (parts.length !== 2) return fail('STATE_INVALID');
    const [encoded, sig] = parts;
    if (!encoded || !sig) return fail('STATE_INVALID');

    const expected = Buffer.from(signPayload(resolveStateSecret(), encoded), 'utf8');
    const actual = Buffer.from(sig, 'utf8');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return fail('STATE_INVALID');
    }

    let payload: StatePayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    } catch {
      return fail('STATE_INVALID');
    }
    if (
      !payload ||
      payload.v !== 1 ||
      typeof payload.nonce !== 'string' ||
      payload.nonce.length === 0 ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp)
    ) {
      return fail('STATE_INVALID');
    }
    if (payload.exp * 1000 <= nowMs) return fail('STATE_EXPIRED');
    return { ok: true, nonce: payload.nonce, exp: payload.exp, reason: null };
  }

  /** 验签 + 过期校验 + 一次性消费 nonce（同一 state 二次回调必失败） */
  async verifyAndConsumeState(state: string | undefined | null): Promise<QywxOAuthStateResult> {
    const nowMs = Date.now();
    const verified = this.verifyState(state, nowMs);
    if (!verified.ok) return verified;
    const fresh = await this.consumeNonce(verified.nonce as string, verified.exp as number, nowMs);
    if (!fresh) {
      return { ok: false, nonce: null, exp: null, reason: 'STATE_REPLAYED' };
    }
    return verified;
  }

  /**
   * 消费 nonce：Redis 可用时用 SET NX PX 原子写入（多实例共享），
   * 不可用时回落进程内 Map（单实例限制，见类注释）。
   */
  private async consumeNonce(nonce: string, expSeconds: number, nowMs: number): Promise<boolean> {
    const ttlMs = Math.max(1, expSeconds * 1000 - nowMs);
    const key = `staff:qywx-oauth:nonce:${nonce}`;
    if (this.redis?.isAvailable?.()) {
      return this.redis.setIfAbsent(key, 1, ttlMs);
    }
    // 内存兜底：先清过期项
    for (const [k, exp] of this.memoryNonces) {
      if (exp <= nowMs) this.memoryNonces.delete(k);
    }
    if (this.memoryNonces.has(nonce)) return false;
    this.memoryNonces.set(nonce, nowMs + ttlMs);
    this.logger.warn('Redis 不可用，OAuth state nonce 走进程内一次性存储（仅单实例有效）');
    return true;
  }

  /**
   * 本地人员匹配：
   * ① Employee where wecomUserid=userid（取 phone 兜底 / employeeId）；
   * ② StoreStaff where phone=规范化 mobile 且 isActive，唯一命中才得 matchedExpertId。
   * 无有效手机号时 mobile=null，由调用方渲染失败页（不调 mono）。
   */
  async matchLocalIdentity(wecomUserId: string, wecomMobile?: string): Promise<LocalIdentityMatch> {
    const employee = await this.prisma.employee.findUnique({
      where: { wecomUserid: wecomUserId },
      select: { id: true, phone: true },
    });
    const mobile =
      normalizeWecomMobile(wecomMobile) ?? normalizeWecomMobile(employee?.phone ?? null);
    const base: LocalIdentityMatch = {
      mobile,
      employeeId: employee?.id ?? null,
    };
    if (!mobile) return base;

    const rows = await this.prisma.storeStaff.findMany({
      where: { phone: mobile, isActive: true },
      select: { externalId: true },
    });
    if (rows.length === 1) {
      base.matchedExpertId = rows[0].externalId;
    }
    return base;
  }
}
