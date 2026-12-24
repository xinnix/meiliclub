import type { ServiceCard, ServiceCategoryNode } from '@/api/service'

/** 划线原价：仅当有值且严格大于现价时展示 */
export function hasOriginalPrice(
  priceFen: number,
  originalPriceFen: number | null | undefined,
): boolean {
  return typeof originalPriceFen === 'number' && originalPriceFen > priceFen
}

/** 分 → 展示价（整元不补小数，如 ¥398；非整元保留两位） */
export function formatPriceFen(fen: number): string {
  if (!Number.isFinite(fen) || fen <= 0) return '免费'
  return fen % 100 === 0 ? `¥${fen / 100}` : `¥${(fen / 100).toFixed(2)}`
}

/** 米 → 距离文案（<10km 保留 1 位小数，否则取整）；无有效距离返回空串 */
export function formatDistanceKm(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return ''
  const km = meters / 1000
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

/** 门店距离行文案：无有效距离返回空串（模板 v-if 不展示） */
export function formatDistanceLine(meters: number | null | undefined): string {
  const text = formatDistanceKm(meters)
  return text ? `当前门店距您：${text}` : ''
}

export interface ServiceCardGroup {
  categoryId: string | null
  categoryName: string
  items: ServiceCard[]
}

/** 按二级分类分组（保持输入顺序；无分类归入「其他服务」） */
export function groupCardsByCategory(items: ServiceCard[]): ServiceCardGroup[] {
  const groups: ServiceCardGroup[] = []
  const index = new Map<string, number>()
  for (const item of items) {
    const key = item.categoryId ?? '__none__'
    const existing = index.get(key)
    if (existing !== undefined) {
      groups[existing].items.push(item)
      continue
    }
    index.set(key, groups.length)
    groups.push({
      categoryId: item.categoryId,
      categoryName: item.categoryName || '其他服务',
      items: [item],
    })
  }
  return groups
}

export function filterCardsByCategory(items: ServiceCard[], categoryId: string): ServiceCard[] {
  return items.filter((item) => item.categoryId === categoryId)
}

export interface CatalogSelection {
  level1Id: string
  level2Id: string
}

/**
 * 校正分类选中态：一级失效回落首个一级；二级不属于当前一级回落该一级首个二级。
 * 无分类时返回空串。
 */
export function resolveCatalogSelection(
  categories: ServiceCategoryNode[],
  activeLevel1Id: string,
  activeLevel2Id: string,
): CatalogSelection {
  if (!categories.length) return { level1Id: '', level2Id: '' }
  const level1 = categories.find((c) => c.id === activeLevel1Id) ?? categories[0]
  const children = level1.children ?? []
  const level2Id = children.some((c) => c.id === activeLevel2Id)
    ? activeLevel2Id
    : children[0]?.id || ''
  return { level1Id: level1.id, level2Id }
}

/**
 * 右栏可见分组：搜索态跨分类按二级分组；否则展示当前选中二级分类的卡片。
 * 非搜索态无选中二级或无卡片时返回空数组。
 */
export function resolveVisibleGroups(
  categories: ServiceCategoryNode[],
  items: ServiceCard[],
  searching: boolean,
  activeLevel2Id: string,
): ServiceCardGroup[] {
  if (searching) return groupCardsByCategory(items)
  if (!activeLevel2Id) return []
  const filtered = filterCardsByCategory(items, activeLevel2Id)
  if (!filtered.length) return []
  let level2Name = ''
  for (const level1 of categories) {
    const match = (level1.children ?? []).find((child) => child.id === activeLevel2Id)
    if (match) {
      level2Name = match.name
      break
    }
  }
  return [{ categoryId: activeLevel2Id, categoryName: level2Name || '服务项目', items: filtered }]
}
