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

const KF_STATES = [
  { label: '订单', state: 'PAID 履约', tone: 'text-olive' },
  { label: '客户', state: 'CONVERTED 会员', tone: 'text-terracotta' },
  { label: '会话', state: 'CONVERTED 存档', tone: 'text-ochre' },
];

/** 微信客服实景：全链路六步 + 状态流转 */
function KfPanel() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_1fr]">
      <div>
        <span className="mb-5 block font-mono text-xs uppercase tracking-wider text-espresso-muted">
          全链路从容闭环
        </span>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {KF_STEPS.map((step) => (
            <div
              key={step.no}
              className="flex flex-col gap-1 rounded-xl border border-parchment-border/70 bg-parchment-deep p-3.5"
            >
              <span className="font-mono text-xs font-semibold text-olive">{step.no}</span>
              <span className="font-serif text-sm font-medium text-espresso">{step.title}</span>
              <span className="text-[11px] text-espresso-muted">{step.note}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-pebble-sm border border-parchment-border bg-parchment-deep p-5">
        <span className="font-mono text-xs uppercase tracking-wider text-espresso-muted">
          支付回调后 · 随心顺意自流转
        </span>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {KF_STATES.map((s) => (
            <span
              key={s.label}
              className="rounded-md border border-parchment-border bg-white px-2.5 py-1 text-espresso"
            >
              {s.label} <strong className={`font-semibold ${s.tone}`}>→ {s.state}</strong>
            </span>
          ))}
        </div>
        <div className="mt-auto flex items-center gap-2 border-t border-parchment-border/60 pt-3 text-xs text-espresso-muted">
          <Meditation className="h-4 w-4 shrink-0 text-amber" />
          <span>遇见生僻难事：温和转交资深人工，推送顾问名片</span>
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
      <div className="mx-auto w-full max-w-sm overflow-hidden rounded-pebble border border-parchment-border bg-parchment-card shadow-editorial">
        {/* 身份区 */}
        <div className="bg-olive p-5 text-parchment">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-parchment/15 font-serif text-sm">
                林
              </div>
              <div>
                <p className="font-serif text-sm font-medium">林女士 · 金卡会员</p>
                <p className="text-[11px] text-parchment/70">已授权 · 记忆档案 12 条 · 渠道 A03</p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-lg font-semibold leading-none">278</p>
              <p className="mt-1 text-[10px] text-parchment/70">暖心积分</p>
            </div>
          </div>
        </div>

        {/* 服务宫格 */}
        <div className="grid grid-cols-4 gap-y-5 p-5">
          {SERVICES.map((s) => (
            <div key={s.label} className="flex flex-col items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-olive-tint text-olive">
                <s.icon className="h-[18px] w-[18px]" />
              </div>
              <span className="text-[11px] text-espresso-soft">{s.label}</span>
            </div>
          ))}
        </div>

        <div className="border-t border-parchment-border px-5 py-3 text-center text-[11px] text-espresso-muted">
          意图在此发生，服务由 Agent 驱动
        </div>
      </div>

      {/* 右：生命周期状态机 */}
      <div className="rounded-pebble border border-parchment-border bg-parchment-card p-6 shadow-editorial sm:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <span className="font-serif text-sm font-medium text-espresso">全生命周期状态机</span>
          <span className="font-mono text-[11px] text-espresso-muted">
            按状态驱动 · 不按时间群发
          </span>
        </div>

        <ol className="relative flex flex-col gap-0 border-l border-parchment-border pl-5">
          {LIFECYCLE.map((node) => (
            <li key={node.name} className="relative py-2">
              <span
                aria-hidden
                className={`absolute -left-[25.5px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full ${
                  node.state === 'now'
                    ? 'bg-terracotta ring-4 ring-terracotta/20'
                    : node.state === 'past'
                      ? 'bg-olive'
                      : 'border border-parchment-border bg-parchment-deep'
                }`}
              />
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span
                  className={`font-serif text-sm ${
                    node.state === 'now'
                      ? 'font-medium text-terracotta'
                      : node.state === 'past'
                        ? 'font-medium text-espresso'
                        : 'text-espresso-muted'
                  }`}
                >
                  {node.name}
                  {node.state === 'now' && (
                    <span className="ml-2 rounded-full bg-terracotta-soft px-2 py-0.5 font-sans text-[10px] font-medium text-terracotta">
                      当前
                    </span>
                  )}
                </span>
                {node.action && (
                  <span className="text-[11px] leading-relaxed text-espresso-muted">
                    {node.action}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-4 flex items-center justify-between border-t border-parchment-border pt-3 text-[11px] text-espresso-muted">
          <span>最近：积分关怀礼 −1,200 · 累计结缘 1,478</span>
          <span className="flex items-center gap-1 text-olive">
            <Calendar className="h-3.5 w-3.5" />
            换段关怀 · 约 5 天后
          </span>
        </div>
      </div>
    </div>
  );
}

const TABS = [
  { key: 'kf', label: '微信客服 · AI 接待' },
  { key: 'copilot', label: '企微侧边栏 · Copilot' },
  { key: 'miniapp', label: '小程序 · 全生命周期服务' },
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
        className="mb-8 inline-flex flex-wrap gap-1.5 rounded-full border border-parchment-border bg-parchment-deep p-1.5"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-full px-5 py-2 font-serif text-xs font-medium transition-all sm:text-sm ${
              tab === t.key
                ? 'bg-olive text-parchment shadow-sm'
                : 'text-espresso-muted hover:text-espresso'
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
              <p className="font-serif text-sm leading-relaxed text-espresso-soft sm:text-base">
                销售顾问在微信或企微工具栏掀开侧边栏，眼前的顾客便有了完整的温度与生命史。AI
                实时体察当下的心境与困惑，并行凝练出 3
                种体贴应答——首字秒现，由人工顾问逐字确认后方可发出。
              </p>
              <div className="flex flex-col gap-2 rounded-pebble-sm border border-terracotta/20 bg-terracotta-soft p-5">
                <div className="flex items-center gap-2 font-serif font-medium text-terracotta">
                  <ShieldCheck className="h-[18px] w-[18px]" />
                  <span className="text-sm">核心伦理：人的最终裁量权</span>
                </div>
                <p className="text-xs leading-relaxed text-espresso-soft">
                  「AI
                  绝不越俎代庖替你发送消息。严禁静默群发、定时偷袭与批量倾倒——这条敬畏底线，被深深铸造于底层架构中。」
                </p>
              </div>
            </div>
            <CopilotMock />
          </div>
        )}
        {tab === 'miniapp' && <MiniappPanel />}
      </div>
    </div>
  );
}
