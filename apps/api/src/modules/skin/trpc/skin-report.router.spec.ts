import { describe, expect, it, vi } from 'vitest';
import { NotFoundBusinessException } from '../../../core/exceptions';
import {
  computeMetricViewsAndScore,
  getSkinReportDetail,
  getSkinReportStats,
  listSkinReports,
} from './skin-report.router';

const SAMPLE_METRICS = {
  hydration: { level: 2, label: '偏低' },
  oil: { level: 3, label: '适中' },
  pore: { level: 4, label: '明显' }, // lower is better -> (6-4)*20 = 40
  texture: { level: 4, label: '较细腻' }, // 80
  tone: { level: 3, label: '一般' }, // 60
  sensitivity: { level: 2, label: '较耐受' }, // lower is better -> (6-2)*20 = 80
};

describe('skin-report.router 只读查询（盲区 1）', () => {
  it('computeMetricViewsAndScore 正确按指标方向计算综合分（排除中性刻度 oil）', () => {
    const { metricViews, overallScore } = computeMetricViewsAndScore(SAMPLE_METRICS);
    expect(metricViews).toHaveLength(6);
    // hydration=40, pore=40, texture=80, tone=60, sensitivity=80 -> avg = 60
    expect(overallScore).toBe(60);
  });

  it('listSkinReports 支持筛选、批量标注测肤后领券/下单、绝不泄露 photoUrl 且返回 customerId', async () => {
    const reportedAt = new Date('2026-12-20T10:00:00.000Z');
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'sr_1',
        userId: 'u_1',
        source: 'SOFT',
        metrics: SAMPLE_METRICS,
        skinType: '干性',
        concerns: ['缺水干燥', '毛孔粗大'],
        summary: '角质层偏干，建议加强补水修护。',
        recommend: {
          items: [
            {
              productId: 'svc_1',
              name: '水光补水护理',
              reason: '补水',
              price: 298,
              kind: 'service',
            },
            { productId: 'prod_1', name: '修护精华液', reason: '锁水', price: 398, kind: 'goods' },
          ],
        },
        photoUrl: 'skin/secret-face.jpg',
        reportedAt,
        createdAt: reportedAt,
        user: {
          id: 'u_1',
          nickname: '林小美',
          avatar: 'https://example.com/a.png',
          phone: '13800138000',
          contacts: [{ id: 'c_1' }],
        },
      },
      {
        id: 'sr_2',
        userId: 'u_2',
        source: 'DEVICE',
        metrics: null,
        skinType: '油性',
        concerns: ['痘痘'],
        summary: 'T区偏油',
        recommend: null,
        photoUrl: null,
        reportedAt,
        createdAt: reportedAt,
        user: {
          id: 'u_2',
          nickname: '王纯小程序',
          avatar: null,
          phone: null,
          contacts: [],
        },
      },
    ]);
    const prisma: any = {
      skinReport: {
        findMany,
        count: vi.fn().mockResolvedValue(2),
      },
      coupon: {
        findMany: vi.fn().mockResolvedValue([
          { userId: 'u_1', claimedUserId: 'u_1', createdAt: new Date('2026-12-20T12:00:00.000Z') },
          { userId: 'u_2', claimedUserId: null, createdAt: new Date('2026-12-19T08:00:00.000Z') },
        ]),
      },
      order: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ userId: 'u_1', createdAt: new Date('2026-12-21T09:00:00.000Z') }]),
      },
    };

    const res = await listSkinReports(prisma, {
      page: 1,
      pageSize: 20,
      skinType: '干性',
      keyword: '林小美',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          skinType: '干性',
          reportedAt: {
            gte: new Date('2026-12-01T00:00:00.000Z'),
            lte: new Date('2026-12-31T23:59:59.999Z'),
          },
        }),
      }),
    );
    expect(res.total).toBe(2);
    expect(res.items[0]).toMatchObject({
      id: 'sr_1',
      contactId: 'c_1',
      customerId: 'c_1',
      overallScore: 60,
      recommendCount: 2,
      recommendServiceCount: 1,
      recommendGoodsCount: 1,
      hasPhoto: true,
      hasClaimedCouponAfter: true,
      hasOrderedAfter: true,
    });
    expect((res.items[0] as Record<string, unknown>).photoUrl).toBeUndefined();

    // 纯小程序用户回退 u_<userId>，且测肤前领的券不算测肤后转化
    expect(res.items[1]).toMatchObject({
      id: 'sr_2',
      contactId: null,
      customerId: 'u_u_2',
      hasPhoto: false,
      hasClaimedCouponAfter: false,
      hasOrderedAfter: false,
    });
  });

  it('getSkinReportStats 聚合总次数、近 7/30 日人数、肤质分布与后续转化率', async () => {
    const prisma: any = {
      skinReport: {
        count: vi.fn().mockResolvedValue(12),
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ userId: 'u_1' }, { userId: 'u_2' }]) // 7d
          .mockResolvedValueOnce([{ userId: 'u_1' }, { userId: 'u_2' }, { userId: 'u_3' }]), // 30d
        groupBy: vi
          .fn()
          .mockResolvedValueOnce([
            { skinType: '混合性', _count: { id: 7 } },
            { skinType: '干性', _count: { id: 5 } },
          ])
          .mockResolvedValueOnce([
            { userId: 'u_1', _min: { reportedAt: new Date('2026-12-10T00:00:00.000Z') } },
            { userId: 'u_2', _min: { reportedAt: new Date('2026-12-15T00:00:00.000Z') } },
            { userId: 'u_3', _min: { reportedAt: new Date('2026-12-18T00:00:00.000Z') } },
            { userId: 'u_4', _min: { reportedAt: new Date('2026-12-20T00:00:00.000Z') } },
          ]),
      },
      coupon: {
        findMany: vi.fn().mockResolvedValue([
          { userId: 'u_1', claimedUserId: 'u_1', createdAt: new Date('2026-12-11T00:00:00.000Z') },
          { userId: 'u_2', claimedUserId: null, createdAt: new Date('2026-12-16T00:00:00.000Z') },
        ]),
      },
      order: {
        findMany: vi.fn().mockResolvedValue([
          { userId: 'u_1', createdAt: new Date('2026-12-12T00:00:00.000Z') },
          { userId: 'u_3', createdAt: new Date('2026-12-17T00:00:00.000Z') }, // 早于首测不算
        ]),
      },
    };

    const stats = await getSkinReportStats(prisma, new Date('2026-12-23T00:00:00.000Z'));
    expect(stats).toEqual({
      totalReports: 12,
      totalTestedUsers: 4,
      recent7DaysUsers: 2,
      recent30DaysUsers: 3,
      skinTypeDistribution: [
        { skinType: '混合性', count: 7 },
        { skinType: '干性', count: 5 },
      ],
      convertedCouponUsers: 2,
      convertedOrderUsers: 1,
      convertedUsers: 2,
      conversionRate: 50,
    });
  });

  it('getSkinReportDetail 找不到报告时抛出 NotFoundBusinessException', async () => {
    const prisma: any = {
      skinReport: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(getSkinReportDetail(prisma, 'missing')).rejects.toThrow(NotFoundBusinessException);
  });

  it('getSkinReportDetail 返回完整指标、建议与冻结推荐快照且剥离 photoUrl', async () => {
    const reportedAt = new Date('2026-12-20T10:00:00.000Z');
    const prisma: any = {
      skinReport: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sr_1',
          userId: 'u_1',
          source: 'SOFT',
          metrics: SAMPLE_METRICS,
          skinType: '干性',
          concerns: ['缺水干燥'],
          summary: '评估总结',
          advice: ['温和洁面', '加强保湿'],
          answers: { selfSkinType: '偏干' },
          photoUrl: 'skin/private.jpg',
          consentAt: reportedAt,
          recommend: {
            items: [
              {
                productId: 'svc_1',
                name: '深层补水',
                reason: '改善干燥',
                price: 199,
                kind: 'service',
              },
            ],
          },
          reportedAt,
          createdAt: reportedAt,
          updatedAt: reportedAt,
          user: {
            id: 'u_1',
            nickname: '林小美',
            avatar: null,
            phone: '13800138000',
            contacts: [{ id: 'c_1' }],
          },
        }),
      },
      coupon: { findMany: vi.fn().mockResolvedValue([]) },
      order: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const detail = await getSkinReportDetail(prisma, 'sr_1');
    expect(detail.overallScore).toBe(60);
    expect(detail.advice).toEqual(['温和洁面', '加强保湿']);
    expect(detail.recommend.items).toHaveLength(1);
    expect(detail.hasPhoto).toBe(true);
    expect((detail as Record<string, unknown>).photoUrl).toBeUndefined();
  });
});
