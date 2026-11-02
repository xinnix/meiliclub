/* eslint-disable react-refresh/only-export-components */
import {
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Segmented,
  Select,
  Space,
  Switch,
  Typography,
  Drawer,
  Alert,
  Modal,
} from 'antd';
import {
  DeleteOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { useState } from 'react';
import { usePhaseHint } from '../../../shared/hooks/usePhaseHint';

/** AI 编排助手等待的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const ORCHESTRATE_PHASES = [
  'AI 正在阅读需求（约 10-30 秒）…',
  '正在对照现有管线…',
  '正在编排执行步骤…',
];
import { dump, load } from 'js-yaml';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { PipelineTextSource } from '@wesale/shared';
import { KfPipelineDocSchema, KfRouteIntentSchema } from '@wesale/shared';
import type { LooseValue } from '../../../types/api';

/**
 * 接待管线步骤编辑器（custom 字段完全接管）：
 * Form.Item name="steps" 承载 KfPipelineDoc（{ steps: [...] }）；
 * 步骤类型封闭集（shared 契约）、branch 嵌套 ≤1；提交前 Form.Item rules 跑 shared safeParse。
 */

const STEP_LABELS: Record<string, string> = {
  keywordScan: '关键词转人工',
  intent: '意图分类',
  queryFix: '查询改写',
  knowledgeRetrieve: '知识检索',
  toolCall: '工具调用',
  generate: 'LLM 生成',
  branch: '意图分支',
  offTopicReply: '无关话题回复',
  productCardReply: '产品卡回复',
  escalate: '转人工',
  deliverReply: '发送回复（协议）',
  persistTurn: '落库与状态（协议）',
};

const INTENT_OPTIONS = KfRouteIntentSchema.options.map((v) => ({ value: v, label: v }));

/** depth 0 可添加全部步骤类型；branch 内（depth 1）禁止再分支 */
const TOP_STEP_TYPES = Object.keys(STEP_LABELS);
const PATH_STEP_TYPES = TOP_STEP_TYPES.filter((t) => t !== 'branch');

/** 动作步话术来源（setting = 平台参数键 + 兜底；literal = 字面量） */
function TextSourceControl({
  value,
  onChange,
}: {
  value?: PipelineTextSource;
  onChange?: (v: PipelineTextSource) => void;
}) {
  const kind = value?.kind ?? 'setting';
  const setting =
    value?.kind === 'setting' ? value : { kind: 'setting' as const, key: '', fallback: '' };
  const literal = value?.kind === 'literal' ? value : { kind: 'literal' as const, text: '' };
  return (
    <Space direction="vertical" style={{ width: '100%' }} size={4}>
      <Select
        size="small"
        style={{ width: 160 }}
        value={kind}
        onChange={(k) =>
          onChange?.(
            k === 'setting' ? { ...setting, kind: 'setting' } : { ...literal, kind: 'literal' },
          )
        }
        options={[
          { value: 'setting', label: '平台参数（可覆盖）' },
          { value: 'literal', label: '固定话术' },
        ]}
      />
      {kind === 'setting' ? (
        <>
          <Input
            size="small"
            placeholder="平台参数键，如 KF_OFF_TOPIC_REPLY"
            value={setting.key}
            onChange={(e) =>
              onChange?.({ kind: 'setting', key: e.target.value, fallback: setting.fallback })
            }
          />
          <Input.TextArea
            size="small"
            rows={2}
            placeholder="参数未配置时的兜底话术（必填，永不空发送）"
            value={setting.fallback}
            onChange={(e) =>
              onChange?.({ kind: 'setting', key: setting.key, fallback: e.target.value })
            }
          />
        </>
      ) : (
        <Input.TextArea
          size="small"
          rows={2}
          placeholder="固定话术内容"
          value={literal.text}
          onChange={(e) => onChange?.({ kind: 'literal', text: e.target.value })}
        />
      )}
    </Space>
  );
}

/** 单个步骤的参数编辑区（按类型渲染） */
function StepParams({ step, patch }: { step: LooseValue; patch: (p) => void }) {
  switch (step.type) {
    case 'queryFix':
      return (
        <Space size="middle" wrap>
          <span>
            启用改写{' '}
            <Switch
              size="small"
              checked={step.enabled ?? false}
              onChange={(v) => patch({ enabled: v })}
            />
          </span>
          <span>
            历史窗口{' '}
            <InputNumber
              size="small"
              min={2}
              max={12}
              precision={0}
              value={step.historyWindow ?? 6}
              onChange={(v) => patch({ historyWindow: v ?? 6 })}
            />
          </span>
          <span>
            超时(ms){' '}
            <InputNumber
              size="small"
              min={3000}
              max={15000}
              step={1000}
              value={step.timeoutMs ?? 8000}
              onChange={(v) => patch({ timeoutMs: v ?? 8000 })}
            />
          </span>
        </Space>
      );
    case 'generate':
      return (
        <Select
          size="small"
          style={{ width: 200 }}
          value={step.mode ?? 'toolLoopFirst'}
          onChange={(v) => patch({ mode: v })}
          options={[
            { value: 'toolLoopFirst', label: '工具循环优先（三级降级）' },
            { value: 'singleOnly', label: '仅单次生成' },
          ]}
        />
      );
    case 'keywordScan':
      return (
        <Space direction="vertical" style={{ width: '100%' }} size={4}>
          <Select
            mode="tags"
            size="small"
            placeholder="输入关键词后回车（如：转人工 / 投诉）"
            value={step.keywords ?? []}
            onChange={(v: string[]) => patch({ keywords: v })}
            tokenSeparators={[',']}
            style={{ width: '100%' }}
          />
          <TextSourceControl value={step.reply} onChange={(v) => patch({ reply: v })} />
        </Space>
      );
    case 'toolCall':
      return (
        <Space direction="vertical" style={{ width: '100%' }} size={4}>
          <Space size="middle" wrap>
            <Input
              size="small"
              placeholder="工具名（KF 注册表，如 query_my_orders）"
              style={{ width: 280 }}
              value={step.tool ?? ''}
              onChange={(e) => patch({ tool: e.target.value })}
            />
            <span>
              失败策略{' '}
              <Select
                size="small"
                style={{ width: 140 }}
                value={step.onFailure ?? 'continue'}
                onChange={(v) => patch({ onFailure: v })}
                options={[
                  { value: 'continue', label: '继续（记审计）' },
                  { value: 'abort', label: '中止本轮' },
                ]}
              />
            </span>
          </Space>
          <Space size="middle" wrap>
            <Input
              size="small"
              placeholder="输出键名（默认 toolOutput）"
              style={{ width: 200 }}
              value={step.outputKey ?? ''}
              onChange={(e) => patch({ outputKey: e.target.value || undefined })}
            />
          </Space>
          <Input.TextArea
            size="small"
            rows={2}
            placeholder='静态参数 JSON，如 {"onlyShipped": true}（顾客身份由服务端注入，无需配置）'
            value={step.args && Object.keys(step.args).length ? JSON.stringify(step.args) : ''}
            onChange={(e) => {
              const t = e.target.value.trim();
              if (!t) {
                patch({ args: {} });
                return;
              }
              try {
                const parsed = JSON.parse(t);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                  patch({ args: parsed });
              } catch {
                // 非法 JSON 不写回（shared 契约在保存时仍会兜底校验）
              }
            }}
          />
        </Space>
      );
    case 'offTopicReply':
      return <TextSourceControl value={step.text} onChange={(v) => patch({ text: v })} />;
    case 'productCardReply':
      return <TextSourceControl value={step.guide} onChange={(v) => patch({ guide: v })} />;
    case 'escalate':
      return (
        <Space direction="vertical" style={{ width: '100%' }} size={4}>
          <TextSourceControl value={step.reply} onChange={(v) => patch({ reply: v })} />
          <span>
            转人工原因来源{' '}
            <Select
              size="small"
              style={{ width: 160 }}
              value={step.reasonSource ?? 'intent'}
              onChange={(v) => patch({ reasonSource: v })}
              options={[
                { value: 'intent', label: '意图识别' },
                { value: 'llm', label: 'LLM 判断（如有）' },
              ]}
            />
          </span>
        </Space>
      );
    case 'knowledgeRetrieve':
      return (
        <span>
          检索条数 topK{' '}
          <InputNumber
            size="small"
            min={1}
            max={10}
            precision={0}
            value={step.topK ?? 5}
            onChange={(v) => patch({ topK: v ?? 5 })}
          />
        </span>
      );
    case 'branch':
      return <BranchCasesEditor value={step.cases ?? []} onChange={(v) => patch({ cases: v })} />;
    default:
      // intent / deliverReply / persistTurn 无参数（协议保留区）
      return (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          协议保留步骤：无配置参数（内部执行顺序与契约由代码保证）
        </Typography.Text>
      );
  }
}

/** branch 的 cases 编辑器：意图 multiSelect + path 步骤列表（禁再分支） */
function BranchCasesEditor({
  value,
  onChange,
}: {
  value: LooseValue[];
  onChange?: (v: LooseValue[]) => void;
}) {
  const patchCase = (idx: number, p: LooseValue) => {
    const next = value.map((c, i) => (i === idx ? { ...c, ...p } : c));
    onChange?.(next);
  };
  return (
    <Space direction="vertical" style={{ width: '100%' }} size={8}>
      {value.map((c, idx) => (
        <Card
          key={idx}
          size="small"
          style={{ background: 'rgba(0,0,0,0.02)' }}
          title={
            <Select
              mode="multiple"
              size="small"
              style={{ minWidth: 240 }}
              placeholder="命中意图（多选）"
              value={c.when ?? []}
              onChange={(v: string[]) => patchCase(idx, { when: v })}
              options={INTENT_OPTIONS}
            />
          }
          extra={
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={() => onChange?.(value.filter((_, i) => i !== idx))}
            />
          }
        >
          <StepList
            steps={c.steps ?? []}
            onChange={(steps) => patchCase(idx, { steps })}
            depth={1}
          />
        </Card>
      ))}
      <Button
        size="small"
        disabled={value.length >= 5}
        icon={<PlusOutlined />}
        onClick={() => onChange?.([...value, { when: [], steps: [] }])}
      >
        添加分支（≤5）
      </Button>
    </Space>
  );
}

/** 步骤列表（含排序/删除/添加；depth 0 可加 branch，depth 1 不可） */
function StepList({
  steps,
  onChange,
  depth,
}: {
  steps: LooseValue[];
  onChange?: (v: LooseValue[]) => void;
  depth: 0 | 1;
}) {
  const types = depth === 0 ? TOP_STEP_TYPES : PATH_STEP_TYPES;
  const patchAt = (idx: number, p: LooseValue) =>
    onChange?.(steps.map((s, i) => (i === idx ? { ...s, ...p } : s)));
  const move = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange?.(next);
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={8}>
      {steps.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无步骤" />}
      {steps.map((step, idx) => (
        <Card
          key={idx}
          size="small"
          title={
            <Space>
              <Typography.Text strong>{`#${idx + 1}`}</Typography.Text>
              <Typography.Text>{STEP_LABELS[step.type] ?? step.type}</Typography.Text>
              <Typography.Text code style={{ fontSize: 12 }}>
                {step.type}
              </Typography.Text>
            </Space>
          }
          extra={
            <Space size={0}>
              <Button
                type="text"
                size="small"
                icon={<ArrowUpOutlined />}
                onClick={() => move(idx, -1)}
              />
              <Button
                type="text"
                size="small"
                icon={<ArrowDownOutlined />}
                onClick={() => move(idx, 1)}
              />
              <Button
                type="text"
                size="small"
                danger
                icon={<DeleteOutlined />}
                onClick={() => onChange?.(steps.filter((_, i) => i !== idx))}
              />
            </Space>
          }
        >
          <StepParams step={step} patch={(p) => patchAt(idx, p)} />
        </Card>
      ))}
      <Select
        placeholder={
          <span>
            <PlusOutlined /> 添加步骤
          </span>
        }
        style={{ width: 200 }}
        value={null}
        onChange={(t) => {
          onChange?.([...steps, t === 'branch' ? { type: 'branch', cases: [] } : { type: t }]);
        }}
        options={types.map((t) => ({ value: t, label: STEP_LABELS[t] }))}
        popupRender={(menu) => (
          <>
            <Typography.Paragraph type="secondary" style={{ margin: '4px 8px', fontSize: 12 }}>
              {depth === 1 ? '分支内不可再嵌套分支' : '点击添加到列表末尾'}
            </Typography.Paragraph>
            {menu}
          </>
        )}
      />
    </Space>
  );
}

export function PipelineStepsEditor({
  value,
  onChange,
}: {
  value?: { steps: LooseValue[] };
  onChange?: (v: { steps: LooseValue[] }) => void;
}) {
  const steps = value?.steps ?? [];
  return (
    <div>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        步骤按顺序执行；分支命中后走分支路径，走完未终止则落回主链（fall-through）。 「发送回复 /
        落库与状态」为协议保留步骤，必须恰好一个且顺序固定（生成 → 发送 → 落库）。
      </Typography.Paragraph>
      <StepList steps={steps} onChange={(next) => onChange?.({ steps: next })} depth={0} />
    </div>
  );
}

/** shared 契约校验（Form.Item rules 用）：非法时把首个 issue 翻译成可读错误 */
export function validatePipelineDoc(doc: unknown): Promise<void> {
  const r = KfPipelineDocSchema.safeParse(doc);
  if (r.success) return Promise.resolve();
  const first = r.error.issues[0];
  const path = first?.path?.length ? `（${first.path.join('.')}）` : '';
  return Promise.reject(new Error(`${first?.message ?? '管线配置不合法'}${path}`));
}

/**
 * 步骤字段双模式（图形 / YAML 文本）：存储不变（DB Json + shared zod 契约），
 * YAML 只是第二编辑视图。YAML 模式下每次输入即时 load + safeParse：
 * 合法 → onChange 写回表单值；非法 → onChange(undefined) + 错误横幅（保存被 Form.Item rules 拦截），
 * 杜绝「编辑了但没生效」的静默丢失。
 */
export function PipelineStepsField({
  value,
  onChange,
}: {
  value?: { steps: unknown[] };
  onChange?: (v: { steps: unknown[] } | undefined) => void;
}) {
  const [mode, setMode] = useState<'gui' | 'yaml'>('gui');
  const [yamlText, setYamlText] = useState('');
  const [yamlError, setYamlError] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  /** AI proposal 应用 = 写表单 state（与手工编辑同一通道，保存仍走结构校验+乐观锁+权限） */
  const applyAiProposal = (proposal: { steps: unknown[] }) => {
    if (value?.steps?.length) {
      Modal.confirm({
        title: '应用 AI 生成的步骤编排？',
        content: '将覆盖当前步骤编排（尚未保存）。应用后仍需点击「保存」才会写库。',
        okText: '应用',
        cancelText: '取消',
        onOk: () => {
          setYamlError(null);
          onChange?.(proposal);
          setAiOpen(false);
        },
      });
      return;
    }
    setYamlError(null);
    onChange?.(proposal);
    setAiOpen(false);
  };

  const switchMode = (m: string | number) => {
    if (m === 'yaml') {
      setYamlText(dump(value ?? { steps: [] }, { lineWidth: -1, noRefs: true, quotingType: '"' }));
      setYamlError(null);
      setMode('yaml');
      return;
    }
    // 有未解决的解析错误时禁止切回图形（图形展示的是旧值，切回会误导）
    if (mode === 'yaml' && yamlError) return;
    setMode('gui');
  };

  const onYamlChange = (text: string) => {
    setYamlText(text);
    try {
      const parsed = load(text);
      const r = KfPipelineDocSchema.safeParse(parsed);
      if (!r.success) {
        setYamlError(r.error.issues[0]?.message ?? '结构不合法');
        onChange?.(undefined);
        return;
      }
      setYamlError(null);
      onChange?.(r.data as { steps: unknown[] });
    } catch (e) {
      setYamlError(e.message?.split('\n')[0] ?? 'YAML 语法错误');
      onChange?.(undefined);
    }
  };

  return (
    <div>
      <Space align="center" style={{ marginBottom: 8 }}>
        <Segmented
          value={mode}
          onChange={(m) => switchMode(m as 'gui' | 'yaml')}
          options={[
            { label: '图形编辑', value: 'gui' },
            { label: 'YAML', value: 'yaml' },
          ]}
        />
        {mode === 'yaml' && !yamlError && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            修改即时解析并写回，保存仍走结构校验
          </Typography.Text>
        )}
        <Button type="primary" ghost size="small" onClick={() => setAiOpen(true)}>
          AI 助手
        </Button>
      </Space>
      {yamlError && (
        <Typography.Paragraph type="danger" style={{ margin: '0 0 8px' }}>
          YAML 解析失败（修正后才能保存/切回图形）：{yamlError}
        </Typography.Paragraph>
      )}
      {mode === 'gui' ? (
        <PipelineStepsEditor value={value} onChange={onChange} />
      ) : (
        <Input.TextArea
          value={yamlText}
          onChange={(e) => onYamlChange(e.target.value)}
          rows={20}
          style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
        />
      )}
      <PipelineAssistantDrawer
        open={aiOpen}
        currentSteps={value as never}
        onClose={() => setAiOpen(false)}
        onApply={applyAiProposal}
      />
    </div>
  );
}

