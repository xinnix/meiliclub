import { useEffect, useRef, useState } from 'react';
import { Button, Card, Input, Space, Tag, Tooltip, Typography, message as antdMessage } from 'antd';
import { SendOutlined, StopOutlined, UserOutlined, RobotOutlined } from '@ant-design/icons';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { BossAgentChatEventSchema } from '@meiliclub/shared';
import type { LooseValue } from '../../../types/api';

/**
 * 经营洞察助手（boss_insight 场景）：聊天页（新形态，豁免 StandardListPage——
 * 无列表/表单/CRUD 语义）。SSE 直连 REST /api/agent-chat（与 tRPC 同源 Admin JWT）。
 * 会话历史仅存前端 state（刷新即清空，v1 明示取舍）。
 */

interface ToolCall {
  name: string;
  label: string;
  ok?: boolean;
  ms?: number;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  tools?: ToolCall[];
  error?: string;
}

const SUGGESTED_QUESTIONS = [
  '最近 7 天销量怎么样？',
  '卖得最好的产品是哪个？',
  '消费最高的客户有哪些？',
  '最近一个月营收趋势如何？',
];

/**
 * 助手消息的 markdown 渲染样式（react-markdown components 映射，原生标签 → 气泡内排版）。
 * 表格/加粗/列表是经营回答的高频语法（LLM 习惯用表格列排行数据）。
 */
