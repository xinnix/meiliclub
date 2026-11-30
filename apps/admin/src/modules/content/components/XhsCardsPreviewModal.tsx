import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Image,
  Modal,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  DownloadOutlined,
  PictureOutlined,
  RedoOutlined,
  RobotOutlined,
  SendOutlined,
} from '@ant-design/icons';
import { useList } from '@refinedev/core';
import { domToPng } from 'modern-screenshot';
import type { ContentCarouselOutput } from '@meiliclub/shared';
import { parseContentStyleSnapshot } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { OSSUploader } from '../../../shared/utils/oss-upload';
import type { ContentTaskRecord } from './ContentTaskOutputDrawer';
import { fillCardsHtml, XHS_CARD_HEIGHT, XHS_CARD_WIDTH } from '../utils/xhsCardsTemplate';
import type { LooseValue } from '../../../types/api';

const PROTOTYPE_LABELS: Record<string, string> = {
  cover: '封面钩子',
  vs: '左右对比',
  chat: '聊天气泡',
  list: '编号清单',
  clash: '数字对撞',
  lab: '行动卡',
};

/** dataURL → File(合成图走既有上传通道) */
async function dataUrlToFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: 'image/png' });
}

/**
 * 小红书卡片组预览 + 合成(P3:xhs-cards 管线 admin 前端渲染,决策 6)。
 * iframe 渲染 fillCardsHtml(样式隔离),逐页溢出检测标红(替代 skill 的 render.mjs 检查),
 * 单页 AI 重写构成修复循环;「合成图片」modern-screenshot @2x 截图 → /upload/asset →
 * contentAsset.create(source=GENERATED,不进素材库) → attachGeneratedAssets 回填 generatedAssetIds。
 */
