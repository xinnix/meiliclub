'use client';

import { useState } from 'react';
import { MenuBook, Meditation } from '@/components/icons';

function PsyBar({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-espresso-muted">
        <span>{label}</span>
        <span className="font-mono text-espresso">{value.toFixed(2)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-parchment-deep">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${value * 100}%` }} />
      </div>
    </div>
  );
}

const ASSETS = [
  { label: '过往托付', value: '6 笔订单' },
  { label: '累计共鸣', value: '¥2,460' },
  { label: '暖心积分', value: '278 分' },
];

const PSY = [
  { label: '关切焦虑', value: 0.72, tone: 'bg-amber' },
  { label: '价值敏感', value: 0.35, tone: 'bg-terracotta' },
  { label: '品牌信赖', value: 0.81, tone: 'bg-olive' },
];

const STRATEGIES = [
  {
    key: '甲',
    title: '阶段抚慰 · 释怀焦虑',
    gist: '细致讲清从 2 段到 3 段的营养过渡，先安抚换段时的敏感担忧',
  },
  {
    key: '乙',
    title: '善意礼遇 · 抵扣方案',
    gist: '结合现有 278 积分换算为实际权益，不喧哗地减轻顾虑',
  },
  {
    key: '丙',
    title: '适时提醒 · 余量衔接',
    gist: '依据每日用量推算开罐周期，恰于余量告罄前温和递补',
  },
];

/** 「确认发送」按钮：点击后短暂呈报「心意已达」，强调每次发出皆由人确认 */
function ConfirmButton() {
  const [sent, setSent] = useState(false);

  return (
    <button
      onClick={() => {
        setSent(true);
        setTimeout(() => setSent(false), 1800);
      }}
      className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
        sent ? 'bg-terracotta text-parchment' : 'bg-olive text-parchment hover:bg-espresso'
      }`}
    >
      {sent ? '心意已达' : '确认发送'}
    </button>
  );
}

/**
 * 企微侧边栏 AI Copilot 的示意面板。
 * 数据与真实能力一一对应：画像/积分/渠道归因、意图与心理状态、3 策略话术、发送人工确认红线。
 */
export default function CopilotMock() {
  return (
    <div className="w-full rounded-pebble-lg border border-parchment-border bg-parchment-card p-6 shadow-editorial-lg sm:p-8">
      {/* 面板头 */}
      <div className="mb-6 flex items-center justify-between border-b border-parchment-border pb-4">
        <div className="flex items-center gap-2 text-espresso">
          <MenuBook className="h-5 w-5 text-olive" />
          <span className="font-serif text-sm font-medium">企微助手 · 顾客心境侧边栏</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-olive-tint px-3 py-1 font-mono text-xs text-olive">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-olive" />
          <span>Copilot 守护中</span>
        </div>
      </div>

      {/* 顾客心相横幅 */}
      <div className="mb-5 rounded-pebble border border-parchment-border bg-parchment-deep p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-olive font-serif font-medium text-parchment">
              林
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-serif text-base font-medium text-espresso">林女士</span>
                <span className="font-mono text-xs text-espresso-muted">来源：包裹心意卡 A03</span>
              </div>
              <span className="text-[11px] text-espresso-muted">常购高端奶粉 · 重视细微品质</span>
            </div>
          </div>
          <span className="rounded-full border border-parchment-border bg-white px-2.5 py-1 font-serif text-xs text-olive">
            深厚信任
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 border-t border-parchment-border pt-3 text-center">
          {ASSETS.map((a) => (
            <div key={a.label} className="p-2">
              <span className="block text-xs text-espresso-muted">{a.label}</span>
              <span
                className={`text-sm font-semibold ${
                  a.label === '暖心积分' ? 'font-mono text-terracotta' : 'font-serif text-espresso'
                }`}
              >
                {a.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 当下意图与心境雷达 */}
      <div className="mb-5 rounded-xl border border-parchment-border bg-white p-4">
        <div className="mb-3 flex items-center justify-between text-xs">
          <span className="font-serif font-medium text-espresso">
            当下心境体察：考虑转段 (2 段 → 3 段)
          </span>
          <span className="font-mono text-olive">共鸣度 98.4%</span>
        </div>
        <div className="grid grid-cols-3 gap-4 text-[11px]">
          {PSY.map((p) => (
            <PsyBar key={p.label} label={p.label} value={p.value} tone={p.tone} />
          ))}
        </div>
      </div>

      {/* 三重心意构思 */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between px-1 font-serif text-xs text-espresso-muted">
          <span>三重心意构思 · 逐条斟酌</span>
          <span className="text-olive">顾问审阅后发出</span>
        </div>

        {STRATEGIES.map((s) => (
          <div
            key={s.key}
            className="flex items-center justify-between gap-4 rounded-xl border border-parchment-border bg-parchment-deep p-3.5 transition-colors hover:border-olive/40"
          >
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-olive">{s.key} /</span>
                <span className="font-serif text-xs font-medium text-espresso">{s.title}</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-espresso-muted">{s.gist}</p>
            </div>
            <ConfirmButton />
          </div>
        ))}
      </div>

      {/* 安静的脚注 */}
      <div className="mt-5 flex items-center justify-center gap-2 border-t border-parchment-border pt-3 text-center text-[11px] text-espresso-muted">
        <Meditation className="h-4 w-4 shrink-0 text-amber" />
        <span>AI 不替你发消息 · 每一次触达皆为人心的慎重投射</span>
      </div>
    </div>
  );
}
