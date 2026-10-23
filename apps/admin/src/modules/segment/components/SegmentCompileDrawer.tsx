import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { useState } from 'react';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { CustomerSegmentSpec } from '@wesale/shared';

/** 编译结果（服务端 CustomerSegmentCompileOutputSchema 已硬校验） */
interface CompileResult {
  name: string;
  spec: CustomerSegmentSpec;
  warnings: string[];
  assumptions: string[];
}

/** 成员采样行（segment.preview 输出） */
interface PreviewRow {
  id: string;
  nickname: string | null;
  phone: string | null;
  gender: number;
  ownerName: string | null;
  paidAmountFen: number | null;
  lastActiveAt: string | null;
}

const GENDER_LABEL: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

/** 条件 DSL → 人话（与 shared SegmentConditionSchema 维度一一对应） */
export function formatCondition(cond: Record<string, any>): string {
  switch (cond.type) {
    case 'keyword':
      return `关键词「${cond.keyword}」`;
    case 'tag':
      return `标签${cond.match === 'all' ? '全部含' : '含'}「${(cond.names as string[]).join('、')}」`;
    case 'purchase': {
      const what = cond.productKeyword ?? cond.category;
      return `${cond.exclude ? '未' : ''}购买「${what}」${cond.withinDays ? `（近 ${cond.withinDays} 天）` : ''}${cond.minCount > 1 ? ` ≥${cond.minCount} 次` : ''}`;
    }
    case 'paidAmount': {
      const yuan = (fen?: number) => (fen === undefined ? '' : `¥${(fen / 100).toFixed(0)}`);
      return `企微侧消费 ${yuan(cond.minFen)}~${yuan(cond.maxFen)}`;
    }
    case 'lastActiveWithin':
      return cond.negate ? `沉默超过 ${cond.days} 天` : `近 ${cond.days} 天活跃`;
    case 'gender':
      return `性别=${GENDER_LABEL[cond.value === 'MALE' ? 1 : cond.value === 'FEMALE' ? 2 : 0]}`;
    case 'pointsBalance':
      return `积分 ${cond.min ?? 0}~${cond.max ?? '∞'}`;
    case 'totalPaidFen': {
      const yuan = (n?: number) => (n === undefined ? '' : `¥${(n / 100).toFixed(0)}`);
      return `小程序累计消费 ${yuan(cond.min)}~${yuan(cond.max)}`;
    }
    case 'intentLevel':
      return `意向度=${(cond.values as string[]).join('/')}`;
    case 'ownerEmployeeId':
      return `归属销售 ${cond.employeeId}`;
    case 'mergeStatus':
      return `归并状态=${(cond.values as string[]).join('/')}`;
    default:
      return JSON.stringify(cond);
  }
}

/**
 * AI 分群编译抽屉（PRD F11）：自然语言 → segment.compile → 条件预览 + 人数预估 + 成员采样 → 保存。
 * LLM 只产配置不落库；保存走 segment.create/update（服务端再过一遍 DSL 契约校验）。
 */
