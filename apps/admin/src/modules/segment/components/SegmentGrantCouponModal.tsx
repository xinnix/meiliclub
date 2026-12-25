import { Alert, Modal, Select, Space, Tag, Typography, App as AntApp } from 'antd';
import { useEffect, useState } from 'react';
import { useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface CouponTemplateOption {
  id: string;
  name: string;
  status: string;
  kind?: string;
}

interface GrantResult {
  granted: number;
  skipped: number;
  failReasons: string[];
}

/** 单批上限与后端 CouponGrantBatchInputSchema 对齐（userIds 1..500） */
const GRANT_CHUNK_SIZE = 500;

/**
 * 分群定向发券（复用 coupon.grantBatch，ADMIN_BATCH 通道）：
 * 只对「已归并小程序账号」的成员发券（segment.memberUserIds 物化，≤1 万），
 * 前端按 500/批分片调用并汇总发放/跳过数量。
 */
export function SegmentGrantCouponModal({
  open,
  segment,
  onClose,
}: {
  open: boolean;
  segment: { id: string; name: string; filterSpec: unknown } | null;
  onClose: () => void;
}) {
  const { message } = AntApp.useApp();
  const [templateId, setTemplateId] = useState<string | undefined>(undefined);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [granting, setGranting] = useState(false);
  const [result, setResult] = useState<GrantResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: templatesData } = useTrpcQuery<{ items: CouponTemplateOption[] }>(
    'coupon.template.getMany',
    { page: 1, limit: 100, where: { status: 'ACTIVE' } },
    { enabled: open },
  );

  useEffect(() => {
    if (!open || !segment) return;
    setTemplateId(undefined);
    setResult(null);
    setError(null);
    setUserIds([]);
    setTotal(0);
    setTruncated(false);
    let cancelled = false;
    (async () => {
      setLoadingMembers(true);
      try {
        const trpc = getTrpcClient() as LooseValue;
        const res = await trpc.segment.memberUserIds.query({
          filterSpec: segment.filterSpec,
        });
        if (cancelled) return;
        setUserIds(res.userIds ?? []);
        setTotal(res.total ?? 0);
        setTruncated(!!res.truncated);
      } catch (e) {
        if (!cancelled) setError(e?.message ?? '读取可发券成员失败');
      } finally {
        if (!cancelled) setLoadingMembers(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, segment?.id]);

  const grant = async () => {
    if (!templateId || !userIds.length || granting) return;
    setGranting(true);
    setError(null);
    setResult(null);
    try {
      const trpc = getTrpcClient() as LooseValue;
      let granted = 0;
      let skipped = 0;
      const failReasons: string[] = [];
      for (let i = 0; i < userIds.length; i += GRANT_CHUNK_SIZE) {
        const chunk = userIds.slice(i, i + GRANT_CHUNK_SIZE);
        const res = await trpc.coupon.grantBatch.mutate({
          templateId,
          userIds: chunk,
        });
        granted += res.granted ?? 0;
        skipped += res.skipped ?? 0;
        for (const r of res.results ?? []) {
          if (!r.ok && r.failReason && failReasons.length < 10) failReasons.push(r.failReason);
        }
      }
      setResult({ granted, skipped, failReasons: [...new Set(failReasons)] });
      message.success(`发券完成：成功 ${granted} 人，跳过 ${skipped} 人`);
    } catch (e) {
      setError(e?.message ?? '发券失败');
    } finally {
      setGranting(false);
    }
  };

  const templates = (templatesData?.items ?? []).filter((t) => t.status === 'ACTIVE');

  return (
    <Modal
      title={`定向发券：${segment?.name ?? ''}`}
      open={open}
      onCancel={onClose}
      onOk={grant}
      okText="确认发券"
      okButtonProps={{ disabled: !templateId || !userIds.length || granting }}
      confirmLoading={granting}
      destroyOnClose
      width={520}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          仅向「已归并小程序账号」的命中成员发放优惠券（企微外部联系人无法直接收券）。
        </Typography.Text>
        <Space size={8} wrap>
          <Tag color="purple">可发券成员 {total} 人</Tag>
          {loadingMembers && <Tag>读取中…</Tag>}
          {truncated && <Tag color="orange">超出 1 万上限，将只发放前 {userIds.length} 人</Tag>}
        </Space>
        {!loadingMembers && total === 0 && (
          <Alert type="info" showIcon message="该分群暂无可发券成员（需先归并小程序账号）" />
        )}
        <Select
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          placeholder="选择启用中的优惠券模板"
          value={templateId}
          onChange={setTemplateId}
          options={templates.map((t) => ({ value: t.id, label: t.name }))}
        />
        {error && <Alert type="error" showIcon message={error} />}
        {result && (
          <Alert
            type={result.granted > 0 ? 'success' : 'warning'}
            showIcon
            message={`成功 ${result.granted} 人，跳过 ${result.skipped} 人`}
            description={
              result.failReasons.length ? (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {result.failReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
      </Space>
    </Modal>
  );
}
