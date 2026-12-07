import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { CopilotLlmService } from './copilot-llm.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { SendEventService } from './send-event.service';
import { COPILOT_TASK_TYPE_META } from '@meiliclub/shared';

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
    private readonly sendEvent: SendEventService,
  ) {}

  /**
   * 待跟进列表（到期 PENDING 任务，附已缓存话术；派单任务仅归属销售可见）。
   * externalUserId 传 = 限定该客户（交接深链页）；不传 = 当前成员跨客户全局待办（侧边栏置顶区）。
   */
  async listTasks(externalUserId: string | undefined, member: MemberCtx) {
    const employeeId = await this.resolveMemberEmployeeId(member);
    const tasks = externalUserId
      ? await this.taskService.listDueForContact(await this.resolveContactId(externalUserId), {
          assigneeId: employeeId,
        })
      : await this.taskService.listDueForAssignee({ assigneeId: employeeId });
    return tasks.map((t) => {
      const payload = (t.payload ?? {}) as Record<string, any>;
      const contact = (
        t as unknown as {
          contact?: {
            nickname: string | null;
            externalUserId: string | null;
            openId: string | null;
          };
        }
      ).contact;
      return {
        id: t.id,
        taskType: t.taskType,
        taskLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
        title: t.title,
        triggerAt: t.triggerAt,
        // 客户身份：跨客户待办显示客户名并支持跳转会话（openEnterpriseChat）
        contactNickname: contact?.nickname ?? null,
        contactExternalUserId: contact?.externalUserId ?? contact?.openId ?? null,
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
   * 生成上下文按任务归属客户解析（跨客户待办：不能拿当前会话客户的画像）。
   */
  async generateFollowup(taskId: string, member: MemberCtx, force = false) {
    const task = await this.resolveVisibleTask(taskId, member);
    if (task.status !== 'PENDING') throw new BadRequestException('任务已处理');
    if (!(await this.llm.isConfigured())) throw new Error('LLM 未配置，无法生成跟进话术');

    const payload = (task.payload ?? {}) as Record<string, any>;
    if (payload.suggestText && !force) return { suggestText: payload.suggestText };

    const taskContact = await this.prisma.contact.findUnique({
      where: { id: task.contactId },
      select: { externalUserId: true, openId: true },
    });
    const taskExternalUserId = taskContact?.externalUserId ?? taskContact?.openId;
    if (!taskExternalUserId) throw new NotFoundException('任务客户档案不存在');

    // 画像 + 知识库并行（对齐 Copilot 生成链路的数据面）
    const [profile, knowledgeHits] = await Promise.all([
      this.profileService.getProfile(taskExternalUserId, member),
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
    // 生成事件落库（北极星精确口径分母，best-effort）：缓存命中路径不算生成
    void this.sendEvent
      .recordGeneration(
        { externalUserId: taskExternalUserId, source: 'TASK', contentSnapshot: text },
        member,
      )
      .catch(() => {});
    return { suggestText: text };
  }

  /** 完成/忽略（action=sent 视为跟进成功，回流采纳率口径由前端 reportSend 负责） */
  async complete(taskId: string, action: 'sent' | 'dismissed', member: MemberCtx) {
    await this.resolveVisibleTask(taskId, member);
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
   * 任务可见性校验：派单任务仅归属销售可操作，无主任务全员可操作。
   * 不再校验任务与当前会话客户绑定——跨客户待办（置顶区跳转后操作）是产品语义。
   */
  private async resolveVisibleTask(taskId: string, member: MemberCtx) {
    const task = await this.prisma.copilotTask.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    // D1：员工端 STAFFAPP 任务不进企微侧栏（陷阱 1 零破坏；按 id 直查也要挡住）
    if (task.surface && task.surface !== 'WECOM_SIDEBAR') {
      throw new NotFoundException('任务不存在');
    }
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
