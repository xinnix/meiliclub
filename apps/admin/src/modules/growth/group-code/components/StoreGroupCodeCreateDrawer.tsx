import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Descriptions,
  Drawer,
  Form,
  Image,
  Input,
  Select,
  Space,
  Spin,
  Typography,
} from 'antd';
import { CopyOutlined, DownloadOutlined } from '@ant-design/icons';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import { CandidateChatSelector, MAX_SEED_CHATS } from './CandidateChatSelector';

interface StoreCandidate {
  id: string;
  storeName: string;
  status: string;
  hasGroupCode: boolean;
  groupCodeName: string | null;
}

interface CreatedGroupCode {
  id: string;
  name: string;
  state: string;
  qrUrl?: string | null;
  roomBaseName?: string | null;
  roomBaseId?: number;
  seedChatIds?: string[];
  store?: { id: string; name: string } | null;
}

interface StoreGroupCodeCreateDrawerProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

function defaultRoomBaseName(storeName: string): string {
  return Array.from(`${storeName}福利群`).slice(0, 40).join('');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 新建门店群码 Drawer（三步合一）：
 * 1) 选门店 → 2) 拉该门店员工名下客户群并勾选 1~5 个种子群 → 3) 配置群名前缀/序号/配置名
 * 提交成功后本 Drawer 切换为二维码结果页（复制链接 / 打开下载）。
 */
