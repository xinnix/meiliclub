import { useState, useEffect } from 'react';
import { Card, Table, Avatar, App } from 'antd';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface KfAccount {
  open_kfid: string;
  name: string;
  avatar?: string;
}

export const KfAccountListPage = () => {
  const { message } = App.useApp();
  const [accounts, setAccounts] = useState<KfAccount[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAccounts = async () => {
      try {
        const trpc = getTrpcClient() as LooseValue;
        const result = await trpc.wechatKf.account.getKfAccounts.query({ offset: 0, limit: 100 });
        setAccounts(result?.account_list || []);
      } catch (e) {
        message.error('加载客服账号失败: ' + (e?.message || '未知错误'));
      } finally {
        setLoading(false);
      }
    };
    fetchAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 挂载拉取一次;message 来自 useApp() 刻意不入依赖
  }, []);

  const columns = [
    {
      title: '头像',
      dataIndex: 'avatar',
      width: 60,
      render: (avatar: string) => <Avatar src={avatar} size="small" />,
    },
    {
      title: '名称',
      dataIndex: 'name',
      width: 150,
    },
    {
      title: 'KF ID',
      dataIndex: 'open_kfid',
      width: 200,
    },
  ];

  return (
    <div style={{ padding: '24px' }}>
      <Card>
        <h1 style={{ margin: '0 0 16px 0', fontSize: 24, fontWeight: 'bold' }}>客服账号</h1>
        <Table
          columns={columns}
          rowKey="open_kfid"
          dataSource={accounts}
          loading={loading}
          pagination={false}
        />
      </Card>
    </div>
  );
};
