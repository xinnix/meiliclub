import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { EVENT_RECEIVED } from './event.service';

/** 单轮补扫上限（积压时按周期分批消化，不做无界查询） */
const SWEEP_BATCH = 500;
/** 游标回看窗：覆盖同一时间戳的边界截断，重放由消费侧 (triggerId,eventId) 唯一索引兜底 */
const CURSOR_OVERLAP_MS = 2_000;
/** 冷启动（Redis 无游标，如重置/首次上线）回看窗 */
const COLD_START_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const CURSOR_KEY = 'event:replay:cursor';
const SWEEP_LOCK_KEY = 'event:replay:sweep';

/**
 * 事件补扫（event.service.ts 头注释预留的「表 + 游标补扫」）：
 * EventEmitter2 是进程内通知层，部署/重启窗口内落库的事件不会到达任何 @OnEvent
 * 消费者（AgentTrigger 的 ON_EVENT 触发由此静默丢失，events 表有行但无 run 记录）。
 * 本服务按 occurredAt 游标周期性回放 events 表并重新广播 EVENT_RECEIVED。
 *
 * 幂等：消费侧天然防重——dispatcher 的 (triggerId,eventId) 唯一索引对已跑过的事件
 * P2002 静默跳过（含本服务与进程内广播的双投递）；故补扫重放无副作用。
 * 门控：补扫自身不加开关（广播零副作用），消费方自带 AGENT_TRIGGER_ENABLED 门控；
 * 游标持续推进保证门控重开后不会积压回放风暴。
 * 已知边界：occurredAt 早于「游标-回看窗」才落库的迟到事件不补扫（如 KF 消息长延迟
 * 同步恰逢宕机窗口）——与补扫引入前行为一致，不劣化。
 */
@Injectable()
export class EventReplayService {
  private readonly logger = new Logger(EventReplayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly redis: RedisService,
  ) {}

  @Cron('*/2 * * * *')
  async sweep(): Promise<void> {
    if (!this.redis.isAvailable()) return;
    const lock = await this.redis.acquireLock(SWEEP_LOCK_KEY, 65_000, 1);
    if (!lock) return; // 其他实例正在补扫
    try {
      const cursor = await this.readCursor();
      const sweepFrom = cursor
        ? new Date(cursor.getTime() - CURSOR_OVERLAP_MS)
        : new Date(Date.now() - COLD_START_LOOKBACK_MS);
      const rows = await this.prisma.event.findMany({
        where: { occurredAt: { gte: sweepFrom } },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: SWEEP_BATCH,
      });
      for (const row of rows) {
        this.eventEmitter.emit(EVENT_RECEIVED, row);
      }
      if (rows.length > 0) {
        await this.writeCursor(rows[rows.length - 1].occurredAt);
        this.logger.log(
          `事件补扫: 回放 ${rows.length} 条（游标推进至 ${rows[rows.length - 1].occurredAt.toISOString()}）`,
        );
      }
    } catch (err) {
      this.logger.warn(`事件补扫失败（下一周期重试）: ${(err as Error).message}`);
    } finally {
      await this.redis.releaseLock(SWEEP_LOCK_KEY, lock);
    }
  }

  private async readCursor(): Promise<Date | null> {
    const raw = await this.redis.get<{ cursor: string }>(CURSOR_KEY);
    if (!raw?.cursor) return null;
    const parsed = new Date(raw.cursor);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private async writeCursor(at: Date): Promise<void> {
    await this.redis.set(CURSOR_KEY, { cursor: at.toISOString() });
  }
}
