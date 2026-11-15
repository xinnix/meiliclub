import { useState } from 'react';
import { Alert, Modal, Space, Typography, Upload } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { App as AntApp } from 'antd';
import { OSSUploader } from '../../../shared/utils/oss-upload';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const { Text } = Typography;

/** Web Crypto sha256 hex（重复导入去重锚点） */
async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface Props {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

/**
 * 知识文档导入（F5.1）：上传 → 服务端建档（hash 去重：重复时弹窗确认 force）
 * → 后台异步解析提炼（进度在「文档管理」抽屉看）。上传响应零阻塞。
 */
export function KnowledgeDocImportModal({ open, onClose, onImported }: Props) {
  const { message, modal } = AntApp.useApp();
  const [submitting, setSubmitting] = useState(false);

  const uploadAndCreate = async (file: File) => {
    setSubmitting(true);
    try {
      message.info(`${file.name}：上传中…`);
      const uploaded = await OSSUploader.uploadKnowledgeDoc(file);
      const fileHash = await sha256Hex(file);
      const trpcClient = getTrpcClient() as LooseValue;
      const r = (await trpcClient.knowledgeDoc.create.mutate({
        data: {
          fileName: uploaded.fileName,
          assetUrl: uploaded.url,
          mimeType: uploaded.mimeType,
          fileSize: uploaded.fileSize,
          fileHash,
        },
      })) as { duplicate: boolean; existingDocId?: string; docId: string };

      if (r.duplicate) {
        const force = await new Promise<boolean>((resolve) => {
          modal.confirm({
            title: '检测到重复文档',
            content:
              '该文件之前导入过，重新导入会再提炼一批近似条目（LLM 提炼每次措辞不同）。确定要重复导入吗？',
            okText: '仍然导入',
            cancelText: '取消',
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!force) {
          message.info('已取消重复导入');
          return;
        }
        await trpcClient.knowledgeDoc.create.mutate({
          data: {
            fileName: uploaded.fileName,
            assetUrl: uploaded.url,
            mimeType: uploaded.mimeType,
            fileSize: uploaded.fileSize,
            fileHash,
            force: true,
          },
        });
      }

      message.success(`${file.name}：已建档，后台解析提炼中（进度见「文档管理」）`);
      onImported();
    } catch (e) {
      message.error(`${file.name} 导入失败：${(e as Error)?.message ?? e}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="导入文档（自动提炼知识条目）"
      open={open}
      footer={null}
      onCancel={onClose}
      width={620}
      destroyOnClose
    >
      <Alert
        style={{ marginBottom: 16 }}
        type="info"
        showIcon
        message="上传后系统自动解析文档并让 AI 提炼成知识条目：高置信条目直接生效进检索，低置信条目转草稿待人工确认"
      />
      <Upload.Dragger
        accept=".pdf,.docx,.xlsx,.md,.txt"
        multiple
        showUploadList={false}
        disabled={submitting}
        beforeUpload={(file) => {
          void uploadAndCreate(file);
          return false; // 阻止 Upload 自行上传，走服务端中转
        }}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">点击或拖拽文档到此处（可多选）</p>
        <p className="ant-upload-hint">
          <Space direction="vertical" size={0}>
            <Text type="secondary">
              支持 PDF / Word(.docx) / Excel(.xlsx) / Markdown / TXT，单文件 ≤10MB
            </Text>
            <Text type="secondary">
              老版 .doc / .xls 请先另存为新格式；扫描件（图片型 PDF）暂不支持
            </Text>
          </Space>
        </p>
      </Upload.Dragger>
      <Typography.Paragraph
        type="secondary"
        style={{ marginTop: 12, marginBottom: 0, fontSize: 12 }}
      >
        处理为后台异步：解析 → 分段（每文档最多 40 段）→ AI 逐段提炼（每段 ≤5 条）→ 自动发布。
        单文档成本约 ¥0.1-0.3，每日导入上限 20 个文档。
      </Typography.Paragraph>
    </Modal>
  );
}