export function SegmentCompileDrawer({
  open,
  editSegment,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** 编辑（重新编译）时传入既有分群；null = 新建 */
  editSegment: { id: string; name: string; naturalQuery: string; filterSpec: unknown } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();
  const [naturalQuery, setNaturalQuery] = useState('');
  const [name, setName] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompileResult | null>(null);
  const [preview, setPreview] = useState<{ total: number; items: PreviewRow[] } | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const reset = () => {
    setNaturalQuery(editSegment?.naturalQuery ?? '');
    setName(editSegment?.name ?? '');
    setResult(
      editSegment
        ? ({
            name: editSegment.name,
            spec: editSegment.filterSpec as any,
            warnings: [],
            assumptions: [],
          } as CompileResult)
        : null,
    );
    setPreview(null);
    setError(null);
  };

  const compile = async () => {
    if (!naturalQuery.trim() || compiling) return;
    setCompiling(true);
    setError(null);
    setPreview(null);
    try {
      const trpc = getTrpcClient() as any;
      const res = await trpc.segment.compile.mutate({ naturalQuery: naturalQuery.trim() });
      setResult(res as CompileResult);
      setName((res as CompileResult).name);
    } catch (e: any) {
      setError(e?.message ?? 'AI 编译失败，请稍后重试');
    } finally {
      setCompiling(false);
    }
  };

  const runPreview = async (spec: CustomerSegmentSpec) => {
    setPreviewing(true);
    try {
      const trpc = getTrpcClient() as any;
      const res = await trpc.segment.preview.query({ filterSpec: spec as any, page: 1, limit: 5 });
      setPreview({ total: res.total, items: res.items });
    } catch (e: any) {
      setError(e?.message ?? '预览失败');
    } finally {
      setPreviewing(false);
    }
  };

  const save = async () => {
    if (!result || !name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const trpc = getTrpcClient() as any;
      const payload = {
        name: name.trim(),
        naturalQuery: naturalQuery.trim(),
        filterSpec: result.spec,
      };
      if (editSegment) {
        await trpc.segment.update.mutate({ id: editSegment.id, ...payload });
      } else {
        await trpc.segment.create.mutate(payload);
      }
      message.success(editSegment ? '分群已更新' : '分群已保存');
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title={editSegment ? '重新编译分群' : 'AI 编译建分群'}
      width={560}
      open={open}
      onClose={onClose}
      afterOpenChange={(visible) => visible && reset()}
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Form.Item label="客户描述（自然语言）" required extra="例：近期购买美白套装的女性客户">
          <Input.TextArea
            rows={3}
            value={naturalQuery}
            onChange={(e) => setNaturalQuery(e.target.value)}
            placeholder="用一句话描述目标客群，如：近期购买美白套装的女性客户，累计消费超过 500 元"
          />
        </Form.Item>
        <Button
          type="primary"
          loading={compiling}
          onClick={compile}
          disabled={!naturalQuery.trim()}
        >
          AI 编译
        </Button>
      </Form>

      {error && <Alert type="error" message={error} showIcon style={{ marginTop: 16 }} />}

      {compiling && (
        <div style={{ textAlign: 'center', padding: 24 }}>
          <Spin tip="AI 正在编译筛选条件（约 10-30 秒）…" />
        </div>
      )}

      {result && !compiling && (
        <div style={{ marginTop: 16 }}>
          <Form.Item label="分群名" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} />
          </Form.Item>

          <Descriptions column={1} size="small" bordered style={{ marginBottom: 12 }}>
            <Descriptions.Item label="筛选条件">
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {result.spec.conditions.map((c, i) => (
                  <Tag key={i} style={{ margin: 0 }}>
                    {formatCondition(c)}
                  </Tag>
                ))}
              </Space>
            </Descriptions.Item>
          </Descriptions>

          {result.warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              message="数据缺口提示"
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              }
              style={{ marginBottom: 12 }}
            />
          )}
          {result.assumptions.length > 0 && (
            <Alert
              type="info"
              showIcon
              message="默认假设"
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {result.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              }
              style={{ marginBottom: 12 }}
            />
          )}

          <Button loading={previewing} onClick={() => runPreview(result.spec)}>
            预估人数并采样
          </Button>

          {preview && (
            <div style={{ marginTop: 12 }}>
              <Typography.Text strong>预估 {preview.total} 人</Typography.Text>
              <Table<PreviewRow>
                size="small"
                rowKey="id"
                style={{ marginTop: 8 }}
                pagination={false}
                dataSource={preview.items}
                columns={[
                  { title: '昵称', dataIndex: 'nickname', ellipsis: true },
                  {
                    title: '性别',
                    dataIndex: 'gender',
                    width: 56,
                    render: (g: number) => GENDER_LABEL[g] ?? '未知',
                  },
                  { title: '归属', dataIndex: 'ownerName', ellipsis: true },
                  {
                    title: '企微侧消费',
                    dataIndex: 'paidAmountFen',
                    width: 100,
                    render: (v: number | null) => (v == null ? '—' : `¥${(v / 100).toFixed(0)}`),
                  },
                ]}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                仅展示前 5 个采样；分群成员每次使用时实时计算
              </Typography.Text>
            </div>
          )}

          <div style={{ marginTop: 16, textAlign: 'right' }}>
            <Space>
              <Button onClick={onClose}>取消</Button>
              <Button type="primary" loading={saving} disabled={!name.trim()} onClick={save}>
                {editSegment ? '保存更新' : '保存分群'}
              </Button>
            </Space>
          </div>
        </div>
      )}
    </Drawer>
  );
}
