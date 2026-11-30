import { useEffect, useState } from 'react';
import { Alert, Modal, Space, Typography } from 'antd';
import type { CampaignPrecheckReport } from '@meiliclub/shared';
import { useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import type { LooseValue } from '../../../types/api';

/** 预检结果（campaign.precheck）：数字面板 + 归属分布 + warnings（频控为估算值如实标注） */
export const CampaignPrecheckModal = ({
  open,
  campaignId,
  campaignName,
  onClose,
}: {
  open: boolean;
  campaignId: string | null;
  campaignName: string;
  onClose: () => void;
}) => {
  const [report, setReport] = useState<CampaignPrecheckReport | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const precheck = useTrpcMutation<LooseValue>('campaign.precheck', {
    onSuccess: (data) => {
      setReport(data.report);
      setWarnings(data.warnings ?? []);
    },
  });

  useEffect(() => {
    if (open && campaignId) {
      setReport(null);
      setWarnings([]);
      precheck.mutate({ id: campaignId });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, campaignId]);

  const stat = (label: string, value: number | '—', hint?: string) => (
    <div key={label} style={{ flex: 1, textAlign: 'center' }}>
      <div style={{ fontSize: 24, fontWeight: 600 }}>{value}</div>
      <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>{label}</div>
      {hint && <div style={{ color: 'rgba(0,0,0,0.35)', fontSize: 11 }}>{hint}</div>}
    </div>
  );

  return (
    <Modal title={`预检：${campaignName}`} open={open} onCancel={onClose} footer={null} width={640}>
      {precheck.isPending && <Typography.Text type="secondary">预检中…</Typography.Text>}
      {precheck.isError && (
        <Alert type="error" message={(precheck.error as LooseValue)?.message || '预检失败'} />
      )}
      {report && (
        <Space direction="vertical" style={{ width: '100%' }} size={16}>
          <div
            style={{ display: 'flex', background: '#fafafa', borderRadius: 8, padding: '16px 8px' }}
          >
            {stat('分群总人数', report.totalCount)}
            {stat('群发可达', report.reachableCount, '有企微关系且有归属')}
            {stat('频控跳过(估算)', report.freqSkipEstimate, '近 N 天已群发过')}
            {stat('预计送入', report.estimatedSend, '进入企微群发任务')}
          </div>

          {warnings.length > 0 && (
            <Space direction="vertical" style={{ width: '100%' }} size={4}>
              {warnings.map((w, i) => (
                <Alert key={i} type="warning" showIcon message={w} />
              ))}
            </Space>
          )}

          {report.byOwner.length > 0 && (
            <div>
              <Typography.Text strong>按归属销售分布（可达口径）</Typography.Text>
              <div style={{ marginTop: 8, maxHeight: 200, overflowY: 'auto' }}>
                {report.byOwner.map((o) => (
                  <div
                    key={o.ownerEmployeeId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '4px 0',
                      borderBottom: '1px solid #f0f0f0',
                    }}
                  >
                    <span>{o.ownerName ?? o.ownerEmployeeId}</span>
                    <span>{o.count} 人</span>
                  </div>
                ))}
              </div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                企微群发任务按「客户最后互动成员」路由，任务可能出现在非归属销售的企微客户端（官方机制）。
              </Typography.Text>
            </div>
          )}

          <Alert
            type="info"
            showIcon
            message="到点后系统创建企微群发任务；任务创建 ≠ 消息发送，成员需在企微客户端确认后才发送。"
          />
        </Space>
      )}
    </Modal>
  );
};
