import { useEffect, useMemo, useState } from 'react';
import { Alert, App as AntApp, Select, Space, Spin, Tag, Typography } from 'antd';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';

export interface CandidateChat {
  chatId: string;
  name: string;
  owner: string | null;
  ownerName: string | null;
  memberCount: number;
  customerCount: number;
  createTime: number | null;
}

interface CandidateChatsResponse {
  storeId: string;
  storeName: string;
  staffUserids: string[];
  staffSummary: { activeCount: number; boundCount: number; unboundCount: number };
  staff: Array<{ name: string; wecomUserid: string }>;
  chats: CandidateChat[];
}

interface CandidateChatSelectorProps {
  storeId?: string;
  value?: string[];
  onChange?: (ids: string[]) => void;
  disabled?: boolean;
}

export const MAX_SEED_CHATS = 5;

/**
 * 门店种子群选择器：
 * 选门店后拉取该门店在职员工（企微已绑定 userid）名下的客户群，勾选 1~5 个作种子群。
 * 同时展示在职员工企微绑定统计，提示总部建种子群时拉哪些员工入群。
 */
export function CandidateChatSelector({
  storeId,
  value,
  onChange,
  disabled,
}: CandidateChatSelectorProps) {
  const { message } = AntApp.useApp();
  // 以 storeId 为键保存响应：切换门店瞬间即进入 loading（无需在 effect 内同步 setState）
  const [result, setResult] = useState<{
    storeId: string;
    data?: CandidateChatsResponse;
    error?: string;
  } | null>(null);
  const selected = useMemo(() => value ?? [], [value]);

  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    getTrpcClient()
      .storeGroupCode.listCandidateChats.query({ storeId })
      .then((res: CandidateChatsResponse) => {
        if (!cancelled) setResult({ storeId, data: res });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setResult({
            storeId,
            error: err instanceof Error ? err.message : '拉取门店客户群失败',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const matched = result && result.storeId === storeId ? result : null;
  const loading = Boolean(storeId) && !matched;
  const data = matched?.data ?? null;
  const error = matched?.error ?? null;

  const options = useMemo(() => {
    const fromCandidates = (data?.chats ?? []).map((c) => ({
      value: c.chatId,
      label: `${c.name || c.chatId}（群主 ${c.ownerName ?? c.owner ?? '未知'} · 群成员 ${c.memberCount} 人 / 客户 ${c.customerCount} 人）`,
    }));
    const known = new Set(fromCandidates.map((o) => o.value));
    const fallback = selected
      .filter((id) => !known.has(id))
      .map((id) => ({ value: id, label: `已选群 ${id}（当前未在候选中）` }));
    return [...fromCandidates, ...fallback];
  }, [data, selected]);

  if (!storeId) {
    return (
      <Typography.Text type="secondary">请先选择门店，再拉取该门店员工名下的客户群</Typography.Text>
    );
  }

  return (
    <Space direction="vertical" size={8} style={{ width: '100%' }}>
      {loading && (
        <div style={{ padding: 8 }}>
          <Spin size="small" />{' '}
          <Typography.Text type="secondary">正在拉取门店客户群…</Typography.Text>
        </div>
      )}
      {error && <Alert type="error" showIcon message={error} />}
      {data && (
        <Alert
          type={data.staffSummary.unboundCount > 0 ? 'warning' : 'info'}
          showIcon
          message={
            <span>
              在职 {data.staffSummary.activeCount} 人，已绑定企微 userid{' '}
              {data.staffSummary.boundCount} 人
              {data.staffSummary.unboundCount > 0 && (
                <>
                  ，未绑定 {data.staffSummary.unboundCount} 人（未绑定员工不会被拉入可选群，请先在
                  「组织与权限 → 员工」配对企微）
                </>
              )}
            </span>
          }
          description={
            data.staff.length > 0 ? (
              <Space size={[4, 4]} wrap>
                <Typography.Text type="secondary">建种子群建议拉入：</Typography.Text>
                {data.staff.map((m) => (
                  <Tag key={m.wecomUserid}>{`${m.name}（${m.wecomUserid}）`}</Tag>
                ))}
              </Space>
            ) : undefined
          }
        />
      )}
      <Select
        mode="multiple"
        showSearch
        allowClear
        disabled={disabled || loading}
        loading={loading}
        value={selected}
        options={options}
        optionFilterProp="label"
        placeholder="勾选 1~5 个客户群作种子群（满员后企微自动新建群）"
        onChange={(vals: string[]) => {
          if (vals.length > MAX_SEED_CHATS) {
            message.warning(`最多选择 ${MAX_SEED_CHATS} 个种子群`);
            return;
          }
          onChange?.(vals);
        }}
      />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        已选 {selected.length} / {MAX_SEED_CHATS}{' '}
        个种子群；种子群须由总部提前在企业微信建好并拉入门店在职员工。
      </Typography.Text>
    </Space>
  );
}
