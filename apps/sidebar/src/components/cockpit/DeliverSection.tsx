/** 已生成的话术（队列里唯一会被生产出来的东西；商品/券是挑的，不是生产的） */
export interface TextPayload {
  id: string;
  /** 头部 meta：来源（AI 起草 / 跟进） */
  meta: string;
  body: string;
  streaming?: boolean;
  busy?: boolean;
  /** 发送：递给企微客户端弹确认窗（用户点发送才进会话），成功报强采纳 */
  onSend: (content: string) => void;
  onDrop: () => void;
  onRegenerate?: () => void;
}

/** 递送回执（采纳/失败），由 ProfilePanel 统一写入；error=true 走红色语义 */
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
 * 递过去（内嵌「即时应答与话术」卡底部，无卡壳）：能递给客户的话术都在这里。
 * 产出物（话术，唯一带实心按钮的东西）贴在动作正下方——判断到递送一卡闭环。
 * 商品/券/搜索是「挑」的那一半，住推荐 Tab。
 * 2026-11-10 二次拍板：主按钮=「发送」，走 ww.sendChatMessage 与推荐卡同链路——
 * 内容递给企微客户端弹确认窗，不主动发、销售点发送才进会话（此前「采纳=复制」
 * 剪贴板版实测无感知被否；SDK 无写聊天输入框能力，弹窗确认即 P1 的人工确认环节）。
 */
export default function DeliverSection({ texts, status }: Props) {
  // 无产出也无回执时整块隐藏
  if (texts.length === 0 && !status) return null;

  return (
    <div className="cx-deliver">
      {texts.map((t) => (
        <div key={t.id} className={`cx-payload${t.streaming ? ' streaming' : ''}`}>
          <div className="cx-payload-head">
            <span className="cx-kind accent">话术</span>
            <span className="cx-payload-meta">{t.meta}</span>
          </div>
          <p className="cx-payload-body">{t.body || '正在斟酌…'}</p>
          {!t.streaming && (
            <div className="cx-payload-acts">
              <button className="cx-send" disabled={t.busy} onClick={() => t.onSend(t.body)}>
                {t.busy ? '发送中…' : '发送'}
              </button>
              <span className="cx-payload-side">
                {t.onRegenerate && (
                  <button className="cx-text-btn" onClick={t.onRegenerate}>
                    换一版
                  </button>
                )}
                <button className="cx-text-btn" onClick={t.onDrop}>
                  不用
                </button>
              </span>
            </div>
          )}
        </div>
      ))}

      {/* 货源层（商品/券/搜索）已迁往推荐 Tab 的 RecommendSection */}
      {status && <div className={`cx-status${status.error ? ' error' : ''}`}>{status.text}</div>}
    </div>
  );
}
