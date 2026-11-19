/**
 * 产品卡短路的「客户消息证据」校验——意图分类选品与实发之间的一致性闸门
 * （纯函数；硬编码路径 ConversationEngine.normalizeRoute 与管线 productCardReply 共用）。
 *
 * 背景：意图层 LLM 在 SALES 时从目录自选 slug，精确等值匹配只挡幻觉 slug，
 * 挡不住「客户提的是品类/需求，LLM 替客户指定到某一款」的错选（选错品比晚发卡代价高）。
 * 故发卡前要求客户自己的消息与所选商品有词汇交集；不满足 → 不发卡，落回生成流程先文字探需。
 *
 * 宽严权衡（自觉决策）：只拦「完全无关」的错选，不拦口语化简称——
 * 客户说「修护霜」而商品名是「修护面霜」（全名不在消息里）应放行，故除全名匹配外
 * 放宽到商品名的任意 2 字片段命中即算证据；该宽松度足够挡住跨品类错选，
 * 更细的误选由意图 prompt 收紧（SALES 指名才填 slug）作第一道闸。
 *
 * 只看用户消息：AI 自己的推荐语/商品卡标题里出现的商品名，不算客户意向证据。
 */

export interface ProductCardEvidenceMessage {
  role: 'user' | 'assistant';
  content: string;
}

export function hasProductCardEvidence(
  product: { name: string; slug: string },
  messages: ProductCardEvidenceMessage[],
): boolean {
  const normalize = (s: string) => s.toLowerCase().replace(/[\s\-_]+/g, '');
  const name = normalize(product.name);
  const slug = normalize(product.slug);
  if (!name && !slug) return false;

  const userTexts = messages
    .filter((m) => m.role === 'user')
    .map((m) => normalize(m.content))
    .filter((t) => t.length > 0);
  if (!userTexts.length) return false;

  for (const text of userTexts) {
    // 全名/slug 原样命中（最证据确凿）
    if ((name && text.includes(name)) || (slug && text.includes(slug))) return true;
    // 口语化简称：商品名任一连续 2 字片段出现在消息里（修护霜 ⊃ 修护/护面/面霜 任一即可）
    for (let i = 0; i + 2 <= name.length; i++) {
      if (text.includes(name.slice(i, i + 2))) return true;
    }
  }
  return false;
}
