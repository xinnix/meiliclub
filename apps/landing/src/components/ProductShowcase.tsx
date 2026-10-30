'use client';

import { useState } from 'react';
import CopilotMock from '@/components/CopilotMock';
import {
  Meditation,
  ShieldCheck,
  Receipt,
  Calendar,
  ChatBubble,
  BookOpen,
  HandRaised,
  BadgeCard,
  MenuBook,
  PersonCheck,
} from '@/components/icons';

const KF_STEPS = [
  { no: '01', title: '咨询进线', note: '秒级感知，悉心聆听' },
  { no: '02', title: '意图识别', note: '读懂真实顾虑与心愿' },
  { no: '03', title: '自动建单', note: '匹配最恰当的权益礼遇' },
  { no: '04', title: '发小程序卡', note: '不打扰的高雅卡片界面' },
  { no: '05', title: '轻盈直付', note: '微信支付无缝收银闭环' },
  { no: '06', title: '全链流转', note: '长久档案沉淀与回馈' },
];

const KF_STATS = [
  { value: '秒级', label: '首响，不排队' },
  { value: '7×24', label: '全时在线' },
  { value: '并发', label: '高峰也接得住' },
];

/** 知识库回答拟真：每句回答都可溯源到知识条目 */
const KB_REFS = [
  { label: 'product_kb · 成分禁忌', no: '#A-102' },
  { label: 'objection_rules · 孕期顾虑 SOP', no: '#R-07' },
];

/** 人工介入时机：AI 意图判断为主，轮次阈值兜底（PRD F2 / 红线 9） */
const ESCALATION_RULES = [
  { trigger: '售后情绪、投诉、过敏', action: '人工优先，AI 不接话', icon: Meditation },
  { trigger: 'AI 判断超出能力，或客户主动要求人工', action: '立即转接顾问', icon: ChatBubble },
  { trigger: '单会话轮次超阈值（默认 20 轮）', action: '兜底转接，阈值可调', icon: ShieldCheck },
];

