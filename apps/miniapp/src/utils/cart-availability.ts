/**
 * 购物车行可售状态纯函数（售罄感知）。
 * stock 语义与 MallProduct 一致：null/undefined = 不限/未知，0 = 售罄。
 * 旧后端未返回 stock 时按不限处理，不误伤。
 */
export interface CartAvailabilityItem {
  product?: { status?: string; stock?: number | null; displayOnly?: boolean } | null
}

/** 下架：商品状态非 ACTIVE（含商品缺失，与原 availableItems 判定一致） */
export function isCartItemOffShelf(item: CartAvailabilityItem): boolean {
  return item.product?.status !== 'ACTIVE'
}

/** 仅展示不售卖（门店产品）：所属分类 displayOnly，不可加购/结算 */
export function isCartItemDisplayOnly(item: CartAvailabilityItem): boolean {
  return item.product?.displayOnly === true
}

/** 售罄：未下架且库存明确为 0 */
export function isCartItemSoldOut(item: CartAvailabilityItem): boolean {
  return !isCartItemOffShelf(item) && item.product?.stock === 0
}

/** 不可结算：下架、仅展示不售卖或售罄 */
export function isCartItemUnavailable(item: CartAvailabilityItem): boolean {
  return isCartItemOffShelf(item) || isCartItemDisplayOnly(item) || isCartItemSoldOut(item)
}

/** 可结算判定：未下架、非仅展示且未售罄 */
export function isCartItemSelectable(item: CartAvailabilityItem): boolean {
  return !isCartItemUnavailable(item)
}

/** 状态标签：下架 > 仅展示 > 售罄；商品缺失/无状态时不显示 */
export function getCartItemStatusLabel(
  item: CartAvailabilityItem,
): '已下架' | '仅展示不可购买' | '已售罄' | '' {
  if (item.product?.status && item.product.status !== 'ACTIVE') return '已下架'
  if (isCartItemDisplayOnly(item)) return '仅展示不可购买'
  if (isCartItemSoldOut(item)) return '已售罄'
  return ''
}

/** 筛出可结算行 */
export function getSelectableCartItems<T extends CartAvailabilityItem>(items: T[]): T[] {
  return items.filter(isCartItemSelectable)
}
