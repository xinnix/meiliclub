import OrderHistory from './OrderHistory';
import RecentSession from './RecentSession';
import type { ProfileResponse } from '../api/profile';

/** 客户资料面板：统计 + 历史订单 + 最近 KF 会话（低频查询区） */
export default function CustomerPanel({ profile }: { profile: ProfileResponse }) {
  const stats = [
    { label: '累计订单', value: String(profile.stats.totalOrders) },
    { label: '已支付', value: String(profile.stats.paidOrders) },
    { label: '累计金额', value: `¥${(profile.stats.totalPaidAmountFen / 100).toFixed(2)}` },
    { label: '积分', value: String(profile.stats.pointsBalance) },
  ];

  return (
    <>
      <section className="stats">
        {stats.map((s) => (
          <div key={s.label} className="stat">
            <div className="value">{s.value}</div>
            <div className="label">{s.label}</div>
          </div>
        ))}
      </section>
      <OrderHistory orders={profile.orders} />
      <RecentSession messages={profile.recentMessages} />
    </>
  );
}
