import { Global, Module } from '@nestjs/common';
import { EventService } from './services/event.service';
import { EventReplayService } from './services/event-replay.service';
import { RedisService } from '../../shared/services/redis.service';

/**
 * 统一事件流模块（vision §4.3）。@Global：业务模块打点注入零 import 成本（PrismaModule 先例）。
 * 本模块不 import 任何业务模块，单向被依赖，无循环依赖风险。
 * EventReplayService = 预留的「表 + 游标补扫」：重放 events 表兜底进程内广播的部署丢失。
 */
@Global()
@Module({
  providers: [EventService, RedisService, EventReplayService],
  exports: [EventService],
})
export class EventModule {}
