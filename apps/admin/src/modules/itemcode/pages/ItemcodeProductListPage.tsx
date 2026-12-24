import { useMemo, useState } from 'react';
import { App as AntApp, Button, Drawer, Modal, Select, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import type { LooseValue } from '../../../types/api';
import { SourceOriginBadge } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ActiveTag, DictDescriptions, fmtDateTime } from '../components/dictView';

interface MallProductBrief {
  id: string;
  status: string;
  stock: number | null;
  priceFen: number;
  deletedAt: string | null;
}

interface ProductRecord {
  id: string;
  externalId: number;
  catNumber: string | null;
  productno: string | null;
  name: string;
  brandId: number | null;
  brandName: string | null;
  status: string | null;
  price: string | number | null;
  buyPoint: number | null;
  salePoint: number | null;
  isEcommerce: boolean;
  mainImage: string | null;
  isActive: boolean;
  categoryId: string | null;
  category?: { name: string } | null;
  mallProduct?: MallProductBrief | null;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** 商城引入状态标签（草稿=待补全上架，ARCHIVED=已下架，软删视同未引入） */
function MallStatusTag({ mall }: { mall: MallProductBrief | null | undefined }) {
  if (!mall || mall.deletedAt) return <Tag color="default">未引入</Tag>;
  if (mall.status === 'ACTIVE') return <Tag color="success">上架中</Tag>;
  if (mall.status === 'ARCHIVED') return <Tag color="warning">已下架</Tag>;
  return <Tag color="processing">草稿</Tag>;
}

/** 一物一码产品字典（中台同步缓存；售价随源端同步，类别为本方归类字段）
 *  积分主权在商城：扫码积分 = 售价 × 类别倍率（未归类走平台参数默认倍率） */
export const ItemcodeProductListPage = () => {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const [detail, setDetail] = useState<ProductRecord | null>(null);
  const [categoryTarget, setCategoryTarget] = useState<ProductRecord | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<{ id: string; name: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);

  /** 引入商城：生成商城商品草稿（DRAFT），运营在「商城商品」补图配库存后手动上架 */
  const importToMall = async (record: ProductRecord) => {
    setImportingId(record.id);
    try {
      await trpcClient.itemcode.importToMall.mutate({ id: record.id });
      message.success('已生成商城商品草稿，请在「商城商品」补全图片/库存后上架');
      invalidate({ resource: 'itemcode', invalidates: ['list'] });
    } catch (e) {
      message.error(`引入失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImportingId(null);
    }
  };

  const openCategoryModal = async (record: ProductRecord) => {
    setCategoryTarget(record);
    setCategoryId((record.categoryId as string | null) ?? null);
    try {
      const res: { items: { id: string; name: string }[] } =
        await trpcClient.itemcodeCategory.getMany.query({
          limit: 200,
          where: { isActive: true },
          orderBy: { createdAt: 'desc' },
        });
      setCategoryOptions(res.items);
    } catch {
      setCategoryOptions([]);
    }
  };

  const submitCategory = async () => {
    if (!categoryTarget) return;
    setSubmitting(true);
    try {
      await trpcClient.itemcode.setProductCategory.mutate({ id: categoryTarget.id, categoryId });
      message.success('产品归类已更新');
      setCategoryTarget(null);
      invalidate({ resource: 'itemcode', invalidates: ['list'] });
    } catch (e) {
      message.error(`归类失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const columns: ColumnType<ProductRecord>[] = [
    { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
    {
      title: '货号',
      dataIndex: 'catNumber',
      key: 'catNumber',
      width: 130,
      render: (v) => v ?? '-',
    },
    { title: '产品名称', dataIndex: 'name', key: 'name', ellipsis: true },
    {
      title: '品牌',
      dataIndex: 'brandName',
      key: 'brandName',
      width: 110,
      render: (v) => v ?? '-',
    },
    {
      title: '售价(元)',
      dataIndex: 'price',
      key: 'price',
      width: 90,
      // 源端 price 单位为分（中台 ×100 存储），展示换算为元
      render: (v) => (v != null ? (Number(v) / 100).toFixed(2) : '-'),
    },
    {
      title: '产品类别',
      key: 'category',
      dataIndex: 'category',
      width: 120,
      render: (_, record) => record.category?.name ?? <Tag color="default">未归类(默认倍率)</Tag>,
    },
    {
      title: '源端购买积分',
      dataIndex: 'buyPoint',
      key: 'buyPoint',
      width: 110,
      render: (v) => v ?? '-',
    },
    {
      title: '源端销售积分',
      dataIndex: 'salePoint',
      key: 'salePoint',
      width: 110,
      render: (v) => v ?? '-',
    },
    {
      title: '电商',
      dataIndex: 'isEcommerce',
      key: 'isEcommerce',
      width: 70,
      render: (v: boolean) => (v ? <Tag color="processing">电商</Tag> : '-'),
    },
    {
      title: '商城状态',
      key: 'mallStatus',
      width: 90,
      render: (_, record) => <MallStatusTag mall={record.mallProduct} />,
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 70,
      render: (v: boolean) => <ActiveTag active={v} />,
    },
    {
      title: '源端更新时间',
      dataIndex: 'sourceUpdatedAt',
      key: 'sourceUpdatedAt',
      width: 150,
      render: fmtDateTime,
    },
  ];

  return (
    <>
      <StandardListPage<ProductRecord>
        resource="itemcode"
        title="一物一码正品字典"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        hideCreateButton
        meta={{ method: 'products' }}
        searchFields={[
          { field: 'name', placeholder: '按名称搜索' },
          { field: 'catNumber', placeholder: '按货号搜索', width: 180 },
        ]}
        renderRowActions={(record) => (
          <>
            <Button type="link" size="small" onClick={() => openCategoryModal(record)}>
              归类
            </Button>
            {!record.mallProduct || record.mallProduct.deletedAt ? (
              <Button
                type="link"
                size="small"
                loading={importingId === record.id}
                onClick={() => importToMall(record)}
              >
                引入商城
              </Button>
            ) : null}
            <Button type="link" size="small" onClick={() => setDetail(record)}>
              详情
            </Button>
          </>
        )}
      />
      <Modal
        title={`产品归类：${categoryTarget?.name ?? ''}`}
        width={420}
        open={!!categoryTarget}
        onOk={submitCategory}
        onCancel={() => setCategoryTarget(null)}
        confirmLoading={submitting}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Select
          style={{ width: '100%' }}
          placeholder="选择产品类别（不选 = 清除归类，走默认倍率）"
          allowClear
          value={categoryId ?? undefined}
          onChange={(v) => setCategoryId(v ?? null)}
          options={categoryOptions.map((c) => ({ value: c.id, label: c.name }))}
        />
      </Modal>
      <Drawer
        title="产品详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '外部 ID', value: detail.externalId },
              { label: '货号', value: detail.catNumber },
              { label: '产品名称', value: detail.name },
              { label: '产品关联号', value: detail.productno },
              { label: '品牌', value: detail.brandName },
              { label: '品牌 ID', value: detail.brandId },
              {
                label: '售价(元)',
                value: detail.price != null ? (Number(detail.price) / 100).toFixed(2) : '-',
              },
              { label: '产品类别', value: detail.category?.name ?? '未归类(默认倍率)' },
              { label: '源端购买积分', value: detail.buyPoint },
              { label: '源端销售积分', value: detail.salePoint },
              { label: '电商产品', value: detail.isEcommerce ? '是' : '否' },
              { label: '源端状态', value: detail.status },
              {
                label: '状态',
                value: <ActiveTag active={detail.isActive} />,
              },
              {
                label: '商城状态',
                value: (
                  <span>
                    <MallStatusTag mall={detail.mallProduct} />
                    {detail.mallProduct && !detail.mallProduct.deletedAt
                      ? `售价 ${(detail.mallProduct.priceFen / 100).toFixed(2)} 元`
                      : ''}
                  </span>
                ),
              },
              { label: '主图', value: detail.mainImage },
              { label: '源端更新时间', value: fmtDateTime(detail.sourceUpdatedAt) },
              { label: '本地同步时间', value: fmtDateTime(detail.updatedAt) },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
