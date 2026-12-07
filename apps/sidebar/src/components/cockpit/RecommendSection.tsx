import { useEffect, useState } from 'react';
import { reportSend } from '../../api/copilot';
import { fetchProductCard, fetchProducts, ProductBrief } from '../../api/products';
import {
  fetchCouponTemplates,
  issueCoupon,
  dismissMarketingRun,
  CouponTemplateBrief,
} from '../../api/coupons';
import { fetchRecommendations } from '../../api/recommendations';
import type { WxAgent } from '../../hooks/useWxAgent';

/** 推荐货源视图：商品（带推荐理由数组）与券模板（带单条理由；营销引擎建议带 runId） */
interface Recs {
  products: { product: ProductBrief; reasons: string[] }[];
  coupons: {
    template: CouponTemplateBrief;
    reason: string;
    runId?: string;
    isAiSuggestion?: boolean;
  }[];
}

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  /** 递送回执（发送/复制/失败），与跟进 Tab 同通道；error=true 走红色语义 */
  status: { text: string; error?: boolean } | null;
  setStatus: (text: string | null, error?: boolean) => void;
}

/**
 * 推荐 Tab：能发给客户的东西里「挑」的那一半——商品、券、搜索。
 * 与跟进 Tab 的分工：跟进管「现在说什么」，推荐管「顺手带上什么」。
 * 推荐接口是纯规则打分（S1-S6），行内理由与「现在」的依据同源；
 * 发送仍逐条走 ww.sendChatMessage 人工确认（P1 红线，不动）。
 */
export default function RecommendSection({ token, wx, externalUserId, status, setStatus }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [recs, setRecs] = useState<Recs | null>(null);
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
      setStatus(`卡片发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  const sendCoupon = async (t: CouponTemplateBrief, runId?: string) => {
    setBusy(runId ? `coupon-${runId}` : `coupon-${t.id}`);
    setStatus(null);
    try {
      const { card, tokenPrefix } = await issueCoupon(token, t.id, externalUserId, runId);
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
      setStatus(`兑换卡发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  /** 忽略 AI 建议（runId → DISMISSED；本地移除该行） */
  const dismissSuggestion = async (runId: string) => {
    setBusy(`dismiss-${runId}`);
    try {
      await dismissMarketingRun(token, runId);
      setRecs((prev) =>
        prev ? { ...prev, coupons: prev.coupons.filter((c) => c.runId !== runId) } : prev,
      );
      setStatus('已忽略该建议');
    } catch (e: any) {
      setStatus(`忽略失败：${e.message}`, true);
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
  const coupons: Recs['coupons'] =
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

  const productRow = (p: ProductBrief, reason?: string) => {
    const yuan = p.priceFen / 100;
    const priceText = Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
    return goodsRow({
      key: p.id,
      kind: '商品',
      name: p.name,
      right: `¥${priceText}`,
      why: reason,
      action: busy === `card-${p.id}` ? '…' : '发卡',
      disabled: busy === `card-${p.id}`,
      onAct: () => void sendCard(p),
    });
  };

  return (
    <section className="cx-recommend">
      <div className="cx-card-title cx-recommend-title">推荐</div>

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
          {coupons.slice(0, 2).map(({ template: t, reason, runId, isAiSuggestion }) => {
            const busyKey = runId ? `coupon-${runId}` : `coupon-${t.id}`;
            return (
              <div key={runId ?? t.id} className="cx-row">
                <span className="cx-row-kind">{isAiSuggestion ? 'AI 券' : '券'}</span>
                <span className="cx-row-name">{t.name}</span>
                <span className="cx-row-right">
                  {t.remaining === null ? '不限量' : `剩 ${t.remaining}`}
                </span>
                <button
                  className="cx-act"
                  disabled={busy === busyKey || (t.remaining !== null && t.remaining <= 0)}
                  onClick={() => void sendCoupon(t, runId)}
                >
                  {busy === busyKey ? '…' : '发券'}
                </button>
                <span className="cx-row-why">
                  {reason}
                  {isAiSuggestion && runId && (
                    <button
                      className="cx-act"
                      disabled={busy === `dismiss-${runId}`}
                      onClick={() => void dismissSuggestion(runId)}
                    >
                      {busy === `dismiss-${runId}` ? '…' : '忽略'}
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </>
      )}

      {/* 搜索放末尾：它是"再加一件"，不是过滤器 */}
      <input
        className="cx-add"
        placeholder="＋ 搜别的商品"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
      />

      {status && <div className={`cx-status${status.error ? ' error' : ''}`}>{status.text}</div>}
    </section>
  );
}
