import { Injectable, Logger } from '@nestjs/common';
import type {
  AdvisorDelivery,
  AdvisorPublicSource,
  AdvisorSource,
  AdvisorView,
} from '@meiliclub/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { EventService } from '../../event/services/event.service';
import { SettingsService } from '../../settings/settings.service';
import { ContactWayService } from '../../wecom/services/contact-way.service';

/**
 * 专属顾问分配（docs/dev/advisor-assignment-plan.md §2-§3）
 *
 * 核心不变式：
 * 1. 同一主体最多 1 条 ACTIVE 分配（DB partial unique index 兜底，并发冲突 P2002 → 重查收敛）；
 * 2. 粘性优先 —— 已有 ACTIVE 分配直接返回，负载只在「无主」时参与打分，
 *    防止存量客户被后来的低负载顾问抢走（§9.7）；
 * 3. 投递双模 —— PLUGIN（scene=1 config_id，点击拉起）/ QR（scene=2 二维码，长按识别兜底）。
 *    插件仅支持微信小程序环境（企微宿主/H5 一律降级 QR）。
 *
 * 归因：分配记录本身让归属不再单靠 state（§3.5 路 2 unionid 反推的锚点）。
 */

/** 主体标识（user JWT → USER；x-anon-id → ANON；都无 → 临时主体不落库） */
export interface AdvisorSubject {
  type: 'USER' | 'ANON';
  id: string;
}

interface CandidateScore {
  employeeId: string;
  name: string;
  activeAssignments: number;
  newFriends30d: number;
  score: number;
  sort: number;
  createdAt: Date;
  /** 该顾问的可投递能力（plugin config_id / 二维码），用于 ensureDelivery 兜底 */
  pluginConfigId: string | null;
  qrUrl: string | null;
}

export interface AdvisorResolveResult {
  view: AdvisorView;
  /** 内部用：分配单 id（admin 抽屉/事件）；无分配时为 null */
  assignmentId: string | null;
}

const DEFAULT_ROTATE_LIMIT = 3;
const DEFAULT_ROTATE_WINDOW_DAYS = 30;
const DEFAULT_LOAD_W1 = 1.0;
const DEFAULT_LOAD_W2 = 0.5;
const NEW_FRIEND_WINDOW_DAYS = 30;
/** 归因渠道前缀（仅顾问渠道计入负载权重，KF 引导等其他渠道不计，防渠道流量歪斜） */
const ADVISOR_UTM_PREFIXES = ['emp_', 'ap_'];

