import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { message } from 'antd';
import type { SettingDomain, SettingFieldView } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { Edits, GroupState } from '../types';
import { validatePaymentSave } from '../payment-sections';
import { SettingsContext, type SettingsContextValue } from './useSettings';
import type { LooseValue } from '../../../types/api';

/**
 * 平台参数数据层（加载/编辑/保存），供 SettingsLayout 复用（加载全部可读分组）。
 * 前端不做权限裁剪——后端 settings.groups 只返回当前账号可读的分组。
 */
export const SettingsStateProvider = ({ children }: { children: ReactNode }) => {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const [groups, setGroups] = useState<GroupState[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [loading, setLoading] = useState(true);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 后端按配置域返回当前账号可读的分组（无权限的组不返回，也不报错）
      const allMetas: Array<{
        key: string;
        label: string;
        description: string;
        domain: SettingDomain;
        kind: 'system' | 'business';
      }> = await trpcClient.settings.groups.query();
      const loaded: GroupState[] = await Promise.all(
        allMetas.map(async (g) => {
          const { fields } = await trpcClient.settings.getGroup.query({ group: g.key });
          return { ...g, fields };
        }),
      );
      setGroups(loaded);
      const baseFields = loaded.find((g) => g.key === 'base')?.fields ?? [];
      setPublicOrigin(baseFields.find((f) => f.key === 'PUBLIC_API_URL')?.value ?? '');
      setEdits({});
    } catch (e) {
      message.error(`加载平台参数失败：${e?.message ?? e}`);
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    load();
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
        if (edits[field.key] !== undefined) {
          values[field.key] = edits[field.key];
        }
      }
      const validationError = validatePaymentSave(groupKey, groups, edits);
      if (validationError) {
        message.error(validationError);
        return;
      }
      setSavingGroup(groupKey);
      try {
        const { fields } = await trpcClient.settings.saveGroup.mutate({ group: groupKey, values });
        setGroups((prev) => prev.map((g) => (g.key === groupKey ? { ...g, fields } : g)));
        if (groupKey === 'base') {
          setPublicOrigin(
            fields.find((f: SettingFieldView) => f.key === 'PUBLIC_API_URL')?.value ?? '',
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
      } catch (e) {
        message.error(`保存失败：${e?.message ?? e}`);
      } finally {
        setSavingGroup(null);
      }
    },
    [groups, edits, trpcClient],
  );

  /** 清除已存配置值：saveGroup 空 values + clearKeys；成功后用返回视图就地刷新该组 */
  const clearSetting = useCallback(
    async (groupKey: string, key: string) => {
      setSavingGroup(groupKey);
      try {
        const { fields } = await trpcClient.settings.saveGroup.mutate({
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
      } catch (e) {
        message.error(`清除失败：${e?.message ?? e}`);
      } finally {
        setSavingGroup(null);
      }
    },
    [trpcClient],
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

  return <SettingsContext.Provider value={ctxValue}>{children}</SettingsContext.Provider>;
};
