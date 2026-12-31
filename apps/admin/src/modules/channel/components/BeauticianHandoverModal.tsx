import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Checkbox,
  Descriptions,
  Divider,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

interface HandoverStoreStaffOption {
  id: string;
  externalId: number;
  name: string;
  phone: string | null;
  storeId: string | null;
  storeName: string | null;
  employeeId: string | null;
  employee: { id: string; name: string; wecomUserid: string | null } | null;
  wecomPaired: boolean;
  isActive?: boolean;
  pendingHandover?: boolean;
  pendingHandoverCounts?: { activeBindings: number; pendingTasks: number };
}

interface HandoverEmployeeOption {
  id: string;
  name: string;
  wecomUserid: string | null;
  phone: string | null;
  title?: string | null;
  isActive?: boolean;
  pendingHandover?: boolean;
  pendingHandoverCounts?: {
    ownedContacts: number;
    activeAssignments: number;
    pendingTasks: number;
  };
}

interface HandoverOptions {
  storeStaffs: HandoverStoreStaffOption[];
  employees: HandoverEmployeeOption[];
}

interface HandoverPreview {
  warnings: string[];
  crossStoreRequired: boolean;
  resolvedTarget: { storeStaffId: string | null; employeeId: string | null };
  channelBindings: {
    enabled: boolean;
    total: number;
    wecomAdded: number;
    pendingWecom: number;
    action: string;
  } | null;
  contacts: { enabled: boolean; total: number; action: string } | null;
  advisorAssignments: { enabled: boolean; total: number; action: string } | null;
  copilotTasks: { enabled: boolean; total: number; action: string } | null;
  profitSharing: { unsettledCount: number; unsettledAmountFen: number; note: string };
  staffPoints: { accountCount: number; balance: number };
}

interface HandoverStep {
  step: string;
  ok: boolean;
  count: number;
  error?: string;
  detail?: Record<string, string | number | boolean>;
}

interface HandoverResult {
  ok: boolean;
  steps: HandoverStep[];
  summary: {
    channelBindingsMigrated: number;
    contactsReassigned: number;
    advisorAssignmentsRevoked: number;
    advisorAssignmentsCreated: number;
    copilotTasksMigrated: number;
    storeStaffDeactivated: boolean;
    employeeDeactivated: boolean;
    failedCount: number;
  };
}

const CONFIRM_TEXT = '确认交接';

const ACTION_LABELS: Record<string, string> = {
  REASSIGN: '改派给接手人',
  CLEAR_STAFF_SLOT: '清空美容师槽位（保留门店）',
  CLEAR: '归属置空（回到无主）',
  SKIP: '不处理',
  REVOKE: '仅收回分配单',
  RETURN_TO_POOL: '退回公共池',
};

const STEP_LABELS: Record<string, string> = {
  channelBindings: '渠道绑定迁移',
  contacts: '企微归属客户改派',
  advisorAssignments: '专属顾问分配单',
  copilotTasks: '待办任务改派',
  deactivate: '停用离职身份',
};

export interface BeauticianHandoverModalProps {
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}

/**
 * 美容师离职交接（P0）：选择离职对象 → 预览影响面 → 输入确认词后执行。
 * 分账/积分只展示不迁移；执行接口幂等，失败步骤可重试。
 */
