/**
 * 知识检索打分纯函数：中文 2-gram 关键词分 + 余弦 + 加权融合。
 * 无任何依赖，便于单测。
 */

export const KEYWORD_FLOOR = 0.1; // 低于此分的命中丢弃
export const KEYWORD_WEIGHT = 0.6; // 融合权重：关键词
export const VECTOR_WEIGHT = 0.4; // 融合权重：向量

/** 规范化：小写、压缩空白 */
export function normalizeText(s: string): string {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * 分词：连续 CJK 段切相邻 2-gram（单字段保留 1-gram）；连续 [a-z0-9] 取整词；去重。
 */
export function tokenize(query: string): string[] {
  const normalized = normalizeText(query);
  const tokens = new Set<string>();
  const cjkRuns = normalized.match(/[一-鿿]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i++) tokens.add(run.slice(i, i + 2));
  }
  const words = normalized.match(/[a-z0-9][a-z0-9._-]*/g) ?? [];
  for (const w of words) tokens.add(w);
  return [...tokens];
}

/**
 * 关键词分：token 命中 title 权重 2、body 权重 1，除以 (token 数 × 2) 归一化到 [0,1]；
 * query 整串被 title 包含 → 提到 1；被 body 包含 → 提到 0.85。
 */
export function keywordScore(query: string, title: string, body: string): number {
  const nq = normalizeText(query);
  if (!nq) return 0;
  const tokens = tokenize(nq);
  if (tokens.length === 0) return 0;
  const nt = normalizeText(title);
  const nb = normalizeText(body);
  let raw = 0;
  for (const t of tokens) {
    if (nt.includes(t)) raw += 2;
    else if (nb.includes(t)) raw += 1;
  }
  let score = raw / (tokens.length * 2);
  if (nt.includes(nq)) score = Math.max(score, 1);
  else if (nb.includes(nq)) score = Math.max(score, 0.85);
  return score;
}

/** 余弦相似度；维度不等返回 0 */
export function cosine(a: number[], b: number[]): number {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 融合：向量缺失时退化为纯关键词分 */
export function fuse(keyword: number, vector: number | null): number {
  if (vector === null) return keyword;
  return KEYWORD_WEIGHT * keyword + VECTOR_WEIGHT * Math.max(0, vector);
}
