import {
  App as AntApp,
  Button,
  Form,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { useState } from 'react';
import {
  COPILOT_TASK_TYPE_META,
  STAFF_TASK_ASSIGN_TO_LABELS,
  STAFF_TASK_RULE_DEFS,
} from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { CLOSE_TASK_TYPE_SENTINEL, StaffTaskRuleForm } from '../components/StaffTaskRuleForm';
import type { LooseValue } from '../../../types/api';

/**
 * 员工任务规则登记表（登记表可编辑化）：
 * - 覆盖全部走规则表的事件（STAFF_TASK_RULE_EVENT_TYPES，含货规则族与顾客回访类）；
 * - 可新增 / 编辑 / 删除 / 启停：规则名、触发事件 + 任务类型（仅代码白名单已注册组合）、
 *   派给谁（assignTo）、延迟分钟（delayMinutes）、标题模板；
 * - 规则引擎的事件白名单与触发逻辑恒在代码（STAFF_TASK_RULE_DEFS），
 *   删除登记行后引擎回落代码默认配置（不会停用规则，要停用请用开关）；
 * - 保存即时生效：规则引擎每次事件现查登记行（无缓存），下一条事件即按新值执行。
 */
interface StaffTaskRuleRecord {
  id: string;
  name: string;
  eventType: string;
  taskType: string | null;
  action: string;
  enabled: boolean;
  delayMinutes: number;
  titleTemplate: string;
  assignTo: string;
  description: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

type EditingState =
  | { mode: 'create'; record: null }
  | { mode: 'edit'; record: StaffTaskRuleRecord }
  | null;

function humanizeDelay(minutes: number): string {
  if (minutes === 0) return '立即';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时`;
  return `${minutes} 分钟`;
}

/** 事件键 → 中文前缀（取代码规则清单首个 DEF 名「… → …」前半段） */
const EVENT_LABELS = (() => {
  const map = new Map<string, string>();
  for (const def of STAFF_TASK_RULE_DEFS) {
    if (!map.has(def.eventType)) map.set(def.eventType, def.name.split(' → ')[0] ?? def.name);
  }
  return map;
})();

function taskTypeLabel(taskType: string | null): string {
  if (!taskType) return '关闭规则（无任务类型）';
  return COPILOT_TASK_TYPE_META[taskType]?.label ?? taskType;
}

export function StaffTaskRuleListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<EditingState>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const refresh = () => invalidate({ resource: 'staffTaskRule', invalidates: ['list'] });

  const openCreate = () => {
    form.resetFields();
    setEditing({ mode: 'create', record: null });
  };

  const openEdit = (record: StaffTaskRuleRecord) => {
    form.resetFields();
    setEditing({ mode: 'edit', record });
  };

  const toggleEnabled = async (record: StaffTaskRuleRecord, enabled: boolean) => {
    try {
      const trpc = getTrpcClient() as LooseValue;
      await trpc.staffTaskRule.update.mutate({ id: record.id, data: { enabled } });
      message.success(
        enabled
          ? `「${record.name}」已启用，之后的事件将重新生成任务`
          : `「${record.name}」已停用，之后的事件不再生成任务`,
      );
      refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '操作失败');
    }
  };

  const remove = async (record: StaffTaskRuleRecord) => {
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = (await trpc.staffTaskRule.delete.mutate({ id: record.id })) as
        | { restoredToDefault?: boolean }
        | undefined;
      message.success(
        res?.restoredToDefault
          ? `已删除「${record.name}」登记行，该规则回落系统默认配置（仍生效）；如需停用请关闭开关`
          : `已删除「${record.name}」`,
      );
      refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '删除失败');
    }
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const values = await form.validateFields();
      const taskType =
        !values.taskType || values.taskType === CLOSE_TASK_TYPE_SENTINEL ? null : values.taskType;
      const name = typeof values.name === 'string' ? values.name.trim() : '';
      const common = {
        ...(name ? { name } : {}),
        enabled: values.enabled,
        delayMinutes: values.delayMinutes,
        assignTo: values.assignTo,
        titleTemplate: values.titleTemplate,
        eventType: values.eventType,
        taskType,
      };
      const trpc = getTrpcClient() as LooseValue;
      if (editing.mode === 'create') {
        await trpc.staffTaskRule.create.mutate({ data: common });
        message.success('规则已新增，之后的事件将按新规则生成任务');
      } else {
        await trpc.staffTaskRule.update.mutate({ id: editing.record.id, data: common });
        message.success(
          `「${name || editing.record.name}」已更新，之后的任务按新配置生成（已生成的不回改）`,
        );
      }
      setEditing(null);
      refresh();
    } catch (e) {
      // 表单校验失败的报错由 Form.Item 自带展示；这里兜服务端错误
      if (e instanceof Error && !(e as { errorFields?: unknown }).errorFields) {
        message.error(e.message || '保存失败');
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<StaffTaskRuleRecord>[] = [
    {
      title: '规则名',
      dataIndex: 'name',
      key: 'name',
      width: 210,
      ellipsis: true,
    },
    {
      title: '触发事件',
      dataIndex: 'eventType',
      key: 'eventType',
      width: 220,
      render: (v: string) => (
        <Space direction="vertical" size={0}>
          <span>{EVENT_LABELS.get(v) ?? v}</span>
          <Typography.Text code style={{ fontSize: 12 }}>
            {v}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '任务类型',
      dataIndex: 'taskType',
      key: 'taskType',
      width: 160,
      render: (v: string | null) =>
        v ? (
          <Tag color="blue" title={v}>
            {taskTypeLabel(v)}
          </Tag>
        ) : (
          <Tag>关闭规则</Tag>
        ),
    },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      width: 80,
      render: (v: string) =>
        v === 'CLOSE' ? <Tag color="orange">关闭任务</Tag> : <Tag color="green">创建任务</Tag>,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 90,
      render: (v: boolean, record) => (
        <PermissionGuard permission="stafftaskrule:update">
          <Switch size="small" checked={v} onChange={(checked) => toggleEnabled(record, checked)} />
        </PermissionGuard>
      ),
    },
    {
      title: '延迟触发',
      dataIndex: 'delayMinutes',
      key: 'delayMinutes',
      width: 100,
      render: (v: number) => humanizeDelay(v),
    },
    {
      title: '派给谁',
      dataIndex: 'assignTo',
      key: 'assignTo',
      width: 90,
      render: (v: string) =>
        STAFF_TASK_ASSIGN_TO_LABELS[v as keyof typeof STAFF_TASK_ASSIGN_TO_LABELS] ?? v,
    },
    {
      title: '任务标题模板',
      dataIndex: 'titleTemplate',
      key: 'titleTemplate',
      ellipsis: { showTitle: true },
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <StandardListPage<StaffTaskRuleRecord>
        resource="staffTaskRule"
        title="员工任务规则"
        columns={columns}
        hideCreateButton
        renderHeader={() => (
          <Space direction="vertical" size={4} style={{ marginBottom: 16, width: '100%' }}>
            <Space style={{ justifyContent: 'space-between', width: '100%' }} align="center">
              <Typography.Title level={4} style={{ margin: 0 }}>
                员工任务规则
              </Typography.Title>
              <PermissionGuard permission="stafftaskrule:update">
                <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                  新增规则
                </Button>
              </PermissionGuard>
            </Space>
            <Typography.Text type="secondary">
              员工端任务触发登记表：事件发生后按这里的开关与参数生成员工任务。触发事件与任务类型组合由系统规则清单注册（逻辑在代码内），
              登记表可新增/编辑/删除配置行并调整派给谁、延迟分钟、标题模板与启停；删除登记行会回落系统默认配置（不会停用规则，停用请用开关）。
              保存即时生效，只影响之后生成的任务，已生成的保持原样。
            </Typography.Text>
          </Space>
        )}
        renderRowActions={(record) => (
          <PermissionGuard permission="stafftaskrule:update">
            <Space size={8}>
              <Typography.Link onClick={() => openEdit(record)}>编辑</Typography.Link>
              <Popconfirm
                title={`删除「${record.name}」登记行？`}
                description="删除后该规则将回落代码默认配置（仍生效）；如需停用请关闭启用开关。"
                okText="删除"
                okButtonProps={{ danger: true }}
                onConfirm={() => remove(record)}
              >
                <Typography.Link type="danger">删除</Typography.Link>
              </Popconfirm>
            </Space>
          </PermissionGuard>
        )}
      />

      <Modal
        title={
          editing?.mode === 'create' ? '新增任务规则' : `编辑「${editing?.record?.name ?? ''}」`
        }
        width={620}
        open={!!editing}
        onCancel={() => setEditing(null)}
        onOk={save}
        okText="保存"
        confirmLoading={saving}
        destroyOnClose
      >
        {editing && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {editing.mode === 'edit' && editing.record.description && (
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                {editing.record.description}
              </Typography.Paragraph>
            )}
            <StaffTaskRuleForm
              form={form}
              isEdit={editing.mode === 'edit'}
              record={editing.mode === 'edit' ? editing.record : null}
            />
          </Space>
        )}
      </Modal>
    </>
  );
}
