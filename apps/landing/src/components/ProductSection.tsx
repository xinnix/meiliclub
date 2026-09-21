import CopilotMock from '@/components/CopilotMock';

const KF_STEPS = [
  '咨询进线',
  '意图识别',
  '自动建单',
  '发送小程序卡片',
  '小程序内支付',
  '状态全链路流转',
];

const KF_STATES = [
  { label: '订单', state: 'PAID' },
  { label: '客户', state: 'CONVERTED' },
  { label: '会话', state: 'CONVERTED' },
];

const LEDGER = [
  { date: '08-30', desc: '扫码注册 · 渠道 包裹卡 A03', delta: '+100' },
  { date: '09-12', desc: '订单 WS260912 · ¥1,328', delta: '+1,328' },
  { date: '09-19', desc: '积分兑换 · 湿巾礼盒', delta: '−1,200' },
];

function PanelHeader({ index, title, badge }: { index: string; title: string; badge?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="font-mono text-sm text-brand-600">{index}</span>
      <h3 className="text-xl font-semibold tracking-tight text-gray-950 md:text-2xl">{title}</h3>
      {badge && (
        <span className="rounded-full border border-brand-600/30 bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {badge}
        </span>
      )}
    </div>
  );
}

export default function ProductSection() {
  return (
    <section id="product" className="bg-white py-24 md:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <p className="font-mono text-xs tracking-[0.2em] text-gray-500">02 / 产品</p>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-gray-950 md:text-4xl">
          从一次咨询，到一段关系。
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-gray-600">
          三个模块覆盖获客、转化与留存，并共享同一个顾客档案。
        </p>

        <div className="mt-16">
          {/* 01 微信客服 · AI 全自动接待 */}
          <div className="border-t border-gray-100 py-14 md:py-16">
            <PanelHeader index="01" title="微信客服 · AI 全自动接待" />
            <p className="mt-6 max-w-3xl text-base leading-relaxed text-gray-700">
              顾客在微信客服里的每一条咨询，AI 7×24
              即时接住：大模型识别意图、直接回答。顾客表达购买意向时，AI
              自动创建订单，并在会话中发出一枚小程序卡片——顾客点进小程序完成微信支付，订单、客户、会话状态全链路自动流转。
            </p>

            {/* 转化链路 */}
            <ol className="mt-10 flex flex-wrap items-center gap-x-2.5 gap-y-3">
              {KF_STEPS.map((step, i) => (
                <li key={step} className="flex items-center gap-2.5">
                  <span className="flex items-baseline gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
                    <span className="font-mono text-[10px] text-gray-400">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="text-sm text-gray-800">{step}</span>
                  </span>
                  {i < KF_STEPS.length - 1 && (
                    <span aria-hidden className="hidden font-mono text-gray-300 sm:inline">
                      →
                    </span>
                  )}
                </li>
              ))}
            </ol>

            <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs text-gray-400">支付回调后，全链路自动流转</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {KF_STATES.map((s) => (
                    <span
                      key={s.label}
                      className="inline-flex items-baseline gap-1.5 rounded-md bg-night-950 px-2.5 py-1 text-xs text-white"
                    >
                      {s.label}
                      <span aria-hidden className="font-mono text-brand-300">
                        →
                      </span>
                      <span className="font-mono text-brand-300">{s.state}</span>
                    </span>
                  ))}
                </div>
              </div>
              <p className="text-xs leading-relaxed text-gray-500 sm:ml-auto sm:border-l sm:border-dashed sm:border-gray-300 sm:pl-4">
                复杂问题自动升级：
                <br className="hidden sm:block" />
                转接人工，推送顾问名片
              </p>
            </div>
          </div>

          {/* 02 企微侧边栏 · AI Copilot */}
          <div className="border-t border-gray-100 py-14 md:py-16">
            <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
              <div>
                <PanelHeader index="02" title="企微侧边栏 · AI Copilot" badge="核心形态" />
                <p className="mt-6 text-base leading-relaxed text-gray-700">
                  销售在企微聊天工具栏打开侧边栏，当前顾客就在手边：历史订单、语义标签、积分、渠道来源归因。AI
                  实时识别意图与心理状态，并行生成 3
                  种策略话术——流式输出，秒级首字，由销售逐条确认后发出。
                </p>
                <p className="mt-4 border-l-2 border-night-950 pl-3.5 text-sm leading-relaxed text-gray-600">
                  AI 永远不替你发消息。严禁静默、定时、批量自动发送——这条红线写在代码里。
                </p>
              </div>
              <CopilotMock />
            </div>
          </div>

          {/* 03 会员积分 · 持续关系 */}
          <div className="border-t border-gray-100 py-14 md:py-16">
            <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
              <div className="w-full max-w-md lg:order-2">
                <PanelHeader index="03" title="会员积分 · 持续关系" />
                <p className="mt-6 text-base leading-relaxed text-gray-700">
                  顾客扫包裹卡、门店活码加好友：档案自动建立，渠道自动归因打标。注册即送积分，每一笔购买自动沉淀为会员资产；积分在商城兑换，跟进沿着生命周期发生。
                </p>
                <p className="mt-4 text-sm leading-relaxed text-gray-500">
                  该出现的时候出现，不该打扰的时候沉默。
                </p>
              </div>

              {/* 积分流水示意 */}
              <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-xl shadow-gray-200/70 lg:order-1">
                <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                  <p className="text-xs font-medium text-gray-500">会员账本 · 林女士</p>
                  <p className="text-[11px] text-gray-400">积分流水</p>
                </div>
                <ul className="divide-y divide-gray-100">
                  {LEDGER.map((row) => (
                    <li key={row.date} className="flex items-baseline justify-between gap-3 py-3">
                      <div className="flex items-baseline gap-3">
                        <span className="font-mono text-xs text-gray-400">{row.date}</span>
                        <span className="text-sm text-gray-700">{row.desc}</span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-sm ${
                          row.delta.startsWith('−') ? 'text-gray-500' : 'text-gray-950'
                        }`}
                      >
                        {row.delta}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-1 flex items-baseline justify-between border-t border-gray-100 pt-3">
                  <p className="text-xs text-gray-500">累计获得 1,478 · 余额 278</p>
                  <p className="text-xs text-brand-700">待跟进：换段窗口 · 约 5 天后</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