/** 微信客服实景：大规模接待 + 知识库回答 + 人工介入时机 */
function KfPanel() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.05fr]">
      {/* 左：AI 大规模接待 */}
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-3">
          {KF_STATS.map((s) => (
            <div
              key={s.value}
              className="flex flex-col gap-0.5 rounded-xl border border-canvas-border bg-canvas-deep p-4"
            >
              <span className="font-mono text-xl font-semibold text-accent">{s.value}</span>
              <span className="text-xs text-ink-muted">{s.label}</span>
            </div>
          ))}
        </div>

        <div>
          <span className="mb-3 block font-mono text-xs uppercase tracking-wider text-ink-muted">
            从进线到支付，全链路无人值守
          </span>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {KF_STEPS.map((step) => (
              <div
                key={step.no}
                className="flex flex-col gap-1 rounded-xl border border-canvas-border/70 bg-canvas-deep p-3.5"
              >
                <span className="font-mono text-xs font-semibold text-accent">{step.no}</span>
                <span className="text-sm font-medium text-ink">{step.title}</span>
                <span className="text-[11px] text-ink-muted">{step.note}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="mt-auto rounded-xl border border-dashed border-ink/15 bg-canvas p-4 text-xs leading-relaxed text-ink-muted">
          每一条消息全量入库——接待即建档，顾客下次再来时，AI 记得她上次问过什么。
        </p>
      </div>

      {/* 右：知识库回答 + 人工介入时机 */}
      <div className="flex flex-col gap-4">
        {/* 知识库拟真对话 */}
        <div className="rounded-xl border border-canvas-border bg-canvas-card p-5">
          <span className="mb-4 block font-mono text-xs uppercase tracking-wider text-ink-muted">
            回答有据 · 知识库驱动
          </span>

          {/* 访客 */}
          <div className="mb-3 flex justify-start">
            <p className="max-w-[85%] rounded-2xl rounded-bl-md bg-canvas-deep px-4 py-2.5 text-sm text-ink-soft">
              你们这款精华，孕妇能用吗？
            </p>
          </div>
          {/* AI */}
          <div className="mb-3 flex justify-end">
            <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-sm leading-relaxed text-canvas">
              这款含视黄醇，孕期不建议使用。可以选择孕期友好系列——无 A
              醇配方，成分都已备案；产后想换回来，随时告诉我。
            </p>
          </div>
          {/* 引用条目 */}
          <div className="flex flex-wrap gap-2">
            {KB_REFS.map((ref) => (
              <span
                key={ref.no}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent-tint px-2.5 py-1 font-mono text-[11px] text-accent"
              >
                <BookOpen className="h-3 w-3" />
                {ref.label}
                <span className="text-accent/50">{ref.no}</span>
              </span>
            ))}
          </div>
          <p className="mt-3 border-t border-canvas-border pt-3 text-[11px] text-ink-muted">
            向量 + 关键词双轨检索，行业知识、售后 SOP 均可后台配置——每句回答可溯源，不编造。
          </p>
        </div>

        {/* 人工介入时机 */}
        <div className="flex flex-col gap-3 rounded-xl border border-signal/20 bg-signal-soft p-5">
          <span className="text-sm font-medium text-signal">人工介入的时机，AI 自己判断</span>
          <ul className="flex flex-col gap-2.5">
            {ESCALATION_RULES.map(({ icon: Icon, trigger, action }) => (
              <li key={trigger} className="flex items-start gap-2.5 text-xs leading-relaxed">
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal" />
                <span className="text-ink-soft">
                  <strong className="font-medium text-ink">{trigger}</strong>
                  <span className="text-ink-muted"> → {action}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-auto border-t border-signal/15 pt-3 text-[11px] leading-relaxed text-ink-muted">
            转接时携带完整会话记录与客户档案——顾客不用向下一位接待者重复自述。
          </p>
        </div>
      </div>
    </div>
  );
}

/** 小程序实景：全生命周期服务界面 + 状态机时间线 */
const SERVICES = [
  { icon: Receipt, label: '积分商城' },
  { icon: Calendar, label: '补货提醒' },
  { icon: ChatBubble, label: '预约顾问' },
  { icon: BookOpen, label: '新品试用' },
  { icon: HandRaised, label: '售后通道' },
  { icon: BadgeCard, label: '会员权益' },
  { icon: MenuBook, label: '我的档案' },
  { icon: PersonCheck, label: '授权管理' },
];

const LIFECYCLE = [
  { name: '陌生', state: 'past' },
  { name: '已连接', state: 'past', action: '扫码结缘 · 渠道归因' },
  { name: '已授权', state: 'past', action: '欢迎礼遇 · 初始档案建立' },
  { name: '首购', state: 'past', action: '使用指导 · 首单权益' },
  { name: '活跃复购', state: 'now', action: '周期补货提醒 · 换季建议 · 换段关怀' },
  { name: '沉默', state: 'future', action: '低打扰召回' },
  { name: '流失', state: 'future' },
  { name: '推荐者', state: 'future', action: 'KOC 邀约 · 老客推荐' },
];

function MiniappPanel() {
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      {/* 左：小程序界面示意 */}
      <div className="mx-auto w-full max-w-sm overflow-hidden rounded-2xl border border-canvas-border bg-canvas-card shadow-card">
        {/* 身份区 */}
        <div className="bg-accent p-5 text-canvas">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-canvas/15 text-sm">
                林
              </div>
              <div>
                <p className="text-sm font-medium">林女士 · 金卡会员</p>
                <p className="text-[11px] text-canvas/70">已授权 · 记忆档案 12 条 · 渠道 A03</p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-lg font-semibold leading-none">278</p>
              <p className="mt-1 text-[10px] text-canvas/70">暖心积分</p>
            </div>
          </div>
        </div>

        {/* 服务宫格 */}
        <div className="grid grid-cols-4 gap-y-5 p-5">
          {SERVICES.map((s) => (
            <div key={s.label} className="flex flex-col items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-tint text-accent">
                <s.icon className="h-[18px] w-[18px]" />
              </div>
              <span className="text-[11px] text-ink-soft">{s.label}</span>
            </div>
          ))}
        </div>

        <div className="border-t border-canvas-border px-5 py-3 text-center text-[11px] text-ink-muted">
          意图在此发生，服务由 Agent 驱动
        </div>
      </div>

      {/* 右：生命周期状态机 */}
      <div className="rounded-2xl border border-canvas-border bg-canvas-card p-6 shadow-card sm:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink">全生命周期状态机</span>
          <span className="font-mono text-[11px] text-ink-muted">按状态驱动 · 不按时间群发</span>
        </div>

        <ol className="relative flex flex-col gap-0 border-l border-canvas-border pl-5">
          {LIFECYCLE.map((node) => (
            <li key={node.name} className="relative py-2">
              <span
                aria-hidden
                className={`absolute -left-[25.5px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full ${
                  node.state === 'now'
                    ? 'bg-signal ring-4 ring-signal/20'
                    : node.state === 'past'
                      ? 'bg-accent'
                      : 'border border-canvas-border bg-canvas-deep'
                }`}
              />
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span
                  className={`text-sm ${
                    node.state === 'now'
                      ? 'font-medium text-signal'
                      : node.state === 'past'
                        ? 'font-medium text-ink'
                        : 'text-ink-muted'
                  }`}
                >
                  {node.name}
                  {node.state === 'now' && (
                    <span className="ml-2 rounded-full bg-signal-soft px-2 py-0.5 font-sans text-[10px] font-medium text-signal">
                      当前
                    </span>
                  )}
                </span>
                {node.action && (
                  <span className="text-[11px] leading-relaxed text-ink-muted">{node.action}</span>
                )}
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-4 flex items-center justify-between border-t border-canvas-border pt-3 text-[11px] text-ink-muted">
          <span>最近：积分关怀礼 −1,200 · 累计结缘 1,478</span>
          <span className="flex items-center gap-1 text-accent">
            <Calendar className="h-3.5 w-3.5" />
            换段关怀 · 约 5 天后
          </span>
        </div>
      </div>
    </div>
  );
}

/** 经营问答实景：企微里问数（与后台同源）+ 日报 + 身份闸门 */
const AIBOT_ROWS = [
  { name: '李**', concern: '比价两次，问正装规格', advice: '小样邀约先行' },
  { name: '陈**', concern: '敏感肌，问过 3 次成分', advice: '附成分禁忌卡再谈' },
  { name: '周**', concern: '咨询后沉默 5 天', advice: '换段关怀提醒' },
];

const AIBOT_SUGGESTIONS = ['今日日报', '30 天趋势', '单品排行', '上个月赚了多少'];

const AIBOT_REPORT = [
  '昨日成交 3 单 · 客单 ¥286',
  '单品第一：舒缓修护精华 · 2 单',
  '3 位顾客进入复购窗口 · 跟进待办已在侧边栏',
];

function AibotPanel() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.05fr_1fr]">
      {/* 左：问数对话 */}
      <div className="rounded-xl border border-canvas-border bg-canvas-card p-5">
        <span className="mb-4 block font-mono text-xs uppercase tracking-wider text-ink-muted">
          像问老搭档一样开口
        </span>

        {/* 老板 */}
        <div className="mb-3 flex justify-start">
          <p className="max-w-[85%] rounded-2xl rounded-bl-md bg-canvas-deep px-4 py-2.5 text-sm text-ink-soft">
            这周谁反复问却没下单？
          </p>
        </div>
        {/* 机器人 */}
        <div className="mb-3 flex justify-end">
          <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-sm leading-relaxed text-canvas">
            本周有 3 位顾客高频咨询未成交，顾虑集中在比价与敏感肌适配——
          </p>
        </div>

        {/* 表格直出 */}
        <div className="overflow-hidden rounded-lg border border-canvas-border">
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="bg-canvas-deep font-mono text-ink-muted">
                <th className="px-3 py-2 font-medium">顾客</th>
                <th className="px-3 py-2 font-medium">顾虑</th>
                <th className="px-3 py-2 font-medium">跟进建议</th>
              </tr>
            </thead>
            <tbody>
              {AIBOT_ROWS.map((r) => (
                <tr key={r.name} className="border-t border-canvas-border text-ink-soft">
                  <td className="px-3 py-2">{r.name}</td>
                  <td className="px-3 py-2">{r.concern}</td>
                  <td className="px-3 py-2">{r.advice}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 接着问 */}
        <div className="mt-3 flex flex-wrap gap-2">
          {AIBOT_SUGGESTIONS.map((s) => (
            <span
              key={s}
              className="rounded-full border border-canvas-border bg-canvas-deep px-3 py-1 text-[11px] text-ink-soft"
            >
              {s}
            </span>
          ))}
        </div>
        <p className="mt-3 border-t border-canvas-border pt-3 text-[11px] text-ink-muted">
          流式回答、表格直出；答案口径与后台同源——不是另一套数。
        </p>
      </div>

      {/* 右：日报 + 身份闸门 */}
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-canvas-border bg-canvas-card p-5">
          <div className="mb-3 flex items-center gap-2">
            <Receipt className="h-4 w-4 text-accent" />
            <span className="text-sm font-medium text-ink">每天早上，一页日报自己走过来</span>
          </div>
          <ul className="flex flex-col gap-2 rounded-lg bg-canvas-deep p-4 font-mono text-[11px] leading-relaxed text-ink-soft">
            {AIBOT_REPORT.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] leading-relaxed text-ink-muted">
            单聊问、群里也问，上下文记得住；数据只读——机器人不动一笔订单。
          </p>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-signal/20 bg-signal-soft p-5">
          <div className="flex items-center gap-2 font-medium text-signal">
            <ShieldCheck className="h-[18px] w-[18px]" />
            <span className="text-sm">生意数字，先过身份闸门</span>
          </div>
          <p className="text-xs leading-relaxed text-ink-soft">
            机器人绑定管理账号方可启用，按后台权限逐人校验——未绑定的人，问不出一个数字。
          </p>
        </div>
      </div>
    </div>
  );
}

const TABS = [
  { key: 'kf', label: '微信客服 · AI 接待' },
  { key: 'copilot', label: '企微侧边栏 · 智能副驾' },
  { key: 'miniapp', label: '小程序 · 会员服务台' },
  { key: 'aibot', label: '企微 · 经营问答' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

/**
 * 产品实景：三个模块的 Tab 切换面板。
 * 每个面板的数据与真实能力一一对应。
 */
export default function ProductShowcase() {
  const [tab, setTab] = useState<TabKey>('kf');

  return (
    <div className="mt-14">
      {/* 分段控件 */}
      <div
        role="tablist"
        aria-label="产品实景"
        className="mb-8 inline-flex flex-wrap gap-1.5 rounded-full border border-canvas-border bg-canvas-deep p-1.5"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-full px-5 py-2 text-xs font-medium transition-all sm:text-sm ${
              tab === t.key ? 'bg-accent text-canvas shadow-sm' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 面板 */}
      <div>
        {tab === 'kf' && <KfPanel />}
        {tab === 'copilot' && (
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1fr_1.2fr]">
            <div className="flex flex-col gap-4">
              <p className="text-sm leading-relaxed text-ink-soft sm:text-base">
                智能副驾就坐在销售顾问的手边——掀开微信或企微侧边栏，眼前的顾客便有了完整的温度与生命史。AI
                实时体察当下的心境与困惑，并行凝练出 3
                种体贴应答——首字秒现，由人工顾问逐字确认后方可发出。
              </p>
              <div className="flex flex-col gap-2 rounded-xl border border-signal/20 bg-signal-soft p-5">
                <div className="flex items-center gap-2 font-medium text-signal">
                  <ShieldCheck className="h-[18px] w-[18px]" />
                  <span className="text-sm">核心伦理：人的最终裁量权</span>
                </div>
                <p className="text-xs leading-relaxed text-ink-soft">
                  「AI
                  绝不越俎代庖替你发送消息。严禁静默群发、定时偷袭与批量倾倒——这条敬畏底线，被深深铸造于底层架构中。」
                </p>
              </div>
            </div>
            <CopilotMock />
          </div>
        )}
        {tab === 'miniapp' && <MiniappPanel />}
        {tab === 'aibot' && <AibotPanel />}
      </div>
    </div>
  );
}
