import { Injectable } from '@nestjs/common';
import { UserServicePreferencesSchema, type HomeTipsResponse } from '@meiliclub/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { scoreTips, seasonOf } from './tips-scoring';

/**
 * 今日一句护肤 tips 下发（GET /home/tips，2026-12-10）。
 * 仅登录态（user JWT）调用；信号全部现成：最新测肤报告肤质 + 当前季节 +
 * 服务档案自声明偏好（favorites/taboo）。仅 ACTIVE 入池，出参仅 {id, content}。
 */
@Injectable()
export class HomeTipsService {
  constructor(private readonly prisma: PrismaService) {}

  async getTipsForUser(userId: string): Promise<HomeTipsResponse> {
    const [latestReport, profile, tips] = await Promise.all([
      this.prisma.skinReport.findFirst({
        where: { userId },
        orderBy: { reportedAt: 'desc' },
        select: { skinType: true },
      }),
      this.prisma.userServiceProfile.findUnique({
        where: { userId },
        select: { preferences: true },
      }),
      // 状态过滤在 SQL 侧完成（DRAFT/ARCHIVED 不出池）
      this.prisma.skinTip.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, content: true, skinTypes: true, seasons: true, tags: true, sort: true },
      }),
    ]);

    const prefs = profile?.preferences
      ? UserServicePreferencesSchema.safeParse(profile.preferences)
      : null;

    const items = scoreTips(tips, {
      skinType: latestReport?.skinType ?? null,
      season: seasonOf(new Date()),
      favorites: prefs?.data?.favorites ?? [],
      taboo: prefs?.data?.taboo ?? [],
    });
    return { items };
  }
}
