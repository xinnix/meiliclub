import type { ReactNode } from 'react';
import { Result, Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { canAccessNavPage, type AdminNavLeaf } from '@meiliclub/shared';
import { useAuth } from '../auth/AuthContext';

/**
 * 路由级权限守卫。
 *
 * 使用 `canAccessNavPage(page, user)`（纯权限判定，不受模块开关侧边栏隐藏影响），
 * 确保被模块开关隐藏的底座路由仍可通过直链受权访问，同时无权页面给出 403 提示。
 *
 * 注意：这只是 UX 层。**真正的权限边界在后端 permissionProcedure**，
 * 前端守卫被绕过（如修改 JWT）也不会泄露数据。
 */
export const RequirePermission = ({
  page,
  children,
}: {
  page: Pick<AdminNavLeaf, 'permission' | 'anyPermissions'>;
  children: ReactNode;
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();

  if (canAccessNavPage(page, user)) return <>{children}</>;

  return (
    <Result
      status="403"
      title="没有访问权限"
      subTitle="当前账号的角色未包含此页面的权限。如需开通，请联系管理员在「系统与集成 → 角色与权限」中配置。"
      extra={
        <Button type="primary" onClick={() => navigate('/dashboard')}>
          返回工作台
        </Button>
      }
    />
  );
};
