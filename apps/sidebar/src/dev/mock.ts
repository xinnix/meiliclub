/**
 * dev 预览 mock 数据（#/dev 入口，仅开发构建生效）：
 * 企微 JS-SDK 环境本地进不了主面板，这里给全量假数据渲染两个 Tab，
 * 用于截图验收视觉。路径路由表由 http.ts devRespond 调用。
 *
 * 数据集：默认 = 罗丽芬世界观（Lily 主理人 · 王艳主线，与 seed-luolifen.sql 对齐，
 * 供 marketing/customer-journey 客户旅程物料截图）；?brand=legacy = 旧中性数据集。
 * 变体：?state=follow 去掉转人工任务（看普通「现在」态）。
 */
import type { ProfileResponse, MemoryBrief, OrderBrief, TagItem } from '../api/profile';
import type { CopilotTaskBrief } from '../api/tasks';
import { DEV_EXTERNAL_USERID } from '../api/http';
import type { ProductBrief, ProductCard } from '../api/products';
import type { CouponTemplateBrief, IssueCouponResult } from '../api/coupons';
import type { MaterialBrief, MaterialDetail } from '../api/materials';

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

const isLegacy = (() => {
  try {
    return new URLSearchParams(window.location.search).get('brand') === 'legacy';
  } catch {
    return false;
  }
})();

