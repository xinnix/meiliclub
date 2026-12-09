import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  STAFF_DAILY_REPORT_READY,
  type StaffDailyReportReadyPayload,
} from '../../agent-trigger/services/agent-run-events';
import { SettingsService } from '../../settings/settings.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WecomApiService } from './wecom-api.service';

/** 逐人推送结果（回写子 AgentRun output.push；契约 shared StaffDailyReportPushResultSchema） */
interface PushResult {
  status: 'SENT' | 'SKIPPED_WECOM_NOT_CONFIGURED' | 'SKIPPED_NO_WECOM_MAPPING' | 'FAILED';
  detail?: string;
}

/**
 * 员工日报企微推送 listener（M4-B 拍板②：企微触达全放 meiliclub 直发应用消息）：
 * 订阅 STAFF_DAILY_REPORT_READY（agent-trigger 逐人发出）→
 * 手机号映射（staff_accounts.phone ↔ employees.phone，服务端做、手机号不进事件/审计）→
 * message/send 单聊文本（自建应用通道，无「须先互动」前置；aibot_send_msg 不用于本批）→
 * 结果回写子 AgentRun output.push（SENT / SKIPPED_WECOM_NOT_CONFIGURED / SKIPPED_NO_WECOM_MAPPING / FAILED）。
 *
 * - 配置缺失/映射不到/发送失败一律不 throw：不推送 + 审计记原因，不阻塞生成链路；
 * - 凭据复用平台参数主应用三键（WX_WORK_CORP_ID/SECRET/AGENT_ID，settings-catalog「企业微信（主应用）」），
 *   kf-escalation/content-task 同款先例；未配置=桩态，owner 补凭据后即通；
 * - 幂等：子 run output.push 已存在则跳过（事件重投不重发）；
 * - 位置在 wecom 模块（消息通道侧），依赖方向同 aibot listener 先例：本类 → 事件常量，
 *   agent-trigger 不知道 wecom 存在（依赖图红线）。
 */
@Injectable()
export class WecomStaffReportPushListener {
  private readonly logger = new Logger(WecomStaffReportPushListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  @OnEvent(STAFF_DAILY_REPORT_READY, { async: true })
  async handle(payload: StaffDailyReportReadyPayload): Promise<void> {
    try {
      // 幂等守卫：push 已回写过（事件重投/手动重放）不重发
      const run = await this.prisma.agentRun.findUnique({
        where: { id: payload.runId },
        select: { output: true },
      });
      if (!run) return;
      const output = (run.output ?? {}) as Record<string, unknown>;
      if (output.push) return;

      const push = await this.pushToWecom(payload);
      await this.prisma.agentRun.update({
        where: { id: payload.runId },
        data: { output: { ...output, push } as never },
      });
      if (push.status !== 'SENT') {
        this.logger.warn(
          `员工日报未推送 runId=${payload.runId}: ${push.status}${push.detail ? ` (${push.detail})` : ''}`,
        );
      }
    } catch (err: any) {
      // best-effort：推送/回写失败不影响 AgentRun 审计结论（aibot listener 同款）
      this.logger.warn(`员工日报推送失败 runId=${payload?.runId}: ${err?.message}`);
    }
  }

  /** 映射 + 发送（不 throw，一切失败都收敛为 PushResult 原因码） */
  private async pushToWecom(payload: StaffDailyReportReadyPayload): Promise<PushResult> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    const agentid = Number(this.settings.get('WX_WORK_AGENT_ID') ?? '0');
    if (!corpId || !secret || !agentid) {
      return {
        status: 'SKIPPED_WECOM_NOT_CONFIGURED',
        detail: '平台参数缺 WX_WORK_CORP_ID / WX_WORK_SECRET / WX_WORK_AGENT_ID 任一',
      };
    }

    const account = await this.prisma.staffAccount.findUnique({
      where: { id: payload.staffAccountId },
      select: { phone: true },
    });
    if (!account?.phone) {
      return { status: 'SKIPPED_NO_WECOM_MAPPING', detail: 'staff_accounts 行无手机号' };
    }
    // 映射钥匙：employees.phone（企微通讯录同步写入）↔ staff_accounts.phone（M3-C 配对同款）
    const employee = await this.prisma.employee.findFirst({
      where: { phone: account.phone, isActive: true },
      select: { wecomUserid: true },
    });
    if (!employee?.wecomUserid) {
      return { status: 'SKIPPED_NO_WECOM_MAPPING', detail: 'employees.phone 无配对成员' };
    }

    try {
      await this.wecomApi.sendMessage(await this.wecomApi.getAccessToken(corpId, secret), {
        touser: employee.wecomUserid,
        msgtype: 'text',
        agentid,
        text: { content: payload.narrative },
      });
      return { status: 'SENT' };
    } catch (err: any) {
      return { status: 'FAILED', detail: String(err?.message ?? err).slice(0, 300) };
    }
  }
}
