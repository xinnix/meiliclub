import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { CopilotLlmService } from './copilot-llm.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { COPILOT_TASK_TYPE_META } from '@wesale/shared';

interface MemberCtx {
  userId: string;
  corpId: string;
}

/**
 * 侧边栏「待跟进」任务面（销售任务引擎）
 * 任务数据归 CopilotTaskService（领域层），这里负责 Member 数据面的
 * 客户匹配（服务端反查防越权）、派单可见性、跟进话术生成与完成/忽略编排。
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

  /** 待跟进列表（到期 PENDING 任务，附已缓存话术；派单任务仅归属销售可见） */
  async listTasks(externalUserId: string, member: MemberCtx) {
    const contactId = await this.resolveContactId(externalUserId);
    const employeeId = await this.resolveMemberEmployeeId(member);
    const tasks = await this.taskService.listDueForContact(contactId, { assigneeId: employeeId });
    return tasks.map((t) => {
      const payload = (t.payload ?? {}) as Record<string, any>;
      return {
        id: t.id,
        taskType: t.taskType,
        taskLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
        title: t.title,
        triggerAt: t.triggerAt,
        orderNo: payload.orderNo,
        productName: payload.productName,
        totalAmountFen: payload.totalAmountFen,
        fulfilledAt: payload.fulfilledAt,
        note: payload.note ?? null,
        suggestText: payload.suggestText,
        // ESCALATION（AI 转人工交接）专有：交接摘要 + 路由原因，前端交接卡渲染
        escalationReason: payload.escalationReason ?? null,
        targetReason: payload.targetReason ?? null,
        summary: payload.summary ?? null,
      };
    });
  }

  /**
   * AI 生成跟进话术（结果缓存到 payload.suggestText，二次打开免重生成）
   * force=true 时无视缓存重新生成（销售对首条不满意时换一条）
   */
  async generateFollowup(taskId: string, externalUserId: string, member: MemberCtx, force = false) {
    const task = await this.resolveOwnedTask(taskId, externalUserId, member);
    if (task.status !== 'PENDING') throw new BadRequestException('任务已处理');
    if (!this.llm.isConfigured()) throw new Error('LLM 未配置，无法生成跟进话术');

    const payload = (task.payload ?? {}) as Record<string, any>;
    if (payload.suggestText && !force) return { suggestText: payload.suggestText };

    // 画像 + 知识库并行（对齐 Copilot 生成链路的数据面）
    const [profile, knowledgeHits] = await Promise.all([
      this.profileService.getProfile(externalUserId, member),
      this.knowledge.retrieve(this.buildRetrievalQuery(task.taskType, payload)).catch(() => []),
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
        profileSummary: (profile.contact as any).profileSummary ?? undefined,
      },
      {
        taskType: task.taskType,
        productName: payload.productName,
        daysSinceFulfilled,
        title: task.title,
        note: payload.note ?? null,
        contactId: task.contactId,
      },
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
    await this.resolveOwnedTask(taskId, externalUserId, member);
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

  /** 企微成员 → Employee（派单可见性比对依据）；不在 Employee 表（非顾问白名单）返回 null */
  private async resolveMemberEmployeeId(member: MemberCtx): Promise<string | null> {
    const employee = await this.prisma.employee.findUnique({
      where: { wecomUserid: member.userId },
      select: { id: true },
    });
    return employee?.id ?? null;
  }

  /**
   * 任务归属校验：任务必须属于当前客户（防跨客户越权操作），
   * 且当前销售可见（派单任务仅归属销售，无主任务全员）——防同客户跨销售代操作。
   */
  private async resolveOwnedTask(taskId: string, externalUserId: string, member: MemberCtx) {
    const contactId = await this.resolveContactId(externalUserId);
    const task = await this.prisma.copilotTask.findUnique({ where: { id: taskId } });
    if (!task || task.contactId !== contactId) throw new NotFoundException('任务不存在');
    const employeeId = await this.resolveMemberEmployeeId(member);
    if (task.assigneeId && task.assigneeId !== employeeId) {
      throw new NotFoundException('任务不存在');
    }
    return task;
  }

  /** 知识检索词：复购任务查使用感受，通用任务围绕标题/备注 */
  private buildRetrievalQuery(taskType: string, payload: Record<string, any>): string {
    if (taskType === 'FOLLOW_UP') {
      return [payload.note, '跟进'].filter(Boolean).join(' ').slice(0, 200);
    }
    const parts = [payload.productName, '复购 回购 使用感受'].filter(Boolean);
    return parts.join(' ').slice(0, 200);
  }
}
