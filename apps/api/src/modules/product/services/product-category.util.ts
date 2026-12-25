/**
 * 商城商品分类（ProductCategory）解析/兜底工具：
 * - Product.category 自由文本列保留为冗余展示文本，并与 categoryId 指向分类同步；
 * - 旧调用方只传文本时按名称查找或新建分类（统一到分类表，避免再出现无主文本分类）；
 * - 分账 CATEGORY 规则同样复用按文本查/建逻辑。
 */

export function normalizeCategoryText(raw: unknown): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  return trimmed ? trimmed : null;
}

export interface CategoryBinding {
  id: string;
  name: string;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

/** 按名称查找未软删分类 */
export async function findCategoryByName(prisma: any, name: string) {
  return prisma.productCategory.findFirst({
    where: { name, deletedAt: null },
    select: { id: true, name: true, status: true },
  });
}

/** 按 id 查找未软删分类 */
export async function findCategoryById(prisma: any, id: string) {
  return prisma.productCategory.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, status: true },
  });
}

/**
 * 按名称查找分类，不存在则新建（status=ACTIVE）。
 * 并发创建撞 partial unique index (P2002) 时回查已存在行。
 */
export async function resolveOrCreateCategoryByName(
  prisma: any,
  nameInput: unknown,
): Promise<CategoryBinding> {
  const name = normalizeCategoryText(nameInput);
  if (!name) {
    throw new Error('分类名称不能为空');
  }
  const existing = await findCategoryByName(prisma, name);
  if (existing) return { id: existing.id, name: existing.name };
  try {
    const created = await prisma.productCategory.create({
      data: { name, status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    return { id: created.id, name: created.name };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const again = await findCategoryByName(prisma, name);
      if (again) return { id: again.id, name: again.name };
    }
    throw err;
  }
}
