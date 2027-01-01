import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Modal,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import {
  MASTER_DATA_DOMAIN_LABELS,
  type MasterDataDomain,
  type MasterDataMode,
  type MasterDataModeView,
  type MasterDataReadiness,
  type MasterDataSwitchPreview,
} from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { GroupCards } from '../components/GroupCards';

interface StatusView {
  modes: MasterDataModeView;
  isSuperAdmin: boolean;
  canSwitch: boolean;
}

interface SwitchResult {
  success: boolean;
  target: MasterDataMode;
  modes: MasterDataModeView;
  warnings: string[];
  forced: boolean;
}

const DOMAIN_ORDER: MasterDataDomain[] = [
  'ORG_PERSON',
  'STORE_DEALER',
  'PRODUCT_DICT',
  'GUIDE_STORE',
];

const STRUCTURAL_CHECK_KEYS = new Set([
  'itemcode.credentials',
  'dict.dealers',
  'dict.experts',
  'dict.products',
]);

const MODE_TAG = (mode: MasterDataMode) =>
  mode === 'MONO' ? <Tag color="blue">MONO（只读托管）</Tag> : <Tag>LOCAL（本地手工）</Tag>;

interface PreviewRow {
  category: 'auto' | 'local_only' | 'conflict';
  domain: string;
  name: string;
  key: string;
  reason: string;
}

const CATEGORY_LABEL: Record<PreviewRow['category'], string> = {
  auto: '可自动纳管',
  local_only: '仅本地行',
  conflict: '冲突（人工）',
};

/**
 * 主数据托管模式（/settings/masterdata）：
 * 总开关 MASTER_DATA_SOURCE（LOCAL / MONO）+ 分域覆盖；masterdata 配置域独立授权（默认仅超管可见）。
 * P1：模式切换卡片（仅超管可见切换按钮）→ 预检 diff 弹窗（三类清单/冲突明细）→ 软门禁确认 → 切换并审计。
 */
