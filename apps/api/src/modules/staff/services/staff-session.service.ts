import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import {
  STAFF_TICKET_KEY_SUFFIX,
  STAFF_TICKET_TTL_SECONDS,
  StaffExchangeResponseSchema,
  type StaffExchangeResponse,
  StaffTicketPayloadSchema,
  type StaffTicketPayload,
  type StaffTicketErrorCode,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { normalizeStaffIdentities } from '../staff.tokens';

/** 会话有效期（拆分方案 §3：2 小时，不建刷新表，过期重换票） */
const SESSION_TTL_SECONDS = 2 * 60 * 60;
/** jti 防重放窗口：略大于票 TTL（120 秒），10 分钟足够覆盖乱序到达 */
const JTI_TTL_MS = 600_000;
/** 影子校验缓存 TTL（单实例假设：停用延迟最多 60s + 会话余量；多实例部署前须改造，见方案 §六） */
const SHADOW_CACHE_TTL_MS = 60_000;
/** 验签时钟容忍（秒）：跨机部署时钟偏移在 30 秒内不判过期（票 120 秒 + 30 秒容忍） */
const STAFF_TICKET_CLOCK_TOLERANCE_SECONDS = 30;

/**
 * 401 + 结构化 errorCode（错误码表见 shared STAFF_TICKET_ERROR_CODES，两仓契约）。
 * message 保持可读文案供员工端展示；errorCode 供员工端区分重试/降级、
 * 供运维在生产日志/响应里定位故障（未配凭据/过期/验签失败/重放/停用）。
 */
export class StaffTicketExchangeException extends UnauthorizedException {
  constructor(
    readonly errorCode: StaffTicketErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'StaffTicketExchangeException';
  }
}

/**
 * 员工票换会话（拆分方案 §3）。
 *
 * 链路：staffapp 拿员工 token 调一物一码 /app/staff/ticket/issue 换 120 秒短时票，
 * 再拿票来这里换 2 小时会话。验签密钥 = appSecret + '|' + STAFF_TICKET_KEY_SUFFIX
 * （与 mono 签票互为镜像——两仓唯一加密耦合点，常量来自 shared 契约）。
 * 验签通过后 upsert staff_accounts 影子行，签本仓会话 { sub: 影子id, type: 'staff' }。
 */
@Injectable()
export class StaffSessionService {
  private readonly logger = new Logger(StaffSessionService.name);

  /** jti 防重放的进程内兜底（Redis 不可用时启用；key=jti, value=过期时刻） */
  private readonly jtiMemory = new Map<string, number>();
  /** 影子行 60 秒缓存（守卫高频路径；key=accountId） */
  private readonly shadowCache = new Map<string, { row: StaffShadowRow; expireAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  /**
   * 验票 → jti 防重放 → 影子 upsert → 签会话。
   * 任何失败抛 401（message 面向员工端展示，不泄内部细节；errorCode 见契约 STAFF_TICKET_ERROR_CODES）。
   */
  async exchange(ticket: string): Promise<StaffExchangeResponse> {
    const appId = this.settings.get('ITEMCODE_APP_ID');
    const secret = this.settings.get('ITEMCODE_APP_SECRET');
    if (!appId || !secret) {
      throw new StaffTicketExchangeException('EXCHANGE_NOT_CONFIGURED', '服务未就绪，请稍后再试');
    }

    // 1. 验票：HS256 + aud 必须等于本仓 appId；iss 不校验（mono 实装 'luolifen-itemcode'，契约文档回头补）。
    //    clockTolerance：跨机部署时钟偏移 ≤30 秒不判过期，避免票在双机验证时被误杀（2026-12-11 生产加固）
    let payload: StaffTicketPayload;
    try {
      const decoded = jwt.verify(ticket, `${secret}|${STAFF_TICKET_KEY_SUFFIX}`, {
        algorithms: ['HS256'],
        audience: appId,
        clockTolerance: STAFF_TICKET_CLOCK_TOLERANCE_SECONDS,
      });
      payload = StaffTicketPayloadSchema.parse(decoded);
    } catch (e) {
      const errorCode: StaffTicketErrorCode =
        e instanceof jwt.TokenExpiredError ? 'TICKET_EXPIRED' : 'TICKET_INVALID';
      this.logger.warn(
        `[staff-session] 员工票验签失败 errorCode=${errorCode}: ${e instanceof jwt.TokenExpiredError ? '票据已过期' : e instanceof Error ? e.message : String(e)}`,
      );
      throw new StaffTicketExchangeException(errorCode, '登录凭据无效或已过期，请重新进入');
    }

    // 2. jti 防重放（票 120 秒内只能换一次会话）
    await this.checkAndMarkJti(payload.jti);

    // 3. 影子 upsert（换会话即刷新；isActive=true——停用判定只在中台，票签出来即中台侧有效）。
    //    M3-R 停用拒绝：mono staff.deactivated 已把该 staffExtId 标停用（isActive=false）时
    //    直接 401，不再复活影子行——恢复启用属运维操作（admin 置 isActive）或中台侧解锁。
    const now = new Date();
    // 企微登录身份回填：票带 staff.qywxUserId 时写入影子行（旧票无此字段 → 不清空既有值）
    const wecomData = payload.staff.qywxUserId ? { wecomUserid: payload.staff.qywxUserId } : {};
    // 人员主档批 2：票带 staff.personExtId 时写入 person_ext_id（旧票无此字段 → 保持原值）
    const personData =
      payload.staff.personExtId != null ? { personExtId: payload.staff.personExtId } : {};
    const existing = await this.prisma.staffAccount.findUnique({
      where: { staffExtId: payload.staff.extId },
      select: { isActive: true },
    });
    if (existing && !existing.isActive) {
      this.logger.warn(`[staff-session] 员工已停用仍尝试换会话: staffExtId=${payload.staff.extId}`);
      throw new StaffTicketExchangeException('ACCOUNT_DISABLED', '账号已停用，请联系管理员');
    }
    const account = await this.prisma.staffAccount.upsert({
      where: { staffExtId: payload.staff.extId },
      create: {
        staffExtId: payload.staff.extId,
        adminExtId: payload.staff.adminExtId ?? 0,
        name: payload.staff.name,
        phone: payload.staff.phone,
        brandId: payload.brand.id,
        brandName: payload.brand.name,
        dealerId: payload.org.dealerId,
        dealerName: payload.org.name,
        isStore: payload.org.isStore,
        dealerPath: payload.org.path,
        roles: payload.roles,
        identities: payload.identities,
        scope: payload.scope,
        isActive: true,
        ...wecomData,
        ...personData,
        lastSeenAt: now,
      },
      update: {
        adminExtId: payload.staff.adminExtId ?? 0,
        name: payload.staff.name,
        phone: payload.staff.phone,
        brandId: payload.brand.id,
        brandName: payload.brand.name,
        dealerId: payload.org.dealerId,
        dealerName: payload.org.name,
        isStore: payload.org.isStore,
        dealerPath: payload.org.path,
        roles: payload.roles,
        identities: payload.identities,
        scope: payload.scope,
        isActive: true,
        ...wecomData,
        ...personData,
        lastSeenAt: now,
      },
    });

    // 源头：员工端企微登录后换会话即自动尝试配对（失败静默，绝不影响登录成功）
    await this.tryPairStoreStaffOnWecomLogin(account);

    // 4. 签本仓会话（JWT_SECRET 与 admin/user 同一把；type:'staff' 与通用校验隔离）
    const token = jwt.sign(
      {
        sub: account.id,
        type: 'staff',
        tier: payload.scope,
        dealerId: payload.org.dealerId,
        staffExtId: payload.staff.extId,
      },
      process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET,
      { expiresIn: SESSION_TTL_SECONDS },
    );
    // 会话过期时刻取签发产物 exp（毫秒），与 mall.ts 的提前 30 秒过期判断咬合
    const decoded = jwt.decode(token) as { exp: number };
    return StaffExchangeResponseSchema.parse({
      token,
      expireAt: decoded.exp * 1000,
      staff: {
        name: payload.staff.name,
        scope: payload.scope,
        dealerName: payload.org.name,
        brandName: payload.brand.name,
        // P1：业务身份透出（与票 identities 同源——upsert 刚按票写入影子行）
        identities: normalizeStaffIdentities(account.identities),
      },
    });
  }

  /**
   * 企微登录即配对（补手机号拿不到时的配对缺口）：
   * 钥匙 = StaffAccount.wecomUserid ↔ Employee.wecomUserid（唯一键）+
   * 身份 = 票 identities 中的 expert extId ↔ StoreStaff.externalId（一物一码 user_expert.id）。
   * 保守原则与手机号自动配对一致：未命中 / 歧义 / 目标已被其他员工占用 → 不猜、不覆盖、记日志。
   * 并发安全：updateMany + employeeId: null 条件写，不覆盖管理员手工指认。
   * 任何异常只 warn，不影响换会话。
   */
  private async tryPairStoreStaffOnWecomLogin(account: {
    staffExtId: number;
    wecomUserid: string | null;
    identities: unknown;
  }): Promise<void> {
    try {
      const wecomUserid = account.wecomUserid?.trim();
      if (!wecomUserid) return;
      const expertExtIds = parseExpertExtIds(account.identities);
      if (expertExtIds.length === 0) return;

      const employee = await this.prisma.employee.findUnique({
        where: { wecomUserid },
        select: { id: true, wecomUserid: true },
      });
      if (!employee) {
        this.logger.warn(
          `[staff-session] 企微登录配对跳过：wecomUserid=${wecomUserid} 未命中 Employee（staffExtId=${account.staffExtId}）`,
        );
        return;
      }

      const storeStaffs = await this.prisma.storeStaff.findMany({
        where: { externalId: { in: expertExtIds } },
        select: { id: true, externalId: true, employeeId: true },
      });
      if (storeStaffs.length === 0) {
        this.logger.warn(
          `[staff-session] 企微登录配对跳过：expert extId=[${expertExtIds.join(',')}] 未命中 StoreStaff（staffExtId=${account.staffExtId}）`,
        );
        return;
      }
      if (storeStaffs.length > 1) {
        this.logger.warn(
          `[staff-session] 企微登录配对跳过：expert extId=[${expertExtIds.join(',')}] 命中多条 StoreStaff=[${storeStaffs.map((s) => s.id).join(',')}]（歧义不猜，staffExtId=${account.staffExtId}）`,
        );
        return;
      }
      const staff = storeStaffs[0];
      if (staff.employeeId === employee.id) return; // 已配对到本员工
      if (staff.employeeId) {
        this.logger.warn(
          `[staff-session] 企微登录配对跳过：StoreStaff=${staff.id} 已被其他员工占用（现有 employeeId=${staff.employeeId}，本次命中=${employee.id}）`,
        );
        return;
      }

      const result = await this.prisma.storeStaff.updateMany({
        where: { id: staff.id, employeeId: null },
        data: { employeeId: employee.id },
      });
      if (result.count > 0) {
        this.logger.log(
          `[staff-session] 企微登录自动配对: staffExtId=${account.staffExtId} → StoreStaff=${staff.id} / Employee=${employee.id}`,
        );
      }
    } catch (e) {
      this.logger.warn(
        `[staff-session] 企微登录自动配对异常（不影响登录）: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * jti 防重放：Redis SET NX EX；Redis 不可用走进程内 Map 兜底并告警
   * （单实例可接受，多实例部署前必须先恢复 Redis，见方案 §六）。
   */
  private async checkAndMarkJti(jti: string): Promise<void> {
    const key = `staff:jti:${jti}`;
    if (this.redis.isAvailable()) {
      const ok = await this.redis.setIfAbsent(key, '1', JTI_TTL_MS);
      if (!ok) {
        throw new StaffTicketExchangeException('TICKET_REUSED', '登录凭据已被使用，请重新进入');
      }
      return;
    }
    // 进程内兜底：先清过期再判重
    const now = Date.now();
    for (const [k, expireAt] of this.jtiMemory) {
      if (expireAt <= now) this.jtiMemory.delete(k);
    }
    if (this.jtiMemory.has(jti)) {
      throw new StaffTicketExchangeException('TICKET_REUSED', '登录凭据已被使用，请重新进入');
    }
    this.jtiMemory.set(jti, now + JTI_TTL_MS);
  }

  /**
   * 守卫影子校验：查影子行（60 秒缓存）。
   * 返回 null = 影子不存在（会话先于影子，理论不可达）或已停用——守卫据此 401。
   */
  async getSessionAccount(accountId: string): Promise<StaffShadowRow | null> {
    const cached = this.shadowCache.get(accountId);
    const now = Date.now();
    if (cached && cached.expireAt > now) {
      return cached.row.isActive ? cached.row : null;
    }
    const row = await this.prisma.staffAccount.findUnique({ where: { id: accountId } });
    if (!row) {
      return null;
    }
    // 归一为窄形状（identities Json → 类型数组），守卫挂载 StaffIdentity 直接透传
    const shadow: StaffShadowRow = {
      id: row.id,
      staffExtId: row.staffExtId,
      name: row.name,
      scope: row.scope,
      dealerId: row.dealerId,
      dealerName: row.dealerName,
      brandName: row.brandName,
      isActive: row.isActive,
      identities: normalizeStaffIdentities(row.identities),
    };
    this.shadowCache.set(accountId, { row: shadow, expireAt: now + SHADOW_CACHE_TTL_MS });
    return shadow.isActive ? shadow : null;
  }

  /**
   * M3-R 员工停用即时失效：mono staff.deactivated 收件箱直处理入口。
   * 按 staffExtId 标停用（isActive=false）并清该账户的 60 秒影子缓存——
   * 不清缓存的话守卫最长还会放行 60 秒，「即时失效」不成立。
   * 返回是否命中影子行（未换过会话的员工无行，返回 false）。
   */
  async deactivateByStaffExtId(staffExtId: number): Promise<boolean> {
    const row = await this.prisma.staffAccount.findUnique({
      where: { staffExtId },
      select: { id: true },
    });
    await this.prisma.staffAccount.updateMany({
      where: { staffExtId },
      data: { isActive: false },
    });
    if (row) {
      this.shadowCache.delete(row.id);
    }
    this.logger.warn(`[staff-session] 员工停用即时失效: staffExtId=${staffExtId}`);
    return Boolean(row);
  }
}

/** 解析 StaffAccount.identities Json 中的 expert extId 列表（口径同 staff-settlement.parseExpertExtIds，脏数据收敛为空） */
function parseExpertExtIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const item of raw) {
    const parsed = item as { type?: unknown; extId?: unknown } | null;
    if (parsed && parsed.type === 'expert' && typeof parsed.extId === 'number') {
      out.push(parsed.extId);
    }
  }
  return out;
}

/** 影子行形状（Prisma StaffAccount 的运行时子集，测试可直构；identities 已归一为类型数组） */
export interface StaffShadowRow {
  id: string;
  staffExtId: number;
  name: string;
  scope: string;
  dealerId: number;
  dealerName: string;
  brandName: string;
  isActive: boolean;
  identities: ('guide' | 'expert')[];
}

/** 票 TTL 透出（守卫/测试提示用） */
export const STAFF_TICKET_TTL = STAFF_TICKET_TTL_SECONDS;