export function BeauticianHandoverModal({ open, onClose, onDone }: BeauticianHandoverModalProps) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();
  const [options, setOptions] = useState<HandoverOptions>({ storeStaffs: [], employees: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [preview, setPreview] = useState<HandoverPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [result, setResult] = useState<HandoverResult | null>(null);

  const leavingStaffId = Form.useWatch('leavingStaffId', form);
  const leavingEmployeeId = Form.useWatch('leavingEmployeeId', form);
  const targetStaffId = Form.useWatch('targetStaffId', form);
  const targetEmployeeId = Form.useWatch('targetEmployeeId', form);
  const allowCrossStore = Form.useWatch('allowCrossStore', form) === true;
  const migratorContactOwner = Form.useWatch('contactOwner', form) !== false;
  const migratorClearContactOwner = Form.useWatch('clearContactOwner', form) === true;

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setResult(null);
    setConfirmText('');
    form.resetFields();
    setOptionsLoading(true);
    setOptionsError(null);
    getTrpcClient()
      .channel.handover.options.query()
      .then((res) => setOptions(res as unknown as HandoverOptions))
      .catch((err: unknown) =>
        setOptionsError(err instanceof Error ? err.message : '候选数据加载失败'),
      )
      .finally(() => setOptionsLoading(false));
  }, [open, form]);

  /** 任意表单变化后旧预览失效，需重新预览 */
  const invalidatePreview = useCallback(() => {
    setPreview(null);
    setConfirmText('');
    setResult(null);
  }, []);

  const leavingStaff = useMemo(
    () => options.storeStaffs.find((s) => s.id === leavingStaffId) ?? null,
    [options.storeStaffs, leavingStaffId],
  );
  const targetStaff = useMemo(
    () => options.storeStaffs.find((s) => s.id === targetStaffId) ?? null,
    [options.storeStaffs, targetStaffId],
  );

  const leavingStaffOptions = useMemo(
    () =>
      options.storeStaffs.map((s) => ({
        value: s.id,
        label: `${s.name} · ${s.storeName ?? '无门店'}${s.phone ? ` · ${s.phone}` : ''} · ${
          s.wecomPaired ? `已配对 ${s.employee?.name ?? ''}` : '未配对企微'
        }${s.pendingHandover ? ' · 已停用·待交接' : ''}`,
      })),
    [options.storeStaffs],
  );

  const targetStaffOptions = useMemo(() => {
    const pool = options.storeStaffs.filter((s) => s.id !== leavingStaffId && s.isActive !== false);
    const filtered =
      leavingStaff?.storeId && !allowCrossStore
        ? pool.filter((s) => s.storeId === leavingStaff.storeId)
        : pool;
    return filtered.map((s) => ({
      value: s.id,
      label: `${s.name} · ${s.storeName ?? '无门店'}${s.storeId !== leavingStaff?.storeId ? '（跨店）' : ''} · ${
        s.wecomPaired ? `已配对 ${s.employee?.name ?? ''}` : '未配对企微'
      }`,
    }));
  }, [options.storeStaffs, leavingStaffId, leavingStaff, allowCrossStore]);

  const leavingEmployeeOptions = useMemo(
    () =>
      options.employees.map((e) => ({
        value: e.id,
        label: `${e.name}（${e.wecomUserid ?? '无企微 userid'}）${
          e.pendingHandover ? ' · 已停用·待交接' : ''
        }`,
      })),
    [options.employees],
  );

  const targetEmployeeOptions = useMemo(
    () =>
      options.employees
        .filter((e) => e.id !== leavingEmployeeId && e.isActive !== false)
        .map((e) => ({ value: e.id, label: `${e.name}（${e.wecomUserid ?? '无企微 userid'}）` })),
    [options.employees, leavingEmployeeId],
  );

  const pendingHandoverNames = useMemo(
    () => [
      ...options.storeStaffs.filter((s) => s.pendingHandover).map((s) => `${s.name}（美容师）`),
      ...options.employees.filter((e) => e.pendingHandover).map((e) => `${e.name}（企微成员）`),
    ],
    [options.storeStaffs, options.employees],
  );

  function handleLeavingStaffChange(staffId: string) {
    const staff = options.storeStaffs.find((s) => s.id === staffId);
    form.setFieldsValue({
      leavingEmployeeId: staff?.employeeId ?? undefined,
      targetStaffId:
        form.getFieldValue('targetStaffId') === staffId
          ? undefined
          : form.getFieldValue('targetStaffId'),
      targetEmployeeId:
        form.getFieldValue('targetEmployeeId') === staff?.employeeId
          ? undefined
          : form.getFieldValue('targetEmployeeId'),
    });
    invalidatePreview();
  }

  function handleTargetStaffChange(staffId?: string) {
    const staff = options.storeStaffs.find((s) => s.id === staffId);
    const leavingEmployeeId = form.getFieldValue('leavingEmployeeId');
    if (staff?.employeeId && staff.employeeId !== leavingEmployeeId) {
      form.setFieldsValue({ targetEmployeeId: staff.employeeId });
    }
    invalidatePreview();
  }

  function buildPayload() {
    const v = form.getFieldsValue();
    return {
      storeStaffId: v.leavingStaffId || undefined,
      employeeId: v.leavingEmployeeId || undefined,
      targetStoreStaffId: v.targetStaffId || null,
      targetEmployeeId: v.targetEmployeeId || null,
      allowCrossStore: v.allowCrossStore === true,
      migrators: {
        channelBinding: v.channelBinding !== false,
        contactOwner: v.contactOwner !== false,
        advisorAssignment: v.advisorAssignment !== false,
        copilotTasks: v.copilotTasks !== false,
        clearContactOwner: v.clearContactOwner === true,
        returnTasksToPool: v.returnTasksToPool === true,
      },
    };
  }

  async function handlePreview() {
    const values = await form.validateFields(['leavingStaffId']);
    if (!values.leavingStaffId && !form.getFieldValue('leavingEmployeeId')) {
      message.warning('请至少选择离职美容师或离职企微成员');
      return;
    }
    setPreviewing(true);
    setResult(null);
    setConfirmText('');
    try {
      const res = await getTrpcClient().channel.handover.preview.query(buildPayload());
      setPreview(res as unknown as HandoverPreview);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '预览失败');
    } finally {
      setPreviewing(false);
    }
  }

  async function handleExecute() {
    if (!preview) return;
    setExecuting(true);
    try {
      const res = await getTrpcClient().channel.handover.execute.mutate({
        ...buildPayload(),
        confirm: true,
      });
      const data = res as unknown as HandoverResult;
      setResult(data);
      if (data.ok) {
        message.success('离职交接执行完成');
        onDone?.();
      } else {
        message.warning('交接部分步骤失败，可修正后重试');
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '执行失败');
    } finally {
      setExecuting(false);
    }
  }

  const crossStoreBlocked = Boolean(preview?.crossStoreRequired && !allowCrossStore);
  const targetEmployeeField = targetEmployeeId;
  const canExecute =
    Boolean(preview) && !crossStoreBlocked && confirmText.trim() === CONFIRM_TEXT && !executing;
  const noTargetEmployee = !targetEmployeeField && !targetStaff?.employeeId;

  return (
    <Modal
      title="美容师离职交接"
      open={open}
      onCancel={onClose}
      width={760}
      destroyOnClose
      maskClosable={!executing}
      footer={
        <Space>
          <Button onClick={onClose} disabled={executing}>
            关闭
          </Button>
          <Button onClick={() => void handlePreview()} loading={previewing} disabled={executing}>
            预览影响面
          </Button>
          <Button
            type="primary"
            danger
            onClick={() => void handleExecute()}
            loading={executing}
            disabled={!canExecute}
          >
            执行交接
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="客户跟店走：默认迁移到接手美容师；无接手人则清空美容师槽位、保留门店槽位。分账流水与员工积分不迁移，由线下处理。"
      />

      {pendingHandoverNames.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="已停用·待交接"
          description={`以下身份已自动停用但名下仍有客户/绑定/待办，请选择并执行交接：${pendingHandoverNames.join('、')}`}
        />
      )}

      {optionsError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="候选数据加载失败"
          description={optionsError}
          action={
            <Button
              size="small"
              onClick={() => {
                setOptionsError(null);
                setOptionsLoading(true);
                getTrpcClient()
                  .channel.handover.options.query()
                  .then((res) => setOptions(res as unknown as HandoverOptions))
                  .catch((err: unknown) =>
                    setOptionsError(err instanceof Error ? err.message : '候选数据加载失败'),
                  )
                  .finally(() => setOptionsLoading(false));
              }}
            >
              重试
            </Button>
          }
        />
      )}

      <Form
        form={form}
        layout="vertical"
        initialValues={{
          channelBinding: true,
          contactOwner: true,
          advisorAssignment: true,
          copilotTasks: true,
          clearContactOwner: false,
          returnTasksToPool: false,
          allowCrossStore: false,
        }}
        onValuesChange={invalidatePreview}
      >
        <Form.Item
          name="leavingStaffId"
          label="离职美容师（StoreStaff）"
          rules={[{ required: !leavingEmployeeId, message: '请选择离职美容师' }]}
          extra="可选；如只停用企微成员可不选"
        >
          <Select
            showSearch
            allowClear
            loading={optionsLoading}
            placeholder="搜索姓名 / 门店 / 手机号"
            options={leavingStaffOptions}
            optionFilterProp="label"
            onChange={handleLeavingStaffChange}
            notFoundContent={optionsLoading ? '加载中…' : '暂无在职美容师'}
          />
        </Form.Item>

        <Form.Item
          name="leavingEmployeeId"
          label="同时停用企微成员（Employee）"
          extra="选择离职美容师后自动带入已配对成员，可清空"
        >
          <Select
            showSearch
            allowClear
            loading={optionsLoading}
            placeholder="可选：离职企微成员"
            options={leavingEmployeeOptions}
            optionFilterProp="label"
            onChange={invalidatePreview}
            notFoundContent={optionsLoading ? '加载中…' : '暂无在职企微成员'}
          />
        </Form.Item>

        <Divider style={{ margin: '8px 0' }} />

        <Form.Item
          name="allowCrossStore"
          label="允许跨店接手"
          valuePropName="checked"
          tooltip="默认仅可指定离职美容师同店在职美容师；跨店需显式开启并确认"
        >
          <Switch />
        </Form.Item>

        <Form.Item
          name="targetStaffId"
          label="接手美容师（StoreStaff）"
          extra={
            leavingStaff?.storeName
              ? `默认仅展示「${leavingStaff.storeName}」在职美容师`
              : undefined
          }
        >
          <Select
            showSearch
            allowClear
            loading={optionsLoading}
            placeholder="不选 = 清空美容师槽位、保留门店槽位"
            options={targetStaffOptions}
            optionFilterProp="label"
            onChange={handleTargetStaffChange}
            notFoundContent={
              optionsLoading ? '加载中…' : '同店暂无其他在职美容师（可开启跨店接手）'
            }
          />
        </Form.Item>

        <Form.Item
          name="targetEmployeeId"
          label="接手企微成员（Employee）"
          extra="缺省回退接手美容师已配对成员；不选则由下方「归属置空」选项决定"
        >
          <Select
            showSearch
            allowClear
            loading={optionsLoading}
            placeholder="可选：接手企微成员"
            options={targetEmployeeOptions}
            optionFilterProp="label"
            onChange={invalidatePreview}
            notFoundContent={optionsLoading ? '加载中…' : '暂无在职企微成员'}
          />
        </Form.Item>

        <Divider style={{ margin: '8px 0' }} />

        <Typography.Text strong>迁移项开关</Typography.Text>
        <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          <Form.Item name="channelBinding" valuePropName="checked" noStyle>
            <Checkbox>渠道绑定迁移</Checkbox>
          </Form.Item>
          <Form.Item name="contactOwner" valuePropName="checked" noStyle>
            <Checkbox>企微归属客户改派</Checkbox>
          </Form.Item>
          <Form.Item name="advisorAssignment" valuePropName="checked" noStyle>
            <Checkbox>专属顾问分配单</Checkbox>
          </Form.Item>
          <Form.Item name="copilotTasks" valuePropName="checked" noStyle>
            <Checkbox>待办任务改派</Checkbox>
          </Form.Item>
        </div>

        <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          <Form.Item name="clearContactOwner" valuePropName="checked" noStyle>
            <Checkbox disabled={Boolean(targetEmployeeField) || !migratorContactOwner}>
              无接手企微成员时归属置空（回到无主）
            </Checkbox>
          </Form.Item>
          <Form.Item name="returnTasksToPool" valuePropName="checked" noStyle>
            <Checkbox disabled={Boolean(targetStaffId || targetEmployeeField)}>
              待办强制退回公共池
            </Checkbox>
          </Form.Item>
        </div>
      </Form>

      {preview && (
        <div style={{ marginTop: 16 }}>
          <Divider style={{ margin: '12px 0' }} />
          <Typography.Title level={5} style={{ marginTop: 0 }}>
            影响面预览
          </Typography.Title>
          {preview.warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="注意事项"
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              }
            />
          )}
          <Descriptions size="small" column={1} bordered>
            {preview.channelBindings && (
              <Descriptions.Item label="渠道绑定（ACTIVE）">
                {preview.channelBindings.total} 条（已加企微 {preview.channelBindings.wecomAdded} /
                待加 {preview.channelBindings.pendingWecom}）→{' '}
                <Tag color="blue">
                  {ACTION_LABELS[preview.channelBindings.action] ?? preview.channelBindings.action}
                </Tag>
              </Descriptions.Item>
            )}
            {preview.contacts && (
              <Descriptions.Item label="企微归属客户（Contact.owner）">
                {preview.contacts.total} 位 →{' '}
                <Tag color="blue">
                  {ACTION_LABELS[preview.contacts.action] ?? preview.contacts.action}
                </Tag>
              </Descriptions.Item>
            )}
            {preview.advisorAssignments && (
              <Descriptions.Item label="专属顾问分配单（ACTIVE）">
                {preview.advisorAssignments.total} 条 →{' '}
                <Tag color="blue">
                  {ACTION_LABELS[preview.advisorAssignments.action] ??
                    preview.advisorAssignments.action}
                </Tag>
              </Descriptions.Item>
            )}
            <Descriptions.Item label="待办任务（PENDING）">
              {preview.copilotTasks?.total ?? 0} 条 →{' '}
              <Tag color="blue">
                {ACTION_LABELS[preview.copilotTasks?.action ?? ''] ??
                  preview.copilotTasks?.action ??
                  '-'}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="未结美容师分账（不迁移）">
              <Typography.Text type="warning">
                {preview.profitSharing.unsettledCount} 笔 / ¥
                {(preview.profitSharing.unsettledAmountFen / 100).toFixed(2)}，请线下处理
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="员工积分余额（不迁移）">
              {preview.staffPoints.accountCount} 个账户 / {preview.staffPoints.balance} 分（仅展示）
            </Descriptions.Item>
          </Descriptions>

          {crossStoreBlocked && (
            <Alert
              type="error"
              showIcon
              style={{ marginTop: 12 }}
              message="接手美容师与离职美容师不在同一门店：请先开启「允许跨店接手」并重新预览"
            />
          )}

          {!noTargetEmployee && (
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
              提醒：勾选「归属置空」仅在未指定接手企微成员时生效。
            </Typography.Text>
          )}

          {!preview.crossStoreRequired || allowCrossStore ? (
            <div style={{ marginTop: 12 }}>
              <Typography.Text>
                请输入 <Typography.Text strong>{CONFIRM_TEXT}</Typography.Text> 以解锁执行：
              </Typography.Text>
              <Input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={`输入「${CONFIRM_TEXT}」`}
                style={{ marginTop: 6, maxWidth: 260 }}
                disabled={executing}
              />
            </div>
          ) : null}

          {migratorClearContactOwner && targetEmployeeField && (
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
              已指定接手企微成员，「归属置空」不会生效。
            </Typography.Text>
          )}
        </div>
      )}

      {result && (
        <div style={{ marginTop: 16 }}>
          <Alert
            type={result.ok ? 'success' : 'warning'}
            showIcon
            message={
              result.ok
                ? '交接执行完成'
                : `交接部分步骤失败（失败 ${result.summary.failedCount} 步，可重试）`
            }
            description={
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {result.steps.map((step) => (
                  <div key={step.step}>
                    <Tag color={step.ok ? 'success' : 'error'}>{step.ok ? '成功' : '失败'}</Tag>
                    {STEP_LABELS[step.step] ?? step.step}：
                    {step.ok ? `命中 ${step.count}` : step.error}
                    {step.detail?.created !== undefined && step.ok
                      ? `（收回 ${step.detail.revoked ?? 0} / 新建 ${step.detail.created}）`
                      : ''}
                  </div>
                ))}
                <Typography.Text type="secondary">
                  渠道绑定 {result.summary.channelBindingsMigrated} · 客户归属{' '}
                  {result.summary.contactsReassigned} · 顾问分配收回{' '}
                  {result.summary.advisorAssignmentsRevoked} / 新建{' '}
                  {result.summary.advisorAssignmentsCreated} · 待办{' '}
                  {result.summary.copilotTasksMigrated} · 美容师停用{' '}
                  {result.summary.storeStaffDeactivated ? '是' : '否'} · 企微成员停用{' '}
                  {result.summary.employeeDeactivated ? '是' : '否'}
                </Typography.Text>
              </Space>
            }
          />
        </div>
      )}
    </Modal>
  );
}
