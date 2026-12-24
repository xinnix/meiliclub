// apps/admin/src/modules/role/components/RoleForm.tsx
import { Form, Input, InputNumber } from 'antd';
import type { LooseValue } from '../../../types/api';

interface RoleFormProps {
  form: LooseValue;
  isEdit?: boolean;
  isSystemRole?: boolean;
}

/**
 * 角色表单
 *
 * 新建角色时需填写名称、唯一标识（slug）与层级（level）；
 * 系统角色编辑时只允许修改名称和描述，slug 和 level 不可修改。
 */
export const RoleForm = ({ form, isEdit = false, isSystemRole = false }: RoleFormProps) => {
  return (
    <Form form={form} layout="vertical">
      <Form.Item
        name="name"
        label="角色名称"
        rules={[{ required: true, message: '请输入角色名称' }]}
      >
        <Input placeholder="请输入角色名称" />
      </Form.Item>

      {!isEdit && (
        <Form.Item
          name="slug"
          label="角色标识"
          rules={[
            { required: true, message: '请输入角色标识' },
            {
              pattern: /^[a-z][a-z0-9_-]*$/,
              message: '仅支持小写字母开头，包含小写字母、数字、下划线或连字符',
            },
          ]}
        >
          <Input placeholder="例如：store_manager（创建后不可修改）" />
        </Form.Item>
      )}

      {(!isEdit || !isSystemRole) && (
        <Form.Item
          name="level"
          label="层级"
          initialValue={100}
          extra="数值越小权限层级越高，默认为 100"
          rules={[{ required: true, message: '请输入层级' }]}
        >
          <InputNumber min={1} max={9999} precision={0} style={{ width: '100%' }} />
        </Form.Item>
      )}

      <Form.Item name="description" label="描述">
        <Input.TextArea placeholder="请输入角色描述" rows={3} />
      </Form.Item>

      {isEdit && isSystemRole && (
        <div style={{ color: '#999', fontSize: 12, marginTop: 16 }}>
          注：系统角色的标识（slug）和层级（level）不可修改
        </div>
      )}
    </Form>
  );
};
