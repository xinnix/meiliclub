import type { TagItem } from '../../api/profile';
import { relativeTime } from '../../lib/reltime';

/**
 * 标签区（「客户动态记忆」内第四节）：客观归因层 chips 平铺，at 新→旧。
 * 行为标签（BEHAVIOR）是请求时从订单实时推导的，at 无归因意义不显示时间；
 * 活码/渠道/人工标签带「·X前」标注归因时刻（什么时候来的/什么时候打的标）。
 */
export default function TagsBlock({ tags }: { tags: TagItem[] }) {
  if (tags.length === 0) {
    return (
      <div className="cx-sec-body">
        <p className="ghost">暂无标签：扫活码加好友/下单行为自动标记</p>
      </div>
    );
  }
  const sorted = [...tags].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return (
    <div className="cx-sec-body">
      <div className="cx-tag-chips">
        {sorted.map((t, i) => (
          <span key={i} className="cx-chip">
            {t.name}
            {t.source !== 'BEHAVIOR' && <span className="cx-tag-at"> · {relativeTime(t.at)}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}
