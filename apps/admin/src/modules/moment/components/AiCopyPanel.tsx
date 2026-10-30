import { useState } from 'react';
import { App as AntApp, Button, Card, Form, Input, Space, Spin, Tag, Typography } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form/Form';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { usePhaseHint } from '../../../shared/hooks/usePhaseHint';

/** AI 文案等待的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const COPY_PHASES = ['正在阅读营销主题…', '正在起草 3 版文案…', '正在调整语气与排版…'];

/**
 * AI 朋友圈文案生成面板（StandardForm custom 字段）
 * 独立组件：StandardForm 的 render 是普通函数不能用 hooks，面板自持 loading/选中态；
 * 用 Form.useWatch 取表单内 purpose/productId，生成结果点选后 setFieldValue 回填 content。
 * 红线：AI 只产内容建议，无任何发送动作；挑选回填由运营完成。
 */
export function AiCopyPanel({ form }: { form: FormInstance }) {
  const { message } = AntApp.useApp();
  const purpose = Form.useWatch('purpose', form);
  const productId = Form.useWatch('productId', form);
  const [loading, setLoading] = useState(false);
  const [variants, setVariants] = useState<string[]>([]);
  const [imageHint, setImageHint] = useState<string | undefined>(undefined);
  const copyPhase = usePhaseHint(loading, COPY_PHASES);

  async function handleGenerate() {
    if (!purpose?.trim()) {
      message.warning('请先填写「营销目的/主题」，AI 将据此生成文案');
      return;
    }
    setLoading(true);
    setVariants([]);
    setImageHint(undefined);
    try {
      const trpcClient = getTrpcClient();
      const res = await trpcClient.moment.generateCopy.mutate({
        data: { purpose: purpose.trim(), productId: productId || undefined },
      });
      setVariants(res.variants);
      setImageHint(res.imageHint);
      if (res.variants.length === 0) message.warning('未生成有效文案，请重试');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '生成失败');
    } finally {
      setLoading(false);
    }
  }

  function handlePick(text: string) {
    form.setFieldValue('content', text);
    message.success('已回填到「朋友圈文案」，可继续修改');
  }

  return (
    <Card
      size="small"
      title={
        <Space size={6}>
          <RobotOutlined />
          <span>AI 生成文案</span>
        </Space>
      }
      styles={{ body: { padding: 12 } }}
    >
      <Space.Compact style={{ width: '100%' }}>
        <Button type="primary" ghost loading={loading} onClick={handleGenerate}>
          {loading ? '生成中…' : variants.length > 0 ? '重新生成' : '生成 3 版文案'}
        </Button>
        <Input
          readOnly
          value={
            imageHint
              ? `配图建议：${imageHint}`
              : '基于「营销目的/主题」与关联商品生成，生成后点选回填'
          }
          style={{ color: '#8c8c8c' }}
        />
      </Space.Compact>
      {loading && (
        <div style={{ textAlign: 'center', padding: 16 }}>
          <Spin tip={copyPhase || 'AI 正在撰写…'} />
        </div>
      )}
      {variants.map((text, i) => (
        <Card
          key={i}
          size="small"
          style={{ marginTop: 8 }}
          title={<Tag color="blue">版本 {i + 1}</Tag>}
          extra={<a onClick={() => handlePick(text)}>使用此版本</a>}
        >
          <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
            {text}
          </Typography.Paragraph>
        </Card>
      ))}
    </Card>
  );
}
