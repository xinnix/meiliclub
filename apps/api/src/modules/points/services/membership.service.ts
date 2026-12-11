import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { RedisService } from '../../../shared/services/redis.service';

export interface MembershipLevelView {
  id: string;
  name: string;
  icon: string | null;
  benefits: string[];
  minGrowthValue: number;
}

export interface NextLevelView {
  name: string;
  minGrowthValue: number;
}

/** 平台参数 key：1 元实付 = N 成长值（业务参数，调整仅对新订单生效） */
export const GROWTH_RATE_KEY = 'GROWTH_VALUE_PER_YUAN';
export const GROWTH_RATE_DEFAULT = 1;

/**
 * 注册日起滚动 12 个月为个人周期（闰日锚点 2/29 → 次年 2/28，UTC 分量判断）。
 * 等级判定值 = 本期成长值（User.cycleGrowthValue，与 GrowthValueLedger 同事务冗余）；
 * 年内实时升级只升不降（退款不实时降级），周期到期结算时按本期值重匹配（唯一降级途径）。
 */
export function addOneYear(from: Date): Date {
  const d = new Date(from.getTime());
  const isFeb29 = d.getUTCMonth() === 1 && d.getUTCDate() === 29;
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  if (isFeb29 && d.getUTCMonth() === 2 && d.getUTCDate() === 1) {
    d.setUTCMonth(1, 28); // JS 进位到 3/1 → 归到 2/28
  }
  return d;
}

type Tx = Prisma.TransactionClient;

/**
 * 会员等级与成长值：按成长值门槛匹配（isActive 降序取第一个达标）。
 * 成长值真理源是 GrowthValueLedger（幂等键 source+sourceId），User 上三个冗余字段
 * （本期值/终身值/等级快照）同事务维护，查询免聚合。
 * 等级数量级 <10，实时查表即可。
 */
@Injectable()
export class MembershipService {
  private readonly logger = new Logger(MembershipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  /** 换算比例：非法/留空按 1（1 元 = 1 成长值） */
  getGrowthRate(): number {
    const raw = this.settings.get(GROWTH_RATE_KEY);
    if (!raw) return GROWTH_RATE_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : GROWTH_RATE_DEFAULT;
  }

  private toView(l: {
    id: string;
    name: string;
    icon: string | null;
    benefits: unknown;
    minGrowthValue: number;
  }): MembershipLevelView {
    return {
      id: l.id,
      name: l.name,
      icon: l.icon,
      benefits: Array.isArray(l.benefits) ? (l.benefits as string[]) : [],
      minGrowthValue: l.minGrowthValue,
    };
  }

  /** 按本期成长值匹配等级 + 下一等级（门槛最低的未达标者） */
  async resolveByGrowth(growth: number): Promise<{
    level: MembershipLevelView | null;
    nextLevel: NextLevelView | null;
  }> {
    const levels = await this.prisma.membershipLevel.findMany({
      where: { isActive: true },
      orderBy: { minGrowthValue: 'desc' },
    });
    const level = levels.find((l) => l.minGrowthValue <= growth);
    const higher = levels.filter((l) => l.minGrowthValue > growth);
    const next = higher.length ? higher[higher.length - 1] : null;
    return {
      level: level ? this.toView(level) : null,
      nextLevel: next ? { name: next.name, minGrowthValue: next.minGrowthValue } : null,
    };
  }

  /**
   * 成长值入账（调用方须在订单状态变更的同一事务内调用）。
   * - ORDER_PAID：delta = round(实付元 × 当前比例)，幂等键 ORDER_PAID:{orderId}
   * - ORDER_REFUND：按原支付流水 delta 按比例回扣（比例调整后退款仍对称），
   *   原流水缺失时回退按当前比例折算，幂等键 ORDER_REFUND:{orderId}
   * - 幂等冲突（P2002）静默返回——支付/退款回调重入安全
   * - delta > 0 时实时升级（只升不降）；退款不实时降级，周期结算时统一体现
   */
  async applyGrowth(
    tx: Tx,
    params: {
      userId: string;
      source: 'ORDER_PAID' | 'ORDER_REFUND' | 'MIGRATION';
      sourceId: string;
      /** ORDER_PAID = 实付金额（分）；ORDER_REFUND = 本次退款金额（分） */
      fen?: number;
      /** ORDER_REFUND 必传：原订单实付总额（分），用于按比例回扣 */
      originTotalFen?: number;
    },
  ): Promise<void> {
    const rate = this.getGrowthRate();
    let delta = 0;

    if (params.source === 'ORDER_REFUND') {
      const paid = await tx.growthValueLedger.findUnique({
        where: { source_sourceId: { source: 'ORDER_PAID', sourceId: params.sourceId } },
      });
      if (paid && params.originTotalFen && params.originTotalFen > 0 && params.fen) {
        delta = -Math.round(paid.delta * (params.fen / params.originTotalFen));
      } else {
        delta = -Math.max(0, Math.round(((params.fen ?? 0) / 100) * rate));
      }
      if (delta === 0) return;
    } else {
      delta = Math.max(0, Math.round(((params.fen ?? 0) / 100) * rate));
      if (delta === 0) return;
    }

    try {
      await tx.growthValueLedger.create({
        data: {
          userId: params.userId,
          delta,
          rate,
          source: params.source,
          sourceId: params.sourceId,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // 已记账
      throw e;
    }

    const user = await tx.user.update({
      where: { id: params.userId },
      data: {
        cycleGrowthValue: { increment: delta },
        lifetimeGrowthValue: { increment: delta },
      },
      select: {
        cycleGrowthValue: true,
        levelId: true,
        level: { select: { minGrowthValue: true } },
      },
    });

    // 实时升级（只升不降）
    if (delta > 0) {
      const { level } = await this.resolveByGrowth(user.cycleGrowthValue);
      const currentMin = user.level?.minGrowthValue ?? -1;
      if (level && level.minGrowthValue > currentMin) {
        await tx.user.update({
          where: { id: params.userId },
          data: { levelId: level.id },
        });
      }
    }
  }

  /**
   * 用户成长值摘要（小程序积分摘要 / 侧边栏共用口径）。
   * 存储等级（user.levelId）为空时，按本期成长值读时兜底匹配入门级——
   * 静默注册未支付用户 levelId 恒 NULL，只影响展示口径，不回写库
   * （等级写入仍只发生在 applyGrowth 实时升级与 settleUser 周期结算）。
   */
  async getMembershipForUser(userId: string): Promise<{
    level: MembershipLevelView | null;
    nextLevel: NextLevelView | null;
    cycleGrowthValue: number;
    lifetimeGrowthValue: number;
    cycleEndAt: Date;
    nextGapGrowth: number | null;
  } | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        cycleGrowthValue: true,
        lifetimeGrowthValue: true,
        currentCycleEndAt: true,
        level: {
          select: { id: true, name: true, icon: true, benefits: true, minGrowthValue: true },
        },
      },
    });
    if (!user) return null;

    const { level: resolvedLevel, nextLevel } = await this.resolveByGrowth(user.cycleGrowthValue);
    const level = user.level
      ? {
          id: user.level.id,
          name: user.level.name,
          icon: user.level.icon,
          benefits: Array.isArray(user.level.benefits) ? (user.level.benefits as string[]) : [],
          minGrowthValue: user.level.minGrowthValue,
        }
      : resolvedLevel; // 读时兜底：无存储等级按成长值匹配，仅展示口径

    return {
      level,
      nextLevel,
      cycleGrowthValue: user.cycleGrowthValue,
      lifetimeGrowthValue: user.lifetimeGrowthValue,
      cycleEndAt: user.currentCycleEndAt,
      nextGapGrowth: nextLevel ? nextLevel.minGrowthValue - user.cycleGrowthValue : null,
    };
  }

