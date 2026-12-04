import { useMemo, useState } from 'react';
import { Button, Tag, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { LevelForm } from '../components/LevelForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface LevelRecord {
  id: string;
  name: string;
  minGrowthValue: number;
  icon?: string;
  benefits: string[];
  sort: number;
  isActive: boolean;
  [key: string]: unknown;
}

const columns: ColumnType<LevelRecord>[] = [
  { title: '等级名称', dataIndex: 'name', key: 'name', width: 140 },
  {
    title: '成长值门槛',
    dataIndex: 'minGrowthValue',
    key: 'minGrowthValue',
    width: 120,
    render: (val: number) => `${val}`,
  },
  {
    title: '权益',
    dataIndex: 'benefits',
    key: 'benefits',
    width: 300,
    render: (val: string[]) =>
      Array.isArray(val) && val.length ? (
        <span>
          {val.slice(0, 3).map((b) => (
            <Tag key={b}>{b}</Tag>
          ))}
          {val.length > 3 ? <span>+{val.length - 3}</span> : null}
        </span>
      ) : (
        '-'
      ),
  },
  {
    title: '启用',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (val: boolean) =>
      val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

/** 手动触发成长值周期结算：定时任务（每日 00:10）的补偿入口 + 测试入口，幂等可重复 */
function SettleDueButton() {
  const [settling, setSettling] = useState(false);
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);

  const handleSettle = async () => {
    setSettling(true);
    try {
      const res = await trpcClient.points.level.settleDue.mutate(undefined);
      const settled = res?.settled ?? 0;
      const failed = res?.failed ?? 0;
      if (failed > 0) {
        message.warning(`结算完成：成功 ${settled}，失败 ${failed}（详情见 API 日志）`);
      } else {
        message.success(`结算完成：本期到期 ${settled} 人`);
      }
    } catch (error) {
      message.error(error?.message || '结算触发失败');
    } finally {
      setSettling(false);
    }
  };

  return (
    <Button loading={settling} onClick={handleSettle}>
      结算到期周期
    </Button>
  );
}

export function MembershipLevelListPage() {
  return (
    <StandardListPage<LevelRecord>
      resource="points.level"
      title="会员等级"
      columns={columns}
      formComponent={LevelForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索等级名称' }]}
      specialActions={<SettleDueButton />}
      permissions={{
        create: 'level:create',
        update: 'level:update',
        delete: 'level:delete',
      }}
    />
  );
}
