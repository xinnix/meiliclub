import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AibotDailyReportService } from './aibot-daily-report.service';
import type { AgentRunSucceededPayload } from '../../agent-trigger/services/agent-run-events';
import { AibotReportListener } from './aibot-report.listener';
import { computeOverview } from '../../agent-runtime/services/overview-agg';

// computeOverview 的打桩放模块层：它是纯函数式聚合，内部查库细节与本次断言无关
vi.mock('../../agent-runtime/services/overview-agg', () => ({
  computeOverview: vi.fn(),
  startOfToday: (now: Date) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  },
}));

/** computeOverview 的返回形状（取渲染用到的字段） */
const METRICS = {
  funnel: { newSessions: 3, newFriends: 2, paidOrders: 4, revenueFen: 218400 },
  totals: {
    contacts: 10,
    convertedContacts: 4,
    friendsTotal: 8,
    totalOrders: 20,
    totalRevenueFen: 999900,
    repurchaseDone: 1,
    repurchaseTotal: 4,
  },
  todos: { toShip: 2, pendingPayment: 0, escalatedRecent: 1, tasksDueToday: 0, tasksExpired: 0 },
  copilot: {
    sent30d: 0,
    adopted30d: 0,
    totalSent: 0,
    strategyA: 0,
    strategyB: 0,
    strategyC: 0,
  },
} as any;

describe('AibotDailyReportService.render', () => {
  const svc = new AibotDailyReportService({} as any, {} as any, {} as any, {} as any);

  it('渲染表格：金额按元展示，含订单与营收', () => {
    const md = svc.render(METRICS);
    expect(md).toContain('昨日经营日报');
    expect(md).toContain('| 成交订单 | 4 单 |');
    expect(md).toContain('¥2184.00');
  });

  it('有待办时汇总「需要处理」', () => {
    const md = svc.render(METRICS);
    expect(md).toContain('需要处理');
    expect(md).toContain('待发货 2');
    expect(md).toContain('近期转人工 1');
    // 0 值不出现
    expect(md).not.toContain('待付款 0');
  });

  it('无待办时不输出「需要处理」段', () => {
    const md = svc.render({
      ...METRICS,
      todos: {
        toShip: 0,
        pendingPayment: 0,
        escalatedRecent: 0,
        tasksDueToday: 0,
        tasksExpired: 0,
      },
    });
    expect(md).not.toContain('需要处理');
  });

  it('有 LLM 叙事时作为引用块附上', () => {
    const md = svc.render(METRICS, '昨日成交平稳，复购客户贡献主要营收。');
    expect(md).toContain('> 昨日成交平稳');
  });

  it('narrative 为 null 时不出现空引用', () => {
    const md = svc.render(METRICS, null);
    expect(md).not.toContain('> null');
  });

  it('零成交零加粉时给出行动提示', () => {
    const md = svc.render({
      ...METRICS,
      funnel: { newSessions: 0, newFriends: 0, paidOrders: 0, revenueFen: 0 },
    });
    expect(md).toContain('建议看看引流和话术');
  });

  it('累计行用引用块（不用 <font>，智能机器人通道不支持三色字体）', () => {
    const md = svc.render(METRICS);
    expect(md).toContain('> 累计：20 单 / ¥9999.00');
  });

  /**
   * 通道语法护栏：智能机器人的 markdown 只支持「常见 markdown」，
   * `<font color=...>` 是自建应用消息/群机器人 webhook 专有扩展。
   * 一旦混入会被原样当纯文本显示（2026-10-26 日报事故形态）。
   */
  it('渲染结果不含任何 HTML 标签（含 <font color> 三色语法）', () => {
    const samples = [
      svc.render(METRICS),
      svc.render(METRICS, '昨日成交平稳。'),
      svc.render({
        ...METRICS,
        funnel: { newSessions: 0, newFriends: 0, paidOrders: 0, revenueFen: 0 },
        todos: {
          toShip: 0,
          pendingPayment: 0,
          escalatedRecent: 0,
          tasksDueToday: 0,
          tasksExpired: 0,
        },
      }),
    ];
    for (const md of samples) {
      expect(md).not.toMatch(/<\/?[a-zA-Z][^>]*>/);
    }
  });
});

