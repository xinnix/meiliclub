import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import CtaSection from '@/components/CtaSection';

type Scenario = {
  no: string;
  title: string;
  oldWay: string;
  newWay: string[];
  diff: string;
};

const SCENARIOS: Scenario[] = [
  {
    no: '01',
    title: '首购后的「黄金 72 小时」',
    oldWay:
      '用户下单后，加企微，销售群发一句「亲，有活动会通知你」，然后拉进群。用户收到的第一条消息是群公告或优惠券。首购之后，品牌对用户的了解几乎为零。',
    newWay: [
      '抖音订单 / 包裹卡扫码 → OneID 绑定 + 授权 + 加顾问',
      'Agent 根据订单 SKU 自动生成「首用指南」：用法、用量、搭配禁忌、常见反应',
      '顾问欢迎语不是「有优惠」，而是「您买的这款XX，我帮您整理了几点注意」',
      '小程序同步弹出「完善肤质档案」，引导用户补充肤质、过敏史、预算',
    ],
    diff: '老私域首触是「促销通知」，新系统首触是「服务交付」。首购后 72 小时是建立信任的窗口，不是发券的窗口。',
  },
  {
    no: '02',
    title: '成分顾虑 → 顾问式回应',
    oldWay:
      '用户在群里问「这个含酒精吗」，运营回一句「亲，详情页有成分表哦」，或者发一张通用成分图。用户自己去翻，翻完可能就走了。',
    newWay: [
      '用户在小程序搜索「敏感肌」「孕妇可用」，或在企微问「含酒精吗」',
      'Agent 识别为「成分顾虑」意图，调取记忆库：该用户敏感肌、对香精过敏、上次买过温和线',
      '生成回应：「您之前用的XX（温和线）不含酒精，这款比那款多了一个XX成分，浓度更低。如果您对XX不确定，可以先从您用过的XX开始。」',
      '企微侧边栏推给顾问，顾问确认后发送；高信任用户可由 Agent 直接回复',
    ],
    diff: '老私域回答的是「产品问题」，新系统回答的是「你的问题」。同样一句「含酒精吗」，老系统给成分表，新系统给「你用了会不会有事」。',
  },
  {
    no: '03',
    title: '色号犹豫 → 色号匹配辅助',
    oldWay:
      '用户在小程序反复看粉底 / 口红，切换色号，加购又取消。销售不知道，系统也不管。最后用户可能买了，也可能走了。',
    newWay: [
      '触发条件：同一品类下切换色号 ≥3 次，或 AR 试妆未加购',
      'Agent 调取用户肤色数据（如有授权自拍测肤），生成试色对比',
      '小程序内弹出轻量推荐：「根据您的肤色偏暖，XX 色号更自然，试色对比已为您生成」',
      '如果用户未测肤，引导上传自然光自拍，不强制',
      '企微侧边栏提示顾问：「该客户在粉底色号上犹豫，可主动询问」',
    ],
    diff: '老私域在用户犹豫时「不知道」，新系统在用户犹豫时「刚好在」。底妆类目退货率高的核心原因是买错色号，这个场景直接降低退货率。',
  },
  {
    no: '04',
    title: '复购周期临近 → 服务型补货提醒',
    oldWay:
      '系统设置「购买后 90 天发券」，不管用户用没用完，统一群发。用户收到的是「该买新的了」，不是「你需要什么」。',
    newWay: [
      'Agent 根据上次购买日期 + 产品消耗周期，判断精华 / 面霜 / 防晒临近用完',
      '顾问或 Agent 发送：「您上次买的XX大概用2-3个月，最近换季皮肤状态怎么样？如果快用完了，可以帮您看看要不要调整。」',
      '如果用户回应「用完了」或「正好要买」，再进入推荐 / 成交',
      '如果用户无回应，不重复触达，等待下一个自然节点（换季、生日、会员日）',
    ],
    diff: '老私域是「到点发券」，新系统是「到点问一句」。复购从促销驱动变成服务驱动，取关率大幅下降。',
  },
  {
    no: '05',
    title: '售后风险预警 → 人工优先',
    oldWay:
      '用户在群里说「用了过敏」，运营回「亲，可以申请退款哦」，然后走流程。用户可能再也不来了，还会在小红书发一篇避雷帖。',
    newWay: [
      '触发条件：用户在小程序申请退换、在企微提到「过敏」「刺痛」「和描述不符」',
      'Agent 不自动回复，直接标记「高优先级」，推送给人工顾问',
      '调取用户购买记录、产品批次、历史反馈、肤质档案',
      '生成处理建议：是否涉及批次问题、该用户是否敏感肌、是否需要安排皮肤顾问介入',
      '顾问处理完毕后，Agent 记录处理结果到记忆库',
    ],
    diff: '老私域把售后当「流程问题」，新系统把售后当「信任问题」。化妆品售后处理得好，用户可能比没出过问题的用户更忠诚；处理不好，就是永久流失 + 负面口碑。',
  },
  {
    no: '06',
    title: 'KOC 自然生长 → 高质量反馈识别与放大',
    oldWay:
      '用户主动发来好评，运营回个「谢谢亲」，然后没有然后了。或者品牌专门找人写好评，用户一眼看出是广告。',
    newWay: [
      '触发条件：用户在企微主动发来产品使用反馈（文字 / 图片），或在小程序评价区留下高质量评价',
      'Agent 识别内容质量：是否有细节、是否有对比、是否自然',
      '如果质量高：顾问邀请加入品牌 KOC 计划，提供小样 / 新品试用，鼓励在小红书发布',
      '如果质量一般：不打扰，仅记录为正面反馈',
    ],
    diff: '老私域把用户反馈当「客服消息」，新系统把用户反馈当「内容资产」。化妆品用户的真实使用反馈比品牌广告更有说服力，KOC 是自然长出来的，不是硬推出来的。',
  },
  {
    no: '07',
    title: '沉默用户唤醒 → 低打扰事件触发',
    oldWay:
      '用户 3 个月没互动，系统自动群发「好久不见，送您一张券」。用户收到后要么无视，要么删除好友。',
    newWay: [
      '触发条件：超过预期复购周期 1.5 倍未互动，或打开率持续下降',
      'Agent 先判断沉默原因：是价格、效果、服务，还是需求消失',
      '如果是换季节点：发送「换季皮肤容易不稳定，您之前用的XX还适合吗？」',
      '如果是新品上市：发送「您关注的XX品类出了新版，成分比之前更温和」',
      '如果用户无回应，降低频率，不连续群发',
    ],
    diff: '老私域唤醒靠「券」，新系统唤醒靠「由头」。沉默用户需要的不是便宜，是一个重新对话的理由。',
  },
  {
    no: '08',
    title: '跨品类连带 → 基于肤质和场景的方案推荐',
    oldWay: '用户买了精华，销售群发「搭配面霜更配哦，套餐立减50」。用户觉得是推销。',
    newWay: [
      'Agent 根据用户肤质、已购产品、当前季节、历史顾虑，判断是否有连带机会',
      '如果用户是油痘肌、夏天、已买控油精华：推荐清爽型防晒或控油乳液',
      '推荐语不是「套餐立减」，而是「您之前说怕闷痘，这款防晒是清爽型的，和您用的精华不冲突」',
      '如果用户没有相关需求，不推荐',
    ],
    diff: '老私域连带靠「套餐优惠」，新系统连带靠「肤质和场景匹配」。化妆品连带销售的核心不是价格，是「这套方案适合你」。',
  },
];

