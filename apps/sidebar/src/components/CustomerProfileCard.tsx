import { useState } from 'react';
import { updateProfile } from '../api/copilot';
import { usePhaseHint } from '../hooks/usePhaseHint';
import { confirmMemory, deleteMemory, saveMemory, type MemoryBrief } from '../api/profile';

/** 组序：禁忌置顶（健康安全优先），授权殿后（与 API 侧 formatForPrompt 同序） */
const TYPE_ORDER = ['TABOO', 'PREFERENCE', 'CYCLE', 'CONTEXT', 'HISTORY', 'AUTHORIZATION'] as const;

const TYPE_LABEL: Record<MemoryBrief['type'], string> = {
  TABOO: '禁忌',
  PREFERENCE: '偏好',
  CYCLE: '周期',
  CONTEXT: '场景',
  HISTORY: '历史',
  AUTHORIZATION: '授权',
};

/** 读模式下记忆单行条数上限（超出收起，点「展开其余」） */
const MEMORY_VISIBLE = 8;

/** 画像更新的拟人化阶段提示（单请求无阶段信号，前端轮换；展示于 status 区，卡头按钮保持短词） */
const PROFILE_PHASES = ['正在回顾互动记录…', '正在梳理客户偏好…', '正在更新画像…'];

/** 相对时间（前端简版：n 分钟前/n 小时前/n 天前/n 个月前） */
function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

/** 画像正文：默认限 4 行，长文「展开全部」（二级） */
function ClampText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className={`summary-body clampable${open ? ' open' : ''}`}>{text}</p>
      {text.length > 100 && (
        <button className="link clamp-toggle" onClick={() => setOpen(!open)}>
          {open ? '收起' : '展开全部'}
        </button>
      )}
    </>
  );
}

interface Props {
  token: string;
  externalUserId: string;
  profileSummary: string | null;
  profileUpdatedAt: string | null;
  profileLocked: boolean;
  /** 初始记忆（profile.memories）；增改删走本地 state，不整页刷新 */
  memories: MemoryBrief[];
  /** 画像更新成功后回调（ProfilePanel 刷新画像与标签） */
  onProfileUpdated?: () => void;
}

/**
 * 客户画像 + 记忆融合卡（跟进页上下文区）：
 * 卡内 tab 切换「画像 / 记忆」；画像段落 + 记忆紧凑单行列表（禁忌置顶，行点击展开全文）；
 * 操作按钮随 tab 切换（画像=更新、记忆=管理收纳确认/改/删/添加），避免组级折叠把列表越撑越长。
 */
