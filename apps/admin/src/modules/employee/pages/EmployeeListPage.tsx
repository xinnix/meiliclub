import { useCallback, useEffect, useState } from 'react';
import { Avatar, Button, Tag, Tooltip, App as AntApp } from 'antd';
import { ProfileOutlined, SyncOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { MasterDataModeBanner, SourceTag } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useMasterDataModes } from '../../../shared/hooks/useMasterDataModes';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { EmployeeForm } from '../components/EmployeeForm';
import { AssignmentDrawer } from '../components/AssignmentDrawer';

interface EmployeeRecord {
  id: string;
  name: string;
  title?: string;
  bio?: string;
  avatar?: string;
  wecomUserid: string;
  personExtId?: number | null;
  qrUrl?: string;
  pluginConfigId?: string | null;
  maxActiveCustomers?: number | null;
  acceptingNew?: boolean;
  sort: number;
  isActive: boolean;
  [key: string]: unknown;
}

/** 顾问分配指标（admin 列表列）：在跟客户数 / 30 天顾问渠道新增好友 */
interface AssignStats {
  activeAssignments: number;
  newFriends30d: number;
}

export function EmployeeListPage() {
  const { message } = AntApp.useApp();
  const { modes } = useMasterDataModes();
  const orgMono = modes.domains.ORG_PERSON === 'MONO';
  const invalidate = useInvalidate();
  const [syncing, setSyncing] = useState(false);
  const [stats, setStats] = useState<Record<string, AssignStats>>({});
  const [drawerEmployee, setDrawerEmployee] = useState<{ id: string; name: string } | null>(null);

  /** 拉取分配指标（批量一次；失败不阻断列表，仅列显示 -） */
  const loadStats = useCallback(async () => {
    try {
      const trpcClient = await getTrpcClient();
      const res = await trpcClient.employee.getMany.query({ page: 1, limit: 200 });
      const ids = (res.items as EmployeeRecord[]).map((e) => e.id);
      if (ids.length === 0) {
        setStats({});
        return;
      }
      const result = await trpcClient.employee.assignStats.query({ employeeIds: ids });
      setStats(result as Record<string, AssignStats>);
    } catch {
      // 指标是辅助信息，失败静默降级为 -
      setStats({});
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  async function handleSyncFromWecom() {
    if (syncing) return;
    setSyncing(true);
    try {
      const trpcClient = await getTrpcClient();
      const result = await trpcClient.employee.syncFromWecom.mutate({});
      message.success(
        `同步完成：部门 ${result.deptCount} 个，新建 ${result.created} 名，更新 ${result.updated} 名`,
      );
      invalidate({ resource: 'employee', invalidates: ['list'] });
      void loadStats();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败，请检查企微配置与可信 IP');
    } finally {
      setSyncing(false);
    }
  }

  const columns: ColumnType<EmployeeRecord>[] = [
    {
      title: '头像',
      dataIndex: 'avatar',
      key: 'avatar',
      width: 70,
      render: (val: string, record) => (
        <Avatar src={val} size={40}>
          {record.name?.charAt(0)}
        </Avatar>
      ),
    },
    {
      title: '姓名',
      dataIndex: 'name',
      key: 'name',
      width: 100,
    },
    {
      title: '来源',
      key: 'source',
      width: 120,
      render: (_, record) => (
        <SourceTag
          source={record.personExtId != null ? 'mono' : 'local'}
          externalId={record.personExtId ?? undefined}
        />
      ),
    },
    {
      title: '职务',
      dataIndex: 'title',
      key: 'title',
      width: 130,
      render: (val: string) => val || '-',
    },
    {
      title: '技能标签',
      dataIndex: 'skills',
      key: 'skills',
      width: 140,
      render: (val: string) =>
        val ? (
          <>
            {val
              .split(/[,，、;；\s]+/)
              .filter(Boolean)
              .map((s) => (
                <Tag key={s} color="blue">
                  {s}
                </Tag>
              ))}
          </>
        ) : (
          '-'
        ),
    },
    {
      title: '企微 userid',
      dataIndex: 'wecomUserid',
      key: 'wecomUserid',
      width: 130,
      render: (val: string) => <code>{val}</code>,
    },
    {
      title: '投递通道',
      key: 'delivery',
      width: 130,
      render: (_, record) => (
        <Tooltip title="二维码=长按识别兜底；插件=「联系我」点击拉起（需小程序后台添加插件且开关打开）">
          <Tag color={record.qrUrl ? 'success' : 'default'}>
            {record.qrUrl ? '二维码 ✓' : '二维码 ✗'}
          </Tag>
          <Tag color={record.pluginConfigId ? 'purple' : 'default'}>
            {record.pluginConfigId ? '插件 ✓' : '插件 ✗'}
          </Tag>
        </Tooltip>
      ),
    },
    {
      title: (
        <Tooltip title="分配单口径：ACTIVE 分配单数，包含尚未加企微的用户；专属顾问口径请点「分配 / 专属顾问」查看已加企微的绑定用户">
          <span>在跟分配</span>
        </Tooltip>
      ),
      key: 'activeAssignments',
      width: 95,
      render: (_, record) => {
        const s = stats[record.id];
        return s ? (
          <Tag color={s.activeAssignments > 0 ? 'blue' : 'default'}>{s.activeAssignments}</Tag>
        ) : (
          '-'
        );
      },
    },
    {
      title: '30天新好友',
      key: 'newFriends30d',
      width: 110,
      render: (_, record) => {
        const s = stats[record.id];
        return s ? (
          <Tag color={s.newFriends30d > 0 ? 'gold' : 'default'}>{s.newFriends30d}</Tag>
        ) : (
          '-'
        );
      },
    },
    {
      title: '承接上限',
      dataIndex: 'maxActiveCustomers',
      key: 'maxActiveCustomers',
      width: 95,
      render: (val: number | null) =>
        val == null ? <span style={{ color: '#999' }}>不限</span> : val,
    },
    {
      title: '接新客',
      dataIndex: 'acceptingNew',
      key: 'acceptingNew',
      width: 85,
      render: (val: boolean) =>
        val !== false ? <Tag color="success">接</Tag> : <Tag color="warning">暂停</Tag>,
    },
    { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 80,
      render: (val: boolean) =>
        val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
  ];

  return (
    <>
      <MasterDataModeBanner domain="ORG_PERSON" />
      <StandardListPage<EmployeeRecord>
        resource="employee"
        title="员工管理"
        columns={columns}
        formComponent={EmployeeForm}
        formWidth={640}
        showDefaultRowActions
        hideCreateButton={orgMono}
        hideDeleteRow={() => orgMono}
        searchFields={[{ field: 'search', placeholder: '搜索姓名/职务' }]}
        specialActions={
          <Tooltip
            title={orgMono ? '主数据托管模式：员工由 Mono 同步维护，请到 Mono 修改' : undefined}
          >
            <Button
              icon={<SyncOutlined />}
              loading={syncing}
              disabled={orgMono}
              onClick={handleSyncFromWecom}
            >
              从企微同步
            </Button>
          </Tooltip>
        }
        renderRowActions={(record) => (
          <Button
            type="link"
            size="small"
            icon={<ProfileOutlined />}
            onClick={() => setDrawerEmployee({ id: record.id, name: record.name })}
          >
            分配 / 专属顾问
          </Button>
        )}
        permissions={{
          create: 'employee:create',
          update: 'employee:update',
          delete: 'employee:delete',
        }}
      />
      <AssignmentDrawer
        open={Boolean(drawerEmployee)}
        employeeId={drawerEmployee?.id ?? null}
        employeeName={drawerEmployee?.name}
        onChanged={() => void loadStats()}
        onClose={() => {
          setDrawerEmployee(null);
          void loadStats();
        }}
      />
    </>
  );
}
