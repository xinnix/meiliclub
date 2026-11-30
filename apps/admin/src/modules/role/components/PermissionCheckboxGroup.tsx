import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Space, Spin, Alert, Collapse, Tag, Typography } from 'antd';
import { GRANT_GROUPS, type GrantGroupDef, type GrantResourceDef } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const trpcClient = getTrpcClient();

interface PermissionCheckboxGroupProps {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}

interface Permission {
  id: string;
  resource: string;
  action: string;
  description?: string;
}

/**
 * 角色权限勾选树。
 *
 * 结构由 shared `GRANT_GROUPS` 定义（与 ADMIN_NAV 同源），渲染「业务分组 → 资源 → 动作」三层：
 *   业务分组（客户 / 交易 / AI 与自动化 …）
 *     └ 资源（订单 / 商品 …）  ← 勾这里 = 该资源全部动作
 *          └ 动作（查看 / 发货 / 退款 …）
 *
 * 与旧实现的差别：旧版直接按数据库 `resource` 平铺 30 组，
 * 运营看到的是 `menu:commerce`、`wecom（旧）`、`landinglead` 这类内部代号，
 * 勾错了也不自知。现在显示的是业务名，且只列出「真实存在且会生效」的权限。
 */
export const PermissionCheckboxGroup = ({
  selectedIds,
  onChange,
}: PermissionCheckboxGroupProps) => {
  const [dbPermissions, setDbPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadPermissions = async () => {
      setLoading(true);
      try {
        const data = await (trpcClient as LooseValue).permission.getMany.query({ limit: 500 });
        setDbPermissions((data?.items ?? []) as Permission[]);
      } catch (err) {
        console.error('Failed to load permissions:', err);
        setError('加载权限失败');
      } finally {
        setLoading(false);
      }
    };
    loadPermissions();
  }, []);

  /** `${resource}:${action}` → permission.id（DB 是唯一 id 来源，UI 用字符串描述） */
  const idByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of dbPermissions) map.set(`${p.resource}:${p.action}`, p.id);
    return map;
  }, [dbPermissions]);

  /** DB 里存在但 GRANT_GROUPS 未登记的权限（迁移期兜底展示，避免老角色「丢权」不自知） */
  const unlisted = useMemo(() => {
    const listed = new Set(
      GRANT_GROUPS.flatMap((g) =>
        g.resources.flatMap((r) => r.actions.map((a) => `${r.resource}:${a.action}`)),
      ),
    );
    return dbPermissions
      .map((p) => `${p.resource}:${p.action}`)
      .filter((key) => !listed.has(key))
      .sort();
  }, [dbPermissions]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const keysOfResource = (res: GrantResourceDef) =>
    res.actions
      .map((a) => idByKey.get(`${res.resource}:${a.action}`))
      .filter((id): id is string => Boolean(id));

  const resourceState = (res: GrantResourceDef) => {
    const ids = keysOfResource(res);
    const checked = ids.filter((id) => selectedSet.has(id)).length;
    return {
      ids,
      all: ids.length > 0 && checked === ids.length,
      some: checked > 0 && checked < ids.length,
    };
  };

  const toggleIds = (ids: string[], checked: boolean) => {
    if (checked) {
      onChange([...new Set([...selectedIds, ...ids])]);
    } else {
      const drop = new Set(ids);
      onChange(selectedIds.filter((id) => !drop.has(id)));
    }
  };

  const toggleResource = (res: GrantResourceDef, checked: boolean) =>
    toggleIds(keysOfResource(res), checked);

  const groupState = (group: GrantGroupDef) => {
    const ids = group.resources.flatMap((r) => keysOfResource(r));
    const checked = ids.filter((id) => selectedSet.has(id)).length;
    return {
      ids,
      all: ids.length > 0 && checked === ids.length,
      some: checked > 0 && checked < ids.length,
    };
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 24 }}>
        <Spin tip="加载权限中..." />
      </div>
    );
  }

  if (error) {
    return <Alert message={error} type="error" showIcon />;
  }

  const renderResource = (res: GrantResourceDef) => {
    const state = resourceState(res);
    const available = state.ids.length > 0;

    return (
      <div key={res.resource} style={{ marginBottom: 14 }}>
        <div style={{ marginBottom: 6 }}>
          <Checkbox
            indeterminate={state.some}
            checked={state.all}
            disabled={!available}
            onChange={(e) => toggleResource(res, e.target.checked)}
          >
            <Typography.Text strong>{res.label}</Typography.Text>
            {!available && (
              <Tag style={{ marginLeft: 8 }} color="default">
                权限记录缺失，请先执行 seed
              </Tag>
            )}
          </Checkbox>
        </div>
        <Space size={[16, 4]} wrap style={{ marginLeft: 24 }}>
          {res.actions.map((action) => {
            const id = idByKey.get(`${res.resource}:${action.action}`);
            if (!id) return null;
            return (
              <Checkbox
                key={action.action}
                checked={selectedSet.has(id)}
                onChange={(e) => toggleIds([id], e.target.checked)}
              >
                <Space size={4}>
                  <span>{action.label}</span>
                  <span style={{ color: '#bbb', fontSize: 11 }}>
                    {res.resource}:{action.action}
                  </span>
                </Space>
              </Checkbox>
            );
          })}
        </Space>
      </div>
    );
  };

  const collapseItems = GRANT_GROUPS.map((group) => {
    const state = groupState(group);
    const checkedCount = state.ids.filter((id) => selectedSet.has(id)).length;

    return {
      key: group.key,
      label: (
        <Space size={8}>
          <Checkbox
            indeterminate={state.some}
            checked={state.all}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => toggleIds(state.ids, e.target.checked)}
          >
            <Typography.Text strong>{group.label}</Typography.Text>
          </Checkbox>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {checkedCount}/{state.ids.length}
          </Typography.Text>
        </Space>
      ),
      children: <div>{group.resources.map(renderResource)}</div>,
    };
  });

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="勾选「资源」即授予该资源的全部动作；需要更细粒度（如只让发货、不能退款）请展开勾单个动作。"
      />
      <Collapse defaultActiveKey={GRANT_GROUPS.map((g) => g.key)} items={collapseItems} ghost />

      {unlisted.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message={`有 ${unlisted.length} 条权限未纳入勾选树（历史遗留，通常无需理会；如需彻底清理请运行 RBAC 迁移脚本）`}
          description={
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {unlisted.join('、')}
            </Typography.Text>
          }
        />
      )}
    </div>
  );
};
