import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeOverview, startOfToday } from '../../agent-runtime/services/overview-agg';
import { AIBOT_SETTING_KEYS } from '../aibot.constants';
import { AibotGatewayService } from './aibot-gateway.service';
import { AibotIdentityService } from './aibot-identity.service';

/**
 * 经营日报主动推送（企微智能机器人 aibot_send_msg）。
 *
 * 为什么单独成服务、挂 @OnEvent 而非塞进 AgentTriggerRunner：
 * AgentTriggerModule 有一条硬性依赖图红线 —— **禁止 import 任何消息发送通道**
 * （见 module.ts 注释与 PRD P1：动作白名单必须结构上无法表达自动发送）。
 * 因此日报的「算指标」留在 runner，「发出去」放在本模块，
 * 二者用进程内事件总线（EVENT_RECEIVED 同款 EventEmitter2 范式）解耦，
 * 红线不被破坏，且推送失败不影响 AgentRun 判定。
 *
 * 内容口径：computeOverview 与后台看板/agent 工具单源，不含 LLM 叙事（叙事在
 * runner 里算一次并落 AgentRun.output；推送只发确定性数字 + 可选叙事）。
 */
@Injectable()
export class AibotDailyReportService {
  private readonly logger = new Logger(AibotDailyReportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly gateway: AibotGatewayService,
    private readonly identity: AibotIdentityService,
  ) {}

  /** 连接就绪等待参数（实例字段便于测试覆写） */
  waitOnlineTimeoutMs = 90_000;
  waitOnlinePollMs = 3_000;
  /** 推送失败重试前的等待（ms） */
  retryDelayMs = 5_000;

  /**
   * 生成并推送昨日经营日报。
   * @param narrative 可选 LLM 叙事（由调用方传入，避免本服务重复调模型）
   * @returns 是否推送成功
   */
  async pushDailyReport(narrative?: string | null): Promise<boolean> {
    const chatId = this.settings.get(AIBOT_SETTING_KEYS.dailyReportChatId)?.trim();
    if (!chatId) {
      this.logger.log('未配置 AIBOT_DAILY_REPORT_CHATID，跳过日报推送');
      return false;
    }

    // 连接未就绪不直接放弃：API 刚重启时 WS 还在握手/认证，等最多 90s。
    // 今日实测：重启到 authenticated 约 2s，但冷启动含依赖初始化可达数十秒。
    if (!(await this.waitUntilOnline())) {
      this.logger.warn(
        `机器人长连接等待 ${Math.round(this.waitOnlineTimeoutMs / 1000)}s 仍未就绪，跳过日报推送`,
      );
      return false;
    }

    // 单聊目标需校验身份（群 chatid 不校验：群本身就是受控范围）
    const isGroupChat = chatId.startsWith('wr') || chatId.includes(':');
    if (!isGroupChat) {
      const identity = await this.identity.resolve(chatId);
      if (!identity.ok) {
        // 注意：identity.message 是面向聊天用户的文案，不能直接当运维日志用
        this.logger.warn(
          `日报推送已阻断：目标企微成员 "${chatId}" 不可用（${identity.reason}）。` +
            `请到「管理员」页把该企微 userid 绑定到帐号并授予「经营洞察助手」权限；` +
            `或把 AIBOT_DAILY_REPORT_CHATID 改为群 chatid。`,
        );
        return false;
      }
    }

    try {
      const until = startOfToday(new Date());
      const since = new Date(until.getTime() - 24 * 3600_000);
      const metrics = await computeOverview(this.prisma, since, until);
      const content = this.render(metrics, narrative);
      // chat_type：单聊=1（userid）/ 群聊=2（chatid）；不传会被服务端当群聊解析而失败
      let ok = await this.gateway.pushMarkdown(chatId, content, isGroupChat ? 2 : 1);

      // 推送失败重试：与「连接瞬断/抖动」区分——846607（会话未激活）等硬失败重试无用，
      // 故只对「非业务性失败」重试 1 次，总耗时可控。
      if (!ok) {
        this.logger.warn(
          `日报首次推送失败，${Math.round(this.retryDelayMs / 1000)}s 后重试一次 → ${chatId}`,
        );
        await new Promise((r) => setTimeout(r, this.retryDelayMs));
        ok = await this.gateway.pushMarkdown(chatId, content, isGroupChat ? 2 : 1);
      }

      this.logger.log(
        `日报推送${ok ? '成功' : '失败'} → ${chatId}（${isGroupChat ? '群聊' : '单聊'}）`,
      );
      if (!ok) {
        this.logger.warn(
          '提示：智能机器人的主动推送要求「用户先在会话中给机器人发过消息」；' +
            '若该会话从未与机器人对话，企微会返回 errcode=846607。建议先让老板给机器人发一句话。',
        );
      }
      return ok;
    } catch (err) {
      // 指标聚合失败与推送失败分开记，便于运维定位（两者处置不同）
      this.logger.error(`日报生成/推送异常 chatid=${chatId}: ${(err as Error).message}`);
      return false;
    }
  }

