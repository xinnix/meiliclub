import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Drawer,
  Input,
  InputNumber,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { EditOutlined } from '@ant-design/icons';
import { renderScenarioTemplate } from '@meiliclub/shared';
import type { ServiceScenarioDTO, UpdateServiceScenarioInput } from '@meiliclub/shared';
import { useIsEmbedded } from '../../shared/components';
import { getTrpcClient } from '../../shared/trpc/trpcClient';

const TRIGGER_TAG: Record<string, { color: string; text: string }> = {
  EVENT: { color: 'blue', text: '事件触发' },
  PERIODIC: { color: 'purple', text: '周期触发' },
  DATE: { color: 'orange', text: '日期触发' },
};

/**
 * 服务场景配置页（场景注册表 P1）：key/触发方式只读展示，可改启停/偏移/窗口/文案模板。
 * 预览与 API 派生走同一渲染器（renderScenarioTemplate，shared SSOT）；
 * 模板变量白名单校验在后端 schema 层，前端即时预览降低写错成本。
 */
export const ServiceScenariosPage = () => {
  const embedded = useIsEmbedded();
  const { message: messageApi } = AntApp.useApp();
  const [rows, setRows] = useState<ServiceScenarioDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ServiceScenarioDTO | null>(null);
  const [form, setForm] = useState<UpdateServiceScenarioInput>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const trpc = getTrpcClient();
      const res = await trpc.serviceScenario.getMany.query();
      setRows(res as unknown as ServiceScenarioDTO[]);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (p: Partial<UpdateServiceScenarioInput>) => setForm((prev) => ({ ...prev, ...p }));

  const openEdit = (row: ServiceScenarioDTO) => {
    setEditing(row);
    setForm({
      titleTemplate: row.titleTemplate,
      bodyTemplate: row.bodyTemplate,
      offsetDays: row.offsetDays ?? undefined,
      windowDays: row.windowDays ?? undefined,
    });
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const trpc = getTrpcClient();
      await trpc.serviceScenario.update.mutate({
        key: editing.key,
        data: {
          titleTemplate: form.titleTemplate,
          bodyTemplate: form.bodyTemplate,
          ...(editing.key === 'TASK_REPURCHASE' || editing.key === 'REPURCHASE_WINDOW'
            ? { offsetDays: form.offsetDays ?? 0 }
            : {}),
          ...(form.windowDays !== undefined ? { windowDays: form.windowDays } : {}),
        },
      });
      messageApi.success(`「${editing.name}」已更新，之后的提醒按新配置发出`);
      setEditing(null);
      await load();
    } catch (e) {
      messageApi.error(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (row: ServiceScenarioDTO, enabled: boolean) => {
    try {
      const trpc = getTrpcClient();
      await trpc.serviceScenario.update.mutate({ key: row.key, data: { enabled } });
      setRows((prev) => prev?.map((r) => (r.key === row.key ? { ...r, enabled } : r)) ?? null);
      messageApi.success(
        enabled
          ? `「${row.name}」已启用`
          : `「${row.name}」已停用，不再产生新的${row.key === 'TASK_REPURCHASE' ? '任务排期' : '提醒'}`,
      );
    } catch (e) {
      messageApi.error(e instanceof Error ? e.message : '操作失败');
    }
  };

  if (loading) return <Spin style={{ display: 'block', margin: '120px auto' }} />;
  if (loadError)
    return <Alert type="error" showIcon message="服务场景加载失败" description={loadError} />;
  if (!rows) return null;

  return (
    <div style={{ padding: embedded ? 0 : 24 }}>
      <Typography.Paragraph type="secondary" style={{ maxWidth: 720 }}>
        服务场景决定小程序「服务动态」与员工跟进任务在什么时机、以什么文案触达客户。场景清单由系统注册（不可增删），
        可配置启停、时间参数与对外文案；改动只影响之后产生的提醒，已发出的保持原样。
      </Typography.Paragraph>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        {rows.map((row) => {
          const tag = TRIGGER_TAG[row.triggerKind] ?? { color: 'default', text: row.triggerKind };
          const isTask = row.key === 'TASK_REPURCHASE';
          return (
            <Card
              key={row.key}
              size="small"
              title={
                <Space size={8}>
                  <span>{row.name}</span>
                  <Tag color={tag.color}>{tag.text}</Tag>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {row.eventType}
                  </Typography.Text>
                  {!row.enabled && <Tag color="red">已停用</Tag>}
                </Space>
              }
              extra={
                <Space>
                  <Switch checked={row.enabled} onChange={(v) => toggleEnabled(row, v)} />
                  <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>
                    配置
                  </Button>
                </Space>
              }
            >
              <Typography.Paragraph
                type="secondary"
                style={{ marginBottom: 8, fontSize: 12, whiteSpace: 'pre-wrap' }}
              >
                {row.internalNote}
              </Typography.Paragraph>
              {isTask ? (
                <Typography.Text>
                  排期偏移：{row.offsetDays ?? '—'} 天（发货后第 N 天进入员工跟进任务待办）
                </Typography.Text>
              ) : (
                <div style={{ background: '#faf7f4', borderRadius: 8, padding: '10px 12px' }}>
                  <Typography.Text strong style={{ fontSize: 13 }}>
                    {renderScenarioTemplate(row.titleTemplate, row.sampleVars)}
                  </Typography.Text>
                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {renderScenarioTemplate(row.bodyTemplate, row.sampleVars)}
                    </Typography.Text>
                  </div>
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    （示例预览；时间参数：
                    {row.offsetDays !== null && row.offsetDays !== undefined
                      ? `偏移 ${row.offsetDays} 天、`
                      : ''}
                    {row.windowDays !== null && row.windowDays !== undefined
                      ? `可见 ${row.windowDays} 天`
                      : '长期留档'}
                    ）
                  </Typography.Text>
                </div>
              )}
            </Card>
          );
        })}
      </Space>

      <Drawer
        title={`配置「${editing?.name ?? ''}」`}
        width={480}
        open={!!editing}
        onClose={() => setEditing(null)}
        destroyOnClose
        footer={
          <Space style={{ float: 'right' }}>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button type="primary" loading={saving} onClick={save}>
              保存
            </Button>
          </Space>
        }
      >
        {editing && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                对外标题模板
              </Typography.Text>
              <Input
                value={form.titleTemplate}
                onChange={(e) => patch({ titleTemplate: e.target.value })}
                disabled={editing.key === 'TASK_REPURCHASE'}
              />
            </div>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                对外正文模板
              </Typography.Text>
              <Input.TextArea
                rows={3}
                value={form.bodyTemplate}
                onChange={(e) => patch({ bodyTemplate: e.target.value })}
                disabled={editing.key === 'TASK_REPURCHASE'}
              />
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                可用变量：
                {editing.vars.length ? editing.vars.map((v) => `{{${v}}}`).join('、') : '（无）'}
                ；条件块 {'{{#变量}}…{{/变量}}'} 变量为空时自动省略
              </Typography.Text>
            </div>
            {(editing.key === 'REPURCHASE_WINDOW' || editing.key === 'TASK_REPURCHASE') && (
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  偏移天数（
                  {editing.key === 'REPURCHASE_WINDOW'
                    ? '提前 N 天浮现提醒'
                    : '发货后第 N 天排员工跟进任务'}
                  ；0 = 关闭）
                </Typography.Text>
                <InputNumber
                  min={0}
                  max={365}
                  value={form.offsetDays ?? 0}
                  onChange={(v) => patch({ offsetDays: typeof v === 'number' ? v : 0 })}
                  style={{ width: '100%' }}
                />
              </div>
            )}
            {editing.key !== 'TASK_REPURCHASE' && (
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  可见窗口天数（
                  {editing.key === 'ADVISOR_ACTION' ? '留空 = 长期留档' : '过期后不再展示'}）
                </Typography.Text>
                <InputNumber
                  min={1}
                  max={365}
                  value={form.windowDays ?? 30}
                  onChange={(v) => patch({ windowDays: typeof v === 'number' ? v : 30 })}
                  style={{ width: '100%' }}
                />
              </div>
            )}
            {editing.key !== 'TASK_REPURCHASE' && (
              <div style={{ background: '#faf7f4', borderRadius: 8, padding: 12 }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  实时预览（示例数据）
                </Typography.Text>
                <Typography.Paragraph strong style={{ marginBottom: 4, marginTop: 6 }}>
                  {renderScenarioTemplate(
                    form.titleTemplate ?? editing.titleTemplate,
                    editing.sampleVars,
                  )}
                </Typography.Paragraph>
                <Typography.Text type="secondary">
                  {renderScenarioTemplate(
                    form.bodyTemplate ?? editing.bodyTemplate,
                    editing.sampleVars,
                  )}
                </Typography.Text>
              </div>
            )}
          </Space>
        )}
      </Drawer>
    </div>
  );
};
