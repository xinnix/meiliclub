import { useState } from 'react';
import type { OrderBrief } from '../api/profile';

const STATUS_LABEL: Record<string, string> = {
  PENDING: '待支付',
  PAID: '已支付',
  COMPLETED: '已完成',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
};

const SOURCE_LABEL: Record<string, string> = {
  KF_SESSION: '客服会话',
  MINIAPP: '小程序下单',
  ADMIN_MANUAL: '后台代录',
  POINTS_REDEEM: '积分兑换',
  COUPON_REDEEM: '兑换卡核销',
};

function fmtDate(t: string | null): string {
  if (!t) return '—';
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function fmtFull(t: string | null): string {
  if (!t) return '—';
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 历史订单（Collapse 组内渲染）：单行点开三级详情（订单号/来源/时间）。
 * 积分兑换单无商品名，按来源显示「积分兑换」
 */
export default function OrderHistory({ orders }: { orders: OrderBrief[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (!orders.length) return <div className="empty">暂无订单</div>;

  return (
    <ul className="orders">
      {orders.map((o) => {
        const open = openId === o.id;
        return (
          <li
            key={o.id}
            className={`order${open ? ' open' : ''}`}
            onClick={() => setOpenId(open ? null : o.id)}
          >
            <div className="order-row">
              <span className="order-name">
                {o.productName ?? (o.source === 'POINTS_REDEEM' ? '积分兑换' : '—')}
              </span>
              <span className="order-side">
                <span className="order-amount">¥{(o.totalAmountFen / 100).toFixed(2)}</span>
                <span className={`order-status s-${o.status}`}>
                  {STATUS_LABEL[o.status] ?? o.status}
                </span>
                <svg
                  className="order-arrow"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </span>
            </div>
            <div className="order-sub">
              {o.paidAt ? `${fmtDate(o.paidAt)} 支付` : `${fmtDate(o.createdAt)} 下单`}
            </div>
            {open && (
              <div className="order-detail">
                <div>
                  订单号：<b>{o.orderNo}</b>
                </div>
                <div>
                  来源：<b>{SOURCE_LABEL[o.source] ?? o.source}</b>
                </div>
                {o.category && (
                  <div>
                    类目：<b>{o.category}</b>
                  </div>
                )}
                <div>
                  下单时间：<b>{fmtFull(o.createdAt)}</b>
                </div>
                {o.paidAt && (
                  <div>
                    支付时间：<b>{fmtFull(o.paidAt)}</b>
                  </div>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