  /** 等长连接就绪（轮询）；已在线则立即返回 true */
  private async waitUntilOnline(): Promise<boolean> {
    if (this.gateway.isOnline()) return true;
    const deadline = Date.now() + this.waitOnlineTimeoutMs;
    this.logger.log('长连接尚未就绪，开始轮询等待…');
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, this.waitOnlinePollMs));
      if (this.gateway.isOnline()) {
        this.logger.log('长连接已就绪，继续推送');
        return true;
      }
    }
    return false;
  }

  /**
   * 渲染 markdown。
   *
   * ⚠️ 语法边界（官方文档实抓，勿凭印象加 HTML）：
   * 智能机器人（主动回复/主动推送/长连接）的 markdown 只支持「常见 markdown」——
   * 标题/斜体/加粗/有序无序列表/引用/链接/图片/分割线/行内代码/代码块/表格。
   * `<font color="info|comment|warning">` 三色字体是**自建应用消息**（path 90236）与
   * **群机器人 webhook**（path 91770）的专有扩展，智能机器人通道不支持，写进去会被
   * 原样当纯文本显示（日报曾因此把 `<font color="comment">` 整串发到企微）。
   * 弱化脚注请用「分割线 + 引用块」表达。
   */
  render(metrics: Awaited<ReturnType<typeof computeOverview>>, narrative?: string | null): string {
    const yuan = (fen: number) => (fen / 100).toFixed(2);
    const { funnel, totals, todos } = metrics;

    const lines: string[] = [];
    lines.push(`# 昨日经营日报`);
    lines.push('');
    lines.push(`| 指标 | 数值 |`);
    lines.push(`| --- | --- |`);
    lines.push(`| 成交订单 | ${funnel.paidOrders} 单 |`);
    lines.push(`| 成交金额 | ¥${yuan(funnel.revenueFen)} |`);
    lines.push(`| 新增好友 | ${funnel.newFriends} 人 |`);
    lines.push(`| 新增会话 | ${funnel.newSessions} 个 |`);

    const pending: string[] = [];
    if (todos.toShip > 0) pending.push(`待发货 ${todos.toShip}`);
    if (todos.pendingPayment > 0) pending.push(`待付款 ${todos.pendingPayment}`);
    if (todos.tasksDueToday > 0) pending.push(`今日到期任务 ${todos.tasksDueToday}`);
    if (todos.escalatedRecent > 0) pending.push(`近期转人工 ${todos.escalatedRecent}`);

    if (pending.length) {
      lines.push('');
      lines.push(`**需要处理**：${pending.join(' · ')}`);
    }

    if (narrative?.trim()) {
      lines.push('');
      lines.push(`> ${narrative.trim()}`);
    }

    if (funnel.paidOrders === 0 && funnel.newFriends === 0) {
      lines.push('');
      lines.push('昨日无成交也无新增好友，建议看看引流和话术。');
    }

    // 脚注：分割线 + 引用块（智能机器人无字体颜色语法，引用块是官方支持的弱化层）
    lines.push('');
    lines.push('---');
    lines.push(`> 累计：${totals.totalOrders} 单 / ¥${yuan(totals.totalRevenueFen)}`);

    return lines.join('\n');
  }
}
