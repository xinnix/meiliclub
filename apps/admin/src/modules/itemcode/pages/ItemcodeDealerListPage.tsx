import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Empty, Space, Spin, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SourceOriginBadge } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ActiveTag, DictDescriptions, fmtDateTime } from '../components/dictView';
import { useProfitSharingEngineStatus } from '../../settlement/useProfitSharingEngineStatus';
import { MerchantBindDrawer } from '../../merchant';
import type { LooseValue } from '../../../types/api';

interface DealerRecord {
  id: string;
  externalId: number;
  dealerCode: string | null;
  name: string;
  level: string;
  parentExternalId: number | null;
  phone: string | null;
  contact: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  isActive: boolean;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

interface OwnerMerchant {
  id: string;
  ownerType: string;
  merchantShortname: string | null;
  merchantFullName: string | null;
  subMchid: string | null;
  applyState: string | null;
  signState: string | null;
  profitSharingStatus: string;
  brandStoreJoined: boolean;
  isDirectOperated: boolean;
  bindSource: string;
  updatedAt: string;
}

interface DealerOwnerMerchant {
  dealerId: string;
  merchant: OwnerMerchant | null;
}

const columns: ColumnType<DealerRecord>[] = [
  { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
  {
    title: '经销商编号',
    dataIndex: 'dealerCode',
    key: 'dealerCode',
    width: 120,
    render: (v) => v ?? '-',
  },
  { title: '名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '层级', dataIndex: 'level', key: 'level', width: 90 },
  {
    title: '所在地区',
    key: 'region',
    width: 180,
    ellipsis: true,
    render: (_, r) => [r.province, r.city, r.district].filter(Boolean).join(' / ') || '-',
  },
  {
    title: '上级 ID',
    dataIndex: 'parentExternalId',
    key: 'parentExternalId',
    width: 90,
    render: (v) => v ?? '-',
  },
  { title: '电话', dataIndex: 'phone', key: 'phone', width: 130, render: (v) => v ?? '-' },
  {
    title: '状态',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (v: boolean) => <ActiveTag active={v} />,
  },
  {
    title: '源端更新时间',
    dataIndex: 'sourceUpdatedAt',
    key: 'sourceUpdatedAt',
    width: 160,
    render: fmtDateTime,
  },
];

/** 一物一码经销商字典（中台同步缓存，只读） */
export const ItemcodeDealerListPage = () => {
  const [detail, setDetail] = useState<DealerRecord | null>(null);
  const [bindOpen, setBindOpen] = useState(false);
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const qc = useQueryClient();
  const brandSharingEnabled = useProfitSharingEngineStatus().data?.brandSharingEnabled !== false;

  const detailExternalId = detail?.externalId;
  const ownerMerchantQuery = useQuery<DealerOwnerMerchant | null>({
    queryKey: ['merchant', 'owner', 'DEALER', detailExternalId],
    queryFn: () =>
      trpc.merchant.ownerMerchant.query({
        ownerType: 'DEALER',
        dealerExternalId: detailExternalId!,
      }) as Promise<DealerOwnerMerchant | null>,
    enabled: detailExternalId != null,
  });

  const ownerData = ownerMerchantQuery.data;
  const merchant = ownerData?.merchant ?? null;

  const closeDetail = () => {
    setDetail(null);
    setBindOpen(false);
  };

  const merchantSection = (() => {
    if (ownerMerchantQuery.isLoading) return <Spin size="small" />;
    if (ownerMerchantQuery.isError) {
      return <Alert type="warning" showIcon message="加载特约商户信息失败" />;
    }
    if (!ownerData) {
      return (
        <Space direction="vertical" size={8}>
          <Typography.Text type="secondary">本地尚无该经销商档案，无法绑定特约商户</Typography.Text>
          <PermissionGuard permission="merchant:manage">
            <Button size="small" disabled>
              绑定已有特约商户
            </Button>
          </PermissionGuard>
        </Space>
      );
    }
    if (!merchant) {
      return (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该经销商尚未绑定特约商户">
          <PermissionGuard permission="merchant:manage">
            <Button type="primary" size="small" onClick={() => setBindOpen(true)}>
              绑定已有特约商户
            </Button>
          </PermissionGuard>
        </Empty>
      );
    }
    return (
      <>
        <DictDescriptions
          items={[
            {
              label: '特约商户号',
              value: merchant.isDirectOperated ? '共用品牌主商户号' : merchant.subMchid || '-',
            },
            { label: '商户全称', value: merchant.merchantFullName || '-' },
            { label: '商户简称', value: merchant.merchantShortname || '-' },
            {
              label: '绑定来源',
              value:
                merchant.bindSource === 'MANUAL_BIND' ? (
                  <Tag color="gold">手工绑定</Tag>
                ) : (
                  <Tag color="blue">进件</Tag>
                ),
            },
            {
              label: '分账接收方状态',
              value: merchant.isDirectOperated ? (
                <Tag color="cyan">直营免分账</Tag>
              ) : brandSharingEnabled && merchant.brandStoreJoined ? (
                <Tag color="success">已入品牌免加</Tag>
              ) : merchant.profitSharingStatus === 'RECEIVER_ADDED' ? (
                <Tag color="success">已配置接收方</Tag>
              ) : (
                <Tag color="default">未配置</Tag>
              ),
            },
          ]}
        />
        <Space style={{ marginTop: 12 }}>
          <PermissionGuard permission="merchant:manage">
            <Button size="small" onClick={() => setBindOpen(true)}>
              修改商户绑定
            </Button>
          </PermissionGuard>
        </Space>
      </>
    );
  })();

  return (
    <>
      <StandardListPage<DealerRecord>
        resource="itemcode"
        title="经销商字典"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        hideCreateButton
        meta={{ method: 'dealers' }}
        searchFields={[{ field: 'name', placeholder: '按名称搜索' }]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer title="经销商详情" width={560} open={!!detail} onClose={closeDetail} destroyOnClose>
        {detail && (
          <>
            <DictDescriptions
              items={[
                { label: '外部 ID', value: detail.externalId },
                { label: '经销商编号', value: detail.dealerCode },
                { label: '名称', value: detail.name },
                { label: '层级', value: detail.level },
                { label: '上级外部 ID', value: detail.parentExternalId },
                { label: '电话', value: detail.phone },
                { label: '联系人', value: detail.contact },
                {
                  label: '省 / 市 / 区',
                  value: [detail.province, detail.city, detail.district]
                    .filter(Boolean)
                    .join(' / '),
                },
                {
                  label: '状态',
                  value: <ActiveTag active={detail.isActive} />,
                },
                { label: '源端更新时间', value: fmtDateTime(detail.sourceUpdatedAt) },
                { label: '本地同步时间', value: fmtDateTime(detail.updatedAt) },
              ]}
            />
            <Typography.Title level={5} style={{ marginTop: 16 }}>
              微信支付特约商户
            </Typography.Title>
            {merchantSection}
          </>
        )}
      </Drawer>
      {detail && ownerData?.dealerId && (
        <MerchantBindDrawer
          open={bindOpen}
          onClose={() => setBindOpen(false)}
          onSuccess={() =>
            void qc.invalidateQueries({
              queryKey: ['merchant', 'owner', 'DEALER', detail.externalId],
            })
          }
          lockTarget={{
            ownerType: 'DEALER',
            targetId: ownerData.dealerId,
            targetLabel: detail.name,
          }}
        />
      )}
    </>
  );
};
