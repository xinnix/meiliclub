import { describe, expect, it, vi } from 'vitest';
import { CampaignDispatchService } from './campaign-dispatch.service';
import { CampaignService } from './campaign.service';

/**
 * 计划群发（F11）：状态机迁移矩阵 / CAS 防双发 / 频控过滤（估算交集）/
 * 回执聚合与 SendEvent 幂等。mock wecom-api（moment-publish.service.spec 先例）。
 */

function makeDeps(overrides?: {
  gateConfig?: Partial<{
    enabled: boolean;
    gateOn: boolean;
    freqDays: number;
    hoursRaw: string;
    maxRecipients: number;
  }>;
}) {
  const prisma: any = {
    campaign: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sendEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const settings: any = {
    get: vi.fn((key: string) =>
      key === 'WX_WORK_CORP_ID' ? 'corp' : key === 'WX_WORK_SIDEBAR_SECRET' ? 'secret' : undefined,
    ),
  };
  const wecomApi: any = {
    getAccessToken: vi.fn().mockResolvedValue('token'),
    addMsgTemplate: vi.fn().mockResolvedValue({ msgid: 'MSG1', fail_list: [] }),
    getGroupMsgTask: vi.fn(),
    getGroupMsgSendResult: vi.fn(),
    uploadTempAsset: vi.fn().mockResolvedValue({ media_id: 'MEDIA1' }),
  };
  const fileStorage: any = { getSignedUrl: vi.fn() };
  const config: any = { get: vi.fn().mockReturnValue('./uploads') };
  const segmentQuery: any = {
    parseSpec: vi.fn().mockReturnValue({ conditions: [{ type: 'gender', value: 'FEMALE' }] }),
    countMembers: vi.fn().mockResolvedValue(10),
    countByOwner: vi.fn().mockResolvedValue({
      reachableCount: 8,
      byOwner: [{ ownerEmployeeId: 'e1', ownerName: '销售A', count: 8 }],
    }),
    materializeExternalUserIds: vi.fn().mockResolvedValue(['ext1', 'ext2', 'ext3']),
  };
  const dispatch = new CampaignDispatchService(
    prisma,
    settings,
    wecomApi,
    fileStorage,
    config,
    segmentQuery,
  );
  vi.spyOn(dispatch as any, 'gateConfig').mockReturnValue({
    enabled: true,
    gateOn: false,
    freqDays: 7,
    hoursRaw: '09:00-21:00',
    maxRecipients: 2000,
    ...overrides?.gateConfig,
  });
  const service = new CampaignService(prisma, dispatch, segmentQuery);
  return { service, dispatch, prisma, wecomApi, segmentQuery };
}

const CAMPAIGN = {
  id: 'c1',
  name: '回访',
  status: 'DRAFT',
  msgid: null,
  content: { msgType: 'TEXT', text: '您好' },
  dispatchReport: null,
  segment: { filterSpec: { conditions: [{ type: 'gender', value: 'FEMALE' }] }, deletedAt: null },
};

describe('CampaignService 状态机', () => {
  it('schedule：DRAFT → SCHEDULED；SCHEDULED 再排期拒绝（非法迁移）', async () => {
    const { service, prisma } = makeDeps();
    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN });
    await service.schedule('c1', new Date('2026-11-01T10:00:00Z'));
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SCHEDULED' }) }),
    );

    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN, status: 'SCHEDULED' });
    await expect(service.schedule('c1', new Date())).rejects.toMatchObject({
      errorCode: 'CAMPAIGN_INVALID_TRANSITION',
    });
  });

  it('cancel：仅 SCHEDULED 可取消；DISPATCHED 拒绝', async () => {
    const { service, prisma } = makeDeps();
    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN, status: 'SCHEDULED' });
    await service.cancel('c1');
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'CANCELLED' } }),
    );

    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN, status: 'DISPATCHED' });
    await expect(service.cancel('c1')).rejects.toMatchObject({
      errorCode: 'CAMPAIGN_INVALID_TRANSITION',
    });
  });

  it('dispatchNow：总开关关闭拒绝', async () => {
    const { service, dispatch } = makeDeps({ gateConfig: { enabled: false } });
    const spy = vi.spyOn(dispatch, 'dispatchCampaign').mockResolvedValue();
    await expect(service.dispatchNow('c1')).rejects.toMatchObject({
      errorCode: 'CAMPAIGN_DISABLED',
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('CampaignService.precheck', () => {
  it('闸门关：频控估算为 0；数字面板完整', async () => {
    const { service, prisma } = makeDeps({ gateConfig: { gateOn: false } });
    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN });
    const { report, warnings } = await service.precheck('c1');
    expect(report.totalCount).toBe(10);
    expect(report.reachableCount).toBe(8);
    expect(report.freqSkipEstimate).toBe(0);
    expect(report.estimatedSend).toBe(3);
    expect(warnings.some((w) => w.includes('不可达'))).toBe(true);
  });

  it('闸门开：频控跳过 = 物化名单 ∩ 近 N 天已触达（内存交集）；超上限写截断 warning', async () => {
    const { service, prisma, dispatch } = makeDeps({
      gateConfig: { gateOn: true, maxRecipients: 2 },
    });
    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN });
    vi.spyOn(dispatch, 'freqExcludedExternalUserids').mockResolvedValue(['ext2']);
    const { report, warnings } = await service.precheck('c1');
    expect(report.freqSkipEstimate).toBe(1);
    expect(report.estimatedSend).toBe(2); // min(3-1, cap 2)
    expect(warnings.some((w) => w.includes('频控'))).toBe(true);
  });

  it('闸门开：频控过滤后仍超上限 → estimatedSend 截断为上限并写截断 warning', async () => {
    const { service, prisma, dispatch, segmentQuery } = makeDeps({
      gateConfig: { gateOn: true, maxRecipients: 2 },
    });
    prisma.campaign.findFirst.mockResolvedValue({ ...CAMPAIGN });
    segmentQuery.materializeExternalUserIds.mockResolvedValue(['e1', 'e2', 'e3', 'e4']);
    vi.spyOn(dispatch, 'freqExcludedExternalUserids').mockResolvedValue([]);
    const { report, warnings } = await service.precheck('c1');
    expect(report.freqSkipEstimate).toBe(0);
    expect(report.estimatedSend).toBe(2); // min(4, cap 2)
    expect(warnings.some((w) => w.includes('截断'))).toBe(true);
  });
});