/** SVG 占位图（品牌渐变 + 序号），离线可渲染 */
function ph(i: number, label: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#45A6FF"/><stop offset="1" stop-color="#0064D2"/></linearGradient></defs><rect width="600" height="800" fill="url(#g)"/><text x="50%" y="46%" font-size="220" fill="rgba(255,255,255,0.92)" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif">${i}</text><text x="50%" y="72%" font-size="40" fill="rgba(255,255,255,0.85)" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ══════════════════ 罗丽芬数据集（默认，对齐 seed-luolifen.sql 王艳主线）══════════════════

const tags: TagItem[] = [
  { name: '复购常客', source: 'BEHAVIOR', at: daysAgo(3) },
  { name: '高客单价', source: 'BEHAVIOR', at: daysAgo(3) },
  { name: '偏好·保湿修护', source: 'BEHAVIOR', at: daysAgo(10) },
  { name: 'Lily 直播间', source: 'CHANNEL', refId: 'ch-lily', at: daysAgo(120) },
  { name: '会员日直播', source: 'LIVECODE', refId: 'lc-live', at: daysAgo(45) },
  { name: '宝妈·哺乳期', source: 'MANUAL', at: daysAgo(90) },
  { name: '朋友圈投放', source: 'CHANNEL', refId: 'ch-moments', at: daysAgo(60) },
];

const memories: MemoryBrief[] = [
  {
    id: 'm1',
    type: 'TABOO',
    subject: '哺乳期红线',
    content: '哺乳期禁推高浓度酸类、视黄醇等高活性功效产品，以温和保湿为主，遵产科医生意见',
    confidence: 0.97,
    weight: 5,
    status: 'ACTIVE',
    locked: true,
    excerpt: '我现在哺乳期，功效猛的先别给我推',
    sourceType: 'profile_run',
    createdAt: daysAgo(90),
    note: null,
    updatedAt: daysAgo(30),
  },
  {
    id: 'm2',
    type: 'TABOO',
    subject: '肤质',
    content: '敏感肌，换新品前必须先小面积试用 24 小时',
    confidence: 0.9,
    weight: 5,
    status: 'ACTIVE',
    locked: false,
    excerpt: '我是敏感肌，别直接给我换新品',
    sourceType: 'profile_run',
    createdAt: daysAgo(55),
    note: null,
    updatedAt: daysAgo(28),
  },
  {
    id: 'm3',
    type: 'PREFERENCE',
    subject: '质地',
    content: '偏好清爽不粘腻的乳液质地，讨厌厚重面霜',
    confidence: 0.88,
    weight: 4,
    status: 'ACTIVE',
    locked: false,
    excerpt: '厚重的面霜我不喜欢，粘腻的都不用',
    sourceType: 'profile_run',
    createdAt: daysAgo(45),
    note: null,
    updatedAt: daysAgo(20),
  },
  {
    id: 'm4',
    type: 'PREFERENCE',
    subject: '价格带',
    content: '心理价位 300-500 元，认罗丽芬正品授权链路',
    confidence: 0.75,
    weight: 4,
    status: 'NEEDS_REVIEW',
    locked: false,
    excerpt: '太便宜的怕假，正品三百到五百都能接受',
    sourceType: 'profile_run',
    createdAt: daysAgo(10),
    note: null,
    updatedAt: daysAgo(5),
  },
  {
    id: 'm5',
    type: 'CYCLE',
    subject: '补货周期',
    content: '芙蓉霜约 45 天用完一次，适合按周期提醒复购',
    confidence: 0.85,
    weight: 3,
    status: 'ACTIVE',
    locked: false,
    excerpt: null,
    sourceType: 'profile_run',
    createdAt: daysAgo(40),
    note: null,
    updatedAt: daysAgo(12),
  },
  {
    id: 'm6',
    type: 'CONTEXT',
    subject: '家庭',
    content: '宝宝 6 个月，哺乳期；母婴节套组是好的切入点',
    confidence: 0.8,
    weight: 3,
    status: 'ACTIVE',
    locked: false,
    excerpt: '宝宝六个月了，最近带娃没空护肤',
    sourceType: 'profile_run',
    createdAt: daysAgo(70),
    note: null,
    updatedAt: daysAgo(40),
  },
  {
    id: 'm7',
    type: 'HISTORY',
    subject: '售后',
    content: '8 月曾因物流慢投诉过一次，发货后要主动同步单号',
    confidence: 0.92,
    weight: 3,
    status: 'ACTIVE',
    locked: true,
    excerpt: null,
    sourceType: 'manual',
    createdAt: daysAgo(240),
    note: '人工记录：客服团队复盘后锁定',
    updatedAt: daysAgo(180),
  },
  {
    id: 'm8',
    type: 'AUTHORIZATION',
    subject: '回访',
    content: '同意每周三晚 8 点后微信回访（带娃时段除外）',
    confidence: 0.9,
    weight: 3,
    status: 'ACTIVE',
    locked: false,
    excerpt: '周三晚上八点以后可以，其他时间在带娃',
    sourceType: 'profile_run',
    createdAt: daysAgo(30),
    note: null,
    updatedAt: daysAgo(15),
  },
];

const orders: OrderBrief[] = [
  {
    id: 'o1',
    orderNo: 'WS2026092000123',
    status: 'COMPLETED',
    totalAmountFen: 32800,
    productName: '圣迪妮尔 芙润安瓶精华 30ml',
    category: '保湿修护',
    source: 'MINIAPP',
    createdAt: daysAgo(52),
    paidAt: daysAgo(52),
  },
  {
    id: 'o2',
    orderNo: 'WS20261109KF0001',
    status: 'PAID',
    totalAmountFen: 79800,
    productName: '圣迪妮尔 润透保湿套组',
    category: '保湿修护',
    source: 'KF_SESSION',
    createdAt: daysAgo(2),
    paidAt: daysAgo(2),
  },
  {
    id: 'o3',
    orderNo: 'WS2026111000789',
    status: 'PENDING',
    totalAmountFen: 16800,
    productName: '葛林若 优能洁面乳 110g',
    category: '基础护理',
    source: 'MINIAPP',
    createdAt: daysAgo(1),
    paidAt: null,
  },
  {
    id: 'o4',
    orderNo: 'WS2026111000032',
    status: 'COMPLETED',
    totalAmountFen: 0,
    productName: null,
    category: '礼品',
    source: 'POINTS_REDEEM',
    createdAt: daysAgo(5),
    paidAt: daysAgo(5),
  },
];

const profile: ProfileResponse = {
  member: { userId: 'dev-member', corpId: 'dev-corp' },
  external: { userName: '王艳', avatarUrl: null, isFollow: true },
  contact: {
    id: 'dev-contact',
    nickname: '王艳',
    avatarUrl: null,
    intentLevel: 'HIGH',
    status: 'ACTIVE',
    profileSummary:
      '32 岁敏感肌宝妈（哺乳期），长期回购保湿修护类，偏好清爽质地，心理价位三百到五百，认罗丽芬正品授权链路；哺乳期禁推高活性功效产品是红线；芙蓉霜约 45 天补货周期，近期进入窗口期。',
    profilePoints: [
      { text: '哺乳期禁推高活性功效产品，以温和保湿为主（遵医嘱）', weight: 5, at: daysAgo(30) },
      { text: '敏感肌，换新品前必须先小面积试用 24 小时', weight: 5, at: daysAgo(28) },
      { text: '心理价位 300-500 元，认罗丽芬正品授权链路', weight: 4, at: daysAgo(5) },
      { text: '偏好清爽不粘腻的乳液质地，讨厌厚重面霜', weight: 4, at: daysAgo(20) },
      { text: '芙蓉霜约 45 天用完一次，近期进入补货窗口期', weight: 3, at: daysAgo(12) },
      { text: '宝宝 6 个月，母婴节套组是好的切入点', weight: 3, at: daysAgo(40) },
      { text: '吃专业科普不吃硬广，沟通风格直爽', weight: 3, at: daysAgo(2) },
    ],
    profileUpdatedAt: daysAgo(0.2),
    profileLocked: false,
  },
  tags,
  memories,
  orders,
  stats: {
    totalOrders: 7,
    paidOrders: 6,
    totalPaidAmountFen: 129600,
    pointsBalance: 1247,
    firstOrderAt: daysAgo(300),
    lastOrderAt: daysAgo(2),
  },
  recentMessages: [
    { role: 'customer', content: '套组什么时候到呀', createdAt: daysAgo(1) },
    {
      role: 'assistant',
      content: '今天顺丰已揽收，单号我发您～到了先看用法叮嘱',
      createdAt: daysAgo(1),
    },
    { role: 'customer', content: '哺乳期安瓶精华也能用吧？', createdAt: daysAgo(1) },
    {
      role: 'assistant',
      content: '可以的，隔天晚上一次就好；有刺痛先停拍给我',
      createdAt: daysAgo(1),
    },
    { role: 'note', content: '顾客在抖音私信问了会员日活动', createdAt: daysAgo(2) },
    { role: 'customer', content: '价格能不能再便宜点，别家看着也有', createdAt: daysAgo(3) },
    {
      role: 'assistant',
      content: '姐咱们是罗丽芬官方授权+假一赔十，这个别家给不了',
      createdAt: daysAgo(3),
    },
  ],
};

const tasks: CopilotTaskBrief[] = [
  {
    id: 't1',
    taskType: 'REPURCHASE',
    taskLabel: '复购跟进',
    title: '复购跟进 · 葛林若 出水芙蓉霜 50g',
    triggerAt: daysAgo(1),
    contactNickname: '王艳',
    contactExternalUserId: DEV_EXTERNAL_USERID,
    orderNo: 'WS20261012MA0003',
    productName: '葛林若 出水芙蓉霜',
    totalAmountFen: 49800,
    fulfilledAt: daysAgo(30),
    suggestText:
      '王姐，出水芙蓉霜用到现在差不多见底了吧？您的肤质反馈一直很好，这次会员日有返场价，要不要顺手备一瓶？',
  },
  {
    id: 't2',
    taskType: 'ESCALATION',
    taskLabel: '转人工接待',
    title: 'AI 转人工：哺乳期安全顾虑＋价格犹豫',
    triggerAt: daysAgo(0.1),
    contactNickname: '王艳',
    contactExternalUserId: DEV_EXTERNAL_USERID,
    targetReason: 'SKILLS',
    escalationReason: '顾客追问哺乳期产品安全，触发安全红线',
    summary: {
      customerDemand: '哺乳期能不能用芙修因芙蓉霜，预算有顾虑',
      aiAnswered: '已给安全边界与温和方案，未替医生下结论',
      emotion: '平静，偏犹豫',
      keyMemory: ['哺乳期禁推高活性功效产品', '敏感肌需先小面积试用'],
      suggestedAction: '发送成分检测报告＋分步方案，先建信任不逼单',
    },
  },
  {
    id: 't3',
    taskType: 'FOLLOW_UP',
    taskLabel: '手动跟进',
    title: 'Momo 说周末到店自提保湿霜，记得提前备货',
    triggerAt: daysAgo(0.5),
    contactNickname: 'Momo',
    contactExternalUserId: 'wm-demo-momo',
    note: '周末到店自提黛昂丝舒润保湿霜，提前备货并准备小样',
    suggestText:
      'Momo 姐，您说周末到店自提的舒润保湿霜我已经帮您备好了，到店报手机号就能拿，再送您两片安瓶面膜小样，周末见～',
  },
];

const products: ProductBrief[] = [
  {
    id: 'p1',
    name: '圣迪妮尔 芙润安瓶精华 30ml',
    priceFen: 32800,
    slug: 'shengdiniel-hydra-ampoule',
    category: '保湿修护',
  },
  {
    id: 'p2',
    name: '圣迪妮尔 润透保湿套组',
    priceFen: 79800,
    slug: 'shengdiniel-moist-set',
    category: '保湿修护',
  },
  {
    id: 'p3',
    name: '葛林若 出水芙蓉霜 50g',
    priceFen: 49800,
    slug: 'glingluo-lotus-cream',
    category: '明星单品',
  },
  {
    id: 'p4',
    name: '葛林若 优能洁面乳 110g',
    priceFen: 16800,
    slug: 'glingluo-cleanser',
    category: '基础护理',
  },
  {
    id: 'p5',
    name: '黛昂丝 焕颜安瓶面膜 5 片装',
    priceFen: 22800,
    slug: 'daiangsi-ampoule-mask',
    category: '安瓶面膜',
  },
];

const productCard = (id: string, title: string): ProductCard => ({
  appid: 'wx-dev-appid',
  title,
  imgUrl: ph(1, title),
  page: 'pages/product/detail.html?id=' + id,
});

const couponTemplates: CouponTemplateBrief[] = [
  {
    id: 'ct1',
    name: '老客专属 · 芙润安瓶精华 50 元券',
    validDays: 30,
    totalCount: 100,
    issuedCount: 63,
    remaining: 37,
    product: { id: 'p1', name: '圣迪妮尔 芙润安瓶精华 30ml', priceFen: 32800, coverImage: null },
  },
  {
    id: 'ct2',
    name: '焕新礼遇 · 润透保湿套组体验券',
    validDays: 14,
    totalCount: null,
    issuedCount: 12,
    remaining: null,
    product: { id: 'p2', name: '圣迪妮尔 润透保湿套组', priceFen: 79800, coverImage: null },
  },
];

const materials: MaterialBrief[] = [
  {
    id: 'mt1',
    title: '敏感肌换季维稳攻略（图文）',
    channel: 'XHS',
    contentType: 'IMAGE_TEXT',
    imageCount: 4,
    updatedAt: daysAgo(2),
  },
  {
    id: 'mt2',
    title: '哺乳期护肤指南：哪些能继续，哪些先停（纯文案）',
    channel: 'XHS',
    contentType: 'TEXT',
    imageCount: 0,
    updatedAt: daysAgo(6),
  },
];

const materialDetail = (id: string): MaterialDetail => ({
  id,
  title: materials[0].title,
  channel: 'XHS',
  contentType: 'IMAGE_TEXT',
  titleOptions: [
    '敏感肌换季烂脸？院线顾问教我 3 步维稳',
    '换季敏感肌自救指南｜第 2 步 90% 的人做错了',
    '秋风一起脸就刺痛？这份维稳清单快收好',
  ],
  body:
    '姐妹们，一到换季脸就开始闹脾气：泛红、刺痛、爆皮全来了😭\n' +
    '作为 8 年敏感肌，我的维稳三步法分享给你们：\n' +
    '1️⃣ 精简护肤：停掉所有功效型，只留温和清洁+修护保湿\n' +
    '2️⃣ 屏障修护：选含神经酰胺的保湿霜，睡前厚涂锁水\n' +
    '3️⃣ 防晒不能停：物理防晒优先，出门戴帽子打伞\n' +
    '坚持两周，脸真的会回来！评论区蹲你们的换季护肤难题👇',
  hashtags: ['敏感肌', '换季护肤', '屏障修护', '护肤攻略', '干皮救星'],
  publishNotes: '发布时间建议工作日 12:00 或 21:00；封面用第 1 张（泛红对比图点击率最高）。',
  aiGenerated: true,
  disclaimer: '成分表述已按知识库校对',
  images: [1, 2, 3, 4].map((i) => ({
    id: `img${i}`,
    url: ph(i, i === 1 ? '封面 · 泛红对比' : '步骤 ' + (i - 1)),
    caption: i === 1 ? '封面：换季泛红对比' : `维稳第 ${i - 1} 步`,
  })),
});

// ══════════════════ 旧中性数据集（?brand=legacy 回退用）══════════════════

const legacyTags: TagItem[] = [
  { name: '复购常客', source: 'BEHAVIOR', at: daysAgo(3) },
  { name: '高客单价', source: 'BEHAVIOR', at: daysAgo(3) },
  { name: '偏好·精华类', source: 'BEHAVIOR', at: daysAgo(10) },
  { name: '抖音主页引流', source: 'CHANNEL', refId: 'ch-dy', at: daysAgo(120) },
  { name: '39 节活码', source: 'LIVECODE', refId: 'lc-39', at: daysAgo(95) },
  { name: '朋友圈投放', source: 'CHANNEL', refId: 'ch-moments', at: daysAgo(60) },
  { name: '会员日直播', source: 'LIVECODE', refId: 'lc-live', at: daysAgo(45) },
];

const legacyMemories: MemoryBrief[] = memories.map((m) =>
  m.id === 'm1'
    ? {
        ...m,
        subject: '过敏原',
        content: '对山椒素过敏，严禁推荐含刺激成分的精华',
        excerpt: '我对山椒素过敏，上次用了就红肿',
      }
    : m.id === 'm6'
      ? {
          ...m,
          content: '有 6 岁女儿，母亲节母子套装是好切入点',
          excerpt: '我女儿六岁了，最近老是抢我的精华用',
        }
      : m,
);

const legacyOrders: OrderBrief[] = [
  { ...orders[0], productName: '山椒素修护精华 30ml', category: '精华' },
  {
    ...orders[1],
    orderNo: 'W2026100200456',
    productName: '玻尿酸安瓶面膜 ×2 盒',
    category: '面膜',
    totalAmountFen: 52800,
    createdAt: daysAgo(21),
    paidAt: daysAgo(21),
  },
  {
    ...orders[2],
    orderNo: 'W2026101000789',
    productName: '氨基酸洁颜蜜',
    category: '清洁',
    totalAmountFen: 26900,
  },
  orders[3],
];

const legacyProfile: ProfileResponse = {
  ...profile,
  tags: legacyTags,
  memories: legacyMemories,
  orders: legacyOrders,
  stats: {
    ...profile.stats,
    totalPaidAmountFen: 238000,
    pointsBalance: 860,
    lastOrderAt: daysAgo(21),
  },
  contact: {
    ...profile.contact,
    profileSummary:
      '32 岁敏感肌宝妈，长期回购精华类，偏好清爽质地，心理价位三百到五百；对山椒素过敏是红线，推荐前必查禁忌；近期进入补货窗口期，在意正品与物流时效。',
    profilePoints: [
      { text: '对山椒素过敏，严禁推荐含刺激成分的精华', weight: 5, at: daysAgo(30) },
      ...profile.contact.profilePoints.slice(2),
    ],
  },
  recentMessages: [
    { role: 'customer', content: '上次那个精华用完了，这次有活动吗？', createdAt: daysAgo(1) },
    { role: 'assistant', content: '有的姐，这次会员日精华第二件半价～', createdAt: daysAgo(1) },
    { role: 'customer', content: '我皮肤敏感，和上次那个成分一样吗', createdAt: daysAgo(1) },
    { role: 'assistant', content: '一样的配方，无添加刺激成分，您放心～', createdAt: daysAgo(1) },
    { role: 'note', content: '顾客在抖音私信问了孕妇能不能用', createdAt: daysAgo(2) },
    ...profile.recentMessages.slice(5),
  ],
};

const legacyTasks: CopilotTaskBrief[] = [
  {
    ...tasks[0],
    title: '复购跟进 · 玻尿酸安瓶面膜 ×2 盒',
    orderNo: 'W2026100200456',
    productName: '玻尿酸安瓶面膜',
    totalAmountFen: 52800,
    fulfilledAt: daysAgo(21),
    suggestText:
      '姐，您 10 月初囤的安瓶面膜差不多该见底了吧？这次会员日同款第二件半价，' +
      '敏感肌温和配方您也用惯了，要不要趁活动补两盒？我帮您留两盒哈～',
  },
  {
    ...tasks[1],
    title: 'AI 转人工：价格异议 + 安全顾虑',
    escalationReason: '顾客连续追问孕妇可用性，触发安全红线',
    summary: {
      customerDemand: '怀孕 2 个月，问山椒素精华孕妇能不能继续用',
      aiAnswered: '已建议暂停使用并承诺提供成分表，未做医学结论',
      emotion: '焦虑，担心影响胎儿',
      keyMemory: ['过敏原：对山椒素过敏', '敏感肌需先小样试用'],
      suggestedAction: '发送官方成分检测报告 + 建议咨询产科医生，勿做医学承诺',
    },
  },
  {
    ...tasks[2],
    title: '李静说周末到店自提，记得提前备货',
    contactNickname: '李静',
    contactExternalUserId: 'wm-demo-lijing',
    note: '周末到店自提神经酰胺面霜，提前备货并准备小样',
    suggestText:
      '静姐，您说周末到店自提的神经酰胺面霜我已经帮您备好了，' +
      '到店报手机号就能拿，再送您两片安瓶面膜小样，周末见～',
  },
];

const legacyProducts: ProductBrief[] = [
  {
    id: 'p1',
    name: '山椒素修护精华 30ml',
    priceFen: 39900,
    slug: 'capsaicin-serum',
    category: '精华',
  },
  {
    id: 'p2',
    name: '玻尿酸安瓶面膜（5 片装）',
    priceFen: 26400,
    slug: 'ha-mask',
    category: '面膜',
  },
  { id: 'p3', name: '氨基酸温和洁颜蜜', priceFen: 26900, slug: 'amino-cleanser', category: '清洁' },
  {
    id: 'p4',
    name: '神经酰胺屏障面霜 50g',
    priceFen: 45800,
    slug: 'ceramide-cream',
    category: '面霜',
  },
  {
    id: 'p5',
    name: '烟酰胺身体乳 200ml',
    priceFen: 15900,
    slug: 'nia-body-lotion',
    category: '身体护理',
  },
];

const legacyCouponTemplates: CouponTemplateBrief[] = [
  {
    id: 'ct1',
    name: '老客专属 · 精华 50 元券',
    validDays: 30,
    totalCount: 100,
    issuedCount: 63,
    remaining: 37,
    product: { id: 'p1', name: '山椒素修护精华 30ml', priceFen: 39900, coverImage: null },
  },
  {
    id: 'ct2',
    name: '会员日 · 面膜买一送一券',
    validDays: 14,
    totalCount: null,
    issuedCount: 12,
    remaining: null,
    product: { id: 'p2', name: '玻尿酸安瓶面膜（5 片装）', priceFen: 26400, coverImage: null },
  },
];

const legacyMaterials: MaterialBrief[] = [
  materials[0],
  {
    id: 'mt2',
    title: '山椒素精华成分党拆解（纯文案）',
    channel: 'XHS',
    contentType: 'TEXT',
    imageCount: 0,
    updatedAt: daysAgo(6),
  },
];

/** dev 预览态切换：?state=follow 去掉转人工（看普通「现在」+ 生成按钮）；默认全量 */
const DEV_STATE = (() => {
  try {
    return new URLSearchParams(window.location.search).get('state');
  } catch {
    return null;
  }
})();

/** 数据集选择：默认罗丽芬，?brand=legacy 回退旧中性口径 */
const DS = isLegacy
  ? {
      profile: legacyProfile,
      tasks: legacyTasks,
      products: legacyProducts,
      couponTemplates: legacyCouponTemplates,
      materials: legacyMaterials,
      materialDetail: (id: string): MaterialDetail => ({
        ...materialDetail(id),
        title: legacyMaterials[0].title,
      }),
      followupText: '姐，上次的面膜用得还顺吗？这周到货了一批新批次，老客户优先留～',
    }
  : {
      profile,
      tasks,
      products,
      couponTemplates,
      materials,
      materialDetail,
      followupText:
        '王姐，套组到手了吧～第一周芙蓉霜早晚薄涂、安瓶隔天用，有任何不舒服随时拍给我。',
    };

/**
 * mock 路由表：按去 query 的 path 匹配；未覆盖返回 undefined（http 层报错）
 */
export function devMock(path: string, body?: unknown): unknown {
  const p = path.split('?')[0];
  if (p === '/sidebar/profile') return DS.profile;
  if (p === '/sidebar/tasks') {
    return DEV_STATE === 'follow' ? DS.tasks.filter((t) => t.taskType !== 'ESCALATION') : DS.tasks;
  }
  if (p === '/sidebar/profile/update') {
    return {
      summary: DS.profile.contact.profileSummary,
      profileUpdatedAt: new Date().toISOString(),
      skippedReason: null,
    };
  }
  if (p === '/sidebar/products') return DS.products;
  if (p === '/sidebar/intent') {
    return {
      category: 'OBJECTION_PRICE',
      psychology: { anxiety: 0.65, priceSensitivity: 0.82, trust: 0.41 },
      generationId: 'dev-gen-' + Date.now(),
      pushHint: { type: 'COUPON', reason: '价格敏感，适合带张会员日券' },
      cached: false,
    };
  }
  if (p === '/sidebar/recommendations') {
    const byId = (id: string) => DS.products.find((x) => x.id === id)!;
    const tplById = (id: string) => DS.couponTemplates.find((x) => x.id === id)!;
    return {
      // 贴合 mock 画像（敏感肌/偏好保湿修护/45 天周期/高客单价）的推荐面
      products: [
        { product: byId('p1'), score: 75, reasons: ['偏好保湿修护，回购正当时', '有专属优惠可领'] },
        { product: byId('p2'), score: 55, reasons: ['上次买的「润透保湿套组」按周期该补货了'] },
        { product: byId('p3'), score: 40, reasons: ['符合您的品质档位'] },
      ],
      coupons: [
        { template: tplById('ct1'), reason: '偏好保湿修护，回购正当时，可发兑换卡' },
        { template: tplById('ct2'), reason: '按 45 天使用周期，差不多该回购了' },
      ],
    };
  }
  if (/^\/sidebar\/products\/[^/]+\/card$/.test(p)) {
    const id = p.split('/')[3];
    const prod = DS.products.find((x) => x.id === id) ?? DS.products[0];
    return productCard(prod.id, prod.name);
  }
  if (p === '/sidebar/coupon-templates') return DS.couponTemplates;
  if (p === '/sidebar/coupons/issue') {
    const t =
      DS.couponTemplates.find((x) => x.id === (body as any)?.templateId) ?? DS.couponTemplates[0];
    const result: IssueCouponResult = {
      couponId: 'dev-coupon-1',
      tokenPrefix: 'DEV8F',
      card: productCard(t.product.id, t.name),
    };
    return result;
  }
  if (p === '/sidebar/materials') return DS.materials;
  if (/^\/sidebar\/materials\/[^/]+$/.test(p)) return DS.materialDetail(p.split('/')[3]);
  if (/^\/sidebar\/tasks\/[^/]+\/followup$/.test(p)) {
    return { suggestText: DS.followupText };
  }
  if (/^\/sidebar\/tasks\/[^/]+\/complete$/.test(p)) return { status: 'DONE' };
  if (p === '/sidebar/memories/save') {
    const b = body as { type: MemoryBrief['type']; subject: string; content: string };
    const mem: MemoryBrief = {
      id: 'dev-m-' + Date.now(),
      type: b.type,
      subject: b.subject,
      content: b.content,
      confidence: 1,
      status: 'ACTIVE',
      locked: true,
      updatedAt: new Date().toISOString(),
    };
    return mem;
  }
  if (/^\/sidebar\/memories\/[^/]+\/confirm$/.test(p)) return { status: 'ACTIVE' };
  if (/^\/sidebar\/memories\/[^/]+\/delete$/.test(p)) return { status: 'RETIRED' };
  if (p === '/sidebar/send/record')
    return { id: 'dev-send-' + Date.now(), sentAt: new Date().toISOString() };
  if (p === '/sidebar/stats') return { generated: 12, assisted: 8 };
  if (p === '/sidebar/jsapi-config') {
    return {
      appId: 'dev-corp',
      agentid: 1,
      timestamp: Date.now() / 1000,
      nonceStr: 'dev',
      signature: 'dev',
      agentSignature: 'dev',
    };
  }
  return undefined;
}
