import { Alert, Form, Select, Space } from 'antd';
import { useList } from '@refinedev/core';
import { SourceTag } from '../../../shared/components';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { useMasterDataModes } from '../../../shared/hooks/useMasterDataModes';

const statusOptions = [
  { value: 'ACTIVE', label: '营业中' },
  { value: 'INACTIVE', label: '已停业' },
];

export function StoreForm({ form, isEdit, record }: FormProps) {
  const { modes } = useMasterDataModes();
  const storeMono = modes.domains.STORE_DEALER === 'MONO';
  const isSynced = record?.externalId != null;
  // 主数据托管（item 234）：MONO 下同步门店整行只读；本地手工门店永远可编辑
  const readOnly = storeMono && isSynced;
  // 绑定活码数据源：仅启用中的企微活码可绑
  const { result } = useList({
    resource: 'liveCode',
    pagination: { pageSize: 100 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const liveCodeOptions = (result?.data ?? []).map((lc) => ({
    label: lc.name,
    value: lc.id,
  }));

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '门店名称',
      type: 'input',
      required: true,
      rules: [{ max: 50, message: '名称最多50个字符' }],
      tooltip: '如「美丽俱乐部·滨江店」，小程序订单「到店自提」会展示',
    },
    {
      key: 'code',
      label: '门店编码',
      type: 'input',
      tooltip: '可选，报表/对接用，需唯一',
    },
    {
      key: 'address',
      label: '门店地址',
      type: 'input',
      rules: [{ max: 200, message: '地址最多200个字符' }],
      tooltip: '小程序订单详情「到店自提」展示用',
    },
    {
      key: 'image',
      label: '门店图片',
      type: 'upload',
      tooltip: '小程序服务详情/门店卡展示用',
    },
    {
      key: 'phone',
      label: '联系电话',
      type: 'input',
      rules: [{ max: 20, message: '电话最多20个字符' }],
    },
    {
      key: 'province',
      label: '省',
      type: 'input',
      rules: [{ max: 50, message: '省份最多50个字符' }],
      tooltip: '区域筛选条件用；一物一码同步门店自动带上级经销商省市区，手工门店可自行填写',
    },
    {
      key: 'city',
      label: '市',
      type: 'input',
      rules: [{ max: 50, message: '城市最多50个字符' }],
      tooltip: '区域码选店时可作为筛选条件（如只选「福建」或「福建省 + 厦门市」）',
    },
    {
      key: 'district',
      label: '区/县',
      type: 'input',
      rules: [{ max: 50, message: '区县最多50个字符' }],
    },
    {
      key: 'latitude',
      label: '纬度',
      type: 'number',
      min: -90,
      max: 90,
      precision: 6,
      placeholder: '如 30.208410',
      tooltip:
        '区域码扫码就近匹配用。一物一码同步的门店自动带；手工门店请填（高德「坐标拾取器」可取）',
    },
    {
      key: 'longitude',
      label: '经度',
      type: 'number',
      min: -180,
      max: 180,
      precision: 6,
      placeholder: '如 120.212010',
      tooltip: '区域码扫码就近匹配用，与纬度成对填写',
    },
    {
      key: 'liveCodeId',
      label: '绑定活码',
      type: 'custom',
      tooltip:
        '区域码扫码匹配到本店后展示的企微活码（长按识别加好友，按活码 state 归因）；未绑定的门店不参与匹配',
      render: (field) => (
        <Form.Item
          name="liveCodeId"
          label="绑定活码"
          tooltip="区域码扫码匹配到本店后展示的企微活码（长按识别加好友，按活码 state 归因）；未绑定的门店不参与匹配"
          normalize={(v) => v ?? null}
        >
          <Select
            options={liveCodeOptions}
            placeholder="不绑定（不参与区域码匹配）"
            allowClear
            showSearch
            optionFilterProp="label"
            disabled={field.disabled}
          />
        </Form.Item>
      ),
    },
    {
      key: 'status',
      label: '状态',
      type: 'select',
      initialValue: 'ACTIVE',
      options: statusOptions,
      tooltip: '停业后收银台不可开单，历史订单保留',
    },
    {
      key: 'sort',
      label: '排序',
      type: 'number',
      initialValue: 0,
      tooltip: '越小越靠前',
    },
    {
      key: 'remark',
      label: '备注',
      type: 'textarea',
      rules: [{ max: 500, message: '备注最多500个字符' }],
    },
  ];

  const resolvedFields = readOnly
    ? fields.map((field) => ({
        ...field,
        disabled: true,
        tooltip: `${field.tooltip ? `${field.tooltip}；` : ''}由 Mono 同步维护，只读`,
      }))
    : fields;

  return (
    <>
      {isEdit && record && (
        <Space style={{ marginBottom: 12 }}>
          <SourceTag
            source={isSynced ? 'mono' : 'local'}
            externalId={record.externalId as number | null}
          />
        </Space>
      )}
      {readOnly && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="由 Mono 同步维护"
          description="该门店由上游 Mono 主数据同步维护，MONO 模式下整行只读；请到 Mono 修改，或将主数据托管模式切回 LOCAL。"
        />
      )}
      <StandardForm form={form} isEdit={isEdit} fields={resolvedFields} />
    </>
  );
}
