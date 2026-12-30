import { useEffect, useMemo, useState } from 'react';
import { App, Button, Checkbox, Drawer, Input, Select, Space, Tooltip, Typography } from 'antd';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import { useProfitSharingEngineStatus } from '../../settlement/useProfitSharingEngineStatus';
import type { LooseValue } from '../../../types/api';

interface BindCandidates {
  stores: { id: string; name: string; code?: string | null }[];
  dealers: { id: string; name: string; level?: string | null }[];
}

interface BindFormState {
  ownerType: 'STORE' | 'DEALER';
  targetId: string;
  isDirectOperated: boolean;
  subMchid: string;
  merchantFullName: string;
  merchantShortname: string;
  brandStoreJoined: boolean;
}

const EMPTY_BIND_FORM: BindFormState = {
  ownerType: 'STORE',
  targetId: '',
  isDirectOperated: false,
  subMchid: '',
  merchantFullName: '',
  merchantShortname: '',
  brandStoreJoined: false,
};

export interface MerchantBindTarget {
  ownerType: 'STORE' | 'DEALER';
  targetId: string;
  targetLabel?: string;
}

export interface MerchantBindDrawerProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  /** 固定主体与目标（如门店详情页 / 经销商详情抽屉入口） */
  lockTarget?: MerchantBindTarget;
}

function errMsg(e: unknown, fallback: string): string {
  return (e as { message?: string })?.message || fallback;
}

/**
 * 绑定已有特约商户 / 标记直营 抽屉（商户进件台账、门店详情页、经销商字典详情共用）。
 * 复用既有特约商户号 sub_mchid，无需重复发起微信 apply4sub 进件。
 */
