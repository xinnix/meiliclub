import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, App as AntApp, Skeleton, Space } from 'antd';
import { SETTING_GROUPS, type SettingDomain, type SettingFieldView } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { useAuth } from '../../../shared/auth';
import type { LooseValue } from '../../../types/api';
import { SettingsContext, type SettingsContextValue } from '../../settings/components/useSettings';
import { SettingGroupCard } from '../../settings/components/SettingGroupCard';
import {
  applyPaymentFieldCopy,
  resolveBrandSharing,
  resolvePaymentMode,
  validatePaymentSave,
  visiblePaymentSections,
  type PaymentGroupKey,
} from '../../settings/payment-sections';
import type { Edits, GroupState, SettingSection } from '../../settings/types';
import {
  hasSetupPermission,
  setupGroupReadPermission,
  setupGroupUpdatePermission,
  type SetupFieldGroupSpec,
} from '../constants';

interface GroupMeta {
  key: string;
  label: string;
  description: string;
  domain: SettingDomain;
  kind: 'system' | 'business';
}

interface Props {
  specs: SetupFieldGroupSpec[];
  /** 步骤被前置锁定：强制只读展示 */
  locked?: boolean;
  /** 保存/清除成功后回调（刷新 setupStatus） */
  onSaved: () => void | Promise<void>;
}

/**
 * 初始化引导页内直填的平台参数编辑器：
 * 复用 SettingGroupCard 的字段渲染/密钥占位/保存确认条，自建轻量 SettingsContext
 * 只加载本步骤涉及的分组并按步骤字段清单裁剪，避免整页参数噪音。
 */
