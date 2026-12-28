import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Modal,
  Result,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useQuery } from '@tanstack/react-query';
import {
  DATA_RESET_CONFIRM_TEXT,
  isSuperAdminUser,
  type DataResetGroupStatus,
  type DataResetResult,
  type DataResetStatusResult,
  type DataResetTableStatus,
} from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/** 弹窗/结果列表中展示的已选表行 */
interface SelectedTableRow {
  name: string;
  comment: string;
  rows: number;
}

const MONO: React.CSSProperties = { fontFamily: 'monospace', fontSize: 13 };

/**
 * 数据重置（/settings/reset-data）：
 * - 仅 super_admin 且服务端 DATA_RESET_ENABLED=true 时可用；
 * - 按分组勾选表（默认勾选「测试业务数据」预设），底部显示已选表数与预计行数；
 * - 二次确认弹窗必须输入确认词「重置」，执行后逐表回显清空行数 / 失败原因并刷新行数。
 */
export const DataResetPage = () => {
  const { user } = useAuth();
  const { message } = AntApp.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const isSuper = isSuperAdminUser(user);

  const [selected, setSelected] = useState<string[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [result, setResult] = useState<DataResetResult | null>(null);

  const statusQuery = useQuery({
    queryKey: ['dataReset', 'list'],
    queryFn: async () => (await trpc.dataReset.list.query()) as DataResetStatusResult,
    enabled: isSuper,
    retry: false,
  });
  const { refetch } = statusQuery;
  const data = statusQuery.data;

  const groups: DataResetGroupStatus[] = useMemo(() => (data?.enabled ? data.groups : []), [data]);

  const tableRows = useMemo(() => {
    const map = new Map<string, DataResetTableStatus>();
    for (const group of groups) {
      for (const table of group.tables) map.set(table.name, table);
    }
    return map;
  }, [groups]);

  const allTableNames = useMemo(() => groups.flatMap((g) => g.tables.map((t) => t.name)), [groups]);

  // 首次加载后默认勾选「测试业务数据」预设
  useEffect(() => {
    if (!data?.enabled || initialized) return;
    setSelected(data.presetTestTables ?? []);
    setInitialized(true);
  }, [data, initialized]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectedTotalRows = useMemo(
    () => selected.reduce((sum, name) => sum + (tableRows.get(name)?.rows ?? 0), 0),
    [selected, tableRows],
  );
  const selectedRows: SelectedTableRow[] = useMemo(
    () =>
      selected.map((name) => ({
        name,
        comment: tableRows.get(name)?.comment ?? '',
        rows: tableRows.get(name)?.rows ?? 0,
      })),
    [selected, tableRows],
  );

  const toggleTable = (name: string, checked: boolean) => {
    setSelected((prev) =>
      checked ? (prev.includes(name) ? prev : [...prev, name]) : prev.filter((n) => n !== name),
    );
  };

  const toggleGroup = (group: DataResetGroupStatus, checked: boolean) => {
    const names = group.tables.map((t) => t.name);
    setSelected((prev) => {
      if (checked) return Array.from(new Set([...prev, ...names]));
      const remove = new Set(names);
      return prev.filter((n) => !remove.has(n));
    });
  };

  const openModal = () => {
    if (selected.length === 0) {
      message.warning('请至少选择一张表');
      return;
    }
    setConfirmInput('');
    setModalError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (submitting) return;
    setModalOpen(false);
    setConfirmInput('');
    setModalError(null);
  };

  const handleReset = async () => {
    if (confirmInput !== DATA_RESET_CONFIRM_TEXT) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const res = (await trpc.dataReset.reset.mutate({
        tables: selected,
        confirmText: confirmInput,
      })) as DataResetResult;
      setResult(res);
      if (res.ok) {
        const clearedRows = res.tables.reduce((sum, t) => sum + t.rows, 0);
        setModalOpen(false);
        setConfirmInput('');
        message.success(`重置完成：已清空 ${res.tables.length} 张表，共 ${clearedRows} 条数据`);
        await refetch();
      } else {
        const failedMessage =
          res.tables.find((t) => t.message)?.message ?? '重置失败，整批事务已回滚';
        setModalError(failedMessage);
        message.error('重置失败，整批已回滚');
      }
    } catch (e) {
      const errMsg = (e as Error)?.message ?? String(e);
      setModalError(errMsg);
      message.error(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isSuper) {
    return (
      <Result
        status="403"
        title="仅超级管理员可使用数据重置"
        subTitle="数据重置会清空业务数据且不可恢复，仅超级管理员（super_admin）角色可操作。"
      />
    );
  }

  if (statusQuery.isLoading) {
    return <Spin size="large" style={{ display: 'block', margin: '80px auto' }} />;
  }

  if (statusQuery.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message="加载数据重置清单失败"
        description={(statusQuery.error as Error)?.message ?? '请稍后重试'}
        action={
          <Button size="small" onClick={() => void refetch()}>
            重试
          </Button>
        }
      />
    );
  }

  if (!data || !data.enabled) {
    return (
      <Alert
        type="warning"
        showIcon
        message="数据重置功能未开启"
        description="服务端环境变量 DATA_RESET_ENABLED 未设置为 true，功能默认关闭。请在后端 API 环境变量中设置 DATA_RESET_ENABLED=true 并重启 API 后刷新本页；开启前不会展示可操作的表清单。"
      />
    );
  }

  const confirmWord = data.confirmText || DATA_RESET_CONFIRM_TEXT;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="warning"
        showIcon
        message="危险操作：清空所选表数据并将自增 ID 归零"
        description="管理员/角色/权限、平台参数、企微与 LLM 凭据、AI 场景配置、支付商户与进件台账等凭据/权限/配置类表受硬保护，永不参与重置。执行按数据库真实外键计算引用闭包：闭包触及硬保护表或含未勾选表时会拒绝执行并提示；执行不可恢复，请谨慎操作。"
      />

      {result && (
        <Alert
          type={result.ok ? 'success' : 'error'}
          showIcon
          message={
            result.ok
              ? `上次重置成功：已清空 ${result.tables.length} 张表`
              : `上次重置失败${result.rolledBack ? '（整批事务已回滚，未清空任何数据）' : ''}`
          }
          description={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {result.tables.map((t) => (
                <li key={t.name}>
                  <span style={MONO}>{t.name}</span>
                  {t.comment ? `（${t.comment}）` : ''}：
                  {t.status === 'cleared'
                    ? `已清空 ${t.rows} 行`
                    : `失败：${t.message ?? '未知原因'}`}
                </li>
              ))}
            </ul>
          }
        />
      )}

      {groups.length === 0 ? (
        <Empty description="暂无可重置的表" />
      ) : (
        <>
          <Space wrap>
            <Button
              data-testid="preset-test"
              onClick={() => setSelected(data.presetTestTables)}
              disabled={data.presetTestTables.length === 0}
            >
              清空测试业务数据
            </Button>
            <Button data-testid="preset-all" onClick={() => setSelected(allTableNames)}>
              全部可重置项
            </Button>
            <Button data-testid="select-all" onClick={() => setSelected(allTableNames)}>
              全选
            </Button>
            <Button data-testid="select-none" onClick={() => setSelected([])}>
              全不选
            </Button>
          </Space>

          {groups.map((group) => {
            const names = group.tables.map((t) => t.name);
            const checkedCount = names.filter((n) => selectedSet.has(n)).length;
            const allChecked = names.length > 0 && checkedCount === names.length;
            const indeterminate = checkedCount > 0 && !allChecked;
            return (
              <Card
                key={group.key}
                size="small"
                title={
                  <Space wrap>
                    <Checkbox
                      aria-label={`整组勾选 ${group.name}`}
                      checked={allChecked}
                      indeterminate={indeterminate}
                      onChange={(e) => toggleGroup(group, e.target.checked)}
                    >
                      <span style={{ fontWeight: 600 }}>{group.name}</span>
                    </Checkbox>
                    <Tag>{group.tables.length} 张表</Tag>
                    <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                      {group.desc}
                    </Typography.Text>
                  </Space>
                }
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
                    gap: '8px 16px',
                  }}
                >
                  {group.tables.map((table) => {
                    const checked = selectedSet.has(table.name);
                    return (
                      <div key={table.name}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Checkbox
                            aria-label={`勾选 ${table.name}`}
                            checked={checked}
                            onChange={(e) => toggleTable(table.name, e.target.checked)}
                          >
                            <span style={MONO}>{table.name}</span>
                          </Checkbox>
                          <span
                            style={{
                              fontSize: 12,
                              color: table.rows > 0 ? '#d48806' : undefined,
                              fontWeight: table.rows > 0 ? 600 : 400,
                            }}
                          >
                            {table.rows} 条
                          </span>
                        </div>
                        <div
                          style={{
                            color: 'rgba(0,0,0,0.45)',
                            fontSize: 12,
                            paddingLeft: 24,
                          }}
                        >
                          {table.comment}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            );
          })}

          <Card size="small">
            <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
              <Typography.Text type="secondary">
                {`已选 ${selected.length} 张表，共约 ${selectedTotalRows} 条数据`}
              </Typography.Text>
              <Button
                type="primary"
                danger
                data-testid="open-confirm"
                disabled={selected.length === 0}
                onClick={openModal}
              >
                执行重置
              </Button>
            </Space>
          </Card>
        </>
      )}

      <Modal
        title="确认执行数据重置"
        open={modalOpen}
        onCancel={closeModal}
        onOk={() => void handleReset()}
        okText="确认重置"
        cancelText="取消"
        okButtonProps={{
          danger: true,
          loading: submitting,
          disabled: confirmInput !== confirmWord,
        }}
        cancelButtonProps={{ disabled: submitting }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="此操作不可恢复！"
            description="将清空下列表的全部数据并重置自增 ID（PostgreSQL TRUNCATE ... RESTART IDENTITY），任何失败整批回滚。"
          />
          <div
            data-testid="confirm-table-list"
            style={{
              maxHeight: 260,
              overflowY: 'auto',
              border: '1px solid #f0f0f0',
              borderRadius: 6,
              padding: '8px 12px',
            }}
          >
            {selectedRows.map((row) => (
              <div
                key={row.name}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '4px 0',
                  fontSize: 13,
                }}
              >
                <span>
                  <span style={MONO}>{row.name}</span>
                  {row.comment ? (
                    <Typography.Text type="secondary">（{row.comment}）</Typography.Text>
                  ) : null}
                </span>
                <span style={{ color: row.rows > 0 ? '#d48806' : undefined, whiteSpace: 'nowrap' }}>
                  {row.rows} 行
                </span>
              </div>
            ))}
          </div>
          <div>
            <Typography.Text>
              请输入确认词「<strong>{confirmWord}</strong>」以继续：
            </Typography.Text>
            <Input
              aria-label="确认词"
              placeholder={`请输入「${confirmWord}」`}
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              onPressEnter={() => {
                if (confirmInput === confirmWord) void handleReset();
              }}
              disabled={submitting}
              style={{ marginTop: 8 }}
            />
          </div>
          {modalError && (
            <Alert
              type="error"
              showIcon
              message="重置失败"
              description={<span data-testid="modal-error">{modalError}</span>}
            />
          )}
        </Space>
      </Modal>
    </Space>
  );
};