export function StoreGroupCodeCreateDrawer({
  open,
  onClose,
  onCreated,
}: StoreGroupCodeCreateDrawerProps) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();
  const [stores, setStores] = useState<StoreCandidate[]>([]);
  const [storesLoading, setStoresLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedGroupCode | null>(null);

  const storeId = Form.useWatch('storeId', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ roomBaseId: 1 });
    setCreated(null);
    setStoresLoading(true);
    getTrpcClient()
      .storeGroupCode.listStoreCandidates.query({})
      .then((res: { items?: StoreCandidate[] }) => setStores(res?.items ?? []))
      .catch((err: unknown) => {
        message.error(err instanceof Error ? err.message : '加载门店列表失败');
      })
      .finally(() => setStoresLoading(false));
  }, [open, form, message]);

  // 选择门店后带出默认配置名/群名前缀/起始序号，并清空已选种子群
  useEffect(() => {
    if (!storeId) return;
    const store = stores.find((s) => s.id === storeId);
    if (!store) return;
    form.setFieldsValue({
      name: `${store.storeName}客户群`,
      roomBaseName: defaultRoomBaseName(store.storeName),
      roomBaseId: 1,
      seedChatIds: [],
    });
  }, [storeId, stores, form]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      setSubmitting(true);
      const result = await getTrpcClient().storeGroupCode.create.mutate({
        data: {
          storeId: values.storeId,
          name: values.name,
          seedChatIds: values.seedChatIds,
          roomBaseName: values.roomBaseName,
          roomBaseId: values.roomBaseId,
          remark: values.remark || undefined,
        },
      });
      setCreated(result as CreatedGroupCode);
      message.success('门店群码已创建');
      onCreated();
    } catch (err) {
      if ((err as { errorFields?: unknown })?.errorFields) return;
      message.error(err instanceof Error ? err.message : '创建门店群码失败');
    } finally {
      setSubmitting(false);
    }
  };

  const fields: FieldDefinition[] = [
    {
      key: 'storeId',
      label: '门店',
      type: 'custom',
      render: () => (
        <Form.Item name="storeId" label="门店" rules={[{ required: true, message: '请选择门店' }]}>
          <Select
            showSearch
            optionFilterProp="label"
            loading={storesLoading}
            placeholder="选择门店（一店仅支持一个群码）"
            options={stores.map((s) => ({
              value: s.id,
              disabled: s.hasGroupCode,
              label: s.hasGroupCode
                ? `${s.storeName}（已配置：${s.groupCodeName ?? '—'}）`
                : `${s.storeName}${s.status !== 'ACTIVE' ? `（${s.status}）` : ''}`,
            }))}
          />
        </Form.Item>
      ),
    },
    {
      key: 'seedChatIds',
      label: '种子群',
      type: 'custom',
      render: () => (
        <Form.Item
          name="seedChatIds"
          label="种子群"
          tooltip="客户扫码优先进入种子群；群满员由企微自动按群名前缀+序号新建群"
          rules={[
            {
              validator: (_, v) =>
                Array.isArray(v) && v.length >= 1 && v.length <= MAX_SEED_CHATS
                  ? Promise.resolve()
                  : Promise.reject(new Error(`请选择 1~${MAX_SEED_CHATS} 个种子群`)),
            },
          ]}
        >
          <CandidateChatSelector storeId={storeId} />
        </Form.Item>
      ),
    },
    {
      key: 'name',
      label: '配置名',
      type: 'input',
      required: true,
      placeholder: '如：滨江店客户群',
      maxLength: 50,
    },
    {
      key: 'roomBaseName',
      label: '群名前缀',
      type: 'custom',
      render: () => (
        <Form.Item
          name="roomBaseName"
          label="群名前缀（room_base_name）"
          tooltip="满员自动建群时群名前缀，≤40 个字符；实际命名格式上线后按企微行为确认为准"
          rules={[
            { required: true, message: '请输入群名前缀' },
            {
              validator: (_, v) =>
                Array.from(String(v ?? '')).length <= 40
                  ? Promise.resolve()
                  : Promise.reject(new Error('群名前缀不能超过 40 个字符')),
            },
          ]}
        >
          <Input maxLength={40} placeholder="如：滨江店福利群" />
        </Form.Item>
      ),
    },
    {
      key: 'roomBaseId',
      label: '起始序号',
      type: 'number',
      min: 1,
      max: 100000,
      required: true,
      tooltip: '满员自动建群的群序号起始值（room_base_id）',
    },
    {
      key: 'remark',
      label: '备注',
      type: 'input',
      placeholder: '可选，企微活码备注',
      maxLength: 200,
    },
  ];

  return (
    <Drawer
      title="新建门店群码"
      placement="right"
      open={open}
      onClose={onClose}
      width={640}
      destroyOnClose
      footer={
        created ? (
          <div style={{ textAlign: 'right' }}>
            <Button type="primary" onClick={onClose}>
              完成
            </Button>
          </div>
        ) : (
          <div style={{ textAlign: 'right' }}>
            <Space>
              <Button onClick={onClose}>取消</Button>
              <Button type="primary" loading={submitting} onClick={handleSubmit}>
                创建并生成二维码
              </Button>
            </Space>
          </div>
        )
      }
    >
      {created ? (
        <div>
          <Alert
            type="success"
            showIcon
            message={`「${created.name}」门店客户群码已创建`}
            style={{ marginBottom: 16 }}
          />
          <div style={{ textAlign: 'center' }}>
            {created.qrUrl ? (
              <Image
                src={created.qrUrl}
                alt={`${created.name} 群二维码`}
                width={240}
                style={{ borderRadius: 8, border: '1px solid #ECECF2' }}
              />
            ) : (
              <Typography.Paragraph type="secondary">二维码待生成</Typography.Paragraph>
            )}
            <div style={{ marginTop: 12 }}>
              <Space wrap style={{ justifyContent: 'center' }}>
                <Button
                  icon={<CopyOutlined />}
                  disabled={!created.qrUrl}
                  onClick={async () => {
                    const ok = created.qrUrl ? await copyText(created.qrUrl) : false;
                    if (ok) message.success('已复制二维码链接');
                    else message.error('复制失败，请手动复制图片地址');
                  }}
                >
                  复制二维码链接
                </Button>
                <Button
                  icon={<DownloadOutlined />}
                  href={created.qrUrl ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  disabled={!created.qrUrl}
                >
                  打开 / 下载二维码
                </Button>
              </Space>
            </div>
          </div>
          <Descriptions bordered size="small" column={1} style={{ marginTop: 20 }}>
            <Descriptions.Item label="门店">{created.store?.name ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="回传 state">
              <Typography.Text code copyable>
                {created.state}
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="种子群数">
              {created.seedChatIds?.length ?? 0} 个
            </Descriptions.Item>
            <Descriptions.Item label="自动扩群">
              {created.roomBaseName
                ? `${created.roomBaseName} + 序号（起始 ${created.roomBaseId ?? 1}）`
                : '-'}
            </Descriptions.Item>
          </Descriptions>
          <Typography.Paragraph type="secondary" style={{ marginTop: 16 }}>
            客户扫码进种子群；群满员后由企微按「群名前缀 + 序号」自动新建群。API
            配置不会出现在企微管理端，只能在本页管理；删除配置不影响已建好的群。
          </Typography.Paragraph>
        </div>
      ) : storesLoading && stores.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 48 }}>
          <Spin tip="加载门店中…" />
        </div>
      ) : (
        <StandardForm form={form} isEdit={false} fields={fields} />
      )}
    </Drawer>
  );
}
