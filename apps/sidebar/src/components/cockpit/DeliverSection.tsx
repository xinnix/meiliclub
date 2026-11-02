import { useEffect, useState } from 'react';
import { reportSend } from '../../api/copilot';
import { fetchProductCard, fetchProducts, ProductBrief } from '../../api/products';
import { fetchCouponTemplates, issueCoupon, CouponTemplateBrief } from '../../api/coupons';
import { fetchRecommendations } from '../../api/recommendations';
import type { WxAgent } from '../../hooks/useWxAgent';

/** 已生成的话术（队列里唯一会被生产出来的东西；商品/券是挑的，不是生产的） */
export interface TextPayload {
  id: string;
  /** 头部 meta：档位名或来源（稳住 / 跟进） */
  meta: string;
  body: string;
  streaming?: boolean;
  busy?: boolean;
  onSend: () => void;
  onCopy?: () => void;
  onDrop: () => void;
  onRegenerate?: () => void;
}

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  /** 生成好的话术（来自「现在」），按档位排在最上面 */
  texts: TextPayload[];
  status: string | null;
  setStatus: (s: string | null) => void;
}

/**
 * 递过去：能发给客户的东西都在这里，分两层读。
 * 第一层是产出物（话术，唯一带实心按钮的东西），第二层是可挑的货源（商品/券，行尾文字动作）。
 * 搜索放在最末——它是"再加一件"，不是过滤器，放在队列中间会把队列切断。
 * 发送仍逐条走 ww.sendChatMessage，每条约需销售在企微客户端确认（P1 红线，不动）。
 */
