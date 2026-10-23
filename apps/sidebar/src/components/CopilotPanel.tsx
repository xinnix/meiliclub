import { useState } from 'react';
import {
  INTENT_LABELS,
  reportSend,
  STRATEGY_LABELS,
  STRATEGY_ORDER,
  updateProfile,
} from '../api/copilot';
import type { CopilotState } from '../hooks/useCopilotStream';
import type { WxAgent } from '../hooks/useWxAgent';

interface Props {
  token: string;
  wx: WxAgent;
  externalUserId: string;
  stream: CopilotState;
  /** 画像更新成功后回调（ProfilePanel 刷新画像与标签） */
  onProfileUpdated?: () => void;
}

function fmt(v?: number): string {
  return typeof v === 'number' ? v.toFixed(1) : '—';
}

/**
 * 跟进面板核心：意图识别 + 3 策略流式话术 + 一键发送/复制
 * 发送走 ww.sendChatMessage，销售在企微客户端逐条确认（P1 红线）
 * stream 状态由 ProfilePanel 提升（tab 保活 + generationId 跨面板归因）
 */
export default function CopilotPanel({
  token,
  wx,
  externalUserId,
  stream,
  onProfileUpdated,
}: Props) {
  const { intent, strategies, generationId, references, running, error, start } = stream;
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [refOpen, setRefOpen] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);

  /** 更新客户画像（原「生成标签」升级）：粘贴对话 → 强制重生成画像段落 */
  const doUpdateProfile = async () => {
    setProfileBusy(true);
    setStatus(null);
    try {
      const r = await updateProfile(token, externalUserId, pasted.trim() || undefined);
      if (r.skippedReason === 'locked') {
        setStatus('画像已被管理员锁定，暂不能自动更新');
      } else if (r.skippedReason === 'no_material') {
        setStatus('暂无可供分析的素材（对话/订单不足）');
      } else if (r.skippedReason === 'llm_failed') {
        setStatus('画像生成失败，请稍后重试');
      } else {
        setStatus('客户画像已更新，可在「客户」页查看');
        onProfileUpdated?.();
      }
    } catch (e: any) {
      setStatus(`画像更新失败：${e.message}`);
    } finally {
      setProfileBusy(false);
    }
  };

  const hasContent = STRATEGY_ORDER.some((s) => strategies[s]);
  const psychology = intent?.psychology;

  const send = async (strategy: string, content: string) => {
    if (!content) return;
    setBusy(strategy);
    setStatus(null);
    try {
      await wx.sendChatMessage({ msgtype: 'text', text: { content } });
      setStatus(`已调起发送（${STRATEGY_LABELS[strategy]}），请在企微客户端内确认`);
      void reportSend(token, {
        externalUserId,
        generationId: generationId ?? undefined,
        strategy,
        msgType: 'text',
        adopted: true,
        contentSnapshot: content,
      }).catch(() => {});
    } catch (e: any) {
      setStatus(`发送失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const copy = async (strategy: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setStatus(`已复制（${STRATEGY_LABELS[strategy]}）`);
      void reportSend(token, {
        externalUserId,
        generationId: generationId ?? undefined,
        strategy,
        msgType: 'text',
        adopted: false,
        contentSnapshot: content,
      }).catch(() => {});
    } catch {
      setStatus('复制失败，请手动选择文本');
    }
  };

  return (
    <>
      <section className="section copilot">
        <div className="copilot-head">
          <h3>AI 辅助话术</h3>
          <button
            className="primary"
            disabled={running}
            onClick={() => start(externalUserId, pasted.trim() || undefined)}
          >
            {running ? '生成中…' : hasContent ? '重新生成' : '分析并生成'}
          </button>
        </div>

        {/* 次级工具行：粘贴对话（默认收起，多数场景直接生成）/ 更新画像 */}
        <div className="copilot-tools">
          <button className="link" onClick={() => setPasteOpen(!pasteOpen)}>
            {pasteOpen ? '− 收起粘贴框' : '+ 粘贴客户对话（可选）'}
          </button>
          <button className="link" disabled={profileBusy || running} onClick={doUpdateProfile}>
            {profileBusy ? '画像分析中…' : '更新画像'}
          </button>
        </div>

        {pasteOpen && (
          <textarea
            className="paste-box"
            rows={3}
            placeholder="粘贴当前与客户的对话，AI 将据此判断意图并生成更贴的回复"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
        )}

        {intent && (
          <div className="intent-bar">
            <span className="intent-tag">
              意图：{INTENT_LABELS[intent.category] ?? intent.category}
            </span>
            {psychology && (
              <span className="psych">
                焦虑 {fmt(psychology.anxiety)} · 价格敏感 {fmt(psychology.priceSensitivity)} · 信任{' '}
                {fmt(psychology.trust)}
              </span>
            )}
          </div>
        )}

        {error && <div className="error-text">{error}</div>}

        {STRATEGY_ORDER.map((s) => (
          <div key={s} className="strategy-card">
            <div className="strategy-title">
              <span>{STRATEGY_LABELS[s]}</span>
              <div className="strategy-actions">
                <button
                  className="mini primary"
                  disabled={!strategies[s] || busy === s}
                  onClick={() => send(s, strategies[s])}
                >
                  发送
                </button>
                <button
                  className="mini"
                  disabled={!strategies[s]}
                  onClick={() => copy(s, strategies[s])}
                >
                  复制
                </button>
              </div>
            </div>
            <div className="strategy-body">
              {strategies[s] || <span className="ghost">{running ? '生成中…' : '待生成'}</span>}
            </div>
          </div>
        ))}

        {references.length > 0 && (
          <div className="ref-block">
            <button
              className={`ref-toggle${refOpen ? ' open' : ''}`}
              onClick={() => setRefOpen(!refOpen)}
            >
              <svg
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
              参考来源（{references.length}）
            </button>
            {refOpen &&
              references.map((r) => (
                <a key={r.url} href={r.url} target="_blank" rel="noreferrer" className="ref-link">
                  {r.title}
                </a>
              ))}
          </div>
        )}

        {status && <div className="status">{status}</div>}
        <div className="hint">发送经企业微信客户端逐条人工确认（P1 红线，系统无自动发送）</div>
      </section>
    </>
  );
}
