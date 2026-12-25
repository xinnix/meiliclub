import {
  Alert,
  Button,
  Drawer,
  Form,
  Input,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  CustomerSegmentSpecSchema,
  CustomerSegmentSpecV2Schema,
  SEGMENT_SPEC_VERSION,
  normalizeSegmentSpec,
  type CustomerSegmentSpec,
  type SegmentRuleGroup,
} from '@meiliclub/shared';
import { usePhaseHint } from '../../../shared/hooks/usePhaseHint';
import { useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { formatRuleNode, GENDER_LABEL } from './conditionFormat';
import { SegmentBuilder, type SegmentBuilderOptions } from './SegmentBuilder';
import type { LooseValue } from '../../../types/api';

/** AI 编译等待的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const COMPILE_PHASES = [
  '正在理解筛选意图（约 10-30 秒）…',
  '正在翻译为查询条件…',
  '正在核对可用字段…',
];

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
  pointsBalance: number | null;
  lastActiveAt: string | null;
}

interface PreviewState {
  total: number;
  reachableCount: number;
  couponableCount: number;
  items: PreviewRow[];
  warnings: string[];
}

export interface SegmentEditTarget {
  id: string;
  name: string;
  naturalQuery: string;
  filterSpec: unknown;
}

/** 安全归一化既有 filterSpec → V2 root（脏数据回退空组） */
function toRoot(filterSpec: unknown): SegmentRuleGroup {
  try {
    return normalizeSegmentSpec(CustomerSegmentSpecSchema.parse(filterSpec));
  } catch {
    return { combinator: 'AND', children: [] };
  }
}

/** 预览结果三口径统计（预览区/成员抽屉共用口径） */
function PreviewSummary({ preview }: { preview: PreviewState }) {
  return (
    <Space size={8} wrap style={{ marginTop: 8 }}>
      <Tag color="blue">全部命中 {preview.total} 人</Tag>
      <Tag color="green">企微群发可达 {preview.reachableCount} 人</Tag>
      <Tag color="purple">可发券（已归并小程序）{preview.couponableCount} 人</Tag>
    </Space>
  );
}

/**
 * 分群配置抽屉（双模式）：
 * - 条件筛选：传统条件 builder（V2 条件组树，AND/OR 嵌套）→ 实时人数/采样/三口径统计 → 保存
 * - AI 描述生成：自然语言 → segment.compile → 预览 → 保存，可一键「转为条件筛选」再微调
 * 新建 / 编辑 / 复制共用；保存走 segment.create/update（服务端再过一遍 DSL 契约校验）。
 */
export function SegmentCompileDrawer({
  open,
  editSegment,
  copySource,
  initialTab = 'builder',
  onClose,
  onSaved,
}: {
  open: boolean;
  /** 编辑时传入既有分群；null = 新建/复制 */
  editSegment: SegmentEditTarget | null;
  /** 复制来源（新建时预填；与 editSegment 互斥） */
  copySource?: SegmentEditTarget | null;
  /** 打开时默认选中的模式页签（列表页「AI 描述生成」入口用） */
  initialTab?: 'builder' | 'ai';
  onClose: () => void;
  onSaved: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'builder' | 'ai'>('builder');
  const [name, setName] = useState('');
  const [builderRoot, setBuilderRoot] = useState<SegmentRuleGroup>({
    combinator: 'AND',
    children: [],
  });
  const [naturalQuery, setNaturalQuery] = useState('');
  const [result, setResult] = useState<CompileResult | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const compilePhase = usePhaseHint(compiling, COMPILE_PHASES);
  const previewSeq = useRef(0);

  const { data: options } = useTrpcQuery<SegmentBuilderOptions>(
    'segment.builderOptions',
    undefined,
    { enabled: open },
  );

  const source = editSegment ?? copySource ?? null;

  const reset = () => {
    const filterSpec = source?.filterSpec;
    setActiveTab(initialTab);
    setBuilderRoot(toRoot(filterSpec));
    setNaturalQuery(copySource && !editSegment ? '' : (source?.naturalQuery ?? ''));
    setName(source ? (editSegment ? source.name : `${source.name} 副本`.slice(0, 30)) : '');
    setResult(null);
    setPreview(null);
    setError(null);
    setValidationError(null);
  };

  const runPreview = async (spec: CustomerSegmentSpec) => {
    const seq = ++previewSeq.current;
    setPreviewing(true);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.segment.preview.query({
        filterSpec: spec,
        page: 1,
        limit: 5,
      });
      if (seq !== previewSeq.current) return;
      setPreview({
        total: res.total,
        reachableCount: res.reachableCount,
        couponableCount: res.couponableCount,
        items: res.items,
        warnings: res.warnings ?? [],
      });
      setValidationError(null);
    } catch (e) {
      if (seq === previewSeq.current) setError(e?.message ?? '预览失败');
    } finally {
      if (seq === previewSeq.current) setPreviewing(false);
    }
  };

  // builder 模式实时预览（合法才请求；输入防抖；卸载/切换作废过期响应）
  useEffect(() => {
    if (!open || activeTab !== 'builder') return;
    const parsed = CustomerSegmentSpecV2Schema.safeParse({
      version: SEGMENT_SPEC_VERSION,
      root: builderRoot,
    });
    if (!parsed.success) {
      previewSeq.current++;
      setPreview(null);
      setValidationError(parsed.error.issues[0]?.message ?? '条件未填写完整');
      return;
    }
    const timer = setTimeout(() => void runPreview(parsed.data), 450);
    return () => clearTimeout(timer);
  }, [open, activeTab, builderRoot]);

  const compile = async () => {
    if (!naturalQuery.trim() || compiling) return;
    setCompiling(true);
    setError(null);
    setPreview(null);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = (await trpc.segment.compile.mutate({
        naturalQuery: naturalQuery.trim(),
      })) as CompileResult;
      setResult(res);
      setName(res.name);
      await runPreview(res.spec);
    } catch (e) {
      setError(e?.message ?? 'AI 编译失败，请稍后重试');
    } finally {
      setCompiling(false);
    }
  };

  const convertToBuilder = () => {
    if (!result) return;
    setBuilderRoot(normalizeSegmentSpec(result.spec));
    setActiveTab('builder');
  };

  const save = async () => {
    if (saving) return;
    if (!name.trim()) {
      message.error('请填写分群名');
      return;
    }
    let spec: CustomerSegmentSpec;
    let queryText: string | undefined;
    if (activeTab === 'builder') {
      const parsed = CustomerSegmentSpecV2Schema.safeParse({
        version: SEGMENT_SPEC_VERSION,
        root: builderRoot,
      });
      if (!parsed.success) {
        message.error(parsed.error.issues[0]?.message ?? '请先补全筛选条件');
        return;
      }
      spec = parsed.data;
      // builder 新建/编辑不覆盖既有客户描述（后端默认「手动条件分群」）
      queryText = undefined;
    } else {
      if (!result) {
        message.error('请先完成 AI 编译');
        return;
      }
      spec = result.spec;
      queryText = naturalQuery.trim().length >= 2 ? naturalQuery.trim() : undefined;
    }

    setSaving(true);
    setError(null);
    try {
      const trpc = getTrpcClient() as LooseValue;
      if (editSegment) {
        const payload: Record<string, unknown> = {
          id: editSegment.id,
          name: name.trim(),
          filterSpec: spec,
        };
        if (queryText) payload.naturalQuery = queryText;
        await trpc.segment.update.mutate(payload);
      } else {
        await trpc.segment.create.mutate({
          name: name.trim(),
          filterSpec: spec,
          ...(queryText ? { naturalQuery: queryText } : {}),
        });
      }
      message.success(editSegment ? '分群已更新' : '分群已保存');
      onSaved();
      onClose();
    } catch (e) {
      setError(e?.message ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const builderSpecValid = CustomerSegmentSpecV2Schema.safeParse({
    version: SEGMENT_SPEC_VERSION,
    root: builderRoot,
  }).success;
  const canSave = activeTab === 'builder' ? builderSpecValid : !!result;

  return (
    <Drawer
      title={editSegment ? '编辑分群' : copySource ? '复制分群' : '新建分群'}
      width={880}
      open={open}
      onClose={onClose}
      afterOpenChange={(visible) => visible && reset()}
      destroyOnClose
      extra={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!canSave || !name.trim()}
            onClick={save}
          >
            {editSegment ? '保存更新' : '保存分群'}
          </Button>
        </Space>
      }
    >
      <Form layout="vertical">
        <Form.Item label="分群名" required style={{ marginBottom: 12 }}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={30}
            placeholder="例如：近 30 天购买美白套装的女性客户"
          />
        </Form.Item>
      </Form>

      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as 'builder' | 'ai')}
        items={[
          {
            key: 'builder',
            label: '条件筛选',
            children: (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <SegmentBuilder value={builderRoot} onChange={setBuilderRoot} options={options} />
                {validationError && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    预览需先补全条件：{validationError}
                  </Typography.Text>
                )}
                <div>
                  <Typography.Text strong>条件摘要</Typography.Text>
                  <div style={{ marginTop: 4 }}>
                    {builderRoot.children.length ? (
                      <Typography.Text>{formatRuleNode(builderRoot)}</Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">尚未配置条件</Typography.Text>
                    )}
                  </div>
                </div>
              </Space>
            ),
          },
          {
            key: 'ai',
            label: 'AI 描述生成',
            children: (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <Form.Item
                  label="客户描述（自然语言）"
                  required
                  extra="例：近期购买美白套装的女性客户"
                  style={{ marginBottom: 0 }}
                >
                  <Input.TextArea
                    rows={3}
                    value={naturalQuery}
                    onChange={(e) => setNaturalQuery(e.target.value)}
                    placeholder="用一句话描述目标客群，如：近期购买美白套装的女性客户，累计消费超过 500 元"
                  />
                </Form.Item>
                <Space>
                  <Button
                    type="primary"
                    loading={compiling}
                    onClick={compile}
                    disabled={!naturalQuery.trim()}
                  >
                    AI 编译
                  </Button>
                  {result && !compiling && (
                    <Button onClick={convertToBuilder}>转为条件筛选（可继续微调）</Button>
                  )}
                </Space>
                {compiling && (
                  <div style={{ textAlign: 'center', padding: 24 }}>
                    <Spin tip={compilePhase || 'AI 正在编译筛选条件…'} />
                  </div>
                )}
                {result && !compiling && (
                  <>
                    <div>
                      <Typography.Text strong>AI 解析的条件</Typography.Text>
                      <div style={{ marginTop: 4 }}>
                        <Tag style={{ margin: 0 }}>
                          {formatRuleNode(normalizeSegmentSpec(result.spec))}
                        </Tag>
                      </div>
                    </div>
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
                      />
                    )}
                  </>
                )}
              </Space>
            ),
          },
        ]}
      />

      {error && <Alert type="error" message={error} showIcon style={{ marginTop: 12 }} />}

      {(activeTab === 'builder' || result) && (
        <div style={{ marginTop: 16, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
          <Space>
            <Typography.Text strong>实时预览</Typography.Text>
            {previewing && <Spin size="small" />}
          </Space>
          {preview && (
            <>
              <PreviewSummary preview={preview} />
              {preview.warnings.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  message={
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {preview.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  }
                  style={{ marginTop: 8 }}
                />
              )}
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
                  { title: '归属', dataIndex: 'ownerName', ellipsis: true, width: 100 },
                  {
                    title: '全渠道累计消费',
                    dataIndex: 'paidAmountFen',
                    width: 120,
                    render: (v: number | null) => (v == null ? '—' : `¥${(v / 100).toFixed(2)}`),
                  },
                  {
                    title: '最近活跃',
                    dataIndex: 'lastActiveAt',
                    width: 100,
                    render: (v: string | null) => (v ? new Date(v).toLocaleDateString() : '—'),
                  },
                ]}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                仅展示前 5 个采样；分群成员每次使用时实时计算，不落快照。
              </Typography.Text>
            </>
          )}
          {!preview && !previewing && activeTab === 'builder' && !builderSpecValid && (
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
              补全条件后将自动统计命中人数与成员采样。
            </Typography.Text>
          )}
        </div>
      )}
    </Drawer>
  );
}
