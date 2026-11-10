import { useEffect, useState } from 'react';
import { reportSend } from '../../api/copilot';
import type { PushHint } from '../../api/copilot';
import { fetchProductCard, ProductBrief } from '../../api/products';
import { issueCoupon, CouponTemplateBrief } from '../../api/coupons';
import { fetchRecommendations } from '../../api/recommendations';
import type { WxAgent } from '../../hooks/useWxAgent';

interface Recs {
  products: { product: ProductBrief; reasons: string[] }[];
  coupons: { template: CouponTemplateBrief; reason: string; runId?: string }[];
}

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  /** 洞察推送建议（intent 产出）：null / type=null ⇒ 整块不渲染 */
  hint: PushHint | null;
  status: { text: string; error?: boolean } | null;
  setStatus: (text: string | null, error?: boolean) => void;
}

/** 条目行：kind/name/right/why 与推荐 Tab 货源行同构 */
interface Row {
  kind: string;
  id: string;
  name: string;
  right?: string;
  why?: string;
  runId?: string;
}

function priceOf(fen: number): string {
  const yuan = fen / 100;
  return `¥${Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2)}`;
}

export default function PushSuggestions({ token, wx, externalUserId, hint, setStatus }: Props) {
  const [row, setRow] = useState<Row | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** hint 变化 ⇒ 拉推荐、按类型取首条成行；推荐空/失败退成引导行 */
  useEffect(() => {
    if (!hint?.type) {
      setRow(null);
      return;
    }
    let alive = true;
    fetchRecommendations(token, externalUserId)
      .then((recs: Recs) => {
        if (!alive) return;
        if (hint.type === 'PRODUCT') {
          const p = recs.products?.[0];
          setRow(
            p
              ? {
                  kind: '商品',
                  id: p.product.id,
                  name: p.product.name,
                  right: priceOf(p.product.priceFen),
                  why: p.reasons?.[0] ?? hint.reason,
                }
              : {
                  kind: '商品',
                  id: '',
                  name: '建议推商品：暂无合适条目，去推荐 Tab 看看',
                  why: hint.reason,
                },
          );
        } else {
          const c = recs.coupons?.[0];
          setRow(
            c
              ? {
                  kind: '优惠券',
                  id: c.template.id,
                  name: c.template.name,
                  right: c.runId ? 'AI 建议' : undefined,
                  why: c.reason ?? hint.reason,
                  runId: c.runId,
                }
              : { kind: '优惠券', id: '', name: '建议推券：暂无可用券模板', why: hint.reason },
          );
        }
      })
      .catch(() => {
        if (!alive) return;
        setRow({
          kind: hint.type === 'PRODUCT' ? '商品' : '优惠券',
          id: '',
          name: '推荐服务暂不可用',
          why: hint.reason,
        });
      });
    return () => {
      alive = false;
    };
  }, [hint?.type, hint?.reason, externalUserId]);

  const sendCard = async () => {
    if (!row?.id) return;
    setBusy('card');
    setStatus(null);
    try {
      const card = await fetchProductCard(token, row.id);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: { appid: card.appid, title: card.title, imgUrl: card.imgUrl, page: card.page },
      });
      setStatus(`已递出「${row.name}」，请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        source: 'PRODUCT_CARD',
        msgType: 'miniprogram',
        adopted: true,
        contentSnapshot: row.name,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`卡片发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  const sendCoupon = async () => {
    if (!row?.id) return;
    setBusy('coupon');
    setStatus(null);
    try {
      const { card, tokenPrefix } = await issueCoupon(token, row.id, externalUserId, row.runId);
      await wx.sendChatMessage({
        msgtype: 'miniprogram',
        miniprogram: { appid: card.appid, title: card.title, imgUrl: card.imgUrl, page: card.page },
      });
      setStatus(`已递出「${row.name}」，请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        source: 'COUPON_CARD',
        msgType: 'miniprogram',
        adopted: true,
        contentSnapshot: `兑换卡：${row.name} token:${tokenPrefix}`,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`兑换卡发送失败：${e.message}`, true);
    } finally {
      setBusy(null);
    }
  };

  if (!row) return null;
  const action = busy ? '…' : row.kind === '商品' ? '发卡' : '发券';
  return (
    <div className="cx-pushhint">
      <div className="cx-pushhint-head">
        <span className="cx-kind accent">建议推送</span>
        {hint?.reason && <span className="cx-pushhint-why">{hint.reason}</span>}
      </div>
      <div className="cx-row">
        <span className="cx-row-kind">{row.kind}</span>
        <span className="cx-row-name">{row.name}</span>
        {row.right && <span className="cx-row-right">{row.right}</span>}
        {row.id && (
          <button
            className="cx-act"
            disabled={!!busy}
            onClick={() => void (row.kind === '商品' ? sendCard() : sendCoupon())}
          >
            {action}
          </button>
        )}
      </div>
      {row.why && <div className="cx-row-why">{row.why}</div>}
    </div>
  );
}
