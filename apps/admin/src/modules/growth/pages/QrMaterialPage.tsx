import { useMemo, useState } from 'react';
import { Alert, Button, Card, Form, Input, message, Select, Space, Typography } from 'antd';
import { DownloadOutlined, QrcodeOutlined } from '@ant-design/icons';
import { useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 增长物料：带参小程序码生成（工具页，非 CRUD，豁免 StandardListPage；
 * 先例：SessionChatPage / CallbackUrlBox）。即生成即下载，不落库。
 * 注意：page 须为已发布小程序版本中的页面，体验版需先发布体验版并选中。
 */

const TARGET_OPTIONS = [
  { value: 'PACKAGE_CARD', label: '包裹卡（落抖音订单核销页）' },
  { value: 'HOME', label: '首页' },
];

interface GenerateResult {
  base64: string;
  scene: string;
  page: string;
}

export function QrMaterialPage() {
  const embedded = useIsEmbedded();
  const [form] = Form.useForm();
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);

  async function handleGenerate() {
    const values = await form.validateFields();
    setGenerating(true);
    setResult(null);
    try {
      const res = await trpcClient.material.generateQr.mutate(values);
      setResult(res as GenerateResult);
    } catch (error) {
      message.error(error?.message || '生成失败，请检查企微配置');
    } finally {
      setGenerating(false);
    }
  }

  function handleDownload() {
    if (!result) return;
    // data URL → Blob 下载（打印建议 ≥600px 尺寸物料）
    const byteStr = atob(result.base64);
    const bytes = new Uint8Array(byteStr.length);
    for (let i = 0; i < byteStr.length; i++) bytes[i] = byteStr.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const campaign = form.getFieldValue('campaign') || 'wxcode';
    a.href = url;
    a.download = `wxcode-${campaign}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ padding: embedded ? 0 : 24 }}>
      <Card title="带参小程序码生成" style={{ maxWidth: 720 }}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="生成的码落地到已发布的小程序页面；page 必须存在于线上版本，体验版需对应发布。"
        />
        <Form form={form} layout="vertical" initialValues={{ target: 'PACKAGE_CARD' }}>
          <Form.Item name="target" label="物料目标" rules={[{ required: true }]}>
            <Select options={TARGET_OPTIONS} />
          </Form.Item>
          <Form.Item
            name="campaign"
            label="活动标识"
            tooltip="用于渠道归因（如 douyin0521），随码写入 scene；同一活动复用同一标识便于统计"
            rules={[
              { required: true, message: '请输入活动标识' },
              {
                pattern: /^[a-zA-Z0-9_-]{1,16}$/,
                message: '仅限字母/数字/下划线/中划线，最多 16 字符',
              },
            ]}
          >
            <Input placeholder="如 douyin0521" maxLength={16} allowClear />
          </Form.Item>
          <Form.Item>
            <Button
              type="primary"
              icon={<QrcodeOutlined />}
              loading={generating}
              onClick={handleGenerate}
            >
              生成小程序码
            </Button>
          </Form.Item>
        </Form>

        {result && (
          <Card
            type="inner"
            title="生成结果"
            extra={
              <Button icon={<DownloadOutlined />} onClick={handleDownload}>
                下载 PNG
              </Button>
            }
          >
            <Space direction="vertical" size="small" style={{ width: '100%' }}>
              <img
                src={`data:image/png;base64,${result.base64}`}
                alt="小程序码"
                style={{ width: 260, height: 260 }}
              />
              <Typography.Text type="secondary">
                scene: {result.scene} · page: {result.page}
              </Typography.Text>
              <Typography.Text type="secondary">
                打印建议：包裹卡物料输出尺寸不小于 3×3 cm，扫码距离 10cm 内可识别。
              </Typography.Text>
            </Space>
          </Card>
        )}
      </Card>
    </div>
  );
}