export const SetupGroupEditor = ({ specs, locked = false, onSaved }: Props) => {
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const { message } = AntApp.useApp();
  const { user } = useAuth();
  const [groups, setGroups] = useState<GroupState[]>([]);
  const [deniedGroups, setDeniedGroups] = useState<string[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [loading, setLoading] = useState(true);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);

  const specsKey = specs.map((s) => s.groupKey).join(',');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // 后端 settings.groups 只返回当前账号可读的分组（无权限的组不返回，也不报错）
      const metas: GroupMeta[] = await trpc.settings.groups.query();
      const metaMap = new Map(metas.map((m) => [m.key, m]));
      const requested = specsKey.split(',').filter(Boolean);
      const needBase = !requested.includes('base') && requested.includes('wecom');
      const fetchKeys = needBase ? [...requested, 'base'] : requested;
      const denied: string[] = [];
      const loaded = await Promise.all(
        fetchKeys.map(async (key) => {
          const meta = metaMap.get(key);
          if (!meta) {
            denied.push(key);
            return null;
          }
          const { fields } = await trpc.settings.getGroup.query({ group: key });
          return { ...meta, fields } as GroupState;
        }),
      );
      setDeniedGroups(denied);
      setGroups(loaded.filter((g): g is GroupState => Boolean(g)));
      const base = loaded.find((g) => g?.key === 'base');
      setPublicOrigin(base?.fields.find((f) => f.key === 'PUBLIC_API_URL')?.value ?? '');
      setEdits({});
    } catch (e) {
      setLoadError((e as Error)?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, [trpc, specsKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const setEdit = useCallback((key: string, value: string) => {
    setEdits((prev) => ({ ...prev, [key]: value }));
  }, []);

  const saveGroup = useCallback(
    async (groupKey: string) => {
      const group = groups.find((g) => g.key === groupKey);
      if (!group) return;
      const values: Record<string, string> = {};
      for (const field of group.fields) {
        if (field.derivedOnly) continue;
        if (edits[field.key] !== undefined) values[field.key] = edits[field.key];
      }
      const validationError = validatePaymentSave(groupKey, groups, edits);
      if (validationError) {
        message.error(validationError);
        return;
      }
      setSavingGroup(groupKey);
      try {
        const { fields } = await trpc.settings.saveGroup.mutate({ group: groupKey, values });
        setGroups((prev) => prev.map((g) => (g.key === groupKey ? { ...g, fields } : g)));
        if (groupKey === 'base') {
          setPublicOrigin(
            (fields as SettingFieldView[]).find((f) => f.key === 'PUBLIC_API_URL')?.value ?? '',
          );
        }
        setEdits((prev) => {
          const next = { ...prev };
          for (const key of Object.keys(values)) delete next[key];
          return next;
        });
        const needRestart = group.fields.some(
          (f) => f.requiresRestart && values[f.key] !== undefined,
        );
        message.success(
          needRestart
            ? `「${group.label}」已保存，含需重启 API 的项，请在重启 API 后生效`
            : `「${group.label}」已保存，改动即时生效`,
        );
        await onSaved();
      } catch (e) {
        message.error(`保存失败：${(e as Error)?.message ?? e}`);
      } finally {
        setSavingGroup(null);
      }
    },
    [groups, edits, trpc, message, onSaved],
  );

  const clearSetting = useCallback(
    async (groupKey: string, key: string) => {
      setSavingGroup(groupKey);
      try {
        const { fields } = await trpc.settings.saveGroup.mutate({
          group: groupKey,
          values: {},
          clearKeys: [key],
        });
        setGroups((prev) => prev.map((g) => (g.key === groupKey ? { ...g, fields } : g)));
        setEdits((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        message.success('已清除，恢复继承生效值');
        await onSaved();
      } catch (e) {
        message.error(`清除失败：${(e as Error)?.message ?? e}`);
      } finally {
        setSavingGroup(null);
      }
    },
    [trpc, message, onSaved],
  );

  const ctxValue = useMemo<SettingsContextValue>(
    () => ({
      groups,
      edits,
      loading,
      savingGroup,
      setEdit,
      saveGroup,
      clearSetting,
      reload: load,
      publicOrigin,
    }),
    [groups, edits, loading, savingGroup, setEdit, saveGroup, clearSetting, load, publicOrigin],
  );

  const rendered = useMemo(() => {
    const paymentMode = resolvePaymentMode(groups, edits);
    const brandSharing = resolveBrandSharing(groups, edits);
    return specs.map((spec): ReactNode => {
      const group = groups.find((g) => g.key === spec.groupKey);
      if (!group) {
        if (loading) return <Skeleton key={spec.groupKey} active />;
        const catalog = SETTING_GROUPS.find((g) => g.key === spec.groupKey);
        const label = catalog?.label ?? spec.groupKey;
        const domain = catalog?.domain ?? 'base';
        if (deniedGroups.includes(spec.groupKey)) {
          return (
            <Alert
              key={spec.groupKey}
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={`无权限查看「${label}」配置组`}
              description={`当前账号缺少 ${setupGroupReadPermission(domain)} 权限，无法在初始化引导中查看该组参数；请由管理员授予权限或到「平台参数」页处理。`}
            />
          );
        }
        return null;
      }
      const filteredFields = spec.fieldKeys
        ? group.fields.filter((f) => spec.fieldKeys!.includes(f.key))
        : group.fields;
      const paymentKey = spec.groupKey as PaymentGroupKey;
      const filtered: GroupState = spec.payment
        ? applyPaymentFieldCopy({ ...group, fields: filteredFields }, brandSharing)
        : { ...group, fields: filteredFields };
      const sections: SettingSection[] | undefined = spec.payment
        ? visiblePaymentSections(paymentKey, paymentMode, brandSharing)
        : undefined;
      const canEdit = hasSetupPermission(user, setupGroupUpdatePermission(group.domain));
      return (
        <SettingGroupCard
          key={spec.groupKey}
          group={filtered}
          sections={sections}
          readOnly={locked || !canEdit}
        />
      );
    });
  }, [specs, groups, edits, loading, deniedGroups, user, locked]);

  if (loadError) {
    return (
      <Alert
        type="error"
        showIcon
        message="加载平台参数失败"
        description={`${loadError}（可点击页面右上角「刷新」重试）`}
      />
    );
  }

  return (
    <SettingsContext.Provider value={ctxValue}>
      <Space direction="vertical" style={{ width: '100%' }} size={0}>
        {rendered}
      </Space>
    </SettingsContext.Provider>
  );
};
