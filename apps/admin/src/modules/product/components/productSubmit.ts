/** 编辑商品时剔除 stock（库存只能经「库存管理」调整并落流水，避免表单直改绕过审计） */
export function stripProductSubmitValues(
  values: Record<string, unknown>,
  isEdit: boolean,
): Record<string, unknown> {
  if (!isEdit) return values;
  const rest = { ...values };
  delete rest.stock;
  return rest;
}
