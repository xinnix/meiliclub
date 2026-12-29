import type { Prisma } from '@meiliclub/database';

/**
 * 门店产品仅展示（ProductCategory.displayOnly）相关常量与查询片段：
 * - displayOnly 分类下商品在顾客端仅展示、不可加购/下单（后端硬拦截）；
 * - 推荐/搜索/测肤搭配候选池排除该分类商品；商城分类浏览与 /products/active 保留并透出 displayOnly。
 */
export const DISPLAY_ONLY_REJECT_MESSAGE = '门店产品仅展示，暂不支持购买';

/** Prisma where 片段：排除所属分类为 displayOnly 的商品（未分类/无分类关联保留） */
export const EXCLUDE_DISPLAY_ONLY_PRODUCTS: Prisma.ProductWhereInput = {
  OR: [{ categoryRef: { is: null } }, { categoryRef: { is: { displayOnly: false } } }],
};

/** 判断商品所属分类是否仅展示 */
export function isDisplayOnlyCategory(
  categoryRef: { displayOnly?: boolean | null } | null | undefined,
): boolean {
  return categoryRef?.displayOnly === true;
}
