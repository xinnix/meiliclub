import { useState } from 'react';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Input,
  InputNumber,
  Row,
  Space,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import type { PreferenceQuestionDef, PreferenceTier } from '@meiliclub/shared';
import { isMultiPreferenceKey, PREFERENCE_KEY_META } from './keyMeta';

/** 单选档位 value 的取值范围（与 shared UserServicePreferencesSchema 对齐） */
const TIER_RANGE: Record<string, { min: number; max: number }> = {
  budgetYuan: { min: 0, max: 1_000_000 },
  cycleDays: { min: 1, max: 365 },
};

/** 勾掉「不收集数值」/清空数值时的回落值（均在取值范围内，管理员可再改） */
const TIER_FALLBACK_VALUE: Record<string, number> = {
  budgetYuan: 100,
  cycleDays: 30,
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
        {label}
      </Typography.Text>
      {children}
    </div>
  );
}

/** 多选题选项词库编辑：Tag closable 删 + Input 添加（重复即拦，超长由 maxLength 即拦） */
function OptionsEditor({
  question,
  onPatch,
}: {
  question: PreferenceQuestionDef;
  onPatch: (patch: Partial<PreferenceQuestionDef>) => void;
}) {
  const [draft, setDraft] = useState('');
  const options = question.options ?? [];
  const addOption = () => {
    const text = draft.trim();
    if (!text) return;
    if (options.includes(text)) {
      message.warning('该选项已存在');
      return;
    }
    if (options.length >= 20) {
      message.warning('最多 20 个选项');
      return;
    }
    onPatch({ options: [...options, text] });
    setDraft('');
  };
  return (
    <Field label={`选项词库（${options.length}/20，点击标签 × 删除）`}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        {options.length > 0 && (
          <Space wrap size={4}>
            {options.map((opt, i) => (
              <Tag
                key={`${opt}-${i}`}
                closable
                onClose={(e) => {
                  e.preventDefault();
                  onPatch({ options: options.filter((_, j) => j !== i) });
                }}
              >
                {opt}
              </Tag>
            ))}
          </Space>
        )}
        <Space size={8} wrap>
          <Input
            style={{ width: 240 }}
            maxLength={30}
            placeholder="新选项（≤30 字，回车添加）"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPressEnter={addOption}
          />
          <Button icon={<PlusOutlined />} onClick={addOption}>
            添加选项
          </Button>
          <Typography.Text type="secondary">最多可勾选</Typography.Text>
          <InputNumber
            min={1}
            max={10}
            precision={0}
            value={question.maxSelect ?? 10}
            onChange={(v) => onPatch({ maxSelect: v ?? 10 })}
            style={{ width: 72 }}
          />
          <Typography.Text type="secondary">项</Typography.Text>
        </Space>
      </Space>
    </Field>
  );
}

/** 单选题档位编辑：行式 label + value；「不收集数值」勾选 = value null（不想说类占位档） */
function TiersEditor({
  question,
  onPatch,
}: {
  question: PreferenceQuestionDef;
  onPatch: (patch: Partial<PreferenceQuestionDef>) => void;
}) {
  const tiers = question.tiers ?? [];
  const range = TIER_RANGE[question.key] ?? { min: 0, max: 365 };
  const fallbackValue = TIER_FALLBACK_VALUE[question.key] ?? 1;
  const patchTier = (i: number, p: Partial<PreferenceTier>) => {
    onPatch({ tiers: tiers.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  };
  const addTier = () => {
    if (tiers.length >= 10) {
      message.warning('最多 10 个档位');
      return;
    }
    onPatch({ tiers: [...tiers, { label: '', value: fallbackValue }] });
  };
  return (
    <Field label="档位（小程序单选；数值供推荐引擎用，「不收集数值」= 显式占位档）">
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        {tiers.map((tier, i) => (
          <Space key={i} size={8} align="center" wrap>
            <Typography.Text type="secondary" style={{ fontSize: 12, width: 24 }}>
              {`#${i + 1}`}
            </Typography.Text>
            <Input
              style={{ width: 200 }}
              maxLength={20}
              placeholder="档位名称（≤20 字）"
              value={tier.label}
              onChange={(e) => patchTier(i, { label: e.target.value })}
            />
            <Checkbox
              checked={tier.value === null}
              onChange={(e) => patchTier(i, { value: e.target.checked ? null : fallbackValue })}
            >
              不收集数值
            </Checkbox>
            {tier.value !== null && (
              <InputNumber
                min={range.min}
                max={range.max}
                precision={0}
                value={tier.value}
                onChange={(v) => patchTier(i, { value: v ?? fallbackValue })}
                addonAfter={question.key === 'cycleDays' ? '天' : '元'}
                style={{ width: 170 }}
              />
            )}
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={tiers.length <= 2}
              onClick={() => onPatch({ tiers: tiers.filter((_, j) => j !== i) })}
            />
          </Space>
        ))}
        <Button
          size="small"
          icon={<PlusOutlined />}
          onClick={addTier}
          disabled={tiers.length >= 10}
        >
          添加档位（≤10）
        </Button>
      </Space>
    </Field>
  );
}

/** 单个偏好题目卡片：题干三字段 + 多选词库/单选档位 + 启用开关 + 上移下移 */
export function PreferenceQuestionCard({
  question,
  index,
  total,
  onPatch,
  onMove,
}: {
  question: PreferenceQuestionDef;
  index: number;
  total: number;
  onPatch: (patch: Partial<PreferenceQuestionDef>) => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const multi = isMultiPreferenceKey(question.key);
  const meta = PREFERENCE_KEY_META[question.key];
  return (
    <Card
      size="small"
      title={
        <Space wrap size={8}>
          <Tag color={meta.color}>{meta.badge}</Tag>
          <Typography.Text code style={{ fontSize: 12 }}>
            {question.key}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {`展示顺序 #${index + 1}`}
          </Typography.Text>
        </Space>
      }
      extra={
        <Space size={4}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            启用
          </Typography.Text>
          <Switch
            size="small"
            checked={question.enabled}
            onChange={(v) => onPatch({ enabled: v })}
          />
          <Button
            type="text"
            size="small"
            icon={<ArrowUpOutlined />}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          />
          <Button
            type="text"
            size="small"
            icon={<ArrowDownOutlined />}
            disabled={index === total - 1}
            onClick={() => onMove(1)}
          />
        </Space>
      }
      styles={{ body: { opacity: question.enabled ? 1 : 0.55 } }}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Row gutter={12}>
          <Col span={8}>
            <Field label="题目标题（≤50 字）">
              <Input
                value={question.title}
                maxLength={50}
                placeholder="题目标题"
                onChange={(e) => onPatch({ title: e.target.value })}
              />
            </Field>
          </Col>
          <Col span={10}>
            <Field label="副标题（≤100 字，可留空）">
              <Input
                value={question.subtitle}
                maxLength={100}
                placeholder="展示在标题下的说明文字"
                onChange={(e) => onPatch({ subtitle: e.target.value })}
              />
            </Field>
          </Col>
          <Col span={6}>
            <Field label="摘要标签（≤10 字）">
              <Input
                value={question.summaryLabel}
                maxLength={10}
                placeholder="如：偏好"
                onChange={(e) => onPatch({ summaryLabel: e.target.value })}
              />
            </Field>
          </Col>
        </Row>
        {multi ? (
          <OptionsEditor question={question} onPatch={onPatch} />
        ) : (
          <TiersEditor question={question} onPatch={onPatch} />
        )}
      </Space>
    </Card>
  );
}
