import { useCallback, useEffect, useState } from 'react';
import { App as AntApp, DatePicker, Modal, Space, Statistic, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../../types/api';

interface StatisticResult {
  clickLinkCustomerCnt: number;
  newCustomerCnt: number;
}

interface AcquisitionStatisticModalProps {
  open: boolean;
  link: { id: string; linkName: string; campaignName?: string | null } | null;
  onClose: () => void;
}

/** 统计弹窗：默认近 7 天；校验 ≤30 天且不早于 180 天前（后端二次校验） */
export function AcquisitionStatisticModal({ open, link, onClose }: AcquisitionStatisticModalProps) {
  const { message } = AntApp.useApp();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(6, 'day'), dayjs()]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StatisticResult | null>(null);

  const query = useCallback(
    async (start: Dayjs, end: Dayjs) => {
      if (!link) return;
      setLoading(true);
      try {
        const res = (await (getTrpcClient() as LooseValue).acquisitionLink.statistic.query({
          id: link.id,
          startDate: start.format('YYYY-MM-DD'),
          endDate: end.format('YYYY-MM-DD'),
        })) as StatisticResult;
        setResult(res);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '查询统计失败');
      } finally {
        setLoading(false);
      }
    },
    [link, message],
  );

  useEffect(() => {
    if (!open || !link) return;
    const initial: [Dayjs, Dayjs] = [dayjs().subtract(6, 'day'), dayjs()];
    setRange(initial);
    setResult(null);
    void query(initial[0], initial[1]);
  }, [open, link, query]);

  return (
    <Modal
      title={`链接统计 · ${link?.campaignName || link?.linkName || ''}`}
      open={open}
      onCancel={onClose}
      footer={null}
      width={560}
      destroyOnClose
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space wrap>
          <Typography.Text>统计区间</Typography.Text>
          <DatePicker.RangePicker
            value={range}
            allowClear={false}
            disabledDate={(d) =>
              d.isBefore(dayjs().subtract(179, 'day'), 'day') || d.isAfter(dayjs(), 'day')
            }
            onChange={(vals) => {
              if (!vals?.[0] || !vals[1]) return;
              if (vals[1].diff(vals[0], 'day') >= 30) {
                message.warning('统计区间不能超过 30 天');
                return;
              }
              const next: [Dayjs, Dayjs] = [vals[0], vals[1]];
              setRange(next);
              void query(next[0], next[1]);
            }}
          />
          <Typography.Text type="secondary">≤30 天，仅可查最近 180 天</Typography.Text>
        </Space>
        <Space size={48}>
          <Statistic
            title="点击链接客户数"
            loading={loading}
            value={result?.clickLinkCustomerCnt ?? 0}
          />
          <Statistic title="新增客户数" loading={loading} value={result?.newCustomerCnt ?? 0} />
        </Space>
      </Space>
    </Modal>
  );
}
