import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { message } from 'antd';
import type { SettingFieldView } from '@wesale/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { Edits, GroupState } from '../types';
import { SettingsContext, type SettingsContextValue } from './useSettings';
import type { LooseValue } from '../../../types/api';

/**
 * 平台参数数据层（加载/编辑/保存），供两个布局复用：
 * - SettingsLayout（平台参数页，加载全部可读分组）
 * - KfSettingsStandalonePage（客服设置独立页，groupKeys 裁剪到 kf + base）
 * 前端不做权限裁剪——后端 settings.groups 只返回当前账号可读的分组。
 */
export const SettingsStateProvider = ({
  groupKeys,
  children,
}: {
  /** 只加载这些分组（缺省 = 全部可读分组）；base 组同时提供 PUBLIC_API_URL 派生回调 URL */
  groupKeys?: string[];
  children: ReactNode;
}) => {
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
        kind: 'system' | 'business';
      }> = await trpcClient.settings.groups.query();
      const groupMetas = groupKeys ? allMetas.filter((g) => groupKeys.includes(g.key)) : allMetas;
      const loaded: GroupState[] = await Promise.all(
        groupMetas.map(async (g) => {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trpcClient, groupKeys?.join(',')]);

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
        message.success(`「${group.label}」已保存，改动即时生效`);
      } catch (e) {
        message.error(`保存失败：${e?.message ?? e}`);
      } finally {
        setSavingGroup(null);
      }
    },
    [groups, edits, trpcClient],
  );

  const ctxValue = useMemo<SettingsContextValue>(
    () => ({ groups, edits, loading, savingGroup, setEdit, saveGroup, reload: load, publicOrigin }),
    [groups, edits, loading, savingGroup, setEdit, saveGroup, load, publicOrigin],
  );

  return <SettingsContext.Provider value={ctxValue}>{children}</SettingsContext.Provider>;
};
