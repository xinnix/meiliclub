import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { CopilotLlmService } from './copilot-llm.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';

interface MemberCtx {
  userId: string;
  corpId: string;
}

/**
 * 侧边栏「待跟进」任务面（F7 / mvp.md 步骤 5）
 * 任务数据归 CopilotTaskService（领域层），这里负责 Member 数据面的
 * 客户匹配（服务端反查防越权）、跟进话术生成与完成/忽略编排。
 */
@Injectable()
export class SidebarTaskService {
  private readonly logger = new Logger(SidebarTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly taskService: CopilotTaskService,
    private readonly profileService: SidebarProfileService,
    private readonly llm: CopilotLlmService,
    private readonly knowledge: KnowledgeService,
  ) {}

  /** 待跟进列表（到期 PENDING 任务，附已缓存的话术） */
  async listTasks(externalUserId: string) {
    const contactId = await this.resolveContactId(externalUserId);
    const tasks = await this.taskService.listDueForContact(contactId);
    return tasks.map((t) => {
      const payload = (t.payload ?? {}) as Record<string, any>;
      return {
        id: t.id,
        taskType: t.taskType,
        triggerAt: t.triggerAt,
        orderNo: payload.orderNo,
        productName: payload.productName,
        totalAmountFen: payload.totalAmountFen,
        fulfilledAt: payload.fulfilledAt,
        suggestText: payload.suggestText,
      };
    });
  }

  /**
   * AI 生成复购跟进话术（结果缓存到 payload.suggestText，二次打开免重生成）
   * force=true 时无视缓存重新生成（销售对首条不满意时换一条）
   */
  async generateFollowup(taskId: string, externalUserId: string, member: MemberCtx, force = false) {
    const task = await this.resolveOwnedTask(taskId, externalUserId);
    if (task.status !== 'PENDING') throw new BadRequestException('任务已处理');
    if (!this.llm.isConfigured()) throw new Error('LLM 未配置，无法生成跟进话术');

    const payload = (task.payload ?? {}) as Record<string, any>;
    if (payload.suggestText && !force) return { suggestText: payload.suggestText };

    // 画像 + 知识库并行（对齐 Copilot 生成链路的数据面）
    const [profile, knowledgeHits] = await Promise.all([
      this.profileService.getProfile(externalUserId, member),
      this.knowledge.retrieve(this.buildRetrievalQuery(payload)).catch(() => []),
    ]);
    const knowledgeText = this.knowledge.formatForPrompt(knowledgeHits) || undefined;

    const daysSinceFulfilled = payload.fulfilledAt
      ? Math.max(0, Math.floor((Date.now() - new Date(payload.fulfilledAt).getTime()) / 86_400_000))
      : undefined;
    const text = await this.llm.generateFollowupText(
      {
        contactNickname: profile.contact.nickname,
        intentLevel: profile.contact.intentLevel,
        tags: (profile.tags ?? []).map((t: any) => t.name),
        ordersSummary:
          profile.stats?.paidOrders > 0
            ? `已支付 ${profile.stats.paidOrders} 单，累计约 ¥${(profile.stats.totalPaidAmountFen / 100).toFixed(0)}`
            : undefined,
        recentMessages: (profile.recentMessages ?? []).map((m: any) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        })),
      },
      { productName: payload.productName, daysSinceFulfilled },
      knowledgeText,
    );

    await this.prisma.copilotTask.update({
      where: { id: taskId },
      data: { payload: { ...payload, suggestText: text } },
    });
    this.logger.log(`跟进话术已生成: task=${taskId} member=${member.userId}`);
    return { suggestText: text };
  }

  /** 完成/忽略（action=sent 视为跟进成功，回流采纳率口径由前端 reportSend 负责） */
  async complete(
    taskId: string,
    externalUserId: string,
    action: 'sent' | 'dismissed',
    member: MemberCtx,
  ) {
    await this.resolveOwnedTask(taskId, externalUserId);
    return this.taskService.complete(taskId, action, member.userId);
  }

  /** 客户匹配（externalUserId 优先，兼容 KF openId，对齐 SendEventService 口径） */
  private async resolveContactId(externalUserId: string): Promise<string> {
    const contact =
      (await this.prisma.contact.findUnique({ where: { externalUserId } })) ??
      (await this.prisma.contact.findFirst({ where: { openId: externalUserId } }));
    if (!contact) throw new NotFoundException('客户档案不存在');
    return contact.id;
  }

  /** 任务归属校验：任务必须属于当前客户（防跨客户越权操作） */
  private async resolveOwnedTask(taskId: string, externalUserId: string) {
    const contactId = await this.resolveContactId(externalUserId);
    const task = await this.prisma.copilotTask.findUnique({ where: { id: taskId } });
    if (!task || task.contactId !== contactId) throw new NotFoundException('任务不存在');
    return task;
  }

  private buildRetrievalQuery(payload: Record<string, any>): string {
    const parts = [payload.productName, '复购 回购 使用感受'].filter(Boolean);
    return parts.join(' ').slice(0, 200);
  }
}
