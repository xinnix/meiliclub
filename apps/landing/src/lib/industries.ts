import type { RecallTier } from '@/lib/roi';

/**
 * 行业模板层——只预设「这一行的输入」，不动算式。
 *
 * 算式假设（AI_HANDLED_SHARE / HUMAN_MONTHLY_CAPACITY / RECALL_RATES）刻意
 * 全局统一、不因行业调整（roi.ts 红线：禁止为让数字好看而调参）。
 * 行业差异只存在于：预设参数、痛点叙事、口径注。
 *
 * 文案红线：痛点机制句必须对应首页 HighlightsSection 真实存在的能力，
 * 禁止无中生有；禁用「客户实测」「平均提升 X%」「高达」。
 */

export interface IndustryPain {
  /** 这一行常见的账 */
  pain: string;
  /** 如故的机制对应 */
  remedy: string;
}

export interface IndustryProfile {
  key: string;
  label: string;
  /** 一句行业定位 */
  tagline: string;
  /** 滑杆预设：该行业腰部店铺的典型经营参数，供快速代入 */
  defaults: { agents: number; salary: number; inquiries: number; aov: number; orders: number };
  recallTierDefault: RecallTier;
  pains: IndustryPain[];
  /** 行业口径一句话 */
  note: string;
}

export const INDUSTRIES: IndustryProfile[] = [
  {
    key: 'beauty',
    label: '美妆',
    tagline: '咨询密、专业门槛高，复购押在空瓶周期上。',
    defaults: { agents: 3, salary: 6000, inquiries: 5000, aov: 300, orders: 1500 },
    recallTierDefault: 'conservative',
    pains: [
      {
        pain: '成分、肤质咨询专业门槛高，新手客服接不住。',
        remedy: 'AI 客服挂商品知识库答标准问题，答不准的带着客户档案转人工。',
      },
      {
        pain: '色号、肤质买错一次，可能永久流失。',
        remedy: '侧边栏把客户档案、历史购买、应答草稿递到顾问手边。',
      },
      {
        pain: '空瓶周期到了没人提醒，复购静默流失。',
        remedy: '按消耗周期触发服务型回访——先问用得怎么样，再谈补货。',
      },
    ],
    note: '预设取美妆腰部店铺典型参数：客单偏高、咨询密集、空瓶周期约 2–3 个月。',
  },
  {
    key: 'mom',
    label: '母婴',
    tagline: '焦虑型咨询不分昼夜，月龄节点最见真章。',
    defaults: { agents: 3, salary: 5500, inquiries: 6000, aov: 200, orders: 2000 },
    recallTierDefault: 'conservative',
    pains: [
      {
        pain: '新手爸妈的焦虑咨询不分昼夜，深夜没人接。',
        remedy: 'AI 夜间、高峰、节假日也在接，标准问题即时回应。',
      },
      {
        pain: '月龄、段位切换的节点，最容易被竞品截胡。',
        remedy: '按月龄档案，在切换节点前先递上服务而非促销。',
      },
      {
        pain: '过敏、不适这类问题答错就是事故。',
        remedy: '高风险问题自动转人工，并带上完整购买与反馈记录。',
      },
    ],
    note: '预设取母婴腰部店铺典型参数：决策重、咨询长，段位随月龄推进。',
  },
  {
    key: 'apparel',
    label: '服装',
    tagline: '尺码重复问，换季看脉冲，旺季用工坐过山车。',
    defaults: { agents: 4, salary: 5500, inquiries: 8000, aov: 250, orders: 2500 },
    recallTierDefault: 'conservative',
    pains: [
      {
        pain: '尺码咨询占大头，答案却高度重复。',
        remedy: 'AI 挂尺码表与版型说明直接答，顾问只接复杂的。',
      },
      {
        pain: '换季上新靠群发，发一次掉一批好友。',
        remedy: '换季节点服务型触达：「您上次那件，今年新款到了。」',
      },
      {
        pain: '旺季临时工：招得急、训得贵、走得快。',
        remedy: '标准咨询 AI 承担，旺季不必同比加人加培训。',
      },
    ],
    note: '预设取服装腰部店铺典型参数：咨询量随上新与换季波动明显。',
  },
  {
    key: 'snack',
    label: '零食',
    tagline: '高频低客单，订单量大，复购靠节奏不靠券。',
    defaults: { agents: 2, salary: 5000, inquiries: 3000, aov: 70, orders: 3000 },
    recallTierDefault: 'conservative',
    pains: [
      {
        pain: '订单量大，查单催发吞掉大半人力。',
        remedy: 'AI 直接承接查单、催发、售后进度这类标准查询。',
      },
      {
        pain: '复购高频，却全靠优惠券哄着。',
        remedy: '按消耗节奏回访「快吃完了吧」，复购从促销驱动变服务驱动。',
      },
      {
        pain: '客户买过什么，销售记不住。',
        remedy: '侧边栏呈现购买历史，尝新与组合推荐有据可依。',
      },
    ],
    note: '预设取零食腰部店铺典型参数：客单低、频次高，咨询以查单催发为主。',
  },
];

export type IndustryKey = (typeof INDUSTRIES)[number]['key'];