export default function CustomerProfileCard({
  token,
  externalUserId,
  profileSummary,
  profileUpdatedAt,
  profileLocked,
  memories: initialMemories,
  onProfileUpdated,
}: Props) {
  const [memories, setMemories] = useState<MemoryBrief[]>(initialMemories);
  const [tab, setTab] = useState<'profile' | 'memory'>('profile');
  const [manage, setManage] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<MemoryBrief | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ type: MemoryBrief['type']; subject: string; content: string }>(
    { type: 'PREFERENCE', subject: '', content: '' },
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const profilePhase = usePhaseHint(profileBusy, PROFILE_PHASES);

  /** 强制重生成画像段落（素材=DB 侧 KF 会话/订单/已资产化的粘贴对话）；锁定时降级提示 */
  const doUpdateProfile = async () => {
    setProfileBusy(true);
    setProfileStatus(null);
    try {
      const r = await updateProfile(token, externalUserId);
      if (r.skippedReason === 'locked') {
        setProfileStatus('画像已被管理员锁定，暂不能自动更新');
      } else if (r.skippedReason === 'no_material') {
        setProfileStatus('暂无可供分析的素材（对话/订单不足）');
      } else if (r.skippedReason === 'llm_failed') {
        setProfileStatus('画像生成失败，请稍后重试');
      } else {
        onProfileUpdated?.(); // 成功后父组件刷新，卡片渲染新画像与新更新时间
      }
    } catch (e: any) {
      setProfileStatus(`画像更新失败：${e.message}`);
    } finally {
      setProfileBusy(false);
    }
  };

  const typeIndex = (t: string) => TYPE_ORDER.indexOf(t as (typeof TYPE_ORDER)[number]);
  const sorted = [...memories].sort((a, b) => typeIndex(a.type) - typeIndex(b.type));
  const visible = manage || showAll ? sorted : sorted.slice(0, MEMORY_VISIBLE);

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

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

  const closeForm = () => {
    setAdding(false);
    setEditing(null);
    setForm({ type: 'PREFERENCE', subject: '', content: '' });
  };

  function renderForm() {
    return (
      <div className="memory-form">
        <div className="memory-form-row">
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as MemoryBrief['type'] })}
          >
            {TYPE_ORDER.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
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
          <button className="btn-mini plain" onClick={closeForm}>
            取消
          </button>
          <button className="btn-mini primary" disabled={busy === 'save'} onClick={doSave}>
            {busy === 'save' ? '保存中…' : '保存（自动上锁）'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="card">
      <div className="sec-head" style={{ marginBottom: 0 }}>
        {/* 卡内文字型 tab：画像段落 / 记忆紧凑列表；操作按钮随 tab 切换 */}
        <div className="cp-tabs">
          <button
            className={`cp-tab${tab === 'profile' ? ' active' : ''}`}
            onClick={() => setTab('profile')}
          >
            画像
          </button>
          <button
            className={`cp-tab${tab === 'memory' ? ' active' : ''}`}
            onClick={() => setTab('memory')}
          >
            记忆{memories.length > 0 && <span className="n">{memories.length}</span>}
          </button>
        </div>
        <span className="spacer" />
        {tab === 'profile' ? (
          <>
            {profileLocked && <span className="sec-sub">已锁定</span>}
            <span className="sec-sub">
              {profileUpdatedAt ? `${relativeTime(profileUpdatedAt)}更新` : '未生成'}
            </span>
            <button className="btn-ghost" disabled={profileBusy} onClick={doUpdateProfile}>
              {profileBusy ? '分析中…' : '更新'}
            </button>
          </>
        ) : (
          (memories.length > 0 || manage) && (
            <button
              className={`btn-ghost${manage ? ' managing-on' : ''}`}
              onClick={() => {
                setManage(!manage);
                closeForm();
              }}
            >
              {manage ? '完成' : '管理'}
            </button>
          )
        )}
      </div>
      {tab === 'profile' ? (
        <>
          {(profileStatus || profileBusy) && (
            <div className="status">{profileBusy ? profilePhase : profileStatus}</div>
          )}
          {profileSummary ? (
            <ClampText text={profileSummary} />
          ) : (
            <p className="ghost">暂无画像：点右上「更新」立即生成，或随客户咨询/下单自动更新</p>
          )}
        </>
      ) : (
        <div className="cp-memory-block">
          {manage && (
            <div className="cp-memory-title">
              <span className="cp-manage-hint">点行可改删</span>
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
          )}
          {error && <p className="memory-error">{error}</p>}

          {sorted.length === 0 ? (
            <p className="ghost">暂无结构化记忆：AI 会随对话自动提取偏好/禁忌；也可手动添加</p>
          ) : (
            visible.map((m) => {
              const open = expandedIds.has(m.id);
              return (
                <div
                  key={m.id}
                  className={`memory${m.type === 'TABOO' ? ' taboo' : ''}${m.status === 'NEEDS_REVIEW' ? ' review' : ''}${open ? ' open' : ''}`.trimEnd()}
                >
                  <button
                    className="memory-main"
                    aria-expanded={open}
                    onClick={() => toggleExpand(m.id)}
                  >
                    <span className="memory-type">{TYPE_LABEL[m.type]}</span>
                    <span className="memory-text">
                      <b>{m.subject}</b> {m.content}
                      {m.locked && <span className="lock">已锁</span>}
                    </span>
                    {m.status === 'NEEDS_REVIEW' && !manage && (
                      <span className="memory-flag">待确认</span>
                    )}
                    <svg
                      className="memory-chevron"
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
                  </button>
                  <div className="memory-full">{m.content}</div>
                  {manage && (
                    <div className="memory-act">
                      {m.status === 'NEEDS_REVIEW' && (
                        <button
                          className="btn-mini primary"
                          disabled={busy === m.id}
                          onClick={() => doConfirm(m)}
                        >
                          确认
                        </button>
                      )}
                      <button
                        className="btn-mini plain"
                        onClick={() => {
                          setEditing(m);
                          setAdding(true);
                          setForm({ type: m.type, subject: m.subject, content: m.content });
                        }}
                      >
                        改
                      </button>
                      <button
                        className="btn-mini plain"
                        disabled={busy === m.id}
                        onClick={() => doDelete(m)}
                      >
                        删
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
          {!manage && !showAll && sorted.length > MEMORY_VISIBLE && (
            <button className="link cp-more-toggle" onClick={() => setShowAll(true)}>
              展开其余 {sorted.length - MEMORY_VISIBLE} 条
            </button>
          )}
          {(adding || editing) && renderForm()}
        </div>
      )}
    </section>
  );
}
