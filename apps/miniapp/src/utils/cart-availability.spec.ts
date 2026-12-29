import { describe, expect, it } from 'vitest'
import {
  getCartItemStatusLabel,
  getSelectableCartItems,
  isCartItemDisplayOnly,
  isCartItemSelectable,
  isCartItemSoldOut,
  isCartItemUnavailable,
} from './cart-availability'

function active(stock?: number | null) {
  return { product: { status: 'ACTIVE', stock } }
}
function displayOnly(stock?: number | null) {
  return {
    product: { status: 'ACTIVE', stock, displayOnly: true },
  }
}

describe('cart-availability', () => {
  it('stock === 0 判定为售罄', () => {
    expect(isCartItemSoldOut(active(0))).toBe(true)
    expect(isCartItemUnavailable(active(0))).toBe(true)
    expect(isCartItemSelectable(active(0))).toBe(false)
  })

  it('stock 为 null / undefined（不限或旧后端未知）不误伤', () => {
    expect(isCartItemSoldOut(active(null))).toBe(false)
    expect(isCartItemSoldOut(active(undefined))).toBe(false)
    expect(isCartItemSoldOut({ product: { status: 'ACTIVE' } })).toBe(false)
    expect(isCartItemSelectable(active(null))).toBe(true)
    expect(isCartItemSelectable(active(undefined))).toBe(true)
  })

  it('stock > 0 可结算', () => {
    expect(isCartItemSoldOut(active(3))).toBe(false)
    expect(isCartItemSelectable(active(3))).toBe(true)
  })

  it('下架行不可结算，且标签优先显示已下架', () => {
    const offShelf = { product: { status: 'OFFLINE', stock: 0 } }
    expect(isCartItemSoldOut(offShelf)).toBe(false)
    expect(isCartItemUnavailable(offShelf)).toBe(true)
    expect(getCartItemStatusLabel(offShelf)).toBe('已下架')
  })

  it('在架售罄标签为已售罄，正常行为空', () => {
    expect(getCartItemStatusLabel(active(0))).toBe('已售罄')
    expect(getCartItemStatusLabel(active(5))).toBe('')
  })

  it('商品缺失视为不可结算且不显示状态标签', () => {
    const missing = {}
    expect(isCartItemUnavailable(missing)).toBe(true)
    expect(getCartItemStatusLabel(missing)).toBe('')
  })

  it('getSelectableCartItems 仅保留未下架且未售罄行', () => {
    const items = [
      { id: 'a', ...active(5) },
      { id: 'b', ...active(0) },
      { id: 'c', product: { status: 'OFFLINE', stock: 5 } },
      { id: 'd', ...active(null) },
      { id: 'e', ...displayOnly(5) },
    ]
    expect(getSelectableCartItems(items).map((i) => i.id)).toEqual(['a', 'd'])
  })

  it('displayOnly（门店产品仅展示）不可结算，标签为仅展示不可购买', () => {
    expect(isCartItemDisplayOnly(displayOnly(5))).toBe(true)
    expect(isCartItemUnavailable(displayOnly(5))).toBe(true)
    expect(isCartItemSelectable(displayOnly(5))).toBe(false)
    expect(getCartItemStatusLabel(displayOnly(5))).toBe('仅展示不可购买')
    // 下架优先于仅展示
    expect(getCartItemStatusLabel({ product: { status: 'OFFLINE', displayOnly: true } })).toBe(
      '已下架',
    )
  })
})