export const MasterdataSettingsPage = () => {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const [status, setStatus] = useState<StatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<MasterDataMode | null>(null);
  const [preview, setPreview] = useState<MasterDataSwitchPreview | null>(null);
  const [readiness, setReadiness] = useState<MasterDataReadiness | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res: StatusView = await trpcClient.masterdata.status.query();
      setStatus(res);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const openSwitch = useCallback(
    async (next: MasterDataMode) => {
      setTarget(next);
      setPreview(null);
      setReadiness(null);
      setConfirmed(false);
      setErrorText(null);
      setPreviewLoading(true);
      try {
        const [previewRes, readinessRes] = await Promise.all([
          trpcClient.masterdata.previewSwitch.query({ target: next, limit: 50 }),
          next === 'MONO'
            ? trpcClient.masterdata.readiness.query().catch(() => null)
            : Promise.resolve(null),
        ]);
        setPreview(previewRes as MasterDataSwitchPreview);
        setReadiness(readinessRes as MasterDataReadiness | null);
      } catch (e) {
        setErrorText(e instanceof Error ? e.message : String(e));
      } finally {
        setPreviewLoading(false);
      }
    },
    [trpcClient],
  );

  const closeModal = useCallback(() => {
    if (submitting) return;
    setTarget(null);
    setPreview(null);
    setReadiness(null);
    setConfirmed(false);
    setErrorText(null);
  }, [submitting]);

  /** 结构性阻断（硬拒绝，confirm 也无法越过）：来自就绪度 checks 中 itemcode/字典 error 项 */
  const structuralBlockers = useMemo(() => {
    if (target !== 'MONO' || !readiness) return [] as string[];
    return readiness.checks
      .filter((c) => STRUCTURAL_CHECK_KEYS.has(c.key) && c.status === 'error')
      .map((c) => `${c.label}：${c.message}`);
  }, [target, readiness]);

  /** 软阻断：预览冲突/仅本地行 + 就绪度其余未就绪项（可勾选确认后强制切换） */
  const softBlockers = useMemo(() => {
    if (target !== 'MONO' || !preview) return [] as string[];
    const list: string[] = [];
    if (preview.summary.conflicts > 0) {
      list.push(`存在 ${preview.summary.conflicts} 条主数据冲突待人工确认`);
    }
    if (preview.summary.localOnly > 0) {
      list.push(`存在 ${preview.summary.localOnly} 条仅本地行（切换后保留只读并标注）`);
    }
    for (const check of readiness?.checks ?? []) {
      if (STRUCTURAL_CHECK_KEYS.has(check.key)) continue;
      if (check.status !== 'ok') {
        list.push(`${check.label}：${check.message}`);
      }
    }
    return list;
  }, [target, preview, readiness]);

  const rows = useMemo<PreviewRow[]>(() => {
    if (!preview) return [];
    const out: PreviewRow[] = [];
    for (const d of preview.domains) {
      const domainLabel = MASTER_DATA_DOMAIN_LABELS[d.domain as MasterDataDomain] ?? d.domain;
      for (const item of d.conflicts.items) {
        out.push({
          category: 'conflict',
          domain: domainLabel,
          name: item.name,
          key: item.key,
          reason: item.reason ?? '',
        });
      }
      for (const item of d.localOnly.items) {
        out.push({
          category: 'local_only',
          domain: domainLabel,
          name: item.name,
          key: item.key,
          reason: item.reason ?? '',
        });
      }
      for (const item of d.auto.items) {
        out.push({
          category: 'auto',
          domain: domainLabel,
          name: item.name,
          key: item.key,
          reason: item.reason ?? '',
        });
      }
    }
    return out;
  }, [preview]);

  const handleSubmit = useCallback(async () => {
    if (!target) return;
    if (target === 'MONO' && structuralBlockers.length > 0) return;
    if (target === 'MONO' && softBlockers.length > 0 && !confirmed) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      const res: SwitchResult = await trpcClient.masterdata.switchMode.mutate({
        target,
        ...(target === 'MONO' && softBlockers.length > 0 ? { confirm: confirmed } : {}),
      });
      message.success(`已切换为 ${res.target}${res.forced ? '（已强制确认）' : ''}`);
      if (res.warnings?.length) {
        Modal.warning({
          title: '切换完成，但请注意',
          content: (
            <div>
              {res.warnings.map((w) => (
                <div key={w}>· {w}</div>
              ))}
            </div>
          ),
        });
      }
      closeModal();
      await loadStatus();
    } catch (e) {
      const err = e as LooseValue;
      const details = err?.data?.details as LooseValue;
      const code = err?.data?.errorCode as string | undefined;
      if (code === 'MASTER_DATA_SWITCH_NEEDS_CONFIRM' && Array.isArray(details?.softBlockers)) {
        setErrorText(`需二次确认：${(details.softBlockers as string[]).join('；')}`);
      } else {
        setErrorText(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSubmitting(false);
    }
  }, [target, structuralBlockers, softBlockers, confirmed, trpcClient, loadStatus, closeModal]);

  const modes = status?.modes;
  const currentSource = modes?.source ?? 'LOCAL';
  const nextTarget: MasterDataMode = currentSource === 'MONO' ? 'LOCAL' : 'MONO';

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card
        title="主数据托管模式切换"
        loading={loading}
        extra={
          status?.canSwitch ? (
            <Button
              type="primary"
              icon={<SwapOutlined />}
              onClick={() => void openSwitch(nextTarget)}
            >
              切换为 {nextTarget}
            </Button>
          ) : (
            <Typography.Text type="secondary">仅超级管理员可切换模式</Typography.Text>
          )
        }
      >
        {modes && (
          <>
            <Space size={12} style={{ marginBottom: 12 }}>
              <span>当前总模式：</span>
              {MODE_TAG(modes.source)}
              <Typography.Text type="secondary">
                默认 LOCAL；MONO 下由上游 Mono 同步，对应域后台只读（本地手工行保留并标注，不删除）
              </Typography.Text>
            </Space>
            <Descriptions size="small" column={{ xs: 1, md: 2 }} bordered>
              {DOMAIN_ORDER.map((domain) => (
                <Descriptions.Item key={domain} label={MASTER_DATA_DOMAIN_LABELS[domain]}>
                  {MODE_TAG(modes.domains[domain])}
                </Descriptions.Item>
              ))}
            </Descriptions>
          </>
        )}
        <div style={{ marginTop: 12 }}>
          <Typography.Text type="secondary">
            切换前会弹出预检 diff（可自动纳管 / 仅本地行 /
            冲突人工清单）。结构性阻断（一物一码未启用、凭据缺失、字典为 0
            行或同步异常）无法切换；其余未就绪项需超管勾选确认后强制切换。切换会写入审计事件
            masterdata.mode_changed。切回 LOCAL
            随时允许、不删除不回滚数据，但同步管道若开启本地修改可能被下次同步覆盖。
          </Typography.Text>
        </div>
      </Card>

      <GroupCards
        tabKey="masterdata"
        notices={
          <div style={{ marginBottom: 4 }}>
            主数据托管模式默认 LOCAL（本地手工维护，对现有环境零影响）；切换为 MONO 后对应域由上游
            Mono 同步、后台只读，保存后即时生效。
          </div>
        }
        overrides={{
          masterdata: () => (
            <Alert
              type="info"
              showIcon
              message="总模式与分域覆盖请通过上方「主数据托管模式切换」卡片操作"
              description="切换前会执行预检 diff 与软门禁，并写入审计事件 masterdata.mode_changed（记录操作人、前后模式与预检摘要）。为确保持久审计与实际生效一致，本页不再提供直接保存原始字段的入口；如需写入分域覆盖，请通过同一接口（masterdata.switchMode 的 overrides 参数）。"
            />
          ),
        }}
      />

      <Modal
        open={target !== null}
        title={`切换主数据托管模式为 ${target ?? ''} — 预检 diff`}
        width={960}
        onCancel={closeModal}
        footer={
          <Space>
            <Button onClick={closeModal} disabled={submitting}>
              取消
            </Button>
            <Button
              type="primary"
              danger={target === 'MONO'}
              loading={submitting}
              disabled={
                previewLoading ||
                !preview ||
                (target === 'MONO' && structuralBlockers.length > 0) ||
                (target === 'MONO' && softBlockers.length > 0 && !confirmed)
              }
              onClick={() => void handleSubmit()}
            >
              {target === 'MONO'
                ? softBlockers.length > 0
                  ? '强制确认并切换为 MONO'
                  : '确认切换为 MONO'
                : '确认切回 LOCAL'}
            </Button>
          </Space>
        }
      >
        {previewLoading ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin />
          </div>
        ) : (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {errorText && <Alert type="error" showIcon message={errorText} />}
            {preview && (
              <Space size={12} wrap>
                <Tag color="success">可自动纳管 {preview.summary.auto}</Tag>
                <Tag color="warning">仅本地行 {preview.summary.localOnly}</Tag>
                <Tag color="error">冲突人工清单 {preview.summary.conflicts}</Tag>
                <Typography.Text type="secondary">
                  生成于 {preview.generatedAt}（明细最多展示 50 条/域）
                </Typography.Text>
              </Space>
            )}
            {target === 'MONO' && structuralBlockers.length > 0 && (
              <Alert
                type="error"
                showIcon
                message="结构性阻断：当前无法切换为 MONO（确认也无法越过）"
                description={
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {structuralBlockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                }
              />
            )}
            {target === 'MONO' && structuralBlockers.length === 0 && softBlockers.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message="未就绪项（软门禁：需超管二次确认后强制切换）"
                description={
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {softBlockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                }
              />
            )}
            {target === 'LOCAL' && (
              <Alert
                type="warning"
                showIcon
                message="切回 LOCAL 不会删除、不回滚任何数据"
                description="若一物一码同步或企微组织同步管道仍开启，切回 LOCAL 后的本地修改会被下次同步覆盖；请按需在「平台参数」关闭同步开关。"
              />
            )}
            {preview && (
              <Table<PreviewRow>
                size="small"
                rowKey={(r) => `${r.category}-${r.domain}-${r.key}-${r.name}`}
                dataSource={rows}
                pagination={{ pageSize: 10, showSizeChanger: false }}
                columns={[
                  {
                    title: '分类',
                    dataIndex: 'category',
                    width: 110,
                    render: (v: PreviewRow['category']) => (
                      <Tag
                        color={v === 'auto' ? 'success' : v === 'local_only' ? 'warning' : 'error'}
                      >
                        {CATEGORY_LABEL[v]}
                      </Tag>
                    ),
                  },
                  { title: '域', dataIndex: 'domain', width: 160 },
                  { title: '名称', dataIndex: 'name', width: 140 },
                  { title: '身份键', dataIndex: 'key', width: 160 },
                  { title: '说明', dataIndex: 'reason' },
                ]}
              />
            )}
            {target === 'MONO' && structuralBlockers.length === 0 && softBlockers.length > 0 && (
              <Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)}>
                我已确认以上未就绪项与冲突清单，仍要强制切换为
                MONO（本地数据不会被覆盖，冲突需后续人工跟进）
              </Checkbox>
            )}
            {target === 'MONO' && !readiness && preview && (
              <Typography.Text type="secondary">
                未获取到就绪度（itemcode.readiness 未授权或失败）；提交时仍由服务端软门禁校验。
              </Typography.Text>
            )}
          </Space>
        )}
      </Modal>
    </Space>
  );
};
