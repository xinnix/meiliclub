interface Msg {
  role: string;
  type?: string;
  content: string;
  createdAt: string;
}

/** 最近 KF 会话摘要（Collapse 组内渲染，自有 DB 全量入库记录） */
export default function RecentSession({ messages }: { messages: Msg[] }) {
  if (!messages.length) return <div className="empty">无会话记录</div>;
  return (
    <ul className="messages">
      {messages.map((m, i) => (
        <li
          key={i}
          className={`message ${m.role === 'assistant' ? 'assistant' : m.role === 'note' ? 'note' : 'customer'}`}
        >
          <span className="role">
            {m.role === 'note' ? '粘贴' : m.role === 'assistant' ? '客服' : '顾客'}
          </span>
          <span className="content">
            {m.type === 'IMAGE' && '🖼 '}
            {m.type === 'VOICE' && '🎤 '}
            {m.type === 'VIDEO' && '🎬 '}
            {m.type === 'FILE' && '📎 '}
            {m.content}
          </span>
        </li>
      ))}
    </ul>
  );
}
