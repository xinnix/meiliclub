import type { CSSProperties, ReactNode } from 'react';

/** 顶部关键指标条单一项（3–5 项紧凑展示） */
export interface StandardDetailMetric {
  key: string;
  label: string;
  value: ReactNode;
  suffix?: ReactNode;
  hint?: string;
  valueColor?: string;
}

/** 主体卡片式 Tab 项（支持权限过滤与 URL ?tab= 双向同步） */
export interface StandardDetailTab {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  /** 可选角标数字（如订单数/会话数） */
  count?: number;
  /**
   * 权限控制：
   *   undefined = 进入本页即可见
   *   string    = 精确命中
   *   string[]  = 任一命中即可
   */
  permission?: string | readonly string[];
  children: ReactNode;
}

export interface StandardDetailPageProps {
  /** 主标题 */
  title: ReactNode;
  /** 副标题（ID、手机号、编码或地区等辅助信息） */
  subtitle?: ReactNode;
  /** 左侧实体头像或图标节点 */
  avatar?: ReactNode;
  /** 状态标签（如「营业中」「已归并」） */
  status?: ReactNode;
  /** 可选：中台数据来源徽标（SourceOriginBadge） */
  originBadge?: ReactNode;
  /** 标题旁附加标签 */
  tags?: ReactNode;
  /** 右侧主操作区 */
  extra?: ReactNode;
  /** 摘要卡片内可选提示条（如一物一码同步只读说明） */
  banner?: ReactNode;
  /** 底部 3–5 项紧凑关键指标条 */
  metrics?: readonly StandardDetailMetric[];
  /** 主体白卡 Tabs（支持 URL ?tab= 同步与权限过滤） */
  tabs?: readonly StandardDetailTab[];
  /** 不使用 Tabs 时的主体内容 */
  children?: ReactNode;
  /** URL 查询参数名，默认 'tab' */
  queryParam?: string;
  /** 默认 Tab key（缺省取首个可见 Tab） */
  defaultTab?: string;
  /** 返回路径（不传则 navigate(-1)） */
  backPath?: string;
  /** 返回按钮文案，默认「返回列表」 */
  backLabel?: string;
  hideBackButton?: boolean;
  /** 加载中状态 */
  loading?: boolean;
  /** 未找到 / 空态 */
  notFound?: boolean;
  notFoundDescription?: string;
  /** 自定义错误节点 */
  error?: ReactNode;
  cardStyle?: CSSProperties;
}
