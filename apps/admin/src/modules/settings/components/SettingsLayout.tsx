import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Spin, Tabs, message } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isSuperAdminUser, type SettingFieldView } from '@wesale/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { useAuth } from '../../../shared/auth';
import { LEGACY_TAB_REDIRECT, SETTINGS_TAB_ITEMS } from '../constants';
import type { Edits, GroupState } from '../types';
import { SettingsContext, type SettingsContextValue } from './useSettings';
import type { LooseValue } from '../../../types/api';

export const SettingsLayout = () => {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [groups, setGroups] = useState<GroupState[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [loading, setLoading] = useState(true);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 后端按配置域返回当前账号可读的分组（无权限的组不返回，也不报错）
      const groupMetas: Array<{ key: string; label: string; description: string }> =
        await trpcClient.settings.groups.query();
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
    () => ({ groups, edits, savingGroup, setEdit, saveGroup, reload: load, publicOrigin }),
    [groups, edits, savingGroup, setEdit, saveGroup, load, publicOrigin],
  );

  /** 当前账号可读的配置域（用于裁剪 Tab；super_admin 全可见） */
  const readableDomains = useMemo(() => {
    if (isSuperAdminUser(user)) return null; // null = 全部
    const owned = user?.permissions ?? [];
    return new Set(
      ['base', 'channel', 'ai', 'kf', 'rules'].filter((d) => owned.includes(`setting:${d}:read`)),
    );
  }, [user]);

  const visibleTabs = useMemo(
    () =>
      SETTINGS_TAB_ITEMS.filter(
        (tab) => tab.domain === null || readableDomains === null || readableDomains.has(tab.domain),
      ),
    [readableDomains],
  );

  const rawSegment = location.pathname.split('/')[2] ?? 'overview';
  const pathSegment = LEGACY_TAB_REDIRECT[rawSegment] ?? rawSegment;

  // 历史书签 /settings/business 重定向到 /settings/rules
  useEffect(() => {
    if (LEGACY_TAB_REDIRECT[rawSegment]) {
      navigate(`/settings/${LEGACY_TAB_REDIRECT[rawSegment]}`, { replace: true });
    }
  }, [rawSegment, navigate]);

  // 无权访问当前 Tab 时回落到总览（避免直接输 URL 看到空页）
  useEffect(() => {
    if (loading) return;
    const current = SETTINGS_TAB_ITEMS.find((t) => t.key === pathSegment);
    if (current?.domain && readableDomains && !readableDomains.has(current.domain)) {
      navigate('/settings/overview', { replace: true });
    }
  }, [loading, pathSegment, readableDomains, navigate]);

  const activeTab = visibleTabs.some((t) => t.key === pathSegment) ? pathSegment : 'overview';

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (visibleTabs.length === 1) {
    // 只有总览可看 = 该账号没有任何配置域权限
    return (
      <Alert
        type="warning"
        showIcon
        message="当前账号没有平台参数的编辑权限"
        description="如需查看或修改配置，请联系管理员在「系统设置 → 角色权限 → 系统设置」中授予对应的配置域权限（基础设施 / 渠道凭据 / AI / 客服策略 / 业务规则）。"
      />
    );
  }

  return (
    <SettingsContext.Provider value={ctxValue}>
      <div style={{ maxWidth: 860, margin: '0 auto' }}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="平台参数保存在数据库中，修改保存后即时生效，无需重启服务。留空表示不修改敏感项。"
        />
        <Tabs
          activeKey={activeTab}
          onChange={(key) => navigate(`/settings/${key}`)}
          items={visibleTabs.map(({ key, label, icon: Icon }) => ({
            key,
            label: (
              <span>
                <Icon style={{ marginRight: 6 }} />
                {label}
              </span>
            ),
          }))}
          style={{ marginBottom: 16 }}
        />
        <Outlet />
      </div>
    </SettingsContext.Provider>
  );
};
