import { describe, expect, it } from 'vitest';
import { buildProductCategoryOptions, LEGACY_CATEGORY_VALUE } from './productCategoryOptions';

describe('buildProductCategoryOptions', () => {
  it('启用分类正常可选，停用分类标注「已停用」且不可选', () => {
    const options = buildProductCategoryOptions([
      { id: 'c1', name: '精华', status: 'ACTIVE' },
      { id: 'c2', name: '旧类目', status: 'ARCHIVED' },
    ]);
    expect(options).toEqual([
      { value: 'c1', label: '精华', disabled: false },
      { value: 'c2', label: '旧类目（已停用）', disabled: true },
    ]);
  });

  it('历史文本无对应分类行时，顶部追加虚拟兜底项且可选中', () => {
    const options = buildProductCategoryOptions(
      [{ id: 'c1', name: '精华', status: 'ACTIVE' }],
      ' 历史分类 ',
    );
    expect(options[0]).toEqual({
      value: LEGACY_CATEGORY_VALUE,
      label: '历史分类（历史文本分类）',
    });
  });

  it('历史文本与已有分类同名时不再追加虚拟项；空文本不追加', () => {
    expect(
      buildProductCategoryOptions([{ id: 'c1', name: '精华', status: 'ACTIVE' }], '精华'),
    ).toHaveLength(1);
    expect(
      buildProductCategoryOptions([{ id: 'c1', name: '精华', status: 'ACTIVE' }], '  '),
    ).toHaveLength(1);
  });
});
