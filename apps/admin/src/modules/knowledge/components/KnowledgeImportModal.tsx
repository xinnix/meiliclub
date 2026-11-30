import { useMemo, useState } from 'react';
import { Alert, Form, Input, Modal, Radio, Select, Upload, message } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import type { IndustryPackImportResult } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 领域包三件套 Markdown 导入（PRD D11 / vision §25，FDE 现场上线工作流步骤 4）
 * product_kb.md → 知识库实体条目；objection_rules.md → 知识库政策条目；
 * persona_prompt.md → KF 接待人设（整篇）。## 分节：每节首行为标题、其余为正文。
 */
const FILE_TYPE_OPTIONS = [
  { value: 'product_kb', label: '产品知识（product_kb.md → 实体条目）' },
  { value: 'objection_rules', label: '异议规则（objection_rules.md → 政策条目）' },
  { value: 'persona_prompt', label: '接待人设（persona_prompt.md → KF 接待人设）' },
];

interface Props {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

export function KnowledgeImportModal({ open, onClose, onImported }: Props) {
  const [fileType, setFileType] = useState('product_kb');
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isPersona = fileType === 'persona_prompt';
  const placeholder = useMemo(
    () =>
      isPersona
        ? '## 语气\n亲切专业的美妆顾问…\n\n## 禁忌\n不承诺医疗功效…（整篇写入 KF 接待人设，不按 ## 拆分）'
        : '## 产品名 A\n成分与卖点…\n\n## 产品名 B\n成分与卖点…（每个 ## 一条，首行为标题）',
    [isPersona],
  );

  const handleUpload = async (file: File) => {
    const text = await file.text();
    setContent(text);
    // 返回 false 阻止 Upload 自行上传
    return false;
  };

  const submit = async () => {
    if (!content.trim()) {
      message.warning('请粘贴或上传 Markdown 内容');
      return;
    }
    setSubmitting(true);
    try {
      const trpcClient = getTrpcClient() as LooseValue;
      const r: IndustryPackImportResult = await trpcClient.knowledge.importIndustryPack.mutate({
        fileType,
        content,
        mode,
      });
      const parts = [
        r.personaUpdated
          ? 'KF 接待人设已更新'
          : `新建 ${r.nodesCreated} 条${r.nodesArchived ? `，归档旧 ${r.nodesArchived} 条` : ''}`,
      ];
      if (r.sectionsSkipped) parts.push(`跳过空章节 ${r.sectionsSkipped} 个`);
      if (r.sectionsTruncated) parts.push(`超长截断 ${r.sectionsTruncated} 节`);
      if (r.embedding) parts.push(`向量化 ${r.embedding.embedded}/${r.nodesCreated}`);
      message.success(`导入完成：${parts.join('；')}`);
      setContent('');
      onImported();
      onClose();
    } catch (e) {
      message.error(`导入失败：${e?.message ?? e}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="领域包 Markdown 导入"
      open={open}
      onOk={submit}
      okText="导入"
      okButtonProps={{ loading: submitting }}
      onCancel={onClose}
      width={680}
      destroyOnClose
    >
      <Form layout="vertical">
        <Form.Item label="文件类型">
          <Select options={FILE_TYPE_OPTIONS} value={fileType} onChange={setFileType} />
        </Form.Item>
        {!isPersona && (
          <Form.Item label="导入模式">
            <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)}>
              <Radio value="replace">替换（归档该类型全部现有条目，以 Markdown 为准）</Radio>
              <Radio value="append">追加（保留现有条目）</Radio>
            </Radio.Group>
          </Form.Item>
        )}
        <Form.Item label="Markdown 内容（上传文件读取或直接粘贴，可在下方编辑）">
          <Input.TextArea
            rows={10}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={placeholder}
          />
        </Form.Item>
        <Upload.Dragger
          accept=".md,.txt"
          maxCount={1}
          showUploadList={false}
          beforeUpload={handleUpload}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">点击或拖拽 .md / .txt 文件读取内容</p>
          <p className="ant-upload-hint">
            product_kb.md / objection_rules.md / persona_prompt.md 三件套
          </p>
        </Upload.Dragger>
        {mode === 'replace' && !isPersona && (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="替换模式会归档该类型当前全部条目（含手工创建），归档后不再参与检索与列表展示（如需恢复请联系运维）"
          />
        )}
      </Form>
    </Modal>
  );
}
