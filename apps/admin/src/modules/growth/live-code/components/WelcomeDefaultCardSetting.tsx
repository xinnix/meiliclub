import { useEffect, useState } from 'react';
import { Alert, App as AntApp, Button, Card, Input, Typography } from 'antd';
import type { WelcomeCardConfig } from '@meiliclub/shared';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import { WelcomeCardValueInput } from './WelcomeCardValueInput';

/**
 * 全局默认欢迎语设置卡（活码列表同页）：
 * 直加（扫销售名片/搜索等，无活码归因）客户加好友时随欢迎语发送的卡型兜底。
 * 未配置 = 沿用「全局默认福利策略」（isWelcomeDefault）发券卡；显式配置（含 NONE）才覆盖。
 * 落点 SystemSetting WELCOME_DEFAULT_CARD（JSON）+ WELCOME_SKIN_CARD_COVER_URL，保存后实时生效。
 */
export function WelcomeDefaultCardSetting() {
  const { message } = AntApp.useApp();
  const [card, setCard] = useState<WelcomeCardConfig | null>(null);
  const [skinCoverUrl, setSkinCoverUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getTrpcClient()
      .liveCode.getWelcomeDefault.query()
      .then((res: { card: WelcomeCardConfig | null; skinCoverUrl: string | null }) => {
        setCard(res.card ?? null);
        setSkinCoverUrl(res.skinCoverUrl ?? '');
      })
      .catch(() => message.error('全局默认欢迎语读取失败'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSave() {
    if (card?.kind === 'PRODUCT' && !card.productId) {
      message.error('商品卡必须选择商品');
      return;
    }
    setSaving(true);
    try {
      await getTrpcClient().liveCode.saveWelcomeDefault.mutate({
        card,
        skinCoverUrl: skinCoverUrl.trim() || null,
      });
      message.success('已保存，加好友欢迎语实时生效');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card
      title="全局默认欢迎语"
      size="small"
      loading={loading}
      style={{ margin: '16px 24px 0' }}
      extra={
        <Button type="primary" size="small" loading={saving} onClick={handleSave}>
          保存
        </Button>
      }
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        直加客户（扫销售名片 / 搜索添加，无活码归因）加好友时随欢迎语发送的小程序卡片（单卡）。
        未配置 = 沿用「全局默认福利策略」发券卡；显式选择（含「纯文本」）即覆盖。
      </Typography.Paragraph>
      <div style={{ maxWidth: 420 }}>
        <WelcomeCardValueInput
          value={card}
          onChange={setCard}
          unsetPlaceholder="未配置（沿用全局默认福利策略发券卡）"
        />
      </div>
      {card?.kind === 'COUPON' && (
        <Alert
          style={{ marginTop: 8 }}
          type="info"
          showIcon
          message="券发放走「营销策略」中标记为默认欢迎福利的策略（券模板、上限、防双发在策略侧配置）；无该策略时降级纯文本"
        />
      )}
      {card?.kind === 'SKIN' && (
        <Input
          style={{ marginTop: 8, maxWidth: 420 }}
          placeholder="测肤卡封面图 URL（留空用内置默认封面；建议 520×416、≤1MB）"
          value={skinCoverUrl}
          onChange={(e) => setSkinCoverUrl(e.target.value)}
          allowClear
        />
      )}
      {card?.kind === 'PRODUCT' && !card.productId && (
        <Alert
          style={{ marginTop: 8 }}
          type="warning"
          showIcon
          message="商品卡必须选择商品（保存校验存在，发放时校验在售，下架自动降级纯文本）"
        />
      )}
    </Card>
  );
}
