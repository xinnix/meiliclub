// apps/admin/src/modules/role/components/PermissionCheckboxGroup.tsx
import { useEffect, useState } from 'react';
import { Checkbox, Space, Spin, Alert } from 'antd';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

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

// 资源按业务域排序（对齐 AdminLayout menuConfig 十大分组的顺序）
const RESOURCE_ORDER = [
  'menu',
  'llmusage',
  'agentrun',
  'contact',
  'user',
  'contacttag',
  'product',
  'order',
  'externalOrder',
  'points',
  'level',
  'gift',
  'coupon',
  'article',
  'moment',
  'livecode',
  'material',
  'copilottask',
  'knowledge',
  'agentprofile',
  'agentpipeline',
  'agenttrigger',
  'llmconfig',
  'wecom',
  'wecom_config',
  'employee',
  'event',
  'setting',
  'admin',
  'role',
];

const RESOURCE_LABELS: Record<string, string> = {
  menu: '菜单与页面',
  llmusage: 'AI 用量',
  agentrun: '执行审计',
  contact: '客户',
  user: '小程序用户',
  contacttag: '客户标签',
  product: '商品',
  order: '订单',
  externalOrder: '公域订单',
  points: '积分',
  level: '会员等级',
  gift: '礼品',
  coupon: '兑换卡',
  article: '资讯',
  moment: '朋友圈内容',
  livecode: '活码',
  material: '增长物料',
  copilottask: '销售任务',
  knowledge: '知识库',
  agentprofile: 'Agent 配置',
  agentpipeline: '接待管线',
  agenttrigger: '定时触发器',
  llmconfig: 'LLM 接入',
  wecom: '企微（旧）',
  wecom_config: '企微配置',
  employee: '员工',
  event: '事件记录',
  setting: '平台参数',
  admin: '管理员',
  role: '角色',
};

const ACTION_LABELS: Record<string, string> = {
  // 菜单组权限（整组放行）
  insight: '经营洞察（组）',
  customer: '客户（组）',
  commerce: '交易（组）',
  membership: '会员与积分（组）',
  marketing: '内容与获客（组）',
  service: '客服与销售（组）',
  ai: 'AI 中心（组）',
  wecom: '渠道集成（组）',
  settings: '系统设置（组）',
  // 菜单叶子权限
  admins: '管理员页',
  roles: '角色权限页',
  agentchat: '经营洞察助手页',
  kf: '客服会话/账号',
  copilot: '推荐话术页',
  articles: '资讯管理页',
  livecode: '活码管理页',
  material: '增长物料页',
  moment: '朋友圈内容页',
  landingstats: '落地页统计页',
  llmconfig: 'LLM 接入页',
  agentprofile: 'Agent 配置/工具清单页',
  agentpipeline: '接待管线页',
  agenttrigger: '定时触发器页',
  employees: '员工管理页',
  // 标准 CRUD action
  create: '创建',
  read: '查看',
  update: '更新',
  delete: '删除',
  // 特殊 action
  manage_roles: '分配角色',
  ship: '发货',
  refund: '退款',
  cancel: '取消/退积分',
  import: '导入',
  adjust: '手动调分',
  write: '打标/代处理',
};

export const PermissionCheckboxGroup = ({
  selectedIds,
  onChange,
}: PermissionCheckboxGroupProps) => {
  const [groupedPermissions, setGroupedPermissions] = useState<Record<string, Permission[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadPermissions = async () => {
      setLoading(true);
      try {
        // Call the getByResource endpoint to get grouped permissions
        const data = await (trpcClient as any).permission.getByResource.query();

        if (data) {
          // The data is already grouped by resource from the backend
          setGroupedPermissions(data);
        } else {
          setGroupedPermissions({});
        }
      } catch (err) {
        console.error('Failed to load permissions:', err);
        setError('加载权限失败');
      } finally {
        setLoading(false);
      }
    };

    loadPermissions();
  }, []);

  const handleToggle = (permissionId: string, checked: boolean) => {
    if (checked) {
      onChange([...selectedIds, permissionId]);
    } else {
      onChange(selectedIds.filter((id) => id !== permissionId));
    }
  };

  const handleToggleGroup = (resource: string, checked: boolean) => {
    const permissions = groupedPermissions[resource] || [];
    const permissionIds = permissions.map((p) => p.id);

    if (checked) {
      // Add all permissions from this group
      const newIds = [...new Set([...selectedIds, ...permissionIds])];
      onChange(newIds);
    } else {
      // Remove all permissions from this group
      onChange(selectedIds.filter((id) => !permissionIds.includes(id)));
    }
  };

  const isGroupFullySelected = (resource: string) => {
    const permissions = groupedPermissions[resource] || [];
    if (permissions.length === 0) return false;
    return permissions.every((p) => selectedIds.includes(p.id));
  };

  const isGroupPartiallySelected = (resource: string) => {
    const permissions = groupedPermissions[resource] || [];
    const selectedCount = permissions.filter((p) => selectedIds.includes(p.id)).length;
    return selectedCount > 0 && selectedCount < permissions.length;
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

  const orderedEntries = Object.entries(groupedPermissions).sort(([a], [b]) => {
    const ia = RESOURCE_ORDER.indexOf(a);
    const ib = RESOURCE_ORDER.indexOf(b);
    return (ia === -1 ? RESOURCE_ORDER.length : ia) - (ib === -1 ? RESOURCE_ORDER.length : ib);
  });

  return (
    <div>
      <Space direction="vertical" style={{ width: '100%' }} size="large">
        {orderedEntries.map(([resource, permissions]) => {
          const fullySelected = isGroupFullySelected(resource);
          const partiallySelected = isGroupPartiallySelected(resource);

          return (
            <div key={resource}>
              <div style={{ marginBottom: 12, fontWeight: 'bold' }}>
                <Checkbox
                  indeterminate={partiallySelected}
                  checked={fullySelected}
                  onChange={(e) => handleToggleGroup(resource, e.target.checked)}
                >
                  {RESOURCE_LABELS[resource] || resource}
                </Checkbox>
              </div>
              <div style={{ marginLeft: 24 }}>
                {permissions.map((permission) => {
                  const label = ACTION_LABELS[permission.action] || permission.action;

                  return (
                    <Checkbox
                      key={permission.id}
                      checked={selectedIds.includes(permission.id)}
                      onChange={(e) => handleToggle(permission.id, e.target.checked)}
                      style={{ display: 'block', marginBottom: 8 }}
                    >
                      <Space size="small">
                        <span>{label}</span>
                        <span style={{ color: '#999' }}>
                          ({permission.resource}:{permission.action})
                        </span>
                        {permission.description && (
                          <span style={{ color: '#999', fontSize: 12 }}>
                            - {permission.description}
                          </span>
                        )}
                      </Space>
                    </Checkbox>
                  );
                })}
              </div>
            </div>
          );
        })}
      </Space>
    </div>
  );
};