const SUMMARY: { dim: string; old: string; neo: string }[] = [
  { dim: '首触', old: '促销通知', neo: '服务交付' },
  { dim: '咨询', old: '回答产品问题', neo: '回答「你的问题」' },
  { dim: '犹豫', old: '不知道', neo: '刚好在' },
  { dim: '复购', old: '到点发券', neo: '到点问一句' },
  { dim: '售后', old: '流程问题', neo: '信任问题' },
  { dim: '反馈', old: '客服消息', neo: '内容资产' },
  { dim: '唤醒', old: '靠券', neo: '靠由头' },
  { dim: '连带', old: '套餐优惠', neo: '肤质场景匹配' },
];

export const metadata: Metadata = {
  title: '化妆品行业方案 — 如故 Remo',
  description:
    '8 个化妆品私域典型场景：老私域怎么做 → 新系统怎么做 → 核心差异。老私域在卖货，新系统在做顾问。',
};

export default function SolutionsPage() {
  return (
    <>
      <Header />
      <main className="w-full flex-1">
        {/* 页头 */}
        <section className="bg-grain relative overflow-hidden pb-14 pt-16 lg:pb-20 lg:pt-24">
          <div className="relative z-10 mx-auto max-w-7xl px-6 lg:px-12">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-espresso-muted transition-colors hover:text-terracotta"
            >
              ← 返回首页
            </a>
            <p className="mt-5 font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
              行业方案 · 化妆品私域
            </p>
            <h1 className="mt-3 font-serif text-4xl font-normal leading-[1.25] tracking-tight text-espresso sm:text-5xl">
              老私域在卖货，
              <br />
              <span className="font-light text-terracotta">新系统在做顾问。</span>
            </h1>
            <p className="mt-6 max-w-2xl font-serif text-base leading-relaxed text-espresso-soft sm:text-lg">
              以下 8 个典型场景，均按「老私域怎么做 → 新系统怎么做 → 核心差异」展开。
              化妆品行业买错一次可能永久流失，而避免买错需要的正是一对一的顾问式服务。
            </p>
          </div>
        </section>

        {/* 场景 */}
        <div className="mx-auto flex max-w-7xl flex-col gap-16 px-6 pb-24 lg:px-12">
          {SCENARIOS.map((s) => (
            <section key={s.no} className="border-t border-parchment-border pt-10">
              <div className="mb-8 flex items-baseline gap-4">
                <span className="font-mono text-sm font-semibold text-terracotta">{s.no}</span>
                <h2 className="font-serif text-2xl font-normal tracking-tight text-espresso sm:text-3xl">
                  {s.title}
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                {/* 老私域 */}
                <div className="rounded-pebble-sm border border-parchment-border bg-parchment-deep p-6">
                  <span className="font-mono text-[11px] uppercase tracking-widest text-espresso-muted">
                    老私域怎么做
                  </span>
                  <p className="mt-3 text-sm leading-relaxed text-espresso-muted">{s.oldWay}</p>
                </div>

                {/* 新系统 */}
                <div className="shadow-editorial rounded-pebble-sm border border-parchment-border bg-parchment-card p-6">
                  <span className="font-mono text-[11px] uppercase tracking-widest text-olive">
                    新系统怎么做
                  </span>
                  <ul className="mt-3 flex flex-col gap-2.5">
                    {s.newWay.map((step) => (
                      <li
                        key={step}
                        className="flex gap-2.5 text-sm leading-relaxed text-espresso-soft"
                      >
                        <span
                          aria-hidden
                          className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-olive"
                        />
                        {step}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <blockquote className="mt-6 border-l-2 border-terracotta/60 pl-4 font-serif text-sm leading-relaxed text-espresso-soft sm:text-base">
                <strong className="font-medium text-terracotta">核心差异：</strong>
                {s.diff}
              </blockquote>
            </section>
          ))}
        </div>

        {/* 共性差异总结 */}
        <section className="bg-parchment-deep/60 py-20">
          <div className="mx-auto max-w-7xl px-6 lg:px-12">
            <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
              共性差异
            </span>
            <h2 className="mt-2 mb-8 font-serif text-3xl font-normal tracking-tight text-espresso">
              8 个场景，同一件事。
            </h2>
            <div className="shadow-editorial overflow-x-auto rounded-pebble-sm border border-parchment-border bg-parchment-card">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead>
                  <tr className="border-b border-parchment-border font-serif text-xs text-espresso-muted">
                    <th className="px-6 py-4 font-medium">维度</th>
                    <th className="px-6 py-4 font-medium">老私域</th>
                    <th className="px-6 py-4 font-medium text-olive">新系统</th>
                  </tr>
                </thead>
                <tbody>
                  {SUMMARY.map((row) => (
                    <tr key={row.dim} className="border-b border-parchment-border/60 last:border-0">
                      <td className="px-6 py-3.5 font-serif font-medium text-espresso">
                        {row.dim}
                      </td>
                      <td className="px-6 py-3.5 text-espresso-muted">{row.old}</td>
                      <td className="px-6 py-3.5 font-serif font-medium text-olive">{row.neo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-6 font-serif text-sm leading-relaxed text-espresso-muted sm:text-base">
              一句话：老私域在「卖货」，新系统在「做顾问」。避免买错需要的，正是一对一的顾问式服务。
            </p>
          </div>
        </section>

        <CtaSection />
      </main>
      <Footer />
    </>
  );
}
