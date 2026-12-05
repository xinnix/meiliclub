import type { SkinAssessment, SkinRecommend } from '@meiliclub/shared';

/**
 * 规则式推荐（移植自开颜，推荐源换成商城的目录）：
 * - 到店项目：SkinServiceItem（总部服务项目模板，A-P3 绑定门店后再按门店价目校正）
 * - 居家搭配：Product.beautyMeta.concerns 打了主诉标签的在售商品（可线上下单）
 * 刻意不用 LLM：推荐理由要可解释、结果要稳定（同一份报告两次给出的方案一致），
 * 且不增加报告页等待。到店项目不进线上下单，居家商品才可购买。
 */

/** 到店项目行的最小形状（SkinServiceItem） */
export interface SkinServiceItemLike {
  id: string;
  name: string;
  category: string | null;
  priceFen: number;
  concerns: string[];
}

/** 居家搭配候选行的最小形状（Product.beautyMeta） */
export interface SkinGoodsItemLike {
  id: string;
  name: string;
  priceFen: number;
  concerns: string[];
}

/** 主诉 → 到店项目名称/类目关键词（命中即算）；顺序即优先级 */
const CONCERN_KEYWORDS: { concern: string; keywords: string[] }[] = [
  { concern: '缺水干燥', keywords: ['补水', '保湿', '水润'] },
  { concern: '泛红敏感', keywords: ['舒缓', '修护', '温和'] },
  { concern: '毛孔粗大', keywords: ['清洁', '小气泡', '毛孔'] },
  { concern: '痘痘', keywords: ['清洁', '祛痘', '舒缓'] },
  { concern: '肤色暗沉', keywords: ['焕亮', '提亮', '美白'] },
  { concern: '细纹', keywords: ['修护', '紧致', '保湿'] },
];

/** 敏感偏高时优先舒缓，压过其他主诉 */
const SENSITIVITY_FIRST = 'sensitivity';

const MAX_RECOMMEND_ITEMS = 3;
const MAX_RECOMMEND_GOODS = 2;

/** 主诉的处理顺序：敏感偏高 → 舒缓优先；缺水 → 补水优先（两个最高频的主诉排前） */
function orderConcerns(assessment: SkinAssessment): string[] {
  const concerns = [...assessment.concerns];
  if (assessment.levels[SENSITIVITY_FIRST] >= 4)
    concerns.sort((a, b) => (a === '泛红敏感' ? -1 : b === '泛红敏感' ? 1 : 0));
  if (assessment.levels.hydration <= 2)
    concerns.sort((a, b) => (a === '缺水干燥' ? -1 : b === '缺水干燥' ? 1 : 0));
  return concerns;
}

/**
 * 主诉措辞匹配：双向包含 + 常见变体归一。VLM 返回的主诉措辞会漂移（「毛孔」vs 词表的
 * 「毛孔粗大」），开颜 2026-11-25 彩排就因精确匹配落空而整段推荐退化为兜底。
 * 词表端包含报告措辞、或报告措辞包含词表端，都算命中。
 */
const CONCERN_ALIASES: Record<string, string> = {
  色斑: '肤色暗沉',
  斑点: '肤色暗沉',
  暗沉: '肤色暗沉',
  干燥: '缺水干燥',
  缺水: '缺水干燥',
  出油毛孔: '毛孔粗大',
  干燥起皮: '缺水干燥',
  泛红刺痛: '泛红敏感',
};

function normalizeConcern(concern: string): string {
  if (CONCERN_ALIASES[concern]) return CONCERN_ALIASES[concern];
  return (
    CONCERN_KEYWORDS.find((r) => concern.includes(r.concern) || r.concern.includes(concern))
      ?.concern ?? concern
  );
}

function concernMatches(a: string, b: string): boolean {
  const na = normalizeConcern(a);
  const nb = normalizeConcern(b);
  return na === nb || na.includes(nb) || nb.includes(na);
}

export function buildRecommend(
  serviceItems: SkinServiceItemLike[],
  assessment: SkinAssessment,
  goods: SkinGoodsItemLike[] = [],
): SkinRecommend {
  const items: SkinRecommend['items'] = [];
  const used = new Set<string>();
  const concerns = orderConcerns(assessment);

  // 到店项目：主诉标签命中优先，名称/类目关键词兜底
  const pushService = (item: SkinServiceItemLike, reason: string) => {
    if (used.has(item.id) || items.length >= MAX_RECOMMEND_ITEMS) return;
    used.add(item.id);
    items.push({
      productId: item.id,
      name: item.name,
      reason,
      price: item.priceFen / 100,
      kind: 'service',
    });
  };

  for (const concern of concerns) {
    if (items.length >= MAX_RECOMMEND_ITEMS) break;
    const rule = CONCERN_KEYWORDS.find((r) => concernMatches(r.concern, concern));
    if (!rule) continue;
    const byTag = serviceItems.find(
      (p) => !used.has(p.id) && (p.concerns ?? []).some((c) => concernMatches(c, concern)),
    );
    if (byTag) {
      pushService(byTag, `针对「${concern}」优先安排`);
      continue;
    }
    const byKeyword = serviceItems.find(
      (p) =>
        !used.has(p.id) &&
        rule.keywords.some((k) => p.name.includes(k) || (p.category ?? '').includes(k)),
    );
    if (byKeyword) pushService(byKeyword, `针对「${concern}」优先安排`);
  }

  // 一条都没命中（模板太不匹配）：退到前两个项目，理由用肤质
  if (!items.length) {
    for (const p of serviceItems.slice(0, 2)) {
      pushService(p, `${assessment.skinType}肤质的日常护理项目`);
    }
  }

  // 居家搭配：同一主诉下取最便宜的一款（先给顾客一个容易下单的选择）
  for (const concern of concerns) {
    if (items.filter((i) => i.kind === 'goods').length >= MAX_RECOMMEND_GOODS) break;
    const hit = goods
      .filter(
        (g) => !used.has(g.id) && (g.concerns ?? []).some((gc) => concernMatches(gc, concern)),
      )
      .sort((a, b) => a.priceFen - b.priceFen)[0];
    if (hit) {
      used.add(hit.id);
      items.push({
        productId: hit.id,
        name: hit.name,
        reason: `居家搭配，针对「${concern}」`,
        price: hit.priceFen / 100,
        kind: 'goods',
      });
    }
  }
  return { items };
}
