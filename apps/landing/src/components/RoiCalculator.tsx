'use client';

import { useMemo, useState } from 'react';
import { computeRoi, formatThousand, type RecallTier } from '@/lib/roi';
import { INDUSTRIES, type IndustryProfile } from '@/lib/industries';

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

/** 账目行：虚线引导线 + 右侧大数值，账本的视觉隐喻 */
function LedgerRow({
  label,
  note,
  value,
  unit,
  emphasized,
}: {
  label: string;
  note?: string;
  value: string;
  unit: string;
  /** 年账行：数值用信号绿，作整卡的收益落点 */
  emphasized?: boolean;
}) {
  return (
    <div className="py-4">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm text-ink-soft">{label}</span>
        <span
          className={`text-2xl font-semibold tabular-nums sm:text-3xl ${
            emphasized ? 'text-signal' : 'text-ink'
          }`}
        >
          {value}
          <span className="ml-1.5 font-mono text-xs font-normal text-ink-muted">{unit}</span>
        </span>
      </div>
      <div aria-hidden className="mt-2 flex items-center gap-3">
        <span className="flex-1 border-b border-dashed border-ink/20" />
        <span className="font-mono text-[11px] text-ink-muted">{note}</span>
      </div>
    </div>
  );
}

export default function RoiCalculator() {
  const [industry, setIndustry] = useState<IndustryProfile>(INDUSTRIES[0]);
  const [values, setValues] = useState<Record<SliderKey, number>>({ ...INDUSTRIES[0].defaults });
  const [recallTier, setRecallTier] = useState<RecallTier>(INDUSTRIES[0].recallTierDefault);

  /** 模板语义：切换行业即整体代入该行预设 */
  const selectIndustry = (profile: IndustryProfile) => {
    setIndustry(profile);
    setValues({ ...profile.defaults });
    setRecallTier(profile.recallTierDefault);
  };

  const result = useMemo(() => computeRoi({ ...values, recallTier }), [values, recallTier]);

  return (
    <div className="overflow-hidden rounded-2xl border border-canvas-border bg-canvas-card shadow-card">
      {/* 章内眉题 + 行业切换 */}
      <div className="border-b border-canvas-border px-6 py-6 sm:px-8 sm:py-7">
        <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
          算一算
        </span>
        <h3 className="mt-2 text-2xl font-semibold text-ink">把你的账，代入进去。</h3>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="mr-1 font-mono text-[11px] uppercase tracking-widest text-ink-muted">
            选行业
          </span>
          {INDUSTRIES.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={industry.key === p.key}
              onClick={() => selectIndustry(p)}
              className={`rounded-full border px-4 py-1.5 font-mono text-xs transition-colors ${
                industry.key === p.key
                  ? 'border-accent bg-accent text-canvas'
                  : 'border-canvas-border bg-canvas text-ink-muted hover:border-accent/40 hover:text-ink'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 这一行的账：痛点 → 如故机制 */}
      <div className="border-b border-canvas-border px-6 py-7 sm:px-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h4 className="text-sm font-medium text-ink">这一行的账，常算在这三处</h4>
          <span className="text-xs text-ink-muted">{industry.tagline}</span>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {industry.pains.map((p, i) => (
            <div
              key={p.pain}
              className="rounded-xl border border-canvas-border bg-canvas-deep/50 p-4"
            >
              <span className="font-mono text-[10px] font-semibold text-accent">
                {String(i + 1).padStart(2, '0')}
              </span>
              <p className="mt-1.5 text-sm font-medium leading-snug text-ink">{p.pain}</p>
              <p className="mt-2 text-xs leading-relaxed text-ink-muted">{p.remedy}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 font-mono text-[11px] leading-relaxed text-ink-muted">
          {industry.note}
          已代入下方测算；你的店不同，拖动滑杆即可。
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 px-6 py-8 sm:px-8 lg:grid-cols-2 lg:gap-12">
        {/* 左：输入 */}
        <div className="flex flex-col gap-6">
          {SLIDERS.map((s) => (
            <div key={s.key}>
              <div className="flex items-baseline justify-between">
                <label htmlFor={`roi-${s.key}`} className="text-sm text-ink-soft">
                  {s.label}
                </label>
                <span className="font-mono text-sm font-medium tabular-nums text-accent">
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
                onChange={(e) => setValues((v) => ({ ...v, [s.key]: Number(e.target.value) }))}
                className="mt-3 w-full"
              />
            </div>
          ))}

          {/* 复购唤醒率档位 */}
          <div>
            <span className="text-sm text-ink-soft">复购唤醒率</span>
            <div className="mt-3 flex gap-2">
              {RECALL_TIERS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={recallTier === t.key}
                  onClick={() => setRecallTier(t.key)}
                  className={`rounded-full border px-4 py-1.5 font-mono text-xs transition-colors ${
                    recallTier === t.key
                      ? 'border-accent bg-accent text-canvas'
                      : 'border-canvas-border bg-canvas text-ink-muted hover:border-accent/40 hover:text-ink'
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
          className="flex flex-col rounded-xl border border-accent/15 bg-canvas px-6 py-2 sm:px-7"
        >
          <LedgerRow
            label="或可精简的客服人力"
            note={`在编 ${values.agents} 人 → 约 ${result.headcountAfter} 人`}
            value={String(result.savedHeads)}
            unit="人 / 月"
          />
          <div className="border-t border-canvas-border" />
          <LedgerRow
            label="对应的人力费用"
            note={`≈ ¥${formatThousand(result.laborSavingMonthly * 12)} / 年`}
            value={`¥${formatThousand(result.laborSavingMonthly)}`}
            unit="/ 月"
          />
          <div className="border-t border-canvas-border" />
          <LedgerRow
            label="多回捞的复购订单"
            note={`约 ¥${formatThousand(result.recoveredRevenue)} 营业额，不是利润`}
            value={String(result.recoveredOrders)}
            unit="单 / 月"
          />

          {result.savedHeads === 0 && (
            <p className="pb-3 text-xs leading-relaxed text-ink-muted">
              以当前的咨询构成，现有在编已经接得住——不必增员，也暂无精简空间。
            </p>
          )}

          {/* 年账：两笔分开列，不加总 */}
          <div className="border-t border-canvas-border" />
          <LedgerRow
            emphasized
            label="一年下来，或可省下的人力"
            note="= 月省 × 12"
            value={`¥${formatThousand(result.laborSavingAnnual)}`}
            unit="/ 年"
          />
          <div className="border-t border-canvas-border" />
          <LedgerRow
            emphasized
            label="一年或可多回捞的营业额"
            note="营业额，不是利润"
            value={`¥${formatThousand(result.recoveredRevenueAnnual)}`}
            unit="/ 年"
          />

          <p className="mt-auto border-t border-canvas-border pb-3 pt-4 text-xs leading-relaxed text-ink-muted">
            以上是机制推演，不是收益承诺。你的店铺可能更好，也可能更差。
          </p>
        </div>
      </div>
    </div>
  );
}