export default function DeliverSection({
  token,
  wx,
  externalUserId,
  texts,
  status,
  setStatus,
}: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [recs, setRecs] = useState<{
    products: { product: ProductBrief; reasons: string[] }[];
    coupons: { template: CouponTemplateBrief; reason: string }[];
  } | null>(null);
  const [allProducts, setAllProducts] = useState<ProductBrief[]>([]);
  const [fallbackCoupons, setFallbackCoupons] = useState<CouponTemplateBrief[] | null>(null);
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    fetchRecommendations(token, externalUserId)
      .then(setRecs)
      .catch(() => setRecs({ products: [], coupons: [] }));
    fetchProducts(token)
      .then(setAllProducts)
      .catch(() => setAllProducts([]));
  }, [token, externalUserId]);

  // 推荐券为空时兜底可发卡种（惰性拉取）
  useEffect(() => {
    if (recs && recs.coupons.length === 0 && fallbackCoupons === null) {
      fetchCouponTemplates(token)
        .then((list) => setFallbackCoupons(list))
        .catch(() => setFallbackCoupons([]));
    }
  }, [recs, fallbackCoupons, token]);

  const sendCard = async (p: ProductBrief) => {
    setBusy(`card-${p.id}`);
    setStatus(null);
    try {
      const card = await fetchProductCard(token, p.id);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: { appid: card.appid, title: card.title, imgUrl: card.imgUrl, page: card.page },
      });
      setStatus(`已递出「${p.name}」，请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        source: 'PRODUCT_CARD',
        msgType: 'miniprogram',
        adopted: true,
        contentSnapshot: p.name,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`卡片发送失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const sendCoupon = async (t: CouponTemplateBrief) => {
    setBusy(`coupon-${t.id}`);
    setStatus(null);
    try {
      const { card, tokenPrefix } = await issueCoupon(token, t.id, externalUserId);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: { appid: card.appid, title: card.title, imgUrl: card.imgUrl, page: card.page },
      });
      setStatus(`已递出「${t.name}」，请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        source: 'COUPON_CARD',
        msgType: 'miniprogram',
        adopted: true,
        contentSnapshot: `兑换卡：${t.name} token:${tokenPrefix}`,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`兑换卡发送失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const kw = keyword.trim().toLowerCase();
  const searching = kw.length > 0;
  const searchResults = searching
    ? allProducts.filter((p) => p.name.toLowerCase().includes(kw))
    : [];

  const products = recs?.products ?? [];
  const coupons =
    recs && recs.coupons.length > 0
      ? recs.coupons
      : (fallbackCoupons ?? []).map((template) => ({ template, reason: '' }));

  /** 货源行：名称 + 价格 + 行尾文字动作，理由独占第二行（它和结论的依据同源） */
  const goodsRow = (opts: {
    key: string;
    kind: string;
    name: string;
    right: string;
    why?: string;
    action: string;
    disabled?: boolean;
    onAct: () => void;
  }) => (
    <div key={opts.key} className="cx-row">
      <span className="cx-row-kind">{opts.kind}</span>
      <span className="cx-row-name">{opts.name}</span>
      <span className="cx-row-right">{opts.right}</span>
      <button className="cx-act" disabled={opts.disabled} onClick={opts.onAct}>
        {opts.action}
      </button>
      {opts.why && <span className="cx-row-why">{opts.why}</span>}
    </div>
  );

  const productRow = (p: ProductBrief, reason?: string) =>
    goodsRow({
      key: p.id,
      kind: '商品',
      name: p.name,
      right: `¥${(p.priceFen / 100).toFixed(0)}`,
      why: reason,
      action: busy === `card-${p.id}` ? '…' : '发卡',
      disabled: busy === `card-${p.id}`,
      onAct: () => void sendCard(p),
    });

  return (
    <section className="cx-deliver">
      <div className="cx-label">递过去</div>

      {/* 第一层：产出物。整页唯一带实心按钮的东西 */}
      {texts.map((t) => (
        <div key={t.id} className={`cx-payload${t.streaming ? ' streaming' : ''}`}>
          <div className="cx-payload-head">
            <span className="cx-kind accent">话术</span>
            <span className="cx-payload-meta">{t.meta}</span>
          </div>
          <p className="cx-payload-body">{t.body || '正在斟酌…'}</p>
          {!t.streaming && (
            <div className="cx-payload-acts">
              <button className="cx-send" disabled={t.busy} onClick={t.onSend}>
                {t.busy ? '发送中…' : '发出去'}
              </button>
              {t.onCopy && (
                <button className="cx-text-btn" onClick={t.onCopy}>
                  复制
                </button>
              )}
              {t.onRegenerate && (
                <button className="cx-text-btn" onClick={t.onRegenerate}>
                  换一版
                </button>
              )}
              <button className="cx-text-btn" onClick={t.onDrop}>
                不用
              </button>
            </div>
          )}
        </div>
      ))}

      {/* 第二层：货源 */}
      {texts.length > 0 && <div className="cx-sub-label">顺手带上</div>}
      {searching ? (
        searchResults.length > 0 ? (
          searchResults.map((p) => productRow(p, undefined))
        ) : (
          <div className="cx-empty">没有匹配的商品</div>
        )
      ) : recs === null ? (
        <div className="cx-empty">正在挑选…</div>
      ) : (
        <>
          {products.slice(0, 3).map(({ product, reasons }) => productRow(product, reasons[0]))}
          {products.length === 0 && allProducts.slice(0, 3).map((p) => productRow(p, undefined))}
          {coupons.slice(0, 2).map(({ template: t, reason }) =>
            goodsRow({
              key: t.id,
              kind: '券',
              name: t.name,
              right: t.remaining === null ? '不限量' : `剩 ${t.remaining}`,
              why: reason,
              action: busy === `coupon-${t.id}` ? '…' : '发券',
              disabled: busy === `coupon-${t.id}` || (t.remaining !== null && t.remaining <= 0),
              onAct: () => void sendCoupon(t),
            }),
          )}
        </>
      )}

      {/* 搜索放末尾：它是"再加一件"，不是过滤器 */}
      <input
        className="cx-add"
        placeholder="＋ 搜别的商品"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
      />

      {status && <div className="cx-status">{status}</div>}
    </section>
  );
}