export function XhsCardsPreviewModal({
  task,
  open,
  onClose,
  onChanged,
}: {
  task: ContentTaskRecord | null;
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { message } = AntApp.useApp();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // 单页重写/合成回填后的本地覆盖(mutation 返回完整 task):task prop 只在父组件点开时更新,
  // 不覆盖的话 iframe srcDoc 不变、缩略图/派发按钮停留在旧数据
  const [override, setOverride] = useState<ContentTaskRecord | null>(null);
  const [overflowPages, setOverflowPages] = useState<Set<number>>(new Set());
  const [rewritingIdx, setRewritingIdx] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  const [composeProgress, setComposeProgress] = useState('');
  const [assigneeId, setAssigneeId] = useState<string | undefined>(undefined);
  const [dispatching, setDispatching] = useState(false);
  const [exporting, setExporting] = useState(false);

  const current = override?.id === task?.id ? override : task;
  const carousel = useMemo(() => {
    const raw = current?.output ?? null;
    if (!raw || current?.contentType !== 'CAROUSEL') return null;
    const o = raw as Partial<ContentCarouselOutput>;
    if (!Array.isArray(o.pages) || o.pages.length === 0) return null;
    return o as ContentCarouselOutput;
  }, [current]);

  // 渲染主题取生成时快照（模板后续编辑/停用不影响历史任务；无快照的存量任务回退默认主题）
  const html = useMemo(
    () =>
      carousel
        ? fillCardsHtml(carousel.pages, {
            themeId: parseContentStyleSnapshot(current?.styleSnapshot)?.visualTheme,
          })
        : '',
    [carousel, current],
  );

  /** 溢出检测:同 skill render.mjs 判据(scrollHeight/scrollWidth 超画布),溢出页加红框 */
  const detectOverflow = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    const flagged = new Set<number>();
    doc.querySelectorAll<HTMLElement>('.page').forEach((el, i) => {
      const over = el.scrollHeight > XHS_CARD_HEIGHT || el.scrollWidth > XHS_CARD_WIDTH;
      el.classList.toggle('overflow-flagged', over);
      if (over) flagged.add(i);
    });
    setOverflowPages(flagged);
  }, []);

  useEffect(() => {
    if (!open) {
      setOverflowPages(new Set());
      setOverride(null);
    }
  }, [open]);

  if (!task) return null;

  /** 单页重写(溢出修复循环):LLM 只重写该页 fields,原位替换后刷新预览 */
  async function handleRewritePage(pageIndex: number) {
    setRewritingIdx(pageIndex);
    try {
      const updated = await (
        getTrpcClient() as LooseValue
      ).contentTask.regenerateCarouselPage.mutate({
        id: current!.id,
        pageIndex,
        instruction: overflowPages.has(pageIndex)
          ? '该页在 1080×1440 画布溢出,请降低文案密度(优先删句),确保渲染不溢出'
          : undefined,
      });
      setOverride(updated);
      message.success(`第 ${pageIndex + 1} 页已重写`);
      onChanged?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重写失败');
    } finally {
      setRewritingIdx(null);
    }
  }

  /** 合成图片:逐页 @2x 截图 → 上传 → 建 ContentAsset(source=GENERATED) → 回填 generatedAssetIds(覆盖写) */
  async function handleCompose() {
    const doc = iframeRef.current?.contentDocument;
    const pageEls = doc?.querySelectorAll<HTMLElement>('.page');
    if (!pageEls || pageEls.length === 0) {
      message.error('预览未就绪,请稍后重试');
      return;
    }
    const overflowing = [...pageEls].findIndex(
      (el) => el.scrollHeight > XHS_CARD_HEIGHT || el.scrollWidth > XHS_CARD_WIDTH,
    );
    if (overflowing !== -1) {
      message.warning(`第 ${overflowing + 1} 页仍溢出,合成图会裁切内容;建议先重写该页`);
    }
    setComposing(true);
    try {
      const assetIds: string[] = [];
      for (let i = 0; i < pageEls.length; i++) {
        setComposeProgress(`正在合成第 ${i + 1}/${pageEls.length} 张…`);
        const dataUrl = await domToPng(pageEls[i], {
          scale: 2, // 1080×1440 @2x → 2160×2880,与 skill 产物一致
          width: XHS_CARD_WIDTH,
          height: XHS_CARD_HEIGHT,
          backgroundColor: '#ffffff',
        });
        const file = await dataUrlToFile(dataUrl, `card-${String(i + 1).padStart(2, '0')}.png`);
        const up = await OSSUploader.uploadAsset(file);
        const created: LooseValue = await (
          getTrpcClient() as LooseValue
        ).contentAsset.create.mutate({
          data: {
            type: 'IMAGE',
            source: 'GENERATED', // 任务产物不进素材库（getMany/options 按 source 过滤）
            assetUrl: up.url,
            mimeType: up.mimeType || 'image/png',
            size: up.fileSize,
            caption: `${task!.title} · 卡片 ${String(i + 1).padStart(2, '0')}`,
            ownerType: 'CONTENT_TASK',
            ownerId: task!.id,
          },
        });
        assetIds.push(created.id);
      }
      setComposeProgress('正在回填任务产物…');
      const updated = await (
        getTrpcClient() as LooseValue
      ).contentTask.attachGeneratedAssets.mutate({
        id: current!.id,
        assetIds,
      });
      setOverride(updated);
      message.success(`已合成 ${assetIds.length} 张卡片图并挂到任务`);
      onChanged?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '合成失败');
    } finally {
      setComposing(false);
      setComposeProgress('');
    }
  }

  const scale = 0.55; // 1080 → 594px,Modal 760 宽内可读
  const generatedIds = (current as LooseValue).generatedAssetIds as string[] | null;
  const canDispatch = current.status === 'READY' && !!generatedIds?.length;
  const isExported = current.status === 'EXPORTED';

  /** 公域物料派发(READY → EXPORTED + assigneeId + 企微应用消息;销售在物料页手动发布,P1 红线内) */
  async function handleDispatch() {
    if (!assigneeId) {
      message.warning('请先选择负责发布的成员');
      return;
    }
    setDispatching(true);
    try {
      await (getTrpcClient() as LooseValue).contentTask.dispatch.mutate({
        id: current!.id,
        assigneeId,
      });
      message.success('已派发：企微应用消息已通知该成员，物料页可保存图片与复制文案');
      onChanged?.();
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '派发失败');
    } finally {
      setDispatching(false);
    }
  }

  /** 导出物料包 ZIP（兜底通道：图片按序 + note.md，运营可直接转发） */
  async function handleExportZip() {
    if (!carousel || !generatedIds?.length) return;
    setExporting(true);
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const client = getTrpcClient() as LooseValue;
      for (let i = 0; i < generatedIds.length; i++) {
        const asset: LooseValue = await client.contentAsset.getOne.query({ id: generatedIds[i] });
        const resp = await fetch(asset.assetUrl);
        if (!resp.ok) throw new Error(`图片拉取失败（第 ${i + 1} 张）：HTTP ${resp.status}`);
        zip.file(`card-${String(i + 1).padStart(2, '0')}.png`, await resp.arrayBuffer());
      }
      zip.file('note.md', buildNoteMarkdown(task, carousel, generatedIds.length));
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `xhs-${task.title.slice(0, 30) || 'material'}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      message.success('物料包已导出（图片按序编号 + note.md 发布文案）');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  }

  return (
    <Modal
      title={`卡片组预览｜${task.title}`}
      width={760}
      open={open}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {carousel
              ? `${carousel.pages.length} 张 · ${overflowPages.size > 0 ? `${overflowPages.size} 页溢出` : '无溢出'}`
              : ''}
          </Typography.Text>
          {generatedIds && generatedIds.length > 0 && (
            <Tag color="success">已合成 {generatedIds.length} 张</Tag>
          )}
          <Button onClick={onClose}>关闭</Button>
          {carousel && !!generatedIds?.length && (
            <Button icon={<DownloadOutlined />} loading={exporting} onClick={handleExportZip}>
              导出物料包
            </Button>
          )}
          {carousel && current.status === 'READY' && (
            <Button
              type="primary"
              icon={<PictureOutlined />}
              loading={composing}
              onClick={handleCompose}
            >
              {composeProgress || (generatedIds?.length ? '重新合成图片' : '合成图片')}
            </Button>
          )}
        </Space>
      }
    >
      {!carousel ? (
        <Alert type="info" showIcon message="该任务暂无卡片组产物,请先在列表「生成卡片组」" />
      ) : (
        <Space direction="vertical" style={{ width: '100%' }} size={8}>
          {current.output?.aiGenerated && (
            <Alert
              type="warning"
              showIcon
              icon={<RobotOutlined />}
              message="本产物由 AI 生成,合成前请过目每页文案"
              description={current.output?.disclaimer}
            />
          )}

          {/* 每页工具条:原型 + 溢出标记 + AI 重写(修复循环) */}
          {carousel.pages.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <Tag>
                第 {i + 1} 页 · {PROTOTYPE_LABELS[p.prototype] ?? p.prototype}
              </Tag>
              {overflowPages.has(i) && <Tag color="error">溢出裁切</Tag>}
              <Tooltip
                title={
                  overflowPages.has(i) ? 'AI 将以降低密度为目标重写本页' : '让 AI 重写本页文案'
                }
              >
                <Button
                  size="small"
                  type={overflowPages.has(i) ? 'primary' : 'text'}
                  icon={<RedoOutlined />}
                  loading={rewritingIdx === i}
                  onClick={() => handleRewritePage(i)}
                >
                  AI 重写本页
                </Button>
              </Tooltip>
            </div>
          ))}

          {/* iframe 预览:样式隔离,transform 缩放到容器宽 */}
          <div
            style={{
              width: XHS_CARD_WIDTH * scale,
              height: carousel.pages.length * (XHS_CARD_HEIGHT * scale + 12),
              overflow: 'hidden',
            }}
          >
            <iframe
              ref={iframeRef}
              title="xhs-cards-preview"
              srcDoc={html}
              onLoad={detectOverflow}
              style={{
                width: XHS_CARD_WIDTH,
                height: carousel.pages.length * (XHS_CARD_HEIGHT + 40),
                border: 'none',
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }}
            />
          </div>

          {generatedIds && generatedIds.length > 0 && (
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                已合成图片(派发后销售在物料页按序保存):
              </Typography.Text>
              <Image.PreviewGroup>
                <Space wrap size={4} style={{ marginTop: 4 }}>
                  {generatedIds.map((id) => (
                    <GeneratedThumb key={id} assetId={id} />
                  ))}
                </Space>
              </Image.PreviewGroup>
            </div>
          )}
          {canDispatch && (
            <Card size="small" title="派发给销售">
              <Space.Compact style={{ width: '100%' }}>
                <AssigneeSelect value={assigneeId} onChange={setAssigneeId} />
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  loading={dispatching}
                  onClick={handleDispatch}
                >
                  派发
                </Button>
              </Space.Compact>
              <Typography.Paragraph
                type="secondary"
                style={{ marginTop: 8, marginBottom: 0, fontSize: 12 }}
              >
                派发后成员收到企微应用消息，在物料页按序保存图片、分块复制文案，于小红书手动发布（系统不代发）。
              </Typography.Paragraph>
            </Card>
          )}
          {isExported && (
            <Alert
              type="success"
              showIcon
              message="已派发"
              description="物料包已通知责任成员；销售保存/复制后在小红书手动发布。"
            />
          )}
        </Space>
      )}
    </Modal>
  );
}

/** note.md 发布文案包(skill 同构:标题表/正文/标签/发布说明) */
function buildNoteMarkdown(
  task: ContentTaskRecord,
  carousel: ContentCarouselOutput,
  imageCount: number,
): string {
  const titles = carousel.titleOptions ?? [];
  const lines = [
    `# 小红书物料 ·「${titles[0] ?? task.title}」`,
    '',
    `> 来源：如故 Remo 内容任务 ${task.id} · ${imageCount} 张卡片 · 由 AI 生成，${carousel.disclaimer ?? ''}`,
    '',
    '## 标题（主推 + 备选）',
    ...titles.map((t, i) => `- ${i === 0 ? '⭐ 主推' : `备选 ${i}`}：${t}`),
    '',
    '## 正文（直接粘贴，≤1000 字）',
    carousel.body ?? '',
    '',
    '## 标签',
    (carousel.hashtags ?? []).map((h) => `#${h}`).join(' '),
    '',
    '## 发布说明',
    carousel.publishNotes ?? '',
    `- 首图必须第 1 张（封面钩子决定点击率），按序上传 ${imageCount} 张`,
  ];
  return lines.join('\n');
}

/** 负责发布成员选择（employee 数据源，value = id，对齐任务 assigneeId） */
function AssigneeSelect({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (v: string | undefined) => void;
}) {
  const { result } = useList({ resource: 'employee', pagination: { pageSize: 100 } });
  const options = (result?.data ?? []).map((e) => ({
    label: e.wecomUserid ? e.name : `${e.name}（未绑企微）`,
    value: e.id,
  }));
  return (
    <Select
      style={{ width: '100%' }}
      options={options}
      value={value}
      onChange={onChange}
      placeholder="选择负责发布的成员"
      showSearch
      optionFilterProp="label"
    />
  );
}

/** 已合成图片缩略(按 assetId 查 assetUrl;URL 出口已拼 SERVER_URL) */
function GeneratedThumb({ assetId }: { assetId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (getTrpcClient() as LooseValue).contentAsset.getOne
      .query({ id: assetId })
      .then((a) => {
        if (!cancelled) setUrl(a?.assetUrl ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [assetId]);
  if (!url) return null;
  return <Image src={url} width={56} height={75} style={{ objectFit: 'cover', borderRadius: 4 }} />;
}
