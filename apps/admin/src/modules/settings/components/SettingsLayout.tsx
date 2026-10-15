import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Alert, Spin, Tabs, message } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { SettingFieldView } from '@wesale/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { SETTINGS_TAB_ITEMS } from '../constants';
import type { Edits, GroupState } from '../types';

interface SettingsContextValue {
  groups: GroupState[];
  edits: Edits;
  /** 正在保存的分组 key（用于按钮 loading） */
  savingGroup: string | null;
  setEdit: (key: string, value: string) => void;
  saveGroup: (groupKey: string) => Promise<void>;
  reload: () => Promise<void>;
  /** base 分组的 PUBLIC_API_URL（拼接回调 URL 展示用） */
  publicOrigin: string;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export const useSettings = () => {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings 必须在 SettingsLayout 内使用');
  return ctx;
};

export const SettingsLayout = () => {
  const trpcClient = useMemo(() => getTrpcClient() as any, []);
  const navigate = useNavigate();
  const location = useLocation();
  const [groups, setGroups] = useState<GroupState[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [loading, setLoading] = useState(true);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const groupMetas = await trpcClient.settings.groups.query();
      const loaded: GroupState[] = await Promise.all(
        groupMetas.map(async (g: any) => {
          const { fields } = await trpcClient.settings.getGroup.query({ group: g.key });
          return { ...g, fields };
        }),
      );
      setGroups(loaded);
      const baseFields = loaded.find((g) => g.key === 'base')?.fields ?? [];
      setPublicOrigin(baseFields.find((f) => f.key === 'PUBLIC_API_URL')?.value ?? '');
      setEdits({});
    } catch (e: any) {
      message.error(`加载平台参数失败：${e?.message ?? e}`);
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    load();
  }, [load]);

  const setEdit = (key: string, value: string) => {
    setEdits((prev) => ({ ...prev, [key]: value }));
  };

  const saveGroup = async (groupKey: string) => {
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
    } catch (e: any) {
      message.error(`保存失败：${e?.message ?? e}`);
    } finally {
      setSavingGroup(null);
    }
  };

  const ctxValue = useMemo<SettingsContextValue>(
    () => ({ groups, edits, savingGroup, setEdit, saveGroup, reload: load, publicOrigin }),
    [groups, edits, savingGroup, saveGroup, load, publicOrigin],
  );

  const pathSegment = location.pathname.split('/')[2] ?? 'overview';
  const activeTab = SETTINGS_TAB_ITEMS.some((t) => t.key === pathSegment)
    ? pathSegment
    : 'overview';

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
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
          items={SETTINGS_TAB_ITEMS.map(({ key, label, icon: Icon }) => ({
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
