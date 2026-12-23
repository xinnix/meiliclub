import type { GuideStoresResponse } from '@meiliclub/shared';

export type GuideStoresGuide = GuideStoresResponse['guides'][number];

export interface DealerOption {
  value: number;
  label: string;
}

export interface StoreAggregateRow {
  storeExtId: number;
  name: string;
  dealerId: number | null;
  dealerName: string | null;
  guides: string[];
}

function dealerLabel(
  guide: Pick<GuideStoresGuide, 'ownerType' | 'dealerId' | 'dealerName'>,
): string {
  if (guide.ownerType === 'HQ') return '总部';
  if (guide.dealerName) return guide.dealerName;
  return guide.dealerId != null ? `经销商 #${guide.dealerId}` : '未归属';
}

/** 归属列展示文案（总部 / 经销商名 / 经销商 id 兜底） */
export function ownerText(
  guide: Pick<GuideStoresGuide, 'ownerType' | 'dealerId' | 'dealerName'>,
): string {
  if (guide.ownerType === 'HQ') return '总部';
  if (guide.dealerName) return guide.dealerName;
  return guide.dealerId != null ? `经销商 #${guide.dealerId}` : '-';
}

/** 从美导列表派生归属经销商下拉选项（按 dealerId 去重，标签取经销商名 / 总部） */
export function deriveDealerOptions(guides: GuideStoresGuide[]): DealerOption[] {
  const map = new Map<number, string>();
  for (const guide of guides) {
    if (guide.dealerId == null) continue;
    if (!map.has(guide.dealerId)) map.set(guide.dealerId, dealerLabel(guide));
  }
  return [...map.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.value - b.value);
}

/** 合并已累积的经销商选项与新响应派生的选项（服务端按 dealerId 过滤后不让下拉塌缩） */
export function mergeDealerOptions(prev: DealerOption[], next: DealerOption[]): DealerOption[] {
  const map = new Map<number, string>();
  for (const option of prev) map.set(option.value, option.label);
  for (const option of next) if (!map.has(option.value)) map.set(option.value, option.label);
  return [...map.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.value - b.value);
}

/** 由 guides[].stores 反聚合出门店行（同一门店按 storeExtId 去重，负责美导姓名去重） */
export function aggregateStores(guides: GuideStoresGuide[]): StoreAggregateRow[] {
  const map = new Map<number, StoreAggregateRow>();
  for (const guide of guides) {
    for (const store of guide.stores) {
      let row = map.get(store.storeExtId);
      if (!row) {
        row = {
          storeExtId: store.storeExtId,
          name: store.name,
          dealerId: store.dealerId,
          dealerName: store.dealerName,
          guides: [],
        };
        map.set(store.storeExtId, row);
      }
      if (!row.guides.includes(guide.name)) row.guides.push(guide.name);
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}
