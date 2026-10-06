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

/** 发卡面板：产品小程序卡片 + 专属兑换卡（发送走 P1 红线内人工确认） */
export default function RecommendPanel({ token, wx, externalUserId, stream }: Props) {
  const { generationId } = stream;
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [products, setProducts] = useState<ProductBrief[]>([]);
  const [coupons, setCoupons] = useState<CouponTemplateBrief[]>([]);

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

  return (
    <>
      <section className="section">
        {products.length > 0 ? (
          <>
            <div className="products-title">产品卡片</div>
            {products.map((p) => (
              <div key={p.id} className="product-row">
                <span className="product-name">
                  {p.name} · ¥{(p.priceFen / 100).toFixed(0)}
                </span>
                <button
                  className="mini"
                  disabled={busy === `card-${p.id}`}
                  onClick={() => sendCard(p)}
                >
                  {busy === `card-${p.id}` ? '…' : '发卡片'}
                </button>
              </div>
            ))}
          </>
        ) : (
          <div className="empty">暂无可发的在售商品</div>
        )}

        {coupons.length > 0 && (
          <>
            <div className="products-title" style={{ marginTop: 12 }}>
              专属兑换卡
            </div>
            {coupons.map((t) => (
              <div key={t.id} className="product-row">
                <span className="product-name">
                  {t.name} · 剩余 {t.remaining ?? '∞'}
                </span>
                <button
                  className="mini"
                  disabled={busy === `coupon-${t.id}` || (t.remaining !== null && t.remaining <= 0)}
                  onClick={() => sendCouponCard(t)}
                >
                  {busy === `coupon-${t.id}` ? '…' : '发卡'}
                </button>
              </div>
            ))}
          </>
        )}

        {status && <div className="status">{status}</div>}
        <div className="hint">发送经企业微信客户端逐条人工确认（P1 红线，系统无自动发送）</div>
      </section>
    </>
  );
}