describe('CampaignDispatchService.dispatchCampaign', () => {
  it('CAS 占位失败（count=0）直接返回，不调企微 API（防双发）', async () => {
    const { dispatch, prisma, wecomApi } = makeDeps();
    prisma.campaign.updateMany.mockResolvedValue({ count: 0 });
    await dispatch.dispatchCampaign('c1');
    expect(wecomApi.addMsgTemplate).not.toHaveBeenCalled();
  });

  it('成功路径：物化 → addMsgTemplate → DISPATCHED + msgid 回填', async () => {
    const { dispatch, prisma, wecomApi, segmentQuery } = makeDeps();
    prisma.campaign.findUniqueOrThrow.mockResolvedValue({ ...CAMPAIGN });
    await dispatch.dispatchCampaign('c1');
    expect(segmentQuery.materializeExternalUserIds).toHaveBeenCalledWith(expect.anything(), {
      cap: 2000,
      excludeExternalUserids: [], // gateOn=false 不做频控排除
    });
    expect(wecomApi.addMsgTemplate).toHaveBeenCalledWith('token', {
      externalUserids: ['ext1', 'ext2', 'ext3'],
      text: { content: '您好' },
      attachments: undefined,
    });
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DISPATCHED', msgid: 'MSG1' }),
      }),
    );
  });

  it('物化为空 → FAILED + dispatchError；企微调用抛错 → FAILED 且 rethrow', async () => {
    const { dispatch, prisma, segmentQuery } = makeDeps();
    prisma.campaign.findUniqueOrThrow.mockResolvedValue({ ...CAMPAIGN });
    segmentQuery.materializeExternalUserIds.mockResolvedValue([]);
    await expect(dispatch.dispatchCampaign('c1')).rejects.toBeTruthy();
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );

    const { dispatch: d2, prisma: p2, wecomApi } = makeDeps();
    p2.campaign.findUniqueOrThrow.mockResolvedValue({ ...CAMPAIGN });
    (wecomApi.addMsgTemplate as any).mockRejectedValue(new Error('api down'));
    await expect(d2.dispatchCampaign('c1')).rejects.toMatchObject({ message: 'api down' });
    expect(p2.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          dispatchError: expect.stringContaining('api down'),
        }),
      }),
    );
  });
});

describe('CampaignDispatchService.syncCampaignReceipt', () => {
  it('sender 未全终态（status=1 发送中）：只更新 senders 快照，不落 COMPLETED', async () => {
    const { dispatch, prisma, wecomApi } = makeDeps();
    prisma.campaign.findFirst.mockResolvedValue({
      ...CAMPAIGN,
      status: 'DISPATCHED',
      msgid: 'MSG1',
    });
    (wecomApi.getGroupMsgTask as any).mockResolvedValue({
      sender_list: [{ userid: 'u1', status: 1 }],
    });
    await dispatch.syncCampaignReceipt('c1');
    expect(wecomApi.getGroupMsgSendResult).not.toHaveBeenCalled();
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dispatchReport: expect.objectContaining({ senders: [{ userid: 'u1', status: 1 }] }),
        }),
      }),
    );
    expect(prisma.campaign.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('全终态：聚合 sendResult 分类计数 + SendEvent 幂等去重落行 + COMPLETED', async () => {
    const { dispatch, prisma, wecomApi } = makeDeps();
    prisma.campaign.findFirst.mockResolvedValue({
      ...CAMPAIGN,
      status: 'DISPATCHED',
      msgid: 'MSG1',
    });
    (wecomApi.getGroupMsgTask as any).mockResolvedValue({
      sender_list: [{ userid: 'u1', status: 2, send_time: 1730000000 }],
    });
    (wecomApi.getGroupMsgSendResult as any).mockResolvedValue({
      send_list: [
        { external_userid: 'ext1', status: 1, send_time: 1730000100 }, // 已发送（SendEvent 已存在 → 幂等跳过）
        { external_userid: 'ext4', status: 1, send_time: 1730000200 }, // 已发送（新 → 落行）
        { external_userid: 'ext2', status: 2 }, // 客户非好友（不落 SendEvent）
        { external_userid: 'ext3', status: 3 }, // 已收到其他群发（官方频控拒，不落）
      ],
    });
    // SendEvent 已有 ext1（重查不重复落）
    prisma.sendEvent.findMany.mockResolvedValue([{ externalUserId: 'ext1', memberUserId: 'u1' }]);

    await dispatch.syncCampaignReceipt('c1');

    expect(prisma.sendEvent.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.sendEvent.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          externalUserId: 'ext4',
          memberUserId: 'u1',
          msgType: 'campaign',
          generationId: 'c1',
        }),
      ],
    });
    expect(prisma.campaign.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'COMPLETED',
          dispatchReport: expect.objectContaining({
            senders: [{ userid: 'u1', status: 2, sendTime: 1730000000 }],
            sendResult: { sent: 2, failedNotFriend: 1, blockedByOfficialFreq: 1 }, // sent 含已落过 SendEvent 的 ext1
          }),
        }),
      }),
    );
  });
});
