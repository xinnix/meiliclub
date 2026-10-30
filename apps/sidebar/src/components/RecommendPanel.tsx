import { useEffect, useState } from 'react';
import { reportSend } from '../api/copilot';
import { fetchProductCard, fetchProducts, ProductBrief } from '../api/products';
import { fetchCouponTemplates, issueCoupon, CouponTemplateBrief } from '../api/coupons';
import { fetchRecommendations, SidebarRecommendations } from '../api/recommendations';
import { usePhaseHint } from '../hooks/usePhaseHint';
import type { WxAgent } from '../hooks/useWxAgent';

/** 推荐加载的拟人化阶段提示（recs 为 null 即加载中，前端轮换） */
const REC_PHASES = ['正在结合最近对话…', '正在挑选合适的商品…', '正在按兴趣排序…'];

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
}

/**
 * 推荐面板：画像驱动推荐（后端规则引擎）为主视图 + 全局产品搜索。
 * 不再全量平铺产品/券；券收敛到推荐区（不参与搜索）。
 * 发送走 P1 红线内人工确认（sendChatMessage）。
 * 上报来源 PRODUCT_CARD/COUPON_CARD；不带 generationId（与话术生成无采纳因果，归因锚点专属话术）。
 */
export default function RecommendPanel({ token, wx, externalUserId }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [recs, setRecs] = useState<SidebarRecommendations | null>(null);
  const recPhase = usePhaseHint(recs === null, REC_PHASES);
  const [allProducts, setAllProducts] = useState<ProductBrief[]>([]);
  const [fallbackCoupons, setFallbackCoupons] = useState<CouponTemplateBrief[] | null>(null);
  const [keyword, setKeyword] = useState('');

  // 推荐结果 + 全量产品（搜索池/推荐为空时兜底双用）
  useEffect(() => {
    fetchRecommendations(token, externalUserId)
      .then(setRecs)
      .catch(() => setRecs({ products: [], coupons: [] }));
    fetchProducts(token)
      .then(setAllProducts)
      .catch(() => setAllProducts([]));
  }, [token, externalUserId]);

  /** 发送产品小程序卡片（thumb_media_id 由后端组装） */
  const sendCard = async (p: ProductBrief) => {
    setBusy(`card-${p.id}`);
    setStatus(null);
    try {
      const card = await fetchProductCard(token, p.id);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: {
          appid: card.appid,
          title: card.title,
          imgUrl: card.imgUrl,
          page: card.page,
        },
      });
      setStatus(`已调起发送（${p.name} 卡片），请在企微客户端内确认`);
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

  /** 发放专属兑换卡：生成一次性实例 → 小程序卡片（客户进小程序 0 元兑换） */
  const sendCouponCard = async (t: CouponTemplateBrief) => {
    setBusy(`coupon-${t.id}`);
    setStatus(null);
    try {
      const { card, tokenPrefix } = await issueCoupon(token, t.id, externalUserId);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: {
          appid: card.appid,
          title: card.title,
          imgUrl: card.imgUrl,
          page: card.page,
        },
      });
      setStatus(`已调起发送（${t.name}），请在企微客户端内确认`);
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

  // 搜索模式（关键词非空）：全局产品名称即滤（前端过滤足够，目录规模小）
  const kw = keyword.trim().toLowerCase();
  const searching = kw.length > 0;
  const searchResults = searching
    ? allProducts.filter((p) => p.name.toLowerCase().includes(kw))
    : [];

  // 推荐券为空时兜底列表：惰性拉取（首次渲染推荐区为空才发请求）
  useEffect(() => {
    if (recs && recs.coupons.length === 0 && fallbackCoupons === null) {
      fetchCouponTemplates(token)
        .then(setFallbackCoupons)
        .catch(() => setFallbackCoupons([]));
    }
  }, [recs, fallbackCoupons, token]);

  const recProducts = recs?.products ?? [];
  const recCoupons = recs && recs.coupons.length > 0 ? recs.coupons : null;
  const couponFallback = recCoupons ? null : (fallbackCoupons ?? []);

  const renderProductRow = (p: ProductBrief) => (
    <div key={p.id} className="product-row">
      <span className="product-name">{p.name}</span>
      <span className="product-price">¥{(p.priceFen / 100).toFixed(0)}</span>
      <button
        className="btn-mini primary"
        disabled={busy === `card-${p.id}`}
        onClick={() => sendCard(p)}
      >
        {busy === `card-${p.id}` ? '…' : '发卡片'}
      </button>
    </div>
  );

  return (
    <section className="card">
      <input
        className="search-box"
        placeholder="搜索全部产品"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
      />

      {searching ? (
        <>
          <div className="products-title no-line">
            搜索结果
            <span className="cnt">
              {searchResults.length}/{allProducts.length}
            </span>
          </div>
          {searchResults.map(renderProductRow)}
          {searchResults.length === 0 && <div className="empty">没有匹配的产品</div>}
        </>
      ) : (
        <>
          {/* 为你推荐：画像规则引擎产物（带理由标签）；空则回退全量列表 */}
          <div className="products-title no-line">为你推荐</div>
          {recProducts.length > 0 ? (
            recProducts.map(({ product, reasons }) => (
              <div key={product.id} className="rec-row">
                <div className="rec-main">
                  <span className="product-name">{product.name}</span>
                  <span className="product-price">¥{(product.priceFen / 100).toFixed(0)}</span>
                  <button
                    className="btn-mini primary"
                    disabled={busy === `card-${product.id}`}
                    onClick={() => sendCard(product)}
                  >
                    {busy === `card-${product.id}` ? '…' : '发卡片'}
                  </button>
                </div>
                <div className="rec-reasons">
                  {reasons.map((r) => (
                    <span key={r} className="rec-reason">
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            ))
          ) : recs ? (
            <>
              {allProducts.map(renderProductRow)}
              {allProducts.length === 0 && <div className="empty">暂无可发的在售商品</div>}
            </>
          ) : (
            <div className="ghost">{recPhase}</div>
          )}

          {/* 适用优惠：与推荐产品/常买品类关联的兑换卡；空则回退全部可发卡种 */}
          {(recCoupons || couponFallback!.length > 0) && (
            <>
              <div className="products-title">适用优惠</div>
              {(recCoupons
                ? recCoupons.map(({ template, reason }) => ({ template, reason }))
                : couponFallback!.map((template) => ({ template, reason: '' }))
              ).map(({ template, reason }) => (
                <div key={template.id} className="rec-row">
                  <div className="rec-main">
                    <span className="product-name">{template.name}</span>
                    <span className="product-price">
                      {template.remaining === null ? '不限量' : `剩 ${template.remaining}`}
                    </span>
                    <button
                      className="btn-mini primary"
                      disabled={
                        busy === `coupon-${template.id}` ||
                        (template.remaining !== null && template.remaining <= 0)
                      }
                      onClick={() => sendCouponCard(template)}
                    >
                      {busy === `coupon-${template.id}` ? '…' : '发卡'}
                    </button>
                  </div>
                  {reason && (
                    <div className="rec-reasons">
                      <span className="rec-reason">{reason}</span>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}

      {status && <div className="status">{status}</div>}
    </section>
  );
}
