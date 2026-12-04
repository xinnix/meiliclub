import { describe, expect, it } from 'vitest';
import type { SkinAssessment } from '@meiliclub/shared';
import { buildRecommend, type SkinGoodsItemLike, type SkinServiceItemLike } from './skin-recommend';

function assessment(partial: Partial<SkinAssessment> = {}): SkinAssessment {
  return {
    levels: { hydration: 3, oil: 3, pore: 3, texture: 3, tone: 3, sensitivity: 3 },
    skinType: '混合性',
    concerns: [],
    summary: '整体平稳',
    advice: ['做好防晒'],
    ...partial,
  };
}

const SERVICE_ITEMS: SkinServiceItemLike[] = [
  { id: 'p1', name: '补水保湿护理', category: '面部护理', priceFen: 19800, concerns: ['缺水干燥'] },
  { id: 'p2', name: '舒缓修护护理', category: '面部护理', priceFen: 25800, concerns: ['泛红敏感'] },
  {
    id: 'p3',
    name: '小气泡深层清洁',
    category: '面部护理',
    priceFen: 12800,
    concerns: ['毛孔粗大'],
  },
  { id: 'p4', name: '焕亮肤色护理', category: '面部护理', priceFen: 29800, concerns: ['肤色暗沉'] },
  { id: 'p5', name: '肩颈放松护理', category: '身体养护', priceFen: 15800, concerns: [] },
];

const GOODS: SkinGoodsItemLike[] = [
  { id: 'h1', name: '舒润保湿霜', priceFen: 19800, concerns: ['缺水干燥', '泛红敏感'] },
  { id: 'h2', name: '芙润安瓶精华', priceFen: 32800, concerns: ['缺水干燥', '肤色暗沉'] },
  { id: 'h3', name: '焕采透亮精华', priceFen: 29800, concerns: ['肤色暗沉'] },
  { id: 'h4', name: '清透防晒乳', priceFen: 15800, concerns: [] }, // 没标主诉，不参与
];

describe('buildRecommend（规则式推荐 · 到店项目）', () => {
  it('按主诉标签命中项目', () => {
    const r = buildRecommend(SERVICE_ITEMS, assessment({ concerns: ['缺水干燥'] }));
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ productId: 'p1', name: '补水保湿护理', kind: 'service' });
    expect(r.items[0].reason).toContain('缺水干燥');
  });

  it('敏感偏高时舒缓优先；缺水时补水优先', () => {
    const sensitive = buildRecommend(
      SERVICE_ITEMS,
      assessment({
        concerns: ['缺水干燥', '泛红敏感'],
        levels: { ...assessment().levels, sensitivity: 5 },
      }),
    );
    expect(sensitive.items[0].productId).toBe('p2');

    const dry = buildRecommend(
      SERVICE_ITEMS,
      assessment({
        concerns: ['泛红敏感', '缺水干燥'],
        levels: { ...assessment().levels, hydration: 1 },
      }),
    );
    expect(dry.items[0].productId).toBe('p1');
  });

  it('措辞漂移归一：问卷口径「出油毛孔」与「干燥起皮」也能命中', () => {
    const r = buildRecommend(SERVICE_ITEMS, assessment({ concerns: ['出油毛孔', '干燥起皮'] }));
    expect(r.items.map((i) => i.productId)).toEqual(['p3', 'p1']);
  });

  it('VLM 主诉措辞漂移（「毛孔」「色斑」）也认', () => {
    const r = buildRecommend(SERVICE_ITEMS, assessment({ concerns: ['毛孔'] }));
    expect(r.items[0].productId).toBe('p3');

    const r2 = buildRecommend(SERVICE_ITEMS, assessment({ concerns: ['色斑'] }));
    expect(r2.items[0].productId).toBe('p4');
  });

  it('最多推 3 项到店项目', () => {
    const r = buildRecommend(
      SERVICE_ITEMS,
      assessment({ concerns: ['缺水干燥', '泛红敏感', '毛孔粗大', '肤色暗沉'] }),
    );
    expect(r.items.filter((i) => i.kind === 'service')).toHaveLength(3);
  });

  it('一条都没命中时退到前两个项目，理由用肤质；价格为元', () => {
    const r = buildRecommend([SERVICE_ITEMS[4]], assessment({ concerns: ['细纹'] }));
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      productId: 'p5',
      price: 158,
      reason: expect.stringContaining('混合性'),
    });
  });
});

describe('buildRecommend（居家搭配 · 商城商品）', () => {
  it('到店项目排在前，商品跟在后面并标 goods；同一主诉取最便宜的一款', () => {
    const r = buildRecommend(SERVICE_ITEMS, assessment({ concerns: ['缺水干燥'] }), GOODS);
    expect(r.items.map((i) => [i.productId, i.kind])).toEqual([
      ['p1', 'service'],
      ['h1', 'goods'], // 缺水：保湿霜 198 < 安瓶精华 328
    ]);
    expect(r.items[1]).toMatchObject({ price: 198, reason: expect.stringContaining('缺水干燥') });
  });

  it('按主诉顺序各配一款、同一款不重复推，最多两款；没标主诉的商品不参与', () => {
    const r = buildRecommend(
      SERVICE_ITEMS,
      assessment({ concerns: ['缺水干燥', '肤色暗沉', '泛红敏感'] }),
      GOODS,
    );
    expect(r.items.map((i) => [i.productId, i.kind])).toEqual([
      ['p1', 'service'],
      ['p4', 'service'],
      ['p2', 'service'],
      ['h1', 'goods'], // 缺水干燥 → 保湿霜
      ['h3', 'goods'], // 肤色暗沉 → 焕采透亮精华 298（比安瓶精华 328 便宜）
    ]);
    expect(r.items.some((i) => i.productId === 'h4')).toBe(false);
  });

  it('到店项目一条没命中时，仍会给出居家搭配', () => {
    const r = buildRecommend([], assessment({ concerns: ['肤色暗沉'] }), GOODS);
    expect(r.items.map((i) => i.kind)).toEqual(['goods']);
    expect(r.items[0].productId).toBe('h3');
  });
});
