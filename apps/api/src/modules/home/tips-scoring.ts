import type { SkinTipSeason } from '@meiliclub/shared';

/**
 * 今日一句护肤 tips 打分（2026-12-10，纯函数便于单测）。
 * 信号（拍板 §二.2）：肤质（最新测肤报告）+ 季节 + 偏好 taboo/favorites；
 * ContactMemory 明确不进本期（顾客端无读取接口）。
 *
 * 规则：
 * - tags ∩ taboo → 整条排除（一票否决）；
 * - skinTypes 显式命中用户肤质 +2（空数组=全肤质通用，不加 分但可入池）；
 * - seasons 显式命中当前季节 +1（空数组=全年通用，不加分但可入池）；
 * - tags ∩ favorites 命中任一 +2；
 * - 排序：分数降序 → sort 升序 → id 升序（同库同日稳定序，前端 hash 首条才可复现）；
 * - 按 content 去重（DB unique 兜底之上的双保险）；取前 HOME_TIPS_POOL_SIZE 条。
 * 池不足 8 条时有多少给多少（前端空池回落品牌句，永不空屏）。
 */

export interface SkinTipRow {
  id: string;
  content: string;
  skinTypes: string[];
  seasons: string[];
  tags: string[];
  sort: number;
}

export interface TipSignals {
  /** 用户最新测肤报告肤质（无报告 = null，肤质维度不加分） */
  skinType: string | null;
  season: SkinTipSeason;
  favorites: string[];
  taboo: string[];
}

/** 下发池上限（方案拍板 5-8 条，取上限保证「换一换」有得换） */
export const HOME_TIPS_POOL_SIZE = 8;

/** 月份 → 季节（北半球口径，3-5 春 / 6-8 夏 / 9-11 秋 / 12-2 冬） */
export function seasonOf(date: Date): SkinTipSeason {
  const month = date.getMonth() + 1;
  if (month >= 3 && month <= 5) return 'SPRING';
  if (month >= 6 && month <= 8) return 'SUMMER';
  if (month >= 9 && month <= 11) return 'AUTUMN';
  return 'WINTER';
}

export function scoreTips(
  rows: SkinTipRow[],
  signals: TipSignals,
): Array<{ id: string; content: string }> {
  const taboo = new Set(signals.taboo);
  const favorites = new Set(signals.favorites);

  const scored = rows
    .filter((row) => !row.tags.some((tag) => taboo.has(tag)))
    .map((row) => ({
      id: row.id,
      content: row.content,
      sort: row.sort,
      score:
        (signals.skinType && row.skinTypes.includes(signals.skinType) ? 2 : 0) +
        (row.seasons.includes(signals.season) ? 1 : 0) +
        (row.tags.some((tag) => favorites.has(tag)) ? 2 : 0),
    }));

  scored.sort(
    (a, b) => b.score - a.score || a.sort - b.sort || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  const seenContent = new Set<string>();
  const items: Array<{ id: string; content: string }> = [];
  for (const row of scored) {
    if (seenContent.has(row.content)) continue;
    seenContent.add(row.content);
    items.push({ id: row.id, content: row.content });
    if (items.length >= HOME_TIPS_POOL_SIZE) break;
  }
  return items;
}