@Injectable()
export class AdvisorAssignService {
  private readonly logger = new Logger(AdvisorAssignService.name);
  /** 进行中的投递能力生成 Promise（并发去重，照 EmployeeService.qrPending 范式） */
  private deliveryPending = new Map<string, Promise<AdvisorDelivery | null>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly contactWayService: ContactWayService,
    private readonly eventService: EventService,
  ) {}

  // ─── 对外：解析 / 换人 ──────────────────────────────────────────────

  /**
   * 解析客户的专属顾问（粘性命中则直接返回，无主则分配）。
   * @param source 首次分配的来源场景（STAFF_PAGE / REDEEM / MALL / KF_UPGRADE）
   * @param opts.host 宿主环境：mp-weixin 才允许插件投递，其余一律 QR
   * @param opts.anonId 未登录时生成的临时身份：登录态下传入可把 anon 记录原地升级（§3.3）
   */
  async resolve(
    subject: AdvisorSubject | null,
    source: AdvisorPublicSource,
    opts?: { host?: string; anonId?: string },
  ): Promise<AdvisorResolveResult> {
    if (!subject) {
      // 临时主体（既无 JWT 也无 anon-id）：不落库，只做一次无粘性分配用于展示
      const candidate = await this.pickCandidate(null);
      if (!candidate) return { view: emptyView(), assignmentId: null };
      const delivery = await this.ensureDelivery(candidate.employeeId, opts?.host);
      return {
        view: {
          advisor: await this.loadAdvisorProfile(candidate.employeeId),
          assignment: null,
          delivery,
        },
        assignmentId: null,
      };
    }

    // 登录态：先把 anon 记录升级为 USER（幂等；已有 USER 分配时收回 anon 记录）
    if (subject.type === 'USER' && opts?.anonId) {
      await this.upgradeAnon(opts.anonId, subject.id).catch((err: Error) =>
        this.logger.warn(`匿名分配升级失败（不影响主流程）: ${err.message}`),
      );
    }

    // OWNER 固定（企微归属对齐，§3.5 的对偶）：客户已有企微归属顾问（Contact.ownerEmployeeId，
    // 经 OneID 桥接 userId/unionid）时，小程序分配固定为该顾问——与 KF 转人工知会同源
    // （escalation-router L1 只认 ownerEmployeeId），负载打分只兜底无归属客户。
    // 顾问在换人冷却窗内被客户换走/被 admin 改派下台 → 尊重人工意志不拉回，走正常粘性/分配。
    if (subject.type === 'USER') {
      const aligned = await this.alignContactOwner(subject, source, opts?.host);
      if (aligned) return aligned;
    }

    const existing = await this.findActiveAssignment(subject);
    if (existing) {
      const available = await this.isEmployeeAvailable(existing.employeeId);
      if (available) {
        // 粘性命中：不重算负载
        return this.buildView(existing, subject, 'STICKY', opts?.host);
      }
      // 顾问停用/不接新客 → 收回 + 重分配
      await this.revoke(existing.id, 'ADVISOR_INACTIVE');
      this.logger.log(
        `顾问不可用，自动重分配: assignment=${existing.id} employee=${existing.employeeId}`,
      );
      return this.assign(subject, source, 'REASSIGN', opts?.host);
    }

    return this.assign(subject, source, 'LEAST_LOAD', opts?.host);
  }

  /**
   * 客户主动换人：校验配额 → 排除当前顾问 + 窗口内被换下的顾问 → 重新分配。
   * 旧记录置 REPLACED；无可用候选时抛 ADVISOR_POOL_EXHAUSTED。
   */
  async rotate(
    subject: AdvisorSubject,
    source: AdvisorPublicSource,
    opts?: { host?: string },
  ): Promise<AdvisorResolveResult> {
    const limit = this.rotateLimit;
    if (limit <= 0) {
      throw new BusinessException({
        message: '当前不支持更换顾问',
        errorCode: 'ADVISOR_ROTATE_DISABLED',
      });
    }

    const current = await this.findActiveAssignment(subject);
    const windowStart = new Date(Date.now() - this.rotateWindowDays * 24 * 60 * 60 * 1000);
    const rotatedInWindow = await this.prisma.advisorAssignment.count({
      where: {
        subjectType: subject.type,
        subjectId: subject.id,
        status: 'REPLACED',
        endedAt: { gte: windowStart },
      },
    });
    if (rotatedInWindow >= limit) {
      throw new BusinessException({
        message: `近 ${this.rotateWindowDays} 天最多更换 ${limit} 次顾问，请稍后再试`,
        errorCode: 'ADVISOR_ROTATE_LIMIT',
        details: { limit, used: rotatedInWindow, windowDays: this.rotateWindowDays },
      });
    }

    // 排除集：当前顾问 + 窗口内被换下的顾问（避免刚换走又被分回来）
    const excluded = new Set<string>();
    if (current) excluded.add(current.employeeId);
    const recentEnded = await this.prisma.advisorAssignment.findMany({
      where: {
        subjectType: subject.type,
        subjectId: subject.id,
        status: 'REPLACED',
        endedAt: { gte: windowStart },
      },
      select: { employeeId: true },
    });
    for (const r of recentEnded) excluded.add(r.employeeId);

    const candidate = await this.pickCandidate(excluded);
    if (!candidate) {
      throw new BusinessException({
        message: '暂时没有其他可服务的顾问，请稍后再试',
        errorCode: 'ADVISOR_POOL_EXHAUSTED',
      });
    }

    // 旧记录 REPLACED → 新记录 ACTIVE（同一事务，避免中间态无主）
    const created = await this.prisma.$transaction(async (tx) => {
      if (current) {
        await tx.advisorAssignment.update({
          where: { id: current.id },
          data: {
            status: 'REPLACED',
            endedAt: new Date(),
            endedReason: 'USER_ROTATE',
          },
        });
      }
      return tx.advisorAssignment.create({
        data: {
          subjectType: subject.type,
          subjectId: subject.id,
          employeeId: candidate.employeeId,
          status: 'ACTIVE',
          source: 'USER_ROTATE',
          reason: 'LEAST_LOAD',
          scoreSnapshot: this.snapshot(candidate, excluded.size),
        },
      });
    });

    if (current) {
      await this.prisma.advisorAssignment.update({
        where: { id: current.id },
        data: { replacedById: created.id },
      });
      void this.eventService.emit({
        type: 'lifecycle.advisor_rotated',
        ...(subject.type === 'USER' ? { userId: subject.id } : {}),
        payload: {
          fromEmployeeId: current.employeeId,
          toEmployeeId: candidate.employeeId,
          subjectType: subject.type,
          rotateIndex: rotatedInWindow + 1,
        },
      });
    }

    return this.buildView(created, subject, 'LEAST_LOAD', opts?.host);
  }

  /** 分配单记录（admin 抽屉：某个主体的历史分配） */
  async listAssignments(params: { employeeId?: string; page?: number; pageSize?: number }) {
    const page = params.page ?? 1;
    const pageSize = Math.min(params.pageSize ?? 20, 100);
    const where = params.employeeId ? { employeeId: params.employeeId } : {};
    const [items, total] = await Promise.all([
      this.prisma.advisorAssignment.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { assignedAt: 'desc' },
        include: { employee: { select: { id: true, name: true, title: true } } },
      }),
      this.prisma.advisorAssignment.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  /** 管理端强制改派（旧记录 REVOKED/endedReason=ADMIN，新记录 source=ADMIN） */
  async reassign(params: {
    subjectType: 'USER' | 'ANON';
    subjectId: string;
    employeeId: string;
  }): Promise<AdvisorResolveResult> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: params.employeeId },
      select: { id: true, isActive: true },
    });
    if (!employee?.isActive) {
      throw new BusinessException({
        message: '目标顾问不存在或已停用',
        errorCode: 'ADVISOR_EMPLOYEE_UNAVAILABLE',
      });
    }

    const current = await this.findActiveAssignment({
      type: params.subjectType,
      id: params.subjectId,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      if (current) {
        await tx.advisorAssignment.update({
          where: { id: current.id },
          data: { status: 'REVOKED', endedAt: new Date(), endedReason: 'ADMIN' },
        });
      }
      return tx.advisorAssignment.create({
        data: {
          subjectType: params.subjectType,
          subjectId: params.subjectId,
          employeeId: params.employeeId,
          status: 'ACTIVE',
          source: 'ADMIN',
          reason: 'ADMIN',
        },
      });
    });

    return this.buildView(created, { type: params.subjectType, id: params.subjectId }, 'ADMIN');
  }

  /** 管理端收回分配（客户回到无主状态，下次访问重新分配） */
  async revokeAssignment(assignmentId: string): Promise<{ ok: true }> {
    await this.prisma.advisorAssignment.update({
      where: { id: assignmentId },
      data: { status: 'REVOKED', endedAt: new Date(), endedReason: 'ADMIN' },
    });
    return { ok: true };
  }

  /** 员工侧统计（admin 列表列：在跟客户 / 30 天新增好友） */
  async getEmployeeStats(
    employeeIds: string[],
  ): Promise<Map<string, { activeAssignments: number; newFriends30d: number }>> {
    const result = new Map<string, { activeAssignments: number; newFriends30d: number }>();
    if (employeeIds.length === 0) return result;

    const since = new Date(Date.now() - NEW_FRIEND_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const [assignments, friends] = await Promise.all([
      this.prisma.advisorAssignment.groupBy({
        by: ['employeeId'],
        where: { employeeId: { in: employeeIds }, status: 'ACTIVE' },
        _count: { _all: true },
      }),
      this.prisma.contact.groupBy({
        by: ['ownerEmployeeId'],
        where: {
          ownerEmployeeId: { in: employeeIds },
          createdAt: { gte: since },
          OR: ADVISOR_UTM_PREFIXES.map((p) => ({ utmSource: { startsWith: p } })),
        },
        _count: { _all: true },
      }),
    ]);

    for (const id of employeeIds) result.set(id, { activeAssignments: 0, newFriends30d: 0 });
    for (const row of assignments) {
      const entry = result.get(row.employeeId);
      if (entry) entry.activeAssignments = row._count._all;
    }
    for (const row of friends) {
      if (!row.ownerEmployeeId) continue;
      const entry = result.get(row.ownerEmployeeId);
      if (entry) entry.newFriends30d = row._count._all;
    }
    return result;
  }

  // ─── 分配核心 ──────────────────────────────────────────────────────

  /**
   * OWNER 固定入口（USER 主体专用）：返回非 null 表示已按企微归属顾问给出结果
   * （新建或替换分配单）；返回 null 表示对齐不适用，调用方继续原有粘性/负载分配。
   * 不适用情形：客户无企微归属（未加好友/未建档/无主）、归属顾问已停用、
   * 分配单已指向归属顾问（粘性短路）、归属顾问在冷却窗内被换人/改派下台。
   */
  private async alignContactOwner(
    subject: AdvisorSubject,
    source: AdvisorPublicSource,
    host?: string,
  ): Promise<AdvisorResolveResult | null> {
    const ownerEmployeeId = await this.resolveContactOwner(subject.id);
    if (!ownerEmployeeId) return null;
    if (!(await this.isEmployeeAvailable(ownerEmployeeId))) return null;

    const existing = await this.findActiveAssignment(subject);
    if (existing?.employeeId === ownerEmployeeId) return null; // 已固定，走粘性短路

    // 冷却窗尊重：窗口内被客户换走（REPLACED）或 admin 收回/改派（REVOKED）的归属顾问不拉回
    //（admin 改派语义 = 小程序分配单改人；若要连企微归属一起改，应在客户列表「调整归属」改 ownerEmployeeId）
    const windowStart = new Date(Date.now() - this.rotateWindowDays * 24 * 60 * 60 * 1000);
    const recentlyEnded = await this.prisma.advisorAssignment.findMany({
      where: {
        subjectType: subject.type,
        subjectId: subject.id,
        status: { in: ['REPLACED', 'REVOKED'] },
        endedAt: { gte: windowStart },
      },
      select: { employeeId: true },
    });
    if (recentlyEnded.some((r) => r.employeeId === ownerEmployeeId)) return null;

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (existing) {
          await tx.advisorAssignment.update({
            where: { id: existing.id },
            data: { status: 'REPLACED', endedAt: new Date(), endedReason: 'OWNER_ALIGN' },
          });
        }
        return tx.advisorAssignment.create({
          data: {
            subjectType: subject.type,
            subjectId: subject.id,
            employeeId: ownerEmployeeId,
            status: 'ACTIVE',
            source,
            reason: 'OWNER',
            scoreSnapshot: { ownerAlign: true },
          },
        });
      });

      void this.eventService.emit({
        type: 'lifecycle.advisor_assigned',
        userId: subject.id,
        payload: {
          employeeId: ownerEmployeeId,
          source,
          subjectType: subject.type,
          reason: 'OWNER',
          replacedAssignmentId: existing?.id ?? null,
        },
      });
      this.logger.log(
        `OWNER 固定: subject=${subject.type}:${subject.id} → employee=${ownerEmployeeId}${existing ? `（替换 ${existing.id}）` : ''}`,
      );
      return this.buildView(created, subject, 'OWNER', host);
    } catch (err: any) {
      // P2002 = partial unique 冲突：并发下另一请求已分配 → 重查粘性收敛
      if (err?.code === 'P2002') {
        const raced = await this.findActiveAssignment(subject);
        if (raced) return this.buildView(raced, subject, 'STICKY', host);
      }
      throw err;
    }
  }

  /**
   * OneID 桥接解析企微归属顾问：Contact.userId 直接外键优先，unionid 字符串匹配兜底
   * （覆盖「unionId 已写、userId 反写未跑」的中间态）。同主体多条 Contact（归并收敛前）
   * 取最近更新的一条有归属记录。查不到/无归属返回 null。
   */
  private async resolveContactOwner(userId: string): Promise<string | null> {
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { unionid: true } })
      .catch(() => null);
    const contact = await this.prisma.contact
      .findFirst({
        where: {
          OR: [{ userId }, ...(user?.unionid ? [{ unionId: user.unionid }] : [])],
          ownerEmployeeId: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: { ownerEmployeeId: true },
      })
      .catch(() => null);
    return contact?.ownerEmployeeId ?? null;
  }

  /** 落库分配（partial unique 冲突 → 重查收敛，不用 Redis 锁） */
  private async assign(
    subject: AdvisorSubject,
    source: AdvisorPublicSource,
    reason: 'LEAST_LOAD' | 'REASSIGN' | 'OVERFLOW',
    host?: string,
  ): Promise<AdvisorResolveResult> {
    const candidate = await this.pickCandidate(null);
    if (!candidate) {
      // 池耗尽且策略 BLOCK —— 前端降级公域客服入口
      return { view: emptyView(), assignmentId: null };
    }

    try {
      const created = await this.prisma.advisorAssignment.create({
        data: {
          subjectType: subject.type,
          subjectId: subject.id,
          employeeId: candidate.employeeId,
          status: 'ACTIVE',
          source,
          reason,
          scoreSnapshot: this.snapshot(candidate, 0),
        },
      });

      void this.eventService.emit({
        type: 'lifecycle.advisor_assigned',
        ...(subject.type === 'USER' ? { userId: subject.id } : {}),
        payload: {
          employeeId: candidate.employeeId,
          source,
          subjectType: subject.type,
          reason,
          activeAssignments: candidate.activeAssignments,
          newFriends30d: candidate.newFriends30d,
        },
      });

      return this.buildView(created, subject, reason, host);
    } catch (err: any) {
      // P2002 = partial unique 冲突：并发下另一请求已分配 → 重查返回既有记录
      if (err?.code === 'P2002') {
        const raced = await this.findActiveAssignment(subject);
        if (raced) return this.buildView(raced, subject, 'STICKY', host);
      }
      throw err;
    }
  }

  /**
   * 候选池 + 打分（§2.2 负载最少优先）
   * 池 = isActive AND acceptingNew AND wecomUserid != '' AND (pluginConfigId or qrUrl)
   *     AND activeAssignments < maxActiveCustomers（若有上限）
   * score = W1 * activeAssignments + W2 * newFriends30d；同分 → sort asc → createdAt asc
   * 池空（全部达上限）→ 按 ADVISOR_OVERFLOW_POLICY：ALLOW 仍取 score 最小者 / BLOCK 返回 null
   */
  private async pickCandidate(excluded: Set<string> | null): Promise<CandidateScore | null> {
    const employees = await this.prisma.employee.findMany({
      where: {
        isActive: true,
        acceptingNew: true,
        wecomUserid: { not: '' },
        OR: [{ pluginConfigId: { not: null } }, { qrUrl: { not: null } }],
        ...(excluded && excluded.size > 0 ? { id: { notIn: [...excluded] } } : {}),
      },
      select: {
        id: true,
        name: true,
        sort: true,
        createdAt: true,
        pluginConfigId: true,
        qrUrl: true,
        maxActiveCustomers: true,
      },
    });
    if (employees.length === 0) return null;

    const ids = employees.map((e) => e.id);
    const stats = await this.getEmployeeStats(ids);
    const w1 = this.loadW1;
    const w2 = this.loadW2;
    const overflowPolicy = (this.settings.get('ADVISOR_OVERFLOW_POLICY') ?? 'ALLOW').toUpperCase();

    const scored: CandidateScore[] = employees.map((e) => {
      const s = stats.get(e.id) ?? { activeAssignments: 0, newFriends30d: 0 };
      return {
        employeeId: e.id,
        name: e.name,
        activeAssignments: s.activeAssignments,
        newFriends30d: s.newFriends30d,
        score: w1 * s.activeAssignments + w2 * s.newFriends30d,
        sort: e.sort,
        createdAt: e.createdAt,
        pluginConfigId: e.pluginConfigId,
        qrUrl: e.qrUrl,
      };
    });

    // 承接上限过滤（只影响新分配，已分配客户不动）
    const within = scored.filter((c) => {
      const emp = employees.find((e) => e.id === c.employeeId);
      const max = emp?.maxActiveCustomers ?? null;
      return max === null || c.activeAssignments < max;
    });

    const pool = within.length > 0 ? within : overflowPolicy === 'BLOCK' ? [] : scored;
    if (pool.length === 0) return null;

    pool.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.sort !== b.sort) return a.sort - b.sort;
      if (a.createdAt.getTime() !== b.createdAt.getTime()) {
        return a.createdAt.getTime() - b.createdAt.getTime();
      }
      return a.employeeId.localeCompare(b.employeeId); // 确定性末位 tie-break（防同分抖动）
    });
    return pool[0];
  }

  private snapshot(candidate: CandidateScore, excludedCount: number) {
    return {
      score: Number(candidate.score.toFixed(4)),
      activeAssignments: candidate.activeAssignments,
      newFriends30d: candidate.newFriends30d,
      excluded: excludedCount,
    };
  }

  // ─── 投递能力（PLUGIN / QR 双模） ───────────────────────────────────

  /** QR 兜底投递形态（无二维码时也返回，前端渲染按钮但不展示图） */
  private static qrDelivery(qrUrl: string | null): AdvisorDelivery {
    return qrUrl
      ? { mode: 'QR', qrUrl, buttonText: '长按识别添加顾问' }
      : { mode: 'QR', buttonText: '添加专属顾问' };
  }

  /** 对外暴露单员工投递能力解析（PLUGIN/QR 双模，供美容师加企微引导复用，避免重复实现） */
  ensureDeliveryForEmployee(employeeId: string, host?: string): Promise<AdvisorDelivery | null> {
    return this.ensureDelivery(employeeId, host);
  }

  /**
   * 确保顾问的可投递能力并决定投递形态。
   * PLUGIN 条件：ADVISOR_PLUGIN_ENABLED=true 且宿主=mp-weixin 且 scene=1 config_id 就绪。
   * 其余（H5 / 企微宿主 / 插件调用失败 / 门控关）→ QR 兜底。
   */
  private async ensureDelivery(employeeId: string, host?: string): Promise<AdvisorDelivery | null> {
    const pending = this.deliveryPending.get(employeeId);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const employee = await this.prisma.employee.findUnique({
          where: { id: employeeId },
          select: { id: true, wecomUserid: true, pluginConfigId: true, qrUrl: true },
        });
        if (!employee?.wecomUserid) return null;

        const pluginEnabled = (this.settings.get('ADVISOR_PLUGIN_ENABLED') ?? '') === 'true';
        // 插件仅支持微信小程序环境（企微宿主 / H5 文档明确不支持）
        const pluginAllowed = pluginEnabled && host === 'mp-weixin';

        // 1. QR 通道（兜底，任何模式下都先确保可用）
        let qrUrl = employee.qrUrl;
        if (!qrUrl) {
          qrUrl = await this.ensureQr(employeeId, employee.wecomUserid);
        }

        // 2. PLUGIN 通道（门控关时完全不碰企微 scene=1 API，避免留下无用 config_id）
        if (!pluginAllowed) {
          return AdvisorAssignService.qrDelivery(qrUrl);
        }

        let configId = employee.pluginConfigId;
        if (!configId) {
          configId = await this.ensurePluginConfig(employeeId, employee.wecomUserid);
        }
        if (!configId) {
          // scene=1 生成失败 → 降级 QR（插件是增强不是唯一入口）
          return AdvisorAssignService.qrDelivery(qrUrl);
        }

        return {
          mode: 'PLUGIN',
          configId,
          ...(qrUrl ? { qrUrl } : {}),
          buttonText: '添加专属顾问',
        } satisfies AdvisorDelivery;
      } catch (err: any) {
        this.logger.warn(`顾问投递能力解析失败 employee=${employeeId}: ${err.message}`);
        return null;
      } finally {
        this.deliveryPending.delete(employeeId);
      }
    })();
    this.deliveryPending.set(employeeId, promise);
    return promise;
  }

  /** scene=2 二维码（兜底通道） */
  private async ensureQr(employeeId: string, wecomUserid: string): Promise<string | null> {
    try {
      const { qrUrl } = await this.contactWayService.resolveForMember(wecomUserid, {
        statePrefix: 'emp_',
        remark: '小程序顾问页二维码（自动创建）',
        scene: 2,
      });
      if (!qrUrl) return null;
      await this.prisma.employee.update({ where: { id: employeeId }, data: { qrUrl } });
      return qrUrl;
    } catch (err: any) {
      this.logger.warn(`顾问二维码生成失败 employee=${employeeId}: ${err.message}`);
      return null;
    }
  }

  /** scene=1 插件 config_id（无二维码，qrUrl 落 null 属正常路径，不得按失败回删） */
  private async ensurePluginConfig(
    employeeId: string,
    wecomUserid: string,
  ): Promise<string | null> {
    try {
      const { configId } = await this.contactWayService.resolveForMember(wecomUserid, {
        statePrefix: 'ap_',
        remark: '小程序「联系我」插件（自动创建）',
        scene: 1,
      });
      await this.prisma.employee.update({
        where: { id: employeeId },
        data: { pluginConfigId: configId },
      });
      return configId;
    } catch (err: any) {
      this.logger.warn(`顾问插件 config_id 生成失败 employee=${employeeId}: ${err.message}`);
      return null;
    }
  }

  // ─── 查询与转换 ────────────────────────────────────────────────────

  private findActiveAssignment(subject: AdvisorSubject) {
    return this.prisma.advisorAssignment.findFirst({
      where: { subjectType: subject.type, subjectId: subject.id, status: 'ACTIVE' },
      orderBy: { assignedAt: 'desc' },
    });
  }

  /**
   * 匿名记录升级为登录用户（显式 anon-id → userId）。
   * 若该 userId 已有 ACTIVE 分配 → anon 记录置 REVOKED（不改 USER 的归属）。
   */
  async upgradeAnon(anonId: string, userId: string): Promise<void> {
    const anonRecord = await this.findActiveAssignment({ type: 'ANON', id: anonId });
    if (!anonRecord) return;

    const userRecord = await this.findActiveAssignment({ type: 'USER', id: userId });
    if (userRecord) {
      // 已有 USER 分配 → 收回 anon 记录（partial unique 按主体分键，两条 ACTIVE 可并存）
      await this.prisma.advisorAssignment.update({
        where: { id: anonRecord.id },
        data: { status: 'REVOKED', endedAt: new Date(), endedReason: 'ANON_MERGED' },
      });
      return;
    }

    // 原地升级（保留 assignedAt 与 id，粘性不丢）
    try {
      await this.prisma.advisorAssignment.update({
        where: { id: anonRecord.id },
        data: { subjectType: 'USER', subjectId: userId },
      });
    } catch (err: any) {
      // 并发下另一请求已升级 → P2002/P2025 均视为成功收敛
      if (err?.code === 'P2002' || err?.code === 'P2025') return;
      throw err;
    }
  }

  private async isEmployeeAvailable(employeeId: string): Promise<boolean> {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { isActive: true, wecomUserid: true },
    });
    // acceptingNew=false 只拦新分配，不影响已分配客户（§2.3）
    return Boolean(emp?.isActive && emp.wecomUserid);
  }

  private async revoke(assignmentId: string, reason: string): Promise<void> {
    await this.prisma.advisorAssignment.update({
      where: { id: assignmentId },
      data: { status: 'REVOKED', endedAt: new Date(), endedReason: reason },
    });
  }

  private async loadAdvisorProfile(employeeId: string) {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, name: true, title: true, bio: true, avatar: true },
    });
    if (!emp) return null;
    return {
      id: emp.id,
      name: emp.name,
      ...(emp.title ? { title: emp.title } : {}),
      ...(emp.bio ? { bio: emp.bio } : {}),
      ...(emp.avatar ? { avatar: emp.avatar } : {}),
    };
  }

  private async buildView(
    assignment: { id: string; employeeId: string; assignedAt: Date; source: string },
    subject: AdvisorSubject,
    reason: string,
    host?: string,
  ): Promise<AdvisorResolveResult> {
    const [advisor, delivery, rotateRemaining] = await Promise.all([
      this.loadAdvisorProfile(assignment.employeeId),
      this.ensureDelivery(assignment.employeeId, host),
      this.getRotateRemaining(subject),
    ]);

    return {
      view: {
        advisor,
        assignment: {
          id: assignment.id,
          assignedAt: assignment.assignedAt.toISOString(),
          source: assignment.source as AdvisorSource,
          reason,
          sticky: reason === 'STICKY',
          canRotate: rotateRemaining > 0 && Boolean(advisor),
          rotateRemaining,
        },
        delivery,
      },
      assignmentId: assignment.id,
    };
  }

  private async getRotateRemaining(subject: AdvisorSubject): Promise<number> {
    const limit = this.rotateLimit;
    if (limit <= 0) return 0;
    const windowStart = new Date(Date.now() - this.rotateWindowDays * 24 * 60 * 60 * 1000);
    const used = await this.prisma.advisorAssignment.count({
      where: {
        subjectType: subject.type,
        subjectId: subject.id,
        status: 'REPLACED',
        endedAt: { gte: windowStart },
      },
    });
    return Math.max(0, limit - used);
  }

  // ─── 配置读取（settings 每项即时读，支持热改） ───────────────────────

  /** 读取数值配置：未配置/空串/非法值 → 回退默认（注意 Number('') === 0，不能直接转） */
  private readNumber(key: string, fallback: number, min: number): number {
    const raw = (this.settings.get(key) ?? '').trim();
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
  }

  private get rotateLimit(): number {
    return this.readNumber('ADVISOR_ROTATE_LIMIT', DEFAULT_ROTATE_LIMIT, 0);
  }

  private get rotateWindowDays(): number {
    return this.readNumber('ADVISOR_ROTATE_WINDOW_DAYS', DEFAULT_ROTATE_WINDOW_DAYS, 1);
  }

  private get loadW1(): number {
    return this.readNumber('ADVISOR_LOAD_W1', DEFAULT_LOAD_W1, 0);
  }

  private get loadW2(): number {
    return this.readNumber('ADVISOR_LOAD_W2', DEFAULT_LOAD_W2, 0);
  }
}

function emptyView(): AdvisorView {
  return { advisor: null, assignment: null, delivery: null };
}