interface AssistantResult {
  steps: { steps: unknown[] };
  notes: string[];
}

/** AI 助手抽屉：自然语言 → composeSteps → YAML 预览（已过服务端 zod 硬校验）→ 人工确认应用 */
function PipelineAssistantDrawer({
  open,
  currentSteps,
  onClose,
  onApply,
}: {
  open: boolean;
  currentSteps: { steps?: unknown[] };
  onClose: () => void;
  onApply: (proposal: { steps: unknown[] }) => void;
}) {
  const [request, setRequest] = useState('');
  const [loading, setLoading] = useState(false);
  const aiPhase = usePhaseHint(loading, ORCHESTRATE_PHASES);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssistantResult | null>(null);

  const run = async () => {
    if (!request.trim() || loading) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.agentPipeline.composeSteps.mutate({
        request: request.trim(),
        currentSteps: currentSteps?.steps?.length ? currentSteps : undefined,
      });
      setResult(res as AssistantResult);
    } catch (e) {
      setError(e?.message ?? 'AI 生成失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Drawer title="AI 编排助手" width={480} open={open} onClose={onClose} destroyOnClose>
      <Input.TextArea
        value={request}
        onChange={(e) => setRequest(e.target.value)}
        rows={4}
        maxLength={1000}
        placeholder={'例：售后问题直接转人工；销售意向先检索知识库再生成；查询改写窗口 8 条'}
      />
      <Space style={{ marginTop: 12 }}>
        <Button type="primary" loading={loading} onClick={run} disabled={!request.trim()}>
          {currentSteps?.steps?.length ? '按当前管线修改' : '生成'}
        </Button>
        {loading && <Typography.Text type="secondary">{aiPhase}</Typography.Text>}
      </Space>
      {error && <Alert type="error" showIcon style={{ marginTop: 12 }} message={error} />}
      {result && (
        <div style={{ marginTop: 16 }}>
          <Alert
            type="success"
            showIcon
            message="已通过服务端结构校验"
            description={
              result.notes?.length ? (
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {result.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              ) : undefined
            }
          />
          <Input.TextArea
            value={dump(result.steps, { lineWidth: -1, noRefs: true, quotingType: '"' })}
            readOnly
            rows={16}
            style={{
              marginTop: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 12,
            }}
          />
          <Button
            type="primary"
            style={{ marginTop: 12 }}
            onClick={() => onApply(result.steps as { steps: unknown[] })}
          >
            应用到表单（保存仍需人工确认）
          </Button>
        </div>
      )}
    </Drawer>
  );
}
