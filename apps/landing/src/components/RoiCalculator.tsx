'use client';

import { useMemo, useState } from 'react';
import { computeRoi, formatThousand, type RecallTier } from '@/lib/roi';

const SLIDERS = [
  {
    key: 'agents',
    label: '客服 / 顾问在编人数',
    min: 1,
    max: 20,
    step: 1,
    defaultValue: 3,
    unit: '人',
  },
  {
    key: 'salary',
    label: '客服人均月薪',
    min: 4000,
    max: 15000,
    step: 500,
    defaultValue: 6000,
    unit: '元',
  },
  {
    key: 'inquiries',
    label: '每月咨询量',
    min: 500,
    max: 30000,
    step: 500,
    defaultValue: 5000,
    unit: '次',
  },
  { key: 'aov', label: '店铺客单价', min: 50, max: 2000, step: 50, defaultValue: 300, unit: '元' },
  {
    key: 'orders',
    label: '每月订单量',
    min: 100,
    max: 20000,
    step: 100,
    defaultValue: 2000,
    unit: '单',
  },
] as const;

type SliderKey = (typeof SLIDERS)[number]['key'];

const RECALL_TIERS: { key: RecallTier; label: string }[] = [
  { key: 'conservative', label: '保守 1%' },
  { key: 'neutral', label: '中性 3%' },
  { key: 'optimistic', label: '乐观 5%' },
];

/** 账目行：虚线引导线 + 右侧衬线数值，纸面账本的视觉隐喻 */
function LedgerRow({
  label,
  note,
  value,
  unit,
}: {
  label: string;
  note?: string;
  value: string;
  unit: string;
}) {
  return (
    <div className="py-4">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-serif text-sm text-espresso-soft">{label}</span>
        <span className="font-serif text-2xl font-medium tabular-nums text-espresso sm:text-3xl">
          {value}
          <span className="ml-1.5 font-mono text-xs font-normal text-espresso-muted">{unit}</span>
        </span>
      </div>
      <div aria-hidden className="mt-2 flex items-center gap-3">
        <span className="flex-1 border-b border-dashed border-espresso/20" />
        <span className="font-mono text-[11px] text-espresso-muted">{note}</span>
      </div>
    </div>
  );
}

export default function RoiCalculator() {
  const [agents, setAgents] = useState(3);
  const [salary, setSalary] = useState(6000);
  const [inquiries, setInquiries] = useState(5000);
  const [aov, setAov] = useState(300);
  const [orders, setOrders] = useState(2000);
  const [recallTier, setRecallTier] = useState<RecallTier>('conservative');

  const values: Record<SliderKey, number> = { agents, salary, inquiries, aov, orders };
  const setters: Record<SliderKey, (v: number) => void> = {
    agents: setAgents,
    salary: setSalary,
    inquiries: setInquiries,
    aov: setAov,
    orders: setOrders,
  };

  const result = useMemo(
    () => computeRoi({ agents, salary, inquiries, aov, orders, recallTier }),
    [agents, salary, inquiries, aov, orders, recallTier],
  );

  return (
    <div className="overflow-hidden rounded-pebble border border-parchment-border bg-parchment-card shadow-editorial">
      {/* 章内眉题 */}
      <div className="border-b border-parchment-border px-6 py-6 sm:px-8 sm:py-7">
        <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
          算一算
        </span>
        <h3 className="mt-2 font-serif text-2xl font-normal tracking-tight text-espresso">
          把你的账，代入进去。
        </h3>
      </div>

      <div className="grid grid-cols-1 gap-8 px-6 py-8 sm:px-8 lg:grid-cols-2 lg:gap-12">
        {/* 左：输入 */}
        <div className="flex flex-col gap-6">
          {SLIDERS.map((s) => (
            <div key={s.key}>
              <div className="flex items-baseline justify-between">
                <label htmlFor={`roi-${s.key}`} className="text-sm text-espresso-soft">
                  {s.label}
                </label>
                <span className="font-mono text-sm font-medium tabular-nums text-olive">
                  {formatThousand(values[s.key])} {s.unit}
                </span>
              </div>
              <input
                id={`roi-${s.key}`}
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={values[s.key]}
                onChange={(e) => setters[s.key](Number(e.target.value))}
                className="mt-3 w-full"
              />
            </div>
          ))}

          {/* 复购唤醒率档位 */}
          <div>
            <span className="text-sm text-espresso-soft">复购唤醒率</span>
            <div className="mt-3 flex gap-2">
              {RECALL_TIERS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={recallTier === t.key}
                  onClick={() => setRecallTier(t.key)}
                  className={`rounded-full border px-4 py-1.5 font-mono text-xs transition-colors ${
                    recallTier === t.key
                      ? 'border-olive bg-olive text-parchment'
                      : 'border-parchment-border bg-parchment text-espresso-muted hover:border-olive/40 hover:text-espresso'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 右：账目输出 */}
        <div
          aria-live="polite"
          className="flex flex-col rounded-pebble-sm border border-olive/15 bg-parchment px-6 py-2 sm:px-7"
        >
          <LedgerRow
            label="或可精简的客服人力"
            note={`在编 ${agents} 人 → 约 ${result.headcountAfter} 人`}
            value={String(result.savedHeads)}
            unit="人 / 月"
          />
          <div className="border-t border-parchment-border" />
          <LedgerRow
            label="对应的人力费用"
            note={`≈ ¥${formatThousand(result.laborSavingMonthly * 12)} / 年`}
            value={`¥${formatThousand(result.laborSavingMonthly)}`}
            unit="/ 月"
          />
          <div className="border-t border-parchment-border" />
          <LedgerRow
            label="多回捞的复购订单"
            note={`约 ¥${formatThousand(result.recoveredRevenue)} 营业额，不是利润`}
            value={String(result.recoveredOrders)}
            unit="单 / 月"
          />

          {result.savedHeads === 0 && (
            <p className="pb-3 font-serif text-xs leading-relaxed text-espresso-muted">
              以当前的咨询构成，现有在编已经接得住——不必增员，也暂无精简空间。
            </p>
          )}

          <p className="mt-auto border-t border-parchment-border pb-3 pt-4 font-serif text-xs leading-relaxed text-espresso-muted">
            以上是机制推演，不是收益承诺。你的店铺可能更好，也可能更差。
          </p>
        </div>
      </div>
    </div>
  );
}
