import { useState } from 'react';
import { confirmMemory, deleteMemory, saveMemory, type MemoryBrief } from '../api/profile';

/** 组序：禁忌置顶（健康安全优先），授权殿后（与 API 侧 formatForPrompt 同序） */
const TYPE_ORDER = ['TABOO', 'PREFERENCE', 'CYCLE', 'CONTEXT', 'HISTORY', 'AUTHORIZATION'] as const;

const TYPE_META: Record<MemoryBrief['type'], { label: string; color: string }> = {
  TABOO: { label: '禁忌', color: '#e64545' },
  PREFERENCE: { label: '偏好', color: '#2f6fed' },
  CYCLE: { label: '周期', color: '#0e9488' },
  CONTEXT: { label: '场景', color: '#7c5cd6' },
  HISTORY: { label: '历史', color: '#8a8f99' },
  AUTHORIZATION: { label: '授权', color: '#2e9e5b' },
};

interface Props {
  token: string;
  externalUserId: string;
  /** 初始记忆（profile.memories）；增改删走本地 state，不整页刷新 */
  initialMemories: MemoryBrief[];
}

/**
 * 客户记忆卡（ContactMemory，vision §8）：销售侧查改删。
 * 禁忌置顶红标；待确认可一键确认；人工编辑自动上锁（AI 不再覆盖）。
 */
export default function MemoryCard({ token, externalUserId, initialMemories }: Props) {
  const [memories, setMemories] = useState<MemoryBrief[]>(initialMemories);
  const [editing, setEditing] = useState<MemoryBrief | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ type: MemoryBrief['type']; subject: string; content: string }>(
    {
      type: 'PREFERENCE',
      subject: '',
      content: '',
    },
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!initialMemories.length && !adding && !error) {
    // 无记忆时保持轻量：仅一条可展开的引导（不占版面）
    return (
      <section className="section memory-card">
        <div className="section-title-row">
          <h3>客户记忆</h3>
          <button className="link" onClick={() => setAdding(true)}>
            + 添加
          </button>
        </div>
        <p className="ghost">暂无结构化记忆：AI 会随对话自动提取偏好/禁忌；也可手动添加</p>
        {adding && renderForm()}
      </section>
    );
  }

  const grouped = TYPE_ORDER.map((type) => ({
    type,
    items: memories.filter((m) => m.type === type),
  })).filter((g) => g.items.length > 0);

  const doConfirm = async (m: MemoryBrief) => {
    setBusy(m.id);
    setError(null);
    try {
      const updated = await confirmMemory(token, m.id, externalUserId);
      setMemories((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, status: updated.status } : x)),
      );
    } catch (e: any) {
      setError(`确认失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const doDelete = async (m: MemoryBrief) => {
    if (!window.confirm(`删除记忆「${m.subject}」？`)) return;
    setBusy(m.id);
    setError(null);
    try {
      await deleteMemory(token, m.id, externalUserId);
      setMemories((prev) => prev.filter((x) => x.id !== m.id));
    } catch (e: any) {
      setError(`删除失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const doSave = async () => {
    if (!form.subject.trim() || !form.content.trim()) {
      setError('主题词与内容不能为空');
      return;
    }
    setBusy('save');
    setError(null);
    try {
      const saved = await saveMemory(token, {
        externalUserId,
        memoryId: editing?.id,
        type: form.type,
        subject: form.subject.trim(),
        content: form.content.trim(),
      });
      setMemories((prev) => {
        const next = prev.filter((x) => x.id !== saved.id);
        next.unshift(saved);
        return next;
      });
      setAdding(false);
      setEditing(null);
      setForm({ type: 'PREFERENCE', subject: '', content: '' });
    } catch (e: any) {
      setError(`保存失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  function renderForm() {
    return (
      <div className="memory-form">
        <div className="memory-form-row">
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as MemoryBrief['type'] })}
          >
            {(Object.keys(TYPE_META) as MemoryBrief['type'][]).map((t) => (
              <option key={t} value={t}>
                {TYPE_META[t].label}
              </option>
            ))}
          </select>
          <input
            value={form.subject}
            maxLength={12}
            placeholder="主题词（如：过敏原）"
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
          />
        </div>
        <textarea
          value={form.content}
          maxLength={200}
          rows={2}
          placeholder="一句话结论（如：对山椒素过敏）"
          onChange={(e) => setForm({ ...form, content: e.target.value })}
        />
        <div className="memory-form-actions">
          <button
            className="link"
            onClick={() => {
              setAdding(false);
              setEditing(null);
              setForm({ type: 'PREFERENCE', subject: '', content: '' });
            }}
          >
            取消
          </button>
          <button className="primary" disabled={busy === 'save'} onClick={doSave}>
            {busy === 'save' ? '保存中…' : '保存（自动上锁）'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="section memory-card">
      <div className="section-title-row">
        <h3>客户记忆</h3>
        <button
          className="link"
          onClick={() => {
            setEditing(null);
            setAdding(true);
          }}
        >
          + 添加
        </button>
      </div>
      {error && <p className="memory-error">{error}</p>}
      {grouped.map((g) => (
        <div key={g.type} className="memory-group">
          <div className="memory-group-title" style={{ color: TYPE_META[g.type].color }}>
            {TYPE_META[g.type].label}
          </div>
          {g.items.map((m) => (
            <div
              key={m.id}
              className={`memory-item${m.status === 'NEEDS_REVIEW' ? ' needs-review' : ''}`}
            >
              {m.status === 'NEEDS_REVIEW' ? (
                <button
                  className="memory-review-btn"
                  disabled={busy === m.id}
                  onClick={() => doConfirm(m)}
                  title="点击确认这条记忆"
                >
                  待确认
                </button>
              ) : null}
              <div className="memory-body">
                <span className="memory-subject">{m.subject}</span>
                <span className="memory-content">
                  {m.content}
                  {m.locked && (
                    <span className="memory-lock" title="已锁定，AI 不会覆盖">
                      🔒
                    </span>
                  )}
                </span>
              </div>
              <div className="memory-actions">
                <button
                  className="link"
                  onClick={() => {
                    setEditing(m);
                    setAdding(true);
                    setForm({ type: m.type, subject: m.subject, content: m.content });
                  }}
                >
                  改
                </button>
                <button className="link" disabled={busy === m.id} onClick={() => doDelete(m)}>
                  删
                </button>
              </div>
            </div>
          ))}
        </div>
      ))}
      {(adding || editing) && renderForm()}
    </section>
  );
}
