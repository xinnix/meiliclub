import { Module } from '@nestjs/common';
import { HomeController } from './home.controller';
import { HomeTipsService } from './home-tips.service';

/**
 * 小程序首页域（2026-12-10）：今日一句护肤 tips 兜底位。
 * Prisma 全局（PrismaModule global）；JwtAuthGuard/Throttle 来自全局管道。
 */
@Module({
  controllers: [HomeController],
  providers: [HomeTipsService],
})
export class HomeModule {}