const markdownComponents = {
  p: ({ children }: LooseValue) => <p style={{ margin: '0 0 8px' }}>{children}</p>,
  ul: ({ children }: LooseValue) => (
    <ul style={{ margin: '0 0 8px', paddingLeft: 20 }}>{children}</ul>
  ),
  ol: ({ children }: LooseValue) => (
    <ol style={{ margin: '0 0 8px', paddingLeft: 20 }}>{children}</ol>
  ),
  li: ({ children }: LooseValue) => <li style={{ marginBottom: 2 }}>{children}</li>,
  table: ({ children }: LooseValue) => (
    <table
      style={{
        borderCollapse: 'collapse',
        margin: '4px 0 10px',
        fontSize: 13,
        background: '#fff',
      }}
    >
      {children}
    </table>
  ),
  th: ({ children }: LooseValue) => (
    <th
      style={{
        border: '1px solid #d9d9d9',
        padding: '4px 10px',
        background: '#fafafa',
        textAlign: 'left',
        fontWeight: 600,
      }}
    >
      {children}
    </th>
  ),
  td: ({ children }: LooseValue) => (
    <td style={{ border: '1px solid #d9d9d9', padding: '4px 10px' }}>{children}</td>
  ),
  code: ({ children }: LooseValue) => (
    <code style={{ background: 'rgba(0,0,0,0.06)', padding: '1px 5px', borderRadius: 4 }}>
      {children}
    </code>
  ),
  pre: ({ children }: LooseValue) => (
    <pre
      style={{ background: 'rgba(0,0,0,0.04)', padding: 10, borderRadius: 6, overflowX: 'auto' }}
    >
      {children}
    </pre>
  ),
  blockquote: ({ children }: LooseValue) => (
    <blockquote
      style={{
        margin: '4px 0 8px',
        paddingLeft: 10,
        borderLeft: '3px solid #d9d9d9',
        color: '#595959',
      }}
    >
      {children}
    </blockquote>
  ),
  a: ({ children, href }: LooseValue) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

/** 从 localStorage 读 Admin JWT（与 tRPC client 同源） */
function getAccessToken(): string | null {
  return localStorage.getItem('accessToken');
}

export function AgentChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const listEndRef = useRef<HTMLDivElement>(null);
  const [api, contextHolder] = antdMessage.useMessage();

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    const token = getAccessToken();
    if (!token) {
      api.error('登录已过期，请刷新页面重新登录');
      return;
    }

    const userMsg: ChatMessage = { role: 'user', content: trimmed };
    const assistantMsg: ChatMessage = { role: 'assistant', content: '', tools: [] };
    const history = [...messages, userMsg];
    setMessages([...history, assistantMsg]);
    setInput('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const patchAssistant = (patch: (m: ChatMessage) => ChatMessage) => {
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = patch(next[next.length - 1]);
        return next;
      });
    };

    try {
      const res = await fetch('/api/agent-chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: history.map((m) => ({ role: m.role, content: m.content })),
        }),
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        throw new Error('登录已过期，请刷新页面重新登录');
      }
      if (!res.ok || !res.body) {
        throw new Error(`请求失败（${res.status}）`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine.startsWith('data:')) continue;
          let payload: unknown;
          try {
            payload = JSON.parse(trimmedLine.slice(5).trim());
          } catch {
            continue;
          }
          const event = BossAgentChatEventSchema.safeParse(payload);
          if (!event.success) continue;
          const e = event.data;
          if (e.type === 'delta') {
            patchAssistant((m) => ({ ...m, content: m.content + e.text }));
          } else if (e.type === 'tool_start') {
            patchAssistant((m) => ({
              ...m,
              tools: [...(m.tools ?? []), { name: e.name, label: e.label }],
            }));
          } else if (e.type === 'tool_end') {
            patchAssistant((m) => ({
              ...m,
              tools: (m.tools ?? []).map((t) =>
                t.name === e.name && t.ok === undefined ? { ...t, ok: e.ok, ms: e.ms } : t,
              ),
            }));
          } else if (e.type === 'error') {
            patchAssistant((m) => ({ ...m, error: e.message }));
          }
          // done：流自然结束，无需处理
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        patchAssistant((m) => ({ ...m, error: err?.message ?? '网络异常' }));
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
      // 空回复且无错误 → 补一条提示，避免空气泡
      patchAssistant((m) =>
        !m.content && !m.error ? { ...m, error: '未收到回复，请重试或检查 AI 配置' } : m,
      );
    }
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  return (
    <div style={{ height: 'calc(100vh - 64px - 48px)', display: 'flex', flexDirection: 'column' }}>
      {contextHolder}
      <Card
        title={
          <Space>
            <RobotOutlined />
            <span>经营洞察助手</span>
            <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
              查销量、看用户、问产品 —— 数据来自店铺后台，回答前会先查真实数据
            </Typography.Text>
          </Space>
        }
        styles={{ body: { flex: 1, overflowY: 'auto', padding: '16px 24px' } }}
        style={{ flex: 1, display: 'flex', flexDirection: 'column' }}
      >
        {messages.length === 0 && (
          <div style={{ textAlign: 'center', marginTop: 48 }}>
            <RobotOutlined style={{ fontSize: 48, color: '#bfbfbf' }} />
            <Typography.Paragraph type="secondary" style={{ marginTop: 16 }}>
              问问它经营数据，比如：
            </Typography.Paragraph>
            <Space wrap size="small" style={{ justifyContent: 'center' }}>
              {SUGGESTED_QUESTIONS.map((q) => (
                <Button key={q} size="small" onClick={() => send(q)} disabled={streaming}>
                  {q}
                </Button>
              ))}
            </Space>
          </div>
        )}

        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              display: 'flex',
              justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start',
              marginBottom: 16,
            }}
          >
            {m.role === 'assistant' && (
              <RobotOutlined
                style={{ fontSize: 20, color: '#69b1ff', marginRight: 8, marginTop: 2 }}
              />
            )}
            <div
              style={{
                maxWidth: '78%',
                background: m.role === 'user' ? '#e6f4ff' : '#f6f6f6',
                borderRadius: 8,
                padding: '10px 14px',
                whiteSpace: m.role === 'user' ? 'pre-wrap' : 'normal',
                wordBreak: 'break-word',
              }}
            >
              {m.role === 'assistant' && (m.tools?.length ?? 0) > 0 && (
                <div style={{ marginBottom: 8 }}>
                  {m.tools!.map((t, j) => (
                    <Tooltip
                      key={j}
                      title={
                        t.ok === undefined ? '查询中…' : `${t.ok ? '成功' : '失败'} · ${t.ms}ms`
                      }
                    >
                      <Tag
                        color={t.ok === undefined ? 'processing' : t.ok ? 'success' : 'error'}
                        style={{ marginRight: 4 }}
                      >
                        🔍 {t.label}
                        {t.ok === undefined ? '…' : ''}
                      </Tag>
                    </Tooltip>
                  ))}
                </div>
              )}
              {m.role === 'assistant' ? (
                <div className="agent-chat-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                    {m.content}
                  </ReactMarkdown>
                </div>
              ) : (
                m.content
              )}
              {m.error && (
                <Typography.Text type="danger" style={{ display: 'block', marginTop: 4 }}>
                  ⚠️ {m.error}
                </Typography.Text>
              )}
            </div>
            {m.role === 'user' && (
              <UserOutlined
                style={{ fontSize: 20, color: '#8c8c8c', marginLeft: 8, marginTop: 2 }}
              />
            )}
          </div>
        ))}
        <div ref={listEndRef} />
      </Card>

      <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
        <Input.TextArea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="例如：最近 7 天哪个产品卖得最好？"
          autoSize={{ minRows: 1, maxRows: 4 }}
          disabled={streaming}
          onPressEnter={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          style={{ flex: 1 }}
        />
        {streaming ? (
          <Button icon={<StopOutlined />} danger onClick={stop}>
            停止
          </Button>
        ) : (
          <Button
            type="primary"
            icon={<SendOutlined />}
            onClick={() => send(input)}
            disabled={!input.trim()}
          >
            发送
          </Button>
        )}
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 12, marginTop: 6 }}>
        会话仅保留在当前页面，刷新后清空。AI 回答基于工具查询的真实数据。
      </Typography.Text>
    </div>
  );
}