  // ─── 周期结算（每日 cron + admin 手动触发；条件扫描天然幂等，漏跑自动追平）───

  /**
   * 单用户周期结算（调用方须在事务内调用）。
   * 保级判定 = 按刚结束周期的成长值重匹配等级（唯一降级途径，保级线 = 门槛本身）；
   * 新周期初值 = 落后期间（>= 旧周期终点）已入账流水之和（宕机补跑时不丢新周期的成长值）。
   * 一次只推进一期——长期落后的用户由每日任务连续几天自然追平。
   */
  async settleUser(tx: Tx, userId: string): Promise<void> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { cycleGrowthValue: true, currentCycleEndAt: true },
    });
    if (!user) return;

    const { level } = await this.resolveByGrowth(user.cycleGrowthValue);
    const carry = await tx.growthValueLedger.aggregate({
      where: { userId, createdAt: { gte: user.currentCycleEndAt } },
      _sum: { delta: true },
    });

    await tx.user.update({
      where: { id: userId },
      data: {
        levelId: level?.id ?? null,
        cycleGrowthValue: carry._sum.delta ?? 0,
        currentCycleEndAt: addOneYear(user.currentCycleEndAt),
      },
    });
  }

  /**
   * 结算所有周期已到期用户。Redis 锁防多实例重复（按日锁键，锁内重复触发直接跳过）；
   * 每用户独立事务，单个失败不阻塞批次；条件扫描（currentCycleEndAt <= now）幂等——
   * 结算成功即推进周期终点，不会被重复扫描。返回成功结算数。
   */
  async settleDueUsers(): Promise<{ settled: number; failed: number }> {
    const day = new Date().toISOString().slice(0, 10);
    const lock = await this.redis.acquireLock(`growth-settle:${day}`, 120_000, 1, 0);
    if (!lock) {
      this.logger.log(`成长值周期结算：已有实例在跑（lock:growth-settle:${day}），跳过`);
      return { settled: 0, failed: 0 };
    }
    let settled = 0;
    let failed = 0;
    try {
      // 循环分批：结算推进周期终点后不再命中扫描条件，空批即终止；
      // 整批零成功说明存在持续失败的行（如脏数据），跳出防死循环（手动触发可重试）
      for (;;) {
        const users = await this.prisma.user.findMany({
          where: { currentCycleEndAt: { lte: new Date() } },
          orderBy: { currentCycleEndAt: 'asc' },
          take: 1000,
          select: { id: true },
        });
        if (!users.length) break;
        let progressed = 0;
        for (const { id } of users) {
          try {
            await this.prisma.$transaction((tx) => this.settleUser(tx, id));
            settled++;
            progressed++;
          } catch (e) {
            failed++;
            this.logger.error(`成长值周期结算失败 user=${id}`, (e as Error)?.stack);
          }
        }
        if (progressed === 0) break;
      }
    } finally {
      await this.redis.releaseLock(`growth-settle:${day}`, lock);
    }
    if (settled > 0 || failed > 0) {
      this.logger.log(`成长值周期结算完成：成功 ${settled}，失败 ${failed}`);
    }
    return { settled, failed };
  }

  /** 每日 00:10（东八区）结算到期周期；服务在 PointsModule 单次声明，不会多实例重复触发 */
  @Cron('0 10 0 * * *', { timeZone: 'Asia/Shanghai' })
  async settleDueCron(): Promise<void> {
    await this.settleDueUsers();
  }
}
