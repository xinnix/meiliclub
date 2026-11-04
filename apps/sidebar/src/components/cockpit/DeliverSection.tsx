/** 已生成的话术（队列里唯一会被生产出来的东西；商品/券是挑的，不是生产的） */
export interface TextPayload {
  id: string;
  /** 头部 meta：档位名或来源（稳住 / 跟进） */
  meta: string;
  body: string;
  streaming?: boolean;
  busy?: boolean;
  onSend: () => void;
  onCopy?: () => void;
  onDrop: () => void;
  onRegenerate?: () => void;
}

/** 递送回执（发送/复制/失败），由 ProfilePanel 统一写入；error=true 走红色语义 */
interface StatusNotice {
  text: string;
  error?: boolean;
}

interface Props {
  /** 生成好的话术（来自「现在」），按档位排在最上面 */
  texts: TextPayload[];
  status: StatusNotice | null;
}

/**
 * 递过去（跟进 Tab）：能发给客户的话术都在这里。
 * 第一层是产出物（话术，唯一带实心按钮的东西），贴在「现在」结论正下方——
 * 判断到递送一屏闭环。商品/券/搜索是「挑」的那一半，住推荐 Tab。
 * 发送仍逐条走 ww.sendChatMessage，每条约需销售在企微客户端确认（P1 红线，不动）。
 */
export default function DeliverSection({ texts, status }: Props) {
  // 无产出也无回执时整卡隐藏——一行孤 label 不是信息
  if (texts.length === 0 && !status) return null;

  return (
    <section className="cx-deliver">
      <div className="cx-label">递过去</div>

      {/* 第一层：产出物。整页唯一带实心按钮的东西 */}
      {texts.map((t) => (
        <div key={t.id} className={`cx-payload${t.streaming ? ' streaming' : ''}`}>
          <div className="cx-payload-head">
            <span className="cx-kind accent">话术</span>
            <span className="cx-payload-meta">{t.meta}</span>
          </div>
          <p className="cx-payload-body">{t.body || '正在斟酌…'}</p>
          {!t.streaming && (
            <div className="cx-payload-acts">
              <button className="cx-send" disabled={t.busy} onClick={t.onSend}>
                {t.busy ? '发送中…' : '发出去'}
              </button>
              {t.onCopy && (
                <button className="cx-text-btn" onClick={t.onCopy}>
                  复制
                </button>
              )}
              {t.onRegenerate && (
                <button className="cx-text-btn" onClick={t.onRegenerate}>
                  换一版
                </button>
              )}
              <button className="cx-text-btn" onClick={t.onDrop}>
                不用
              </button>
            </div>
          )}
        </div>
      ))}

      {/* 货源层（商品/券/搜索）已迁往推荐 Tab 的 RecommendSection */}
      {status && <div className={`cx-status${status.error ? ' error' : ''}`}>{status.text}</div>}
    </section>
  );
}
