import { useState } from 'react';
import type { TagItem } from '../api/profile';

const SOURCE_LABEL: Record<string, string> = {
  CHANNEL: '渠道',
  LIVECODE: '活码',
  BEHAVIOR: '行为',
};

const PREVIEW_COUNT = 3;

/**
 * 语义标签 chips：默认只露出 3 个（速览够用），
 * 其余收进「+N」二级展开——标签会越积越多，不能全量平铺一级
 */
export default function TagChips({ tags }: { tags: TagItem[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!tags.length) return null;

  const shown = expanded ? tags : tags.slice(0, PREVIEW_COUNT);
  const rest = tags.length - shown.length;
  return (
    <div className="quick-tags">
      {shown.map((t) => (
        <span
          key={`${t.source}-${t.name}`}
          className={`tag tag-${t.source.toLowerCase()}`}
          title={`来源：${SOURCE_LABEL[t.source] ?? t.source}`}
        >
          {t.name}
        </span>
      ))}
      {!expanded && rest > 0 && (
        <button className="tag tag-more" onClick={() => setExpanded(true)}>
          +{rest}
        </button>
      )}
      {expanded && tags.length > PREVIEW_COUNT && (
        <button className="tag tag-more" onClick={() => setExpanded(false)}>
          收起
        </button>
      )}
    </div>
  );
}
