import { Injectable, Logger } from '@nestjs/common';
import type { CampaignPrecheckReport } from '@meiliclub/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SegmentQueryService } from '../../customer/services/segment-query.service';
import { CampaignDispatchService } from './campaign-dispatch.service';

/**
 * 计划群发业务服务（PRD F11）：预检 / 排期 / 取消 / 立即下发。
 * CRUD 走 router 直调 prisma（segment.router 同款）；本服务只收状态机动作。
 */
@Injectable()
export class CampaignService {
  private readonly logger = new Logger(CampaignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatch: CampaignDispatchService,
    private readonly segmentQuery: SegmentQueryService,
  ) {}

  private async loadCampaign(id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, deletedAt: null },
      include: { segment: true },
    });
    if (!campaign)
      throw new BusinessException({
        message: `群发任务不存在: ${id}`,
        errorCode: 'CAMPAIGN_NOT_FOUND',
      });
    return campaign;
  }

  /**
   * 预检（不落库）：人数/可达/归属分布/频控跳过估算/预计送入人数。
   * 频控跳过为**估算值**（官方终端频控对调用方不可见，事后回执才能实证）——UI 如实标注。
   */
  async precheck(id: string): Promise<{ report: CampaignPrecheckReport; warnings: string[] }> {
    const campaign = await this.loadCampaign(id);
    if (campaign.segment.deletedAt) {
      throw new BusinessException({
        message: '关联分群已删除，无法预检',
        errorCode: 'CAMPAIGN_SEGMENT_DELETED',
      });
    }
    const spec = this.segmentQuery.parseSpec(campaign.segment.filterSpec);
    const { enabled, gateOn, freqDays, maxRecipients } = this.dispatch.gateConfig();

    const warnings: string[] = [];
    const totalCount = await this.segmentQuery.countMembers(spec);
    const { reachableCount, byOwner } = await this.segmentQuery.countByOwner(spec);

    // 单次物化（cap=官方 1 万上限），频控跳过 = 物化名单 ∩ 近 N 天已触达名单（内存交集，免二次查询）
    const gate = gateOn && enabled;
    const excludeList = gate ? await this.dispatch.freqExcludedExternalUserids(freqDays) : [];
    const excludeSet = new Set(excludeList);
    const fullIds = await this.segmentQuery.materializeExternalUserIds(spec, { cap: 10_000 });
    const freqSkipEstimate = gate ? fullIds.filter((eid) => excludeSet.has(eid)).length : 0;
    const afterFreq = fullIds.length - freqSkipEstimate;
    const estimatedSend = Math.min(afterFreq, maxRecipients);

    if (!enabled) warnings.push('群发总开关（CAMPAIGN_ENABLED）未开启，排期到点不会派发');
    if (reachableCount === 0)
      warnings.push('分群内无群发可达客户（需有企微 external_userid 且有归属销售）');
    if (totalCount > reachableCount) {
      warnings.push(
        `${totalCount - reachableCount} 名客户不可达（无企微关系或无归属销售），将不会进入群发任务`,
      );
    }
    if (gate && freqSkipEstimate > 0) {
      warnings.push(
        `平台频控：约 ${freqSkipEstimate} 名客户近 ${freqDays} 天已被群发过，派发时将跳过（估算值，以企微回执为准）`,
      );
    }
    if (afterFreq > maxRecipients) {
      warnings.push(
        `超出单次上限（${maxRecipients}，官方上限 1 万），派发时将按最近活跃截断为 ${maxRecipients} 人`,
      );
    }
    if (byOwner.length > 0) {
      warnings.push(
        '企微群发任务按「客户最后互动成员」路由，任务可能出现在非归属销售的企微客户端（官方机制）',
      );
    }

    const report: CampaignPrecheckReport = {
      totalCount,
      reachableCount,
      byOwner,
      freqSkipEstimate,
      estimatedSend,
    };
    return { report, warnings };
  }

  /** 排期：DRAFT/FAILED/CANCELLED → SCHEDULED（到点 cron 自动创建企微群发任务，成员仍需企微确认） */
  async schedule(id: string, scheduledAt: Date): Promise<void> {
    const campaign = await this.loadCampaign(id);
    const from: string[] = ['DRAFT', 'FAILED', 'CANCELLED'];
    if (!from.includes(campaign.status)) {
      throw new BusinessException({
        message: `当前状态 ${campaign.status} 不可排期（仅草稿/失败/已取消可排期）`,
        errorCode: 'CAMPAIGN_INVALID_TRANSITION',
      });
    }
    await this.prisma.campaign.update({
      where: { id },
      data: { status: 'SCHEDULED', scheduledAt },
    });
    this.logger.log(`campaign ${id} 已排期: ${scheduledAt.toISOString()}`);
  }

  /** 取消：仅 SCHEDULED 可取消（DISPATCHING 起任务已创建不可撤回） */
  async cancel(id: string): Promise<void> {
    const campaign = await this.loadCampaign(id);
    if (campaign.status !== 'SCHEDULED') {
      throw new BusinessException({
        message: `当前状态 ${campaign.status} 不可取消（仅已排期可取消）`,
        errorCode: 'CAMPAIGN_INVALID_TRANSITION',
      });
    }
    await this.prisma.campaign.update({ where: { id }, data: { status: 'CANCELLED' } });
    this.logger.log(`campaign ${id} 已取消排期`);
  }

  /** 立即下发（同步执行）：CAS 占位在 dispatchCampaign 内；总开关关闭时拒绝人工触发 */
  async dispatchNow(id: string): Promise<void> {
    const { enabled } = this.dispatch.gateConfig();
    if (!enabled) {
      throw new BusinessException({
        message: '群发总开关（CAMPAIGN_ENABLED）未开启',
        errorCode: 'CAMPAIGN_DISABLED',
      });
    }
    await this.loadCampaign(id);
    await this.dispatch.dispatchCampaign(id);
  }

  /** 手动触发回执同步（列表页「刷新状态」；cron 之外的低频补偿入口） */
  async syncStatus(id: string): Promise<void> {
    await this.loadCampaign(id);
    await this.dispatch.syncCampaignReceipt(id);
  }
}
