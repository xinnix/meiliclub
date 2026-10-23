import { useEffect, useState } from 'react';
import { reportSend } from '../api/copilot';
import { fetchProductCard, fetchProducts, ProductBrief } from '../api/products';
import { fetchCouponTemplates, issueCoupon, CouponTemplateBrief } from '../api/coupons';
import type { CopilotState } from '../hooks/useCopilotStream';
import type { WxAgent } from '../hooks/useWxAgent';

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  stream: CopilotState;
}

/** 发卡面板：搜索 + 产品小程序卡片 + 专属兑换卡（发送走 P1 红线内人工确认） */
export default function RecommendPanel({ token, wx, externalUserId, stream }: Props) {
  const { generationId } = stream;
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [products, setProducts] = useState<ProductBrief[]>([]);
  const [coupons, setCoupons] = useState<CouponTemplateBrief[]>([]);
  const [keyword, setKeyword] = useState('');

  // 在售商品列表（产品卡片选择用）+ 可发兑换卡种
  useEffect(() => {
    fetchProducts(token)
      .then(setProducts)
      .catch(() => setProducts([]));
    fetchCouponTemplates(token)
      .then(setCoupons)
      .catch(() => setCoupons([]));
  }, [token]);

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
        generationId: generationId ?? undefined,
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
        generationId: generationId ?? undefined,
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

  // 名称即滤（前端过滤足够，列表规模小）
  const kw = keyword.trim().toLowerCase();
  const filteredProducts = kw
    ? products.filter((p) => p.name.toLowerCase().includes(kw))
    : products;
  const filteredCoupons = kw ? coupons.filter((t) => t.name.toLowerCase().includes(kw)) : coupons;
  const hasAny = products.length > 0 || coupons.length > 0;

  return (
    <section className="section">
      {hasAny ? (
        <>
          <input
            className="search-box"
            placeholder="搜索产品 / 兑换卡名称"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />

          {products.length > 0 && (
            <>
              <div className="products-title no-line">
                产品卡片
                <span className="cnt">
                  {filteredProducts.length}/{products.length}
                </span>
              </div>
              {filteredProducts.map((p) => (
                <div key={p.id} className="product-row">
                  <span className="product-name">{p.name}</span>
                  <span className="product-price">¥{(p.priceFen / 100).toFixed(0)}</span>
                  <button
                    className="mini primary"
                    disabled={busy === `card-${p.id}`}
                    onClick={() => sendCard(p)}
                  >
                    {busy === `card-${p.id}` ? '…' : '发卡片'}
                  </button>
                </div>
              ))}
              {filteredProducts.length === 0 && <div className="empty">没有匹配的产品</div>}
            </>
          )}

          {coupons.length > 0 && (
            <>
              <div className="products-title">
                专属兑换卡
                <span className="cnt">
                  {filteredCoupons.length}/{coupons.length}
                </span>
              </div>
              {filteredCoupons.map((t) => (
                <div key={t.id} className="product-row">
                  <span className="product-name">{t.name}</span>
                  <span className="product-price">剩余 {t.remaining ?? '∞'}</span>
                  <button
                    className="mini primary"
                    disabled={
                      busy === `coupon-${t.id}` || (t.remaining !== null && t.remaining <= 0)
                    }
                    onClick={() => sendCouponCard(t)}
                  >
                    {busy === `coupon-${t.id}` ? '…' : '发卡'}
                  </button>
                </div>
              ))}
              {filteredCoupons.length === 0 && <div className="empty">没有匹配的兑换卡</div>}
            </>
          )}
        </>
      ) : (
        <div className="empty">暂无可发的在售商品</div>
      )}

      {status && <div className="status">{status}</div>}
      <div className="hint">发送经企业微信客户端逐条人工确认（P1 红线，系统无自动发送）</div>
    </section>
  );
}