describe('AibotDailyReportService.pushDailyReport', () => {
  beforeEach(() => {
    (computeOverview as any).mockResolvedValue(METRICS);
  });

  const mk = (opts: {
    chatId?: string;
    online?: boolean;
    identityOk?: boolean;
    pushOk?: boolean;
  }) => {
    const settings: any = {
      get: vi.fn((k: string) =>
        k === 'AIBOT_DAILY_REPORT_CHATID' ? (opts.chatId ?? '') : undefined,
      ),
    };
    const gateway: any = {
      isOnline: vi.fn(() => opts.online ?? true),
      pushMarkdown: vi.fn().mockResolvedValue(opts.pushOk ?? true),
    };
    const identity: any = {
      resolve: vi
        .fn()
        .mockResolvedValue(
          opts.identityOk === false ? { ok: false, message: '未绑定' } : { ok: true },
        ),
    };
    const prisma: any = {};
    const svc = new AibotDailyReportService(prisma, settings, gateway, identity);
    // 测试里把「等连接就绪」的超时压到最小，避免真等 90s
    (svc as any).waitOnlineTimeoutMs = 0;
    (svc as any).waitOnlinePollMs = 1;
    (svc as any).retryDelayMs = 1;
    (svc as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    return { svc, settings, gateway, identity };
  };

  it('未配置推送目标 → 跳过', async () => {
    const { svc, gateway } = mk({ chatId: '' });
    expect(await svc.pushDailyReport()).toBe(false);
    expect(gateway.pushMarkdown).not.toHaveBeenCalled();
  });

  it('长连接等待超时仍不在线 → 放弃（不尝试推送）', async () => {
    const { svc, gateway } = mk({ chatId: 'xinnix', online: false });
    expect(await svc.pushDailyReport()).toBe(false);
    expect(gateway.pushMarkdown).not.toHaveBeenCalled();
  });

  it('长连接上线后可推送（等待逻辑不误伤在线场景）', async () => {
    const { svc, gateway } = mk({ chatId: 'xinnix', online: true });
    expect(await svc.pushDailyReport()).toBe(true);
    expect(gateway.pushMarkdown).toHaveBeenCalled();
  });

  it('单聊目标未绑定后台账号 → 拒绝推送（防数据外发）', async () => {
    const { svc, gateway } = mk({ chatId: 'stranger', identityOk: false });
    expect(await svc.pushDailyReport()).toBe(false);
    expect(gateway.pushMarkdown).not.toHaveBeenCalled();
  });

  it('群 chatid（wr 前缀）免身份校验，直接推', async () => {
    const { svc, gateway, identity } = mk({ chatId: 'wrABC123' });
    const ok = await svc.pushDailyReport();
    expect(ok).toBe(true);
    expect(identity.resolve).not.toHaveBeenCalled();
    expect(gateway.pushMarkdown).toHaveBeenCalled();
  });

  it('推送失败 → 重试一次；两次都败才返回 false', async () => {
    const { svc, gateway } = mk({ chatId: 'wrABC123', pushOk: false });
    expect(await svc.pushDailyReport()).toBe(false);
    // 首推 + 重试 = 2 次
    expect(gateway.pushMarkdown).toHaveBeenCalledTimes(2);
  });

  it('首推失败但重试成功 → 返回 true（连接抖动可自愈）', async () => {
    const settings: any = {
      get: vi.fn((k: string) => (k === 'AIBOT_DAILY_REPORT_CHATID' ? 'wrABC123' : undefined)),
    };
    const gateway: any = {
      isOnline: vi.fn(() => true),
      pushMarkdown: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    };
    const svc = new AibotDailyReportService({} as any, settings, gateway, {
      resolve: vi.fn(),
    } as any);
    (svc as any).waitOnlineTimeoutMs = 0;
    (svc as any).waitOnlinePollMs = 1;
    (svc as any).retryDelayMs = 1;
    (svc as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

    expect(await svc.pushDailyReport()).toBe(true);
    expect(gateway.pushMarkdown).toHaveBeenCalledTimes(2);
  });
});

describe('AibotReportListener', () => {
  const mkListener = () => {
    const dailyReport: any = { pushDailyReport: vi.fn().mockResolvedValue(true) };
    const listener = new AibotReportListener(dailyReport);
    (listener as any).logger = { warn: vi.fn() };
    return { listener, dailyReport };
  };

  const payload = (action: string, output: unknown): AgentRunSucceededPayload => ({
    runId: 'run_1',
    triggerId: 't1',
    triggerName: '经营日报',
    action,
    output,
  });

  it('只处理 SUMMARY_REPORT（其他动作忽略）', async () => {
    const { listener, dailyReport } = mkListener();
    await listener.handle(payload('GENERATE_TASK', {}));
    expect(dailyReport.pushDailyReport).not.toHaveBeenCalled();
  });

  it('SUMMARY_REPORT：透传 narrative 触发推送', async () => {
    const { listener, dailyReport } = mkListener();
    await listener.handle(payload('SUMMARY_REPORT', { narrative: '昨日平稳' }));
    expect(dailyReport.pushDailyReport).toHaveBeenCalledWith('昨日平稳');
  });

  it('narrative 缺失时传 null（不崩）', async () => {
    const { listener, dailyReport } = mkListener();
    await listener.handle(payload('SUMMARY_REPORT', { metrics: {} }));
    expect(dailyReport.pushDailyReport).toHaveBeenCalledWith(null);
  });

  it('推送抛异常被吞（不影响 AgentRun 审计结论）', async () => {
    const { listener, dailyReport } = mkListener();
    dailyReport.pushDailyReport.mockRejectedValue(new Error('boom'));
    await expect(
      listener.handle(payload('SUMMARY_REPORT', { narrative: 'x' })),
    ).resolves.toBeUndefined();
  });
});

/**
 * 回归防护：主动推送的 chat_type 必须显式传。
 * 官方契约：不传 chat_type 时服务端「优先按群聊解析」，单聊 userid 会被误判而失败。
 * SDK 的 sendMessage 不代填该字段，必须由调用方带。
 */
describe('pushDailyReport → chat_type 透传', () => {
  beforeEach(() => {
    (computeOverview as any).mockResolvedValue(METRICS);
  });

  const mkSvc = (chatId: string) => {
    const settings: any = {
      get: vi.fn((k: string) => (k === 'AIBOT_DAILY_REPORT_CHATID' ? chatId : undefined)),
    };
    const gateway: any = {
      isOnline: vi.fn(() => true),
      pushMarkdown: vi.fn().mockResolvedValue(true),
    };
    const identity: any = { resolve: vi.fn().mockResolvedValue({ ok: true }) };
    const svc = new AibotDailyReportService({} as any, settings, gateway, identity);
    (svc as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    return { svc, gateway };
  };

  it('单聊目标（userid）→ chatType=1', async () => {
    const { svc, gateway } = mkSvc('xinnix');
    await svc.pushDailyReport();
    expect(gateway.pushMarkdown).toHaveBeenCalledWith('xinnix', expect.any(String), 1);
  });

  it('群聊目标（chatid）→ chatType=2', async () => {
    const { svc, gateway } = mkSvc('wrABC123');
    await svc.pushDailyReport();
    expect(gateway.pushMarkdown).toHaveBeenCalledWith('wrABC123', expect.any(String), 2);
  });
});
