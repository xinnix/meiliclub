/**
 * 企微侧边栏 AI Copilot 的示意面板。
 * 纯排版实现（无截图、无交互），数据与真实能力一一对应：
 * 画像/语义标签/积分/渠道归因、意图与心理状态、3 策略流式话术、发送人工确认红线。
 */

function PsyBar({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-gray-500">{label}</span>
        <span className="font-mono text-xs text-gray-700">{value.toFixed(2)}</span>
      </div>
      <div className="mt-1.5 h-1 rounded-full bg-gray-200">
        <div className="h-1 rounded-full bg-brand-600" style={{ width: `${value * 100}%` }} />
      </div>
    </div>
  );
}

const TAGS = ['复购', '高客单价', '品类偏好 · 奶粉'];

const ASSETS = [
  { label: '历史订单', value: '6 笔' },
  { label: '累计消费', value: '¥2,460' },
  { label: '积分余额', value: '278' },
];

const STRATEGIES = [
  { key: 'A', title: '阶段衔接', gist: '讲清 2 段到 3 段的营养衔接，先安抚换段焦虑' },
  { key: 'B', title: '权益对照', gist: '用积分抵扣把差价算给她看，回应价格敏感' },
  { key: 'C', title: '时机建议', gist: '按每日用量倒推发货日，正好接上余量' },
];

export default function CopilotMock() {
  return (
    <div className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl shadow-gray-200/70 lg:justify-self-end">
      {/* 面板头 */}
      <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50/70 px-4 py-3">
        <p className="text-xs font-medium text-gray-500">企微聊天工具栏 · 侧边栏</p>
        <span className="rounded-full bg-brand-600/10 px-2 py-0.5 text-[10px] font-medium text-brand-700">
          Copilot 在线
        </span>
      </div>

      <div className="space-y-5 p-4 md:p-5">
        {/* 顾客画像 */}
        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-base font-semibold text-gray-950">林女士</p>
            <p className="text-[11px] text-gray-400">渠道：包裹卡 A03</p>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {TAGS.map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-gray-100 px-2 py-1 text-[11px] text-gray-600"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>

        {/* 会员资产 */}
        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-gray-100 bg-gray-100 text-center">
          {ASSETS.map((asset) => (
            <div key={asset.label} className="bg-white px-1 py-2.5">
              <p className="font-mono text-sm text-gray-950">{asset.value}</p>
              <p className="mt-0.5 text-[10px] text-gray-400">{asset.label}</p>
            </div>
          ))}
        </div>

        {/* 意图与心理状态 */}
        <div className="rounded-lg bg-gray-50 p-3.5">
          <p className="text-xs text-gray-500">
            意图识别：
            <span className="ml-1 font-medium text-gray-950">换段咨询（2 段 → 3 段）</span>
          </p>
          <div className="mt-3 space-y-2.5">
            <PsyBar label="焦虑度" value={0.72} />
            <PsyBar label="价格敏感度" value={0.35} />
            <PsyBar label="信任度" value={0.81} />
          </div>
        </div>

        {/* 3 策略话术 */}
        <div>
          <p className="text-[11px] text-gray-400">3 种策略 · 流式生成 · 秒级首字</p>
          <div className="mt-2 space-y-2">
            {STRATEGIES.map((s) => (
              <div
                key={s.key}
                className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-950">
                    <span className="mr-1.5 font-mono text-brand-600">{s.key}</span>
                    {s.title}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-gray-500">{s.gist}</p>
                </div>
                <span className="shrink-0 rounded-md border border-gray-200 px-2.5 py-1 text-[11px] text-gray-600">
                  发送
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 红线 */}
      <div className="flex items-center gap-2.5 bg-night-950 px-4 py-3">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          className="h-4 w-4 shrink-0 text-brand-300"
          aria-hidden
        >
          <rect x="5.75" y="10.75" width="12.5" height="9" rx="1.5" />
          <path strokeLinecap="round" d="M8.25 10.75V8a3.75 3.75 0 0 1 7.5 0v2.75" />
        </svg>
        <p className="text-[11px] leading-relaxed text-brand-100">
          AI 不替你发消息——话术由销售逐条确认后发送，严禁静默 / 定时 / 批量自动发送
        </p>
      </div>
    </div>
  );
}
