import { Alert, Card, Divider, Space, Tag, Typography } from 'antd';
import type { ProfitSharingEngineStatus } from '@meiliclub/shared';
import { PROFIT_SHARING_DISABLED_HINT, PROFIT_SHARING_PAYEE_HINT } from '../constants';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';

function disabledReason(status: ProfitSharingEngineStatus): string {
  if (!status.enabled) {
    return '总开关 PROFIT_SHARING_ENABLED 未开启。该开关同时控制下单冻结标识与引擎执行，关闭时引擎零外呼。';
  }
  if (!status.partnerMode) {
    return `当前 WX_PAY_MODE=${status.wxPayMode}，真实分账仅在服务商模式（partner）下可用。`;
  }
  if (!status.partnerClientReady) {
    return '服务商支付客户端未就绪：请检查服务商商户号、API 证书/密钥与平台证书配置。';
  }
  return '';
}

/** 真实分账引擎状态条：开关 / 支付模式 / 过售后期 / 重试上限 / 账单任务 */
export function ProfitSharingEngineStatusCard() {
  const query = useProfitSharingEngineStatus();
  const status = query.data;
  const ready = status?.effectiveEnabled === true;

  return (
    <Card size="small" loading={query.isLoading} style={{ marginBottom: 16 }}>
      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="引擎状态加载失败"
          description="无法读取真实分账引擎状态，请检查网络或权限后重试。"
          style={{ marginBottom: 12 }}
        />
      )}
      {status && (
        <>
          <Space wrap split={<Divider type="vertical" />} size={12}>
            <Tag color={ready ? 'success' : 'default'}>
              {ready ? '真实分账已启用' : '真实分账未启用'}
            </Tag>
            <span>
              总开关：
              <Typography.Text strong>{status.enabled ? '开启' : '关闭'}</Typography.Text>
            </span>
            <span>
              支付模式：
              <Typography.Text strong>{status.wxPayMode || '未配置'}</Typography.Text>（
              {status.partnerMode ? '服务商' : '非服务商'}）
            </span>
            <span>
              服务商客户端：
              <Typography.Text strong type={status.partnerClientReady ? 'success' : 'danger'}>
                {status.partnerClientReady ? '就绪' : '未就绪'}
              </Typography.Text>
            </span>
            <span>
              过售后期：
              <Typography.Text strong>{status.afterSaleDays}</Typography.Text> 天
            </span>
            <span>
              最大重试：
              <Typography.Text strong>{status.maxRetry}</Typography.Text> 次
            </span>
            <span>
              每日账单任务：
              <Typography.Text strong>{status.billEnabled ? '开启' : '关闭'}</Typography.Text>
            </span>
          </Space>
          <div style={{ marginTop: 8 }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {PROFIT_SHARING_PAYEE_HINT}
            </Typography.Text>
          </div>
          {!ready && (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 12 }}
              message={PROFIT_SHARING_DISABLED_HINT}
              description={disabledReason(status)}
            />
          )}
        </>
      )}
    </Card>
  );
}
