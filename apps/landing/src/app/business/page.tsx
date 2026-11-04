import { Suspense } from 'react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import MobileCtaBar from '@/components/MobileCtaBar';
import CtaSection from '@/components/CtaSection';
import Reveal from '@/components/Reveal';
import { UtmCapture } from '@/components/UtmCapture';
import { TrackPageView } from '@/components/TrackPageView';

/**
 * 商业能力全景页（候选版，不动首页）：以「生意链条」组织——
 * 痛点对照 → 全生命周期一张图 → 六大环节 → 客户资产底座 → 客户旅程故事 → 角色 → 差异化 → CTA。
 * 文案口径与 docs/product/business-overview.md 同源；遵守 PRODUCT.md 红线（不出现客户实测类数字）。
 */

export const metadata = {
  title: '商业能力全景 · 如故 Remo',
  description:
    '接得住、聊得好、记得住、看得清——从获客、接待、成交、复购到主动营销与经营决策，私域生意一个系统答完。',
};

/* ---------------- 00 · Hero ---------------- */

function BusinessHero() {
  const stageLinks = [
    { href: '#stage-acquire', label: '获客引流' },
    { href: '#stage-receive', label: '智能接待' },
    { href: '#stage-close', label: '成交转化' },
    { href: '#stage-retain', label: '复购留存' },
    { href: '#stage-reach', label: '主动营销' },
    { href: '#stage-decide', label: '经营决策' },
  ];
  return (
    <section className="bg-grain relative overflow-hidden bg-canvas pb-16 pt-20 lg:pb-20 lg:pt-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
          商业能力全景
        </span>
        <h1 className="mt-4 max-w-4xl text-4xl font-semibold leading-snug text-ink sm:text-5xl lg:text-6xl">
          {/* 断行只允许落在两个短语单元之间，避免孤字（「看得/清。」） */}
          <span className="whitespace-nowrap">接得住，聊得好，</span>
          <span className="whitespace-nowrap">记得住，看得清。</span>
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
          私域生意的六个问题——客户从哪来、谁来接、怎么聊、何时跟、为何再来、赚没赚着——
          一个系统答完。这不是又一套开店工具，是一套会越来越懂你客户的运营系统。
        </p>
        <div className="mt-8 flex flex-wrap gap-2.5">
          {stageLinks.map((s) => (
            <a
              key={s.href}
              href={s.href}
              className="rounded-full bg-accent-tint px-3.5 py-1.5 text-xs font-medium tracking-wide text-accent transition-colors hover:bg-[#dcebff]"
            >
              {s.label}
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- 01 · 四个老大难 ---------------- */

const PAINS = [
  {
    pain: '咨询接不住',
    scene: '客服下班、高峰忙不过来，消息漏回，客户转头就走。',
    answer: 'AI 全自动接待，7×24 在线，该转人工才转。',
    anchor: '#stage-receive',
  },
  {
    pain: '销售水平参差',
    scene: '新人不懂客户、话术凭感觉，销冠的方法带不走。',
    answer: '智能副驾：开口前就认识客户，话术现成、一键发送。',
    anchor: '#stage-close',
  },
  {
    pain: '客户买完就忘',
    scene: '没有记忆、没有复购机制，做成一锤子买卖。',
    answer: '会员终端：客户被「记住」，复购到点自动发生。',
    anchor: '#stage-retain',
  },
  {
    pain: '老板看不清',
    scene: '数据散在各平台，要个答案得等人拉表。',
    answer: '经营洞察：问一句就有答案，日报每天送到。',
    anchor: '#stage-decide',
  },
];

function PainSection() {
  return (
    <section id="pains" className="scroll-mt-24 py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-12 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            01 / 私域的四个老大难
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            每个做私域的商家，都撞过这四堵墙。
          </h2>
        </Reveal>
        <Reveal stagger className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {PAINS.map((p) => (
            <div
              key={p.pain}
              className="flex flex-col rounded-xl border border-canvas-border bg-canvas-card p-7 shadow-card transition-all hover:border-accent/40"
            >
              <h3 className="text-lg font-medium text-ink">{p.pain}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">{p.scene}</p>
              <a
                href={p.anchor}
                className="mt-auto flex min-h-[4.5rem] items-start gap-2 border-t border-canvas-border pt-4 text-sm leading-relaxed text-ink-soft transition-colors hover:text-accent"
              >
                <span className="shrink-0 rounded-full bg-accent-tint px-2.5 py-0.5 font-mono text-xs tracking-wider text-accent">
                  如故
                </span>
                <span>{p.answer}</span>
              </a>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 02 · 全生命周期一张图 ---------------- */

const MAP_STAGES = [
  { no: '01', name: '获客引流', note: '知道客户从哪来' },
  { no: '02', name: '智能接待', note: 'AI 接住每条咨询' },
  { no: '03', name: '成交转化', note: '开口前认识客户' },
  { no: '04', name: '复购留存', note: '被记住就会再来' },
];

function MapSection() {
  return (
    <section id="map" className="scroll-mt-24 bg-canvas-deep py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-12 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            02 / 客户全生命周期
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            从第一次接触到第 N 次复购，一张图走完。
          </h2>
          <p className="mt-4 text-base leading-relaxed text-ink-soft">
            主线四步把客户养起来；主动营销横向触达；所有互动沉淀为客户资产，最终变成经营答案。
          </p>
        </Reveal>

        <Reveal className="rounded-2xl border border-canvas-border bg-canvas-card p-6 shadow-card sm:p-8 lg:p-10">
          {/* 主动营销：横向触达带 */}
          <div className="rounded-xl border border-dashed border-accent/35 bg-accent/5 px-5 py-3.5 text-center">
            <span className="font-mono text-xs tracking-widest text-accent">
              主动营销 · 横向触达
            </span>
            <p className="mt-1 text-sm text-ink-soft">
              大白话圈人 · 计划群发 · 朋友圈任务 · 小红书内容流水线
            </p>
          </div>

          {/* 主线四环节 */}
          <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MAP_STAGES.map((s, i) => (
              <div key={s.no} className="flex items-center gap-3">
                <div className="flex-1 rounded-xl border border-canvas-border bg-canvas px-5 py-4 text-center">
                  <span className="font-mono text-xs tracking-widest text-accent">{s.no}</span>
                  <p className="mt-1 text-base font-medium text-ink">{s.name}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">{s.note}</p>
                </div>
                {i < MAP_STAGES.length - 1 && (
                  <span aria-hidden className="hidden shrink-0 text-ink-muted lg:block">
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* 客户资产底座带 */}
          <div className="mt-6 rounded-xl border border-canvas-border bg-accent-tint/60 px-5 py-3.5 text-center">
            <span className="font-mono text-xs tracking-widest text-accent">客户资产底座</span>
            <p className="mt-1 text-sm text-ink-soft">
              三端统一身份 · 画像 · 记忆——每一次互动都在充值，越用越懂客户
            </p>
          </div>
          <p className="mt-4 text-center text-sm text-ink-muted">
            沉淀的资产，最终流向
            <a
              href="#stage-decide"
              className="mx-1.5 font-medium text-accent underline underline-offset-4"
            >
              经营决策
            </a>
            ——问答、看板、日报，同一口径。
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 03-08 · 六大环节 ---------------- */

type Stage = {
  id: string;
  no: string;
  name: string;
  headline: string;
  pain: string;
  items: Array<{ lead: string; text: string }>;
  strength: string;
  /** 人工边界句（正向绿语义：AI 把决定权交还人） */
  boundary?: string;
};

const STAGES: Stage[] = [
  {
    id: 'stage-acquire',
    no: '03',
    name: '获客引流',
    headline: '知道每一个客户从哪来。',
    pain: '投放花钱不少，客户来了就散；说不清哪个渠道值得加投，好友加上就躺平。',
    items: [
      {
        lead: '渠道活码',
        text: '每个投放渠道一张独立「加好友码」。客户加上的一瞬间，自动记下来源并打标签、分配给对的销售、发一条不尴尬的 AI 欢迎语。',
      },
      {
        lead: '包裹卡回流',
        text: '公域订单随包裹发一张卡，客户扫码输订单号核销领积分、顺手加上专属顾问——公域买的客户，就此变成自己的私域资产。',
      },
      {
        lead: '增长物料',
        text: '一键生成带渠道标识的小程序码物料（包裹卡、门店台卡），哪张卡带来的客户，清清楚楚。',
      },
    ],
    strength:
      '获客不是「加上了好友」就完事——从哪来、归谁管、第一句话说什么，三件事同时自动完成。好友从落地那一刻，就带着完整档案。',
  },
  {
    id: 'stage-receive',
    no: '04',
    name: '智能接待',
    headline: 'AI 7×24 接住每一条咨询。',
    pain: '咨询高峰接不过来；夜间消息没人回；「什么时候发货」回答一百遍。',
    items: [
      {
        lead: '全自动接待',
        text: '懂产品知识（商家自建知识库），查得到订单、积分、物流；每句回答标注知识来源，可验证、不瞎编。',
      },
      {
        lead: '能逼单',
        text: '聊到合适时机，AI 直接把打包好的下单卡片发给客户——从咨询到下单，一条消息完成。',
      },
      {
        lead: '转人工不硬来',
        text: '该人出场才转，交接卡写清她是谁、AI 答了什么、建议怎么接；人工忙忘了，会话自动收回给 AI，客户永远不被晾着。',
      },
      {
        lead: '越用越像你',
        text: '导入品牌历史聊天记录，AI 提炼专属语气风格（正式度、口头禅、禁忌），说话像自家老员工。',
      },
    ],
    strength:
      '接待策略像流程图一样可自定义——先识别意图、再查知识库、再查订单……商家自己就能调，不用改代码。',
  },
  {
    id: 'stage-close',
    no: '05',
    name: '成交转化',
    headline: '让每个销售开口前就认识客户。',
    pain: '销售面对客户全凭感觉；客户画像散在聊天记录里没人看；跟进靠脑子记，忘了就是丢了。',
    items: [
      {
        lead: '智能副驾',
        text: '企微聊天里一键打开驾驶舱：客户画像、禁忌偏好、历史订单、上次聊了什么，一屏看完。',
      },
      {
        lead: '读心',
        text: '把当前对话贴给 AI，立刻读出客户心理——焦虑度、价格敏感度、信任度——和当下判断：先接情绪、给证据、还是收口。',
      },
      {
        lead: '三档话术',
        text: '稳住（先接住情绪）、说清（给依据建信任）、推进（收口成交），销售理解了再用；商品卡、0 元兑换卡一键发进聊天。',
      },
      {
        lead: '销售任务引擎',
        text: '复购到期、转人工待接、手动跟进，自动排期成任务清单；发出一条话术，对应任务自动销单。',
      },
      {
        lead: '门店收银台',
        text: '线下开单 → 顾客扫码支付 → 自动交付确认；专属顾问智能分配、长期粘性绑定，线上线下一个系统管。',
      },
    ],
    strength:
      '每一次发送自动统计归因（话术 / 商品卡 / 兑换卡分头记账），销售真实采纳率成为全公司看得见的北极星——销冠方法被系统放大，而不是流失。',
    boundary: '品质红线：所有发给客户的消息由销售本人确认发出，AI 只建议、绝不代发。',
  },
  {
    id: 'stage-retain',
    no: '06',
    name: '复购留存',
    headline: '客户被记住，就会再来。',
    pain: '成交即终点，客户没有任何回来的理由；除了打折，没有别的召回手段。',
    items: [
      {
        lead: '品牌化会员商城',
        text: '购物车、微信支付、物流跟踪、确认收货完整闭环，加积分商城与等级成长——商家的自有阵地，不是平台店铺。',
      },
      {
        lead: '积分与等级',
        text: '消费得分、公域订单核销得分；等级按累计消费自动成长，「再买一点就升级」客户看得见。',
      },
      {
        lead: '偏好问卷',
        text: '肤质禁忌、喜好、预算档位、使用周期——客户自己告诉你，题目商家可配。客户自报的偏好，比任何算法猜测都准。',
      },
      {
        lead: '服务台「今日为你」',
        text: '复购窗口提醒（按她自己说的使用周期算）、物流动态、顾问动作——打开小程序第一眼，就是「这家店记得我」。',
      },
      {
        lead: '专属顾问 + AI 导购',
        text: '顾问智能分配、粘性绑定、限量换人；商城内 24h AI 导购，查订单、做推荐，答不上转人工。',
      },
    ],
    strength:
      '复购不靠打折，靠记住——同一个「该复购了」的信号，同时推给客户本人（小程序提醒）和销售（侧边栏待办），两端发力。客户越填偏好、越买，系统越懂她。',
  },
  {
    id: 'stage-reach',
    no: '07',
    name: '主动营销',
    headline: 'AI 帮你圈人、帮你写、帮你统计。',
    pain: '朋友圈没人写、群发乱发一通被拉黑、想做小红书没人手——私域的「主动出击」环节最缺人。',
    items: [
      {
        lead: '大白话圈人',
        text: '不用写筛选条件，直接说人话——「最近三个月买过两次精华但没再买的宝妈」——AI 自动圈出人群，人数预估和样本先行确认。',
      },
      {
        lead: '计划群发',
        text: '圈人 → 频控预检（谁能收到、谁被跳过、按销售分布）→ 定时下发 → 员工企微确认发出 → 回执自动统计。群发从赌运气变成有预演、有复盘。',
      },
      {
        lead: '朋友圈流水线',
        text: 'AI 一次写 3 版文案 → 配图 → 下发给指定员工 → 员工一键确认发表 → 谁还没发、客户点赞评论了多少，自动回收成报表。',
      },
      {
        lead: '内容获客流水线',
        text: 'AI 从真实客户记忆找选题（脱敏聚合、自带证据）→ 生成小红书卡片组 → 敏感词合规拦截 → 派发员工，物料页一键复制手动发布。',
      },
      {
        lead: '素材库 · 风格模板',
        text: '品牌素材统一管理，视觉与语气模板内置——新员工发的内容，也像老员工做的。',
      },
    ],
    strength:
      '内容不是凭空编的——选题依据是真实客户记忆，写出来的天然对客户胃口；运营一个人 + AI，就是一条内容流水线。',
    boundary: '所有对外发布由员工本人手动确认：内容生产的规模交给 AI，内容出口的把关留给人。',
  },
  {
    id: 'stage-decide',
    no: '08',
    name: '经营决策',
    headline: '老板问一句，答案自己来。',
    pain: '想知道「上周卖得怎么样」要等运营拉表；数据散在抖音、企微、小程序各处，口径打架。',
    items: [
      {
        lead: '问一句就清楚',
        text: '在管理后台或企微群里直接问——「上周哪个单品卖得最好」「王艳这个客户最近怎么样」——AI 查真实经营数据作答，每一步用了哪些数据，可验证。',
      },
      {
        lead: '每日经营日报',
        text: '营收、订单、复购等核心指标每天自动推送到企微，附 AI 经营叙事——喝咖啡的功夫把生意看一遍。',
      },
      {
        lead: '经营看板',
        text: '私域营收与公域核销分开口径（不虚报、不双算）；来源构成、商品排行、客户增长、门店分解。',
      },
      {
        lead: '运营看板',
        text: '话术采纳率北极星进度、AI 用量与成本笔笔可查、自动动作全程留审计——用了多少 AI、效果如何，全部透明。',
      },
    ],
    strength:
      '问答、看板、日报三方共用同一口径源——永远不会出现「两个页面两个数」。AI 的钱花在哪、自动动作干了什么，笔笔留痕。',
  },
];

function StageSection({ stage, dark }: { stage: Stage; dark: boolean }) {
  return (
    <section
      id={stage.id}
      className={`scroll-mt-24 py-20 lg:py-24 ${dark ? 'bg-canvas-deep' : 'bg-canvas'}`}
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
          {/* 左：痛点 + 能力清单 */}
          <div className="lg:col-span-7">
            <Reveal>
              <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
                {stage.no} / {stage.name}
              </span>
              <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
                {stage.headline}
              </h2>
              <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-ink-muted">
                <span className="shrink-0 rounded-full bg-canvas-deep px-2.5 py-0.5 font-mono text-xs tracking-wider">
                  老大难
                </span>
                <span className="pt-0.5">{stage.pain}</span>
              </p>
            </Reveal>
            <Reveal stagger className="mt-8 space-y-5" as="ul">
              {stage.items.map((it) => (
                <li
                  key={it.lead}
                  className="flex gap-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]"
                >
                  <span
                    aria-hidden
                    className="mt-[0.55rem] h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                  />
                  <span>
                    <strong className="font-medium text-ink">{it.lead}</strong>
                    <span className="text-ink-muted">——</span>
                    {it.text}
                  </span>
                </li>
              ))}
            </Reveal>
          </div>

          {/* 右：强在哪 */}
          <div className="lg:col-span-5">
            <Reveal className="lg:sticky lg:top-28">
              <div className="rounded-2xl border border-accent/25 bg-canvas-card p-7 shadow-card sm:p-8">
                <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
                  强在哪
                </span>
                <p className="mt-3 text-[15px] leading-relaxed text-ink">{stage.strength}</p>
                {stage.boundary && (
                  <p className="mt-4 flex items-start gap-2 rounded-xl bg-signal-soft px-4 py-3 text-sm leading-relaxed text-ink">
                    <span
                      aria-hidden
                      className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-signal"
                    />
                    {stage.boundary}
                  </p>
                )}
              </div>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- 09 · 客户资产底座（墨黑重音段） ---------------- */

function AssetSection() {
  const compounds = [
    { no: '01', name: '接待更准', text: '记忆注入 AI 回复，客户不用重复自己。' },
    { no: '02', name: '话术更对', text: '画像注入话术生成，句句有据。' },
    { no: '03', name: '内容更懂', text: '客户记忆聚合成选题，营销不再盲发。' },
  ];
  return (
    <section id="assets" className="scroll-mt-24 bg-ink py-24 lg:py-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-white/60">
            09 / 客户资产底座
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-canvas sm:text-4xl">
            越用越懂你的客户。
          </h2>
          <p className="mt-4 text-base leading-relaxed text-white/60">
            上面六个环节的每一次互动，都在给这套底座充值。它不在任何一屏的聚光灯下，却决定每一屏的上限。
          </p>
        </Reveal>

        <Reveal stagger className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-white/10 p-7">
            <h3 className="text-lg font-medium text-canvas">统一客户身份</h3>
            <p className="mt-2.5 text-sm leading-relaxed text-white/60">
              微信客服、企业微信、小程序三端的同一位客户自动归并为一人——换渠道不换档案，一个客户一份完整历史。
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 p-7">
            <h3 className="text-lg font-medium text-canvas">画像 + 记忆</h3>
            <p className="mt-2.5 text-sm leading-relaxed text-white/60">
              AI 持续记住每个客户的偏好、禁忌、购买周期、使用场景；人工修正过的记忆，AI
              永不覆盖——人机各司其职。
            </p>
          </div>
        </Reveal>

        <Reveal className="mt-10">
          <p className="font-mono text-xs uppercase tracking-widest text-white/60">
            资产的三次复利
          </p>
          <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-3">
            {compounds.map((c) => (
              <div key={c.no} className="rounded-2xl bg-white/5 p-7">
                <span className="font-mono text-sm tracking-widest text-white/70">{c.no}</span>
                <h3 className="mt-2 text-lg font-medium text-canvas">{c.name}</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/60">{c.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-10 max-w-3xl text-lg leading-relaxed text-canvas sm:text-xl">
            这些资产长在商家自己的实例里——用得越久，系统越不可替代：
            <span className="font-medium">对商家是护城河，对竞品是高墙。</span>
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 10 · 一个客户的完整旅程 ---------------- */

const STORY = [
  {
    no: '01',
    lead: '回流',
    text: '包裹卡写着「扫码领 100 积分」。王艳扫码、输入抖音订单号、积分到账，顺手加了专属顾问小林——系统记下：她来自抖音渠道，归小林管。',
  },
  {
    no: '02',
    lead: '接住',
    text: '当晚 11 点她问客服：「哺乳期能用这个精华吗？」AI 识别出安全顾虑，只给可验证的成分依据；她再问「有没有优惠」，AI 查到她的积分和订单，直接推了搭配下单卡片。',
  },
  {
    no: '03',
    lead: '转人工',
    text: '她犹豫「再想想」，AI 判断该人出场，把交接卡推给小林：她是谁、AI 答了什么、情绪平稳、建议发小样兑换卡。',
  },
  {
    no: '04',
    lead: '成交',
    text: '小林在侧边栏贴上对话——AI 读出「信任偏低」，建议走「说清」档。小林一键生成话术、发出 0 元小样兑换卡。王艳领了小样，下了单。',
  },
  { no: '05', lead: '记住', text: '下单后她在小程序填了偏好——敏感肌、预算 300 档、周期约 45 天。' },
  {
    no: '06',
    lead: '复购',
    text: '45 天后，两个提醒同时发生：王艳的小程序「今日为你」出现复购提醒，小林的待办出现「王艳复购窗口到了」，附建议话术。她复购，积分又涨了一截。',
  },
  {
    no: '07',
    lead: '越懂',
    text: '禁忌、周期、预算沉淀成客户记忆——下次她再开口，AI 和小林都带着这份认知接话。',
  },
  {
    no: '08',
    lead: '看得清',
    text: '第二天早上，老板在企微群里问「上周复购率怎么样」，三秒拿到答案；日报里，王艳这一单已计入复购口径。',
  },
];

function StorySection() {
  return (
    <section id="story" className="scroll-mt-24 bg-canvas py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-12 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            10 / 一个客户的完整旅程
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            王艳，32 岁，敏感肌宝妈。
            <br />
            抖音上买过一次精华。
          </h2>
          <p className="mt-4 text-base leading-relaxed text-ink-soft">
            从公域一个订单，到私域一个越养越值钱的客户——全程人只在成交的关键一步出现。
          </p>
        </Reveal>
        <Reveal stagger className="space-y-0" as="ol">
          {STORY.map((s) => (
            <li
              key={s.no}
              className="grid grid-cols-[3.5rem_5rem_1fr] gap-2 border-b border-canvas-border py-5 sm:grid-cols-[3.5rem_6rem_1fr] sm:gap-4"
            >
              <span className="pt-0.5 font-mono text-sm tracking-widest text-accent">{s.no}</span>
              <span className="pt-0.5 text-[15px] font-medium text-ink">{s.lead}</span>
              <span className="text-sm leading-relaxed text-ink-soft sm:text-[15px]">{s.text}</span>
            </li>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 11 · 五种角色 ---------------- */

const ROLES = [
  { role: '老板', gets: '问一句就有答案；每天自动日报；营收 / 复购 / 成本看板；AI 花费透明。' },
  { role: '运营', gets: '大白话圈人；群发预检与回执；朋友圈任务下发；AI 内容流水线 + 合规检查。' },
  {
    role: '销售 / 顾问',
    gets: '副驾驾驶舱：认识客户、现成话术、商品卡兑换卡、任务清单、待发物料。',
  },
  { role: '客服', gets: '待接入队列 + 接管工作台；AI 扛掉重复问答，人只处理真正需要人的会话。' },
  { role: '顾客', gets: '被「记住」的体验：偏好被尊重、到点有提醒、顾问不换人、积分有回报。' },
];

function RolesSection() {
  return (
    <section id="roles" className="scroll-mt-24 bg-canvas-deep py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-12 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            11 / 五种角色，各得其所
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            一套系统，每个人的工作都变轻。
          </h2>
        </Reveal>
        <Reveal stagger className="space-y-0">
          {ROLES.map((r) => (
            <div
              key={r.role}
              className="flex flex-col gap-2 border-b border-canvas-border py-5 sm:flex-row sm:items-center sm:gap-6"
            >
              <span className="w-fit shrink-0 rounded-full bg-accent-tint px-3.5 py-1 text-xs font-medium tracking-wide text-accent sm:w-32 sm:text-center">
                {r.role}
              </span>
              <p className="text-sm leading-relaxed text-ink-soft sm:text-[15px]">{r.gets}</p>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 12 · 为什么是如故 ---------------- */

const WHYS = [
  {
    title: 'AI 原生，不是外挂',
    text: '17 个 AI 场景（接待、话术、画像、记忆、分群、内容、问答）共享同一底座：模型可换、每场景独立调参、成本统一计量。',
  },
  {
    title: '全链路闭环',
    text: '从加好友到第 N 次复购，获客、接待、成交、留存、营销、决策一个系统走完，数据不断链。',
  },
  {
    title: '客户资产复利',
    text: '用得越久越懂客户；画像、记忆、偏好沉淀在商家自己的实例里，构成迁移壁垒。',
  },
  {
    title: '微信生态全家桶',
    text: '微信客服、企业微信（群发 / 朋友圈 / 活码 / 机器人）、小程序、微信支付官方能力全接入，不走灰色通道。',
  },
  { title: '单实例私有部署', text: '每商家一套：客户数据、聊天记录、AI 配置，都在自己手里。' },
  {
    title: '可交代',
    text: 'AI 动作留执行审计、回答带知识来源、发送永远人工确认——AI 负责规模，人负责把关。',
  },
];

function WhySection() {
  return (
    <section id="why" className="scroll-mt-24 bg-canvas py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-12 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            12 / 为什么是如故
          </span>
          <h2 className="mt-2 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            六个差异化。
          </h2>
        </Reveal>
        <Reveal stagger className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {WHYS.map((w, i) => (
            <div
              key={w.title}
              className="rounded-xl border border-canvas-border bg-canvas-card p-7 shadow-card transition-all hover:border-accent/40"
            >
              <span className="font-mono text-xs tracking-widest text-ink-muted">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-2 text-lg font-medium text-ink">{w.title}</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-ink-soft">{w.text}</p>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- 页面组装 ---------------- */

export default function BusinessPage() {
  return (
    <>
      <Suspense fallback={null}>
        <UtmCapture />
        <TrackPageView />
      </Suspense>
      <Header />
      <main className="w-full flex-1">
        <BusinessHero />
        <PainSection />
        <MapSection />
        {STAGES.map((stage, i) => (
          <StageSection key={stage.id} stage={stage} dark={i % 2 === 1} />
        ))}
        <AssetSection />
        <StorySection />
        <RolesSection />
        <WhySection />
        <CtaSection />
      </main>
      <Footer />
      <MobileCtaBar />
    </>
  );
}
