export interface ProductCategoryRow {
  id: string;
  name: string;
  status: string;
  displayOnly?: boolean;
}

export interface CategorySelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/**
 * 历史兜底：旧商品只有 category 文本、没有对应分类行时的虚拟选项值。
 * 选中它不改写已有绑定（提交时 normalize 回 undefined），仅保证编辑页能展示当前值。
 */
export const LEGACY_CATEGORY_VALUE = '__legacy_category__';

/** 商品表单分类下拉选项：停用分类带标注且不可选；无对应行时追加历史文本兜底项 */
export function buildProductCategoryOptions(
  rows: ProductCategoryRow[],
  legacyText?: string | null,
): CategorySelectOption[] {
  const options: CategorySelectOption[] = rows.map((row) => ({
    value: row.id,
    label: row.status === 'ACTIVE' ? row.name : `${row.name}（已停用）`,
    disabled: row.status !== 'ACTIVE',
  }));
  const text = legacyText?.trim();
  if (text && !rows.some((row) => row.name === text)) {
    options.unshift({
      value: LEGACY_CATEGORY_VALUE,
      label: `${text}（历史文本分类）`,
    });
  }
  return options;
}
