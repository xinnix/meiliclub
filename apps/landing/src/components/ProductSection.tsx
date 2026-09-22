import CopilotMock from '@/components/CopilotMock';
import { Meditation, ShieldCheck, Receipt, Calendar } from '@/components/icons';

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

const LEDGER = [
  { date: '08-30 14:22:01', desc: '扫码结缘 · 包裹心意卡 A03', delta: '+100' },
  { date: '09-12 19:40:18', desc: '订单成交 · WS260912', delta: '+1,328' },
  { date: '09-19 11:05:44', desc: '积分关怀礼 · 棉柔湿巾礼盒', delta: '−1,200' },
];

export default function ProductSection() {
  return (
    <section id="matrix" className="mx-auto max-w-7xl px-6 py-28 lg:px-12">
      <div className="mb-24 max-w-3xl">
        <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
          02 / 产品原境
        </span>
        <h2 className="mt-2 mb-5 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-5xl">
          从一次温和咨询，到一段长久陪伴。
        </h2>
        <p className="font-serif text-base leading-relaxed text-espresso-muted sm:text-lg">
          三个相生相成的模块，无缝贯穿初识、共鸣与相守，并守护着同一个温存的顾客记忆档案。
        </p>
      </div>

      <div className="flex flex-col gap-28">
        {/* 壹 · 微信客服 · AI 全自动真诚接待 */}
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
          <div className="flex flex-col lg:col-span-5">
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-olive font-serif text-sm text-parchment">
                壹
              </span>
              <h3 className="font-serif text-2xl font-normal text-espresso">
                微信客服 · AI 全自动真诚接待
              </h3>
            </div>
            <p className="mb-6 font-serif text-sm leading-relaxed text-espresso-soft sm:text-base">
              顾客在微信客服里的每一次垂询，AI 皆 7×24
              即刻真切响应：大模型深切体悟问询意图，知无不言。 当顾客流露购买意向时，AI
              贴心创建订单，并在会话中轻递一枚小程序卡片——点入即可完成微信支付，订单与会话状态自如流转。
            </p>

            {/* 支付回调后的状态流转 */}
            <div className="flex flex-col gap-4 rounded-pebble border border-parchment-border bg-parchment-deep p-6">
              <span className="font-mono text-xs uppercase tracking-wider text-espresso-muted">
                支付回调后 · 随心顺意自流转
              </span>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                {KF_STATES.map((s) => (
                  <span
                    key={s.label}
                    className="rounded-md border border-parchment-border bg-white px-3 py-1 text-espresso"
                  >
                    {s.label} <strong className={`font-semibold ${s.tone}`}>→ {s.state}</strong>
                  </span>
                ))}
              </div>
              <div className="flex items-center justify-between border-t border-parchment-border/60 pt-3 text-xs text-espresso-muted">
                <span className="flex items-center gap-1.5">
                  <Meditation className="h-4 w-4 text-amber" />
                  遇见生僻难事：温和转交资深人工
                </span>
                <span className="font-medium text-olive">推送顾问名片</span>
              </div>
            </div>
          </div>

          {/* 全链路六步 */}
          <div className="rounded-pebble-lg border border-parchment-border bg-parchment-card p-8 shadow-editorial lg:col-span-7">
            <span className="mb-6 block font-mono text-xs uppercase tracking-wider text-espresso-muted">
              全链路从容闭环
            </span>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {KF_STEPS.map((step) => (
                <div
                  key={step.no}
                  className="flex flex-col gap-1.5 rounded-xl border border-parchment-border/70 bg-parchment-deep p-4"
                >
                  <span className="font-mono text-xs font-semibold text-olive">{step.no}</span>
                  <span className="font-serif text-sm font-medium text-espresso">{step.title}</span>
                  <span className="text-[11px] text-espresso-muted">{step.note}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 贰 · 企微侧边栏 · 销售 Copilot */}
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
          <div className="flex flex-col lg:col-span-5">
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-olive font-serif text-sm text-parchment">
                贰
              </span>
              <div className="flex items-center gap-2">
                <h3 className="font-serif text-2xl font-normal text-espresso">
                  企微侧边栏 · 销售 Copilot
                </h3>
                <span className="rounded-full bg-olive-tint px-2.5 py-0.5 text-[11px] font-medium text-olive">
                  核心载体
                </span>
              </div>
            </div>
            <p className="mb-6 font-serif text-sm leading-relaxed text-espresso-soft sm:text-base">
              销售顾问在微信或企微工具栏掀开侧边栏，眼前的顾客便有了完整的温度与生命史：从过往喜好、细微标签、到积分流转。
              AI 实时体察顾客当下的心境与困惑，并行凝练出 3 种体贴应答——如溪水流式呈现，首字秒现，
              <strong className="font-medium text-espresso">
                最终由人工顾问逐字确认后方可发出。
              </strong>
            </p>

            {/* 伦理红线 */}
            <div className="flex flex-col gap-2 rounded-pebble border border-terracotta/20 bg-terracotta-soft p-6">
              <div className="flex items-center gap-2 font-serif font-medium text-terracotta">
                <ShieldCheck className="h-[18px] w-[18px]" />
                <span>核心伦理：人的最终裁量权</span>
              </div>
              <p className="text-xs leading-relaxed text-espresso-soft">
                「AI
                绝不越俎代庖替你发送消息。严禁静默群发、定时偷袭与批量倾倒——这条温润的敬畏底线，被深深铸造于底层架构中。」
              </p>
            </div>
          </div>

          <div className="lg:col-span-7">
            <CopilotMock />
          </div>
        </div>

        {/* 叁 · 会员积分 · 持续长流的默契 */}
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
          {/* 账本 */}
          <div className="lg:col-span-6 lg:order-1">
            <div className="w-full rounded-pebble-lg border border-parchment-border bg-parchment-card p-6 shadow-editorial sm:p-8">
              <div className="mb-5 flex items-center justify-between border-b border-parchment-border pb-4">
                <div className="flex items-center gap-2 text-espresso">
                  <Receipt className="h-5 w-5 text-ochre" />
                  <span className="font-serif text-sm font-medium">会员真情账本 · 林女士</span>
                </div>
                <span className="font-mono text-xs text-espresso-muted">流水明细</span>
              </div>

              <div className="flex flex-col gap-3">
                {LEDGER.map((row) => (
                  <div
                    key={row.date}
                    className="flex items-center justify-between rounded-xl border border-parchment-border/60 bg-parchment-deep p-4"
                  >
                    <div className="flex flex-col">
                      <span className="font-serif text-xs font-medium text-espresso">
                        {row.desc}
                      </span>
                      <span className="font-mono text-[11px] text-espresso-muted">{row.date}</span>
                    </div>
                    <span
                      className={`font-mono text-sm font-semibold ${
                        row.delta.startsWith('−') ? 'text-espresso-muted' : 'text-olive'
                      }`}
                    >
                      {row.delta}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-parchment-border pt-4 text-xs">
                <div className="text-espresso-soft">
                  累计结缘 1,478 · 存余{' '}
                  <span className="font-mono font-semibold text-terracotta">278</span>
                </div>
                <span className="flex items-center gap-1 text-olive">
                  <Calendar className="h-3.5 w-3.5" />
                  温和跟进：换段关怀 · 约 5 天后
                </span>
              </div>
            </div>
          </div>

          {/* 描述 */}
          <div className="flex flex-col lg:col-span-6 lg:order-2">
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-olive font-serif text-sm text-parchment">
                叁
              </span>
              <h3 className="font-serif text-2xl font-normal text-espresso">
                会员积分 · 持续长流的默契
              </h3>
            </div>
            <p className="mb-6 font-serif text-sm leading-relaxed text-espresso-soft sm:text-base">
              顾客轻启包裹附卡或门店台卡，档案即随之安然建立，来处清晰可循。
              初至便赠予积分礼，点滴购买皆凝结为值得信赖的会员资产。日后于微商城中从容兑换，所有关怀与回访，皆依循真实的生命周期静静绽放。
            </p>
            <div className="rounded-pebble border-l-4 border-olive bg-parchment-deep p-6 font-serif text-base text-espresso">
              「该出现的时候恰好出现，不该打扰的时候保持深沉的静默。」
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
