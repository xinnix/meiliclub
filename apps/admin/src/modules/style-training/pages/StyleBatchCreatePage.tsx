import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Input,
  Radio,
  Result,
  Space,
  Statistic,
  Steps,
  Table,
  Upload,
  message,
} from 'antd';
import { ArrowLeftOutlined, InboxOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { usePhaseHint } from '../../../shared/hooks/usePhaseHint';
import type { LooseValue } from '../../../types/api';

/** 提交提炼等待的拟人化阶段提示（分析为单请求无阶段信号，前端轮换） */
const SUBMIT_PHASES = [
  '正在创建批次…',
  '正在逐对研读对话…',
  '正在提炼语气特征…',
  '正在整理示例话术…',
];

interface ParsePair {
  customerMsg: string;
  servicerReply: string;
}
interface ParsePreview {
  pairs: ParsePair[];
  turnCount: number;
  skipped: { line: number; reason: string }[];
  fatal?: string;
}

const pairColumns: ColumnsType<ParsePair> = [
  {
    title: '客户消息',
    dataIndex: 'customerMsg',
    ellipsis: true,
    render: (v: string) => v.replace(/\n/g, ' ').slice(0, 80),
  },
  {
    title: '客服回复',
    dataIndex: 'servicerReply',
    ellipsis: true,
    render: (v: string) => v.replace(/\n/g, ' ').slice(0, 80),
  },
];

const skipColumns: ColumnsType<{ line: number; reason: string }> = [
  { title: '行号', dataIndex: 'line', width: 80 },
  { title: '原因', dataIndex: 'reason' },
];

/**
 * 语气学习导入向导（三步）：来源（粘贴/文件）→ 解析预览 → 创建批次并触发提炼。
 * 解析为同步纯函数调用（毫秒级）；提炼在详情页异步轮询。
 */
export function StyleBatchCreatePage() {
  const navigate = useNavigate();
  const [current, setCurrent] = useState(0);
  const [sourceType, setSourceType] = useState<'PASTE' | 'FILE'>('PASTE');
  const [fileName, setFileName] = useState<string>();
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState<ParsePreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitPhase = usePhaseHint(submitting, SUBMIT_PHASES);

  const trpcClient = getTrpcClient() as LooseValue;

  const goPreview = async () => {
    if (!content.trim()) {
      message.warning('请先粘贴或上传聊天记录');
      return;
    }
    const r: ParsePreview = await trpcClient.styleTraining.previewParse.query({ content });
    setPreview(r);
    setCurrent(1);
  };

  const submit = async () => {
    setSubmitting(true);
    try {
      const created = await trpcClient.styleTraining.createBatch.mutate({
        sourceType,
        content,
        fileName,
      });
      await trpcClient.styleTraining.analyze.mutate({ id: created.id });
      message.success(`已创建批次（${created.pairCount} 对对话），正在提炼…`);
      navigate(`/kf/style/${created.id}`);
    } catch (e) {
      message.error(`创建失败：${e?.message ?? e}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpload = async (file: File) => {
    const text = await file.text();
    setContent(text);
    setFileName(file.name);
    setSourceType('FILE');
    // 返回 false 阻止 Upload 自行上传
    return false;
  };

  return (
    <Card
      title={
        <Space>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/kf/style')} />
          导入聊天记录（语气学习）
        </Space>
      }
    >
      <Steps
        items={[{ title: '来源' }, { title: '解析预览' }, { title: '创建并提炼' }]}
        current={current}
        style={{ maxWidth: 640, marginBottom: 24 }}
      />

      {current === 0 && (
        <div style={{ maxWidth: 760 }}>
          <Radio.Group
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
            style={{ marginBottom: 12 }}
          >
            <Radio value="PASTE">粘贴文本</Radio>
            <Radio value="FILE">上传文件（.txt / .csv）</Radio>
          </Radio.Group>
          <Input.TextArea
            rows={12}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setFileName(undefined);
            }}
            placeholder={
              '每行一条消息，行首用角色标记：\n客户: 你好，眼霜还有货吗\n客服: 亲，有货的，现在下单明天发\n客户: 多少钱\n销售: 99 元包邮\n\n支持时间戳前缀（[2026-01-01 12:00] 客户: …）、括号角色（【客服】：…）；无法识别的行会跳过并列在预览里。'
            }
          />
          <Upload.Dragger
            accept=".txt,.csv,.md"
            maxCount={1}
            showUploadList={false}
            beforeUpload={handleUpload}
            style={{ marginTop: 12 }}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">点击或拖拽文件读取内容（读取后可在上方编辑）</p>
            <p className="ant-upload-hint">
              .txt / .csv / .md，最多 5000 行；CSV 支持两列表头（客户消息, 客服回复）
            </p>
          </Upload.Dragger>
          <Space style={{ marginTop: 16 }}>
            <Button type="primary" onClick={goPreview}>
              解析预览
            </Button>
          </Space>
        </div>
      )}

      {current === 1 && preview && (
        <div>
          {preview.fatal ? (
            <Alert
              type="error"
              showIcon
              message={`解析失败：${preview.fatal}`}
              style={{ marginBottom: 16 }}
            />
          ) : (
            <>
              <Space size="large" style={{ marginBottom: 16 }}>
                <Statistic title="对话对" value={preview.pairs.length} />
                <Statistic title="消息轮次" value={preview.turnCount} />
                <Statistic title="跳过行" value={preview.skipped.length} />
              </Space>
              <Table
                rowKey={(_, i) => String(i)}
                size="small"
                columns={pairColumns}
                dataSource={preview.pairs.slice(0, 50)}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
                title={() =>
                  preview.pairs.length > 50
                    ? `对话对预览（前 50 / 共 ${preview.pairs.length}）`
                    : '对话对预览'
                }
              />
              {preview.skipped.length > 0 && (
                <Table
                  style={{ marginTop: 16 }}
                  rowKey="line"
                  size="small"
                  columns={skipColumns}
                  dataSource={preview.skipped}
                  pagination={{ pageSize: 5, hideOnSinglePage: true }}
                  title={() => `跳过的行（${preview.skipped.length}）`}
                />
              )}
              {preview.pairs.length === 0 && (
                <Alert
                  style={{ marginTop: 16 }}
                  type="warning"
                  showIcon
                  message="未解析出任何对话对：请确认行首有「客户:/客服:」等角色标记"
                />
              )}
            </>
          )}
          <Space style={{ marginTop: 16 }}>
            <Button onClick={() => setCurrent(0)}>上一步</Button>
            <Button
              type="primary"
              disabled={!preview || preview.pairs.length === 0 || !!preview.fatal}
              onClick={() => setCurrent(2)}
            >
              下一步
            </Button>
          </Space>
        </div>
      )}

      {current === 2 && (
        <Result
          status="info"
          title="确认创建并开始提炼"
          subTitle={`将创建一个含 ${preview?.pairs.length ?? 0} 对对话的批次，并立即用 AI 提炼语气画像与示例话术（约需数十秒，可在详情页查看进度）。提炼结果需人工确认后才生效到客服接待。`}
          extra={
            <Space>
              <Button onClick={() => setCurrent(1)}>上一步</Button>
              <Button type="primary" loading={submitting} onClick={submit}>
                {submitting ? submitPhase : '创建并提炼'}
              </Button>
            </Space>
          }
        />
      )}
    </Card>
  );
}