export function MerchantBindDrawer({
  open,
  onClose,
  onSuccess,
  lockTarget,
}: MerchantBindDrawerProps) {
  const { message } = App.useApp();
  const [bindSubmitting, setBindSubmitting] = useState(false);
  const [bindForm, setBindForm] = useState<BindFormState>(EMPTY_BIND_FORM);
  const [candidates, setCandidates] = useState<BindCandidates>({ stores: [], dealers: [] });
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  // 普通服务商分账模式隐藏连锁品牌工具箱相关 UI；加载中/无权限时按品牌分账兼容处理
  const engineStatusQuery = useProfitSharingEngineStatus();
  const brandSharingEnabled = engineStatusQuery.data?.brandSharingEnabled !== false;

  const lockOwnerType = lockTarget?.ownerType;
  const lockTargetId = lockTarget?.targetId;

  useEffect(() => {
    if (!open) return;
    setBindForm({
      ...EMPTY_BIND_FORM,
      ownerType: lockOwnerType ?? 'STORE',
      targetId: lockTargetId ?? '',
    });
    if (lockOwnerType && lockTargetId) return;
    (trpc.merchant as LooseValue).bindCandidates
      .query()
      .then((res: BindCandidates) => setCandidates(res))
      .catch(() => message.error('加载门店/经销商候选失败'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockOwnerType, lockTargetId]);

  const locked = Boolean(lockOwnerType && lockTargetId);
  const ownerType = locked ? lockOwnerType! : bindForm.ownerType;
  const targetId = locked ? lockTargetId! : bindForm.targetId;
  const isDirectOperated = ownerType === 'STORE' ? bindForm.isDirectOperated : false;

  const doBindExisting = async () => {
    if (!targetId) {
      message.warning(ownerType === 'STORE' ? '请选择门店' : '请选择经销商');
      return;
    }
    const payload: Record<string, unknown> = {
      ownerType,
      isDirectOperated,
      merchantFullName: bindForm.merchantFullName.trim() || undefined,
      merchantShortname: bindForm.merchantShortname.trim() || undefined,
    };
    if (ownerType === 'STORE') {
      payload.storeId = targetId;
      payload.brandStoreJoined = brandSharingEnabled
        ? !isDirectOperated && bindForm.brandStoreJoined
        : false;
    } else {
      payload.dealerId = targetId;
    }
    if (!isDirectOperated) {
      payload.subMchid = bindForm.subMchid.trim();
    }
    setBindSubmitting(true);
    try {
      await (trpc.merchant as LooseValue).bindExisting.mutate(payload);
      message.success('商户绑定已保存');
      onClose();
      queryClient.invalidateQueries();
      onSuccess?.();
    } catch (e) {
      message.error(errMsg(e, '绑定失败'));
    } finally {
      setBindSubmitting(false);
    }
  };

  return (
    <Drawer
      title="绑定已有特约商户 / 标记直营"
      placement="right"
      open={open}
      onClose={onClose}
      width={640}
      destroyOnClose
      extra={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={bindSubmitting} onClick={() => void doBindExisting()}>
            保存绑定
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Tooltip title="技术说明：复用既有特约商户号 sub_mchid，无需重复发起微信 apply4sub 进件">
          <Typography.Text type="secondary">
            跨品牌复用提示：同一营业执照只需向服务商进件一次；进入其他品牌商城时，直接在此绑定已有特约商户号，切勿重复发起进件申请。
          </Typography.Text>
        </Tooltip>
        {locked ? (
          <Typography.Text>
            绑定主体：{lockOwnerType === 'STORE' ? '门店' : '经销商'} ·{' '}
            {lockTarget?.targetLabel || lockTargetId}
          </Typography.Text>
        ) : (
          <>
            <Select
              style={{ width: '100%' }}
              value={bindForm.ownerType}
              onChange={(nextOwnerType: 'STORE' | 'DEALER') =>
                setBindForm((prev) => ({
                  ...prev,
                  ownerType: nextOwnerType,
                  targetId: '',
                  isDirectOperated: nextOwnerType === 'STORE' ? prev.isDirectOperated : false,
                }))
              }
              options={[
                { value: 'STORE', label: '门店' },
                { value: 'DEALER', label: '经销商' },
              ]}
            />
            <Select
              style={{ width: '100%' }}
              showSearch
              optionFilterProp="label"
              placeholder={bindForm.ownerType === 'STORE' ? '选择门店' : '选择经销商'}
              value={bindForm.targetId || undefined}
              onChange={(nextTargetId: string) =>
                setBindForm((prev) => ({ ...prev, targetId: nextTargetId }))
              }
              options={
                bindForm.ownerType === 'STORE'
                  ? candidates.stores.map((s) => ({
                      value: s.id,
                      label: s.code ? `${s.name}（${s.code}）` : s.name,
                    }))
                  : candidates.dealers.map((d) => ({
                      value: d.id,
                      label: `${d.name}${d.level ? `（${d.level}）` : ''}`,
                    }))
              }
            />
          </>
        )}
        {ownerType === 'STORE' && (
          <Checkbox
            checked={bindForm.isDirectOperated}
            onChange={(e) =>
              setBindForm((prev) => ({ ...prev, isDirectOperated: e.target.checked }))
            }
          >
            标记为品牌直营店（品牌子公司同主体，共用品牌商户号，无需独立进件、无需分账）
          </Checkbox>
        )}
        {!isDirectOperated && (
          <>
            <Input
              placeholder="已有特约商户号（纯数字）"
              value={bindForm.subMchid}
              onChange={(e) => setBindForm((prev) => ({ ...prev, subMchid: e.target.value }))}
            />
            <Input
              placeholder="商户全称（营业执照全称；添加分账接收方时必填，须与微信登记全称一致）"
              value={bindForm.merchantFullName}
              onChange={(e) =>
                setBindForm((prev) => ({ ...prev, merchantFullName: e.target.value }))
              }
            />
            <Input
              placeholder="商户简称（选填）"
              value={bindForm.merchantShortname}
              onChange={(e) =>
                setBindForm((prev) => ({ ...prev, merchantShortname: e.target.value }))
              }
            />
          </>
        )}
        {brandSharingEnabled && ownerType === 'STORE' && !isDirectOperated && (
          <Checkbox
            checked={bindForm.brandStoreJoined}
            onChange={(e) =>
              setBindForm((prev) => ({ ...prev, brandStoreJoined: e.target.checked }))
            }
          >
            已通过连锁品牌工具箱加入本品牌（免加分账接收方）
          </Checkbox>
        )}
      </Space>
    </Drawer>
  );
}
