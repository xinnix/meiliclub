import { useState } from 'react';

/** 已生成的话术（队列里唯一会被生产出来的东西；商品/券是挑的，不是生产的） */
export interface TextPayload {
  id: string;
  /** 头部 meta：来源（AI 起草 / 跟进） */
  meta: string;
  body: string;
  streaming?: boolean;
  busy?: boolean;
  /** content = 最终发送/复制的文本（AI 只起草，销售可改后发） */
  onSend: (content: string) => void;
  onCopy?: (content: string) => void;
  onDrop: () => void;
  onRegenerate?: () => void;
  /** 编辑确认（发出/复制编辑稿）后同步卡上正文为编辑后文本（所见即所发） */
  onEditCommit?: (content: string) => void;
}

/** 递送回执（发送/复制/失败），由 ProfilePanel 统一写入；error=true 走红色语义 */
export interface StatusNotice {
  text: string;
  error?: boolean;
}

interface Props {
  /** 生成好的话术（来自「现在」的合并动作） */
  texts: TextPayload[];
  status: StatusNotice | null;
}

/**
 * 递过去（内嵌「即时应答与话术」卡底部，无卡壳）：能发给客户的话术都在这里。
 * 产出物（话术，唯一带实心按钮的东西）贴在动作正下方——判断到递送一卡闭环。
 * 商品/券/搜索是「挑」的那一半，住推荐 Tab。
 * AI 只起草：编辑态改写正文，发送/复制上报的是编辑后的最终文本（P1 红线不变：
 * 发送仍逐条走 ww.sendChatMessage，由销售在企微客户端确认）。
 */
export default function DeliverSection({ texts, status }: Props) {
  // 编辑态：哪张卡在编辑 + 草稿（局部 state，切卡互不影响）
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  // 无产出也无回执时整块隐藏
  if (texts.length === 0 && !status) return null;

  /** 进入编辑：草稿从当前正文起步 */
  const startEdit = (t: TextPayload) => {
    setEditingId(t.id);
    setDraft(t.body);
  };
  const exitEdit = () => setEditingId(null);

  return (
    <div className="cx-deliver">
      {texts.map((t) => {
        const editing = editingId === t.id;
        return (
          <div key={t.id} className={`cx-payload${t.streaming ? ' streaming' : ''}`}>
            <div className="cx-payload-head">
              <span className="cx-kind accent">话术</span>
              <span className="cx-payload-meta">{t.meta}</span>
            </div>
            {editing ? (
              <>
                <textarea
                  className="cx-paste-box"
                  autoFocus
                  rows={3}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <div className="cx-payload-acts">
                  <button
                    className="cx-send"
                    disabled={!draft.trim() || t.busy}
                    onClick={() => {
                      t.onSend(draft.trim());
                      t.onEditCommit?.(draft.trim());
                      exitEdit();
                    }}
                  >
                    {t.busy ? '发送中…' : '发出去'}
                  </button>
                  <span className="cx-payload-side">
                    <button className="cx-text-btn" onClick={exitEdit}>
                      取消
                    </button>
                  </span>
                </div>
              </>
            ) : (
              <>
                <p className="cx-payload-body">{t.body || '正在斟酌…'}</p>
                {!t.streaming && (
                  <div className="cx-payload-acts">
                    <button className="cx-send" disabled={t.busy} onClick={() => t.onSend(t.body)}>
                      {t.busy ? '发送中…' : '发出去'}
                    </button>
                    <span className="cx-payload-side">
                      {t.onCopy && (
                        <button className="cx-text-btn" onClick={() => t.onCopy!(t.body)}>
                          复制
                        </button>
                      )}
                      {t.onRegenerate && (
                        <button
                          className="cx-text-btn"
                          onClick={() => {
                            exitEdit();
                            t.onRegenerate!();
                          }}
                        >
                          换一版
                        </button>
                      )}
                      {!t.busy && (
                        <button className="cx-text-btn" onClick={() => startEdit(t)}>
                          编辑
                        </button>
                      )}
                      <button className="cx-text-btn" onClick={t.onDrop}>
                        不用
                      </button>
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {/* 货源层（商品/券/搜索）已迁往推荐 Tab 的 RecommendSection */}
      {status && <div className={`cx-status${status.error ? ' error' : ''}`}>{status.text}</div>}
    </div>
  );
}
