import { Tag } from 'antd';
import { Descriptions } from 'antd';

/** 一物一码字典只读视图的共享渲染件：状态标签、时间格式化、详情描述列表 */

// eslint-disable-next-line react-refresh/only-export-components -- 时间格式化工具与渲染件同文件共享（AuthContext 同先例；仅 HMR 退化为整文件刷新）
export const fmtDateTime = (v: string | Date | null | undefined): string =>
  v ? new Date(v).toLocaleString('zh-CN') : '-';

export const ActiveTag = ({ active }: { active: boolean | undefined }) =>
  active ? <Tag color="success">生效</Tag> : <Tag color="default">停用</Tag>;

export interface DictDetailItem {
  label: string;
  value: React.ReactNode;
}

/** 详情 Drawer 内的全字段描述列表（空值统一显 -） */
export const DictDescriptions = ({ items }: { items: DictDetailItem[] }) => (
  <Descriptions
    size="small"
    column={2}
    bordered
    items={items.map(({ label, value }, i) => ({ key: i, label, children: value ?? '-' }))}
  />
);
