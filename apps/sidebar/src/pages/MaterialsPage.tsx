import { useEffect, useState } from 'react';
import {
  fetchMaterialDetail,
  fetchMaterials,
  MaterialBrief,
  MaterialDetail,
} from '../api/materials';
import type { WxAgent } from '../hooks/useWxAgent';

/**
 * 物料页(F10 P3,内容维度;与客户维度 TaskPanel 不同维度,vision §4.1):
 * 销售保存图片(原生预览长按保存)+ 分块复制文案,于小红书手动发布(P1 红线内,系统不代发)。
 * 路由 #/materials,不绑客户上下文;JS-SDK 不可用(非工具栏 webview)时预览降级新窗口打开。
 */
export default function MaterialsPage({ token, wx }: { token: string; wx: WxAgent }) {
  const [materials, setMaterials] = useState<MaterialBrief[] | null>(null);
  const [detail, setDetail] = useState<MaterialDetail | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetchMaterials(token)
      .then(setMaterials)
      .catch((e) => {
        setMaterials([]);
        setStatus(`物料加载失败：${e.message}`);
      });
  }, [token]);

  const openDetail = async (id: string) => {
    setLoading(true);
    setStatus(null);
    try {
      setDetail(await fetchMaterialDetail(token, id));
    } catch (e: any) {
      setStatus(`物料打开失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`${label}已复制，去小红书发布框粘贴即可`);
    } catch {
      setStatus('复制失败，请长按文本手动复制');
    }
  };

  /** 图片按序预览:JS-SDK 原生查看器(长按保存/转发);SDK 不可用降级新窗口 */
  const previewImages = async (index: number) => {
    const urls = (detail?.images ?? []).map((i) => i.url);
    if (!urls.length) return;
    try {
      await wx.previewImage({ current: urls[index], urls });
    } catch {
      window.open(urls[index], '_blank');
    }
  };

  if (detail) {
    const { titleOptions, body, hashtags, publishNotes, images } = detail;
    return (
      <section className="section">
        <div className="section-title-row">
          <h3>{detail.title}</h3>
          <button className="mini ghost" onClick={() => setDetail(null)}>
            返回列表
          </button>
        </div>
        {detail.aiGenerated && (
          <div className="notice notice-warn">
            ⚠️ 本物料由 AI 生成{detail.disclaimer ? `（${detail.disclaimer}）` : ''}
            ，发布前请确认内容无误
          </div>
        )}

        <div className="mat-block">
          <div className="mat-block-head">
            <span>图片（{images.length} 张，按序上传）</span>
          </div>
          <div className="mat-grid">
            {images.map((img, i) => (
              <div
                key={img.id}
                className={`mat-thumb${i === 0 ? ' first' : ''}`}
                onClick={() => void previewImages(i)}
              >
                <img src={img.url} alt={img.caption ?? `卡片 ${i + 1}`} />
                <span className="mat-index">{i + 1}</span>
              </div>
            ))}
            {images.length === 0 && <div className="empty">该物料无图片，直接复制文案发布</div>}
          </div>
          {images.length > 0 && (
            <div className="btn-row mat-actions">
              <button className="mini primary" onClick={() => void previewImages(0)}>
                逐张查看 / 长按保存
              </button>
            </div>
          )}
          <div className="mat-note">首图必须是第 1 张（封面钩子决定点击率），按序上传</div>
        </div>

        {titleOptions.length > 0 && (
          <div className="mat-block">
            <div className="mat-block-head">
              <span>标题（主推 + 备选）</span>
            </div>
            {titleOptions.map((t, i) => (
              <div key={i} className="mat-line">
                <span className="grow">
                  {i === 0 ? '⭐ ' : ''}
                  {t}
                </span>
                <button
                  className="mini"
                  onClick={() => void copy(t, `标题${i === 0 ? '（主推）' : ` ${i + 1}`}`)}
                >
                  复制
                </button>
              </div>
            ))}
          </div>
        )}

        {body && (
          <div className="mat-block">
            <div className="mat-block-head">
              <span>正文（{body.length} 字）</span>
              <button className="mini primary" onClick={() => void copy(body, '正文')}>
                复制正文
              </button>
            </div>
            <div className="mat-pre">{body}</div>
          </div>
        )}

        {hashtags.length > 0 && (
          <div className="mat-block">
            <div className="mat-block-head">
              <span>话题标签（{hashtags.length} 个）</span>
              <button
                className="mini"
                onClick={() => void copy(hashtags.map((h) => `#${h}`).join(' '), '标签')}
              >
                复制标签
              </button>
            </div>
            <div className="mat-pre">{hashtags.map((h) => `#${h}`).join(' ')}</div>
          </div>
        )}

        {publishNotes && (
          <div className="mat-block">
            <div className="mat-block-head">
              <span>发布说明</span>
            </div>
            <div className="mat-pre">{publishNotes}</div>
          </div>
        )}

        {status && <div className="status">{status}</div>}
      </section>
    );
  }

  return (
    <section className="section">
      <h3>我的物料</h3>
      {(materials ?? []).map((m) => (
        <div key={m.id} className="mat-card" onClick={() => void openDetail(m.id)}>
          <div className="mat-block-head mat-card-head">
            <span>{m.title}</span>
            <span className="task-meta">{m.imageCount > 0 ? `${m.imageCount} 图` : '纯文案'}</span>
          </div>
          <div className="mat-note">
            {new Date(m.updatedAt).toLocaleString('zh-CN')} · 保存图片 + 复制文案，小红书手动发布
          </div>
        </div>
      ))}
      {materials !== null && materials.length === 0 && (
        <div className="empty">暂无派给你的物料。运营在管理后台派发后会收到企微通知。</div>
      )}
      {loading && <div className="status">加载中…</div>}
      {status && <div className="status">{status}</div>}
    </section>
  );
}
