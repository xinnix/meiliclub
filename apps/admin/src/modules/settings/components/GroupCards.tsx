import type { ReactElement, ReactNode } from 'react';
import { Alert, Divider, Typography } from 'antd';
import { TAB_DOMAINS } from '../constants';
import { useSettings } from '../components/useSettings';
import { SettingGroupCard } from '../components/SettingGroupCard';
import type { GroupState } from '../types';

interface GroupCardsProps {
  /** 本页 Tab key，分组清单按 TAB_DOMAINS[tabKey] 的配置域从 catalog 推导 */
  tabKey: string;
  /** 页顶说明（消除「配置双写」的表达混乱：同一职责在不同页面各有一处配置时，页面必须自解释） */
  notices?: ReactNode;
  /**
   * 分组渲染覆盖：标准 SettingGroupCard 满足不了的特殊展示
   * （如 kf_access 附回调 URL、kf_strategy 按主题分段）。
   */
  overrides?: Partial<Record<string, (group: GroupState) => ReactElement>>;
}

/** Tab 内分区：接入与凭据（system）在前，业务参数（business）在后；空区不渲染标题 */
const SECTIONS = [
  { kind: 'system', label: '接入与凭据', hint: '一次配好不再动：凭据、地址与默认选择' },
  { kind: 'business', label: '业务参数', hint: '随业务口径调整：文案、开关与阈值，大多有内置默认' },
] as const;

/** 按 Tab 渲染其配置域下的分组卡片，按 kind 分两段。后端 settings.groups 已按配置域过滤，无权限的组天然不出现 */
export const GroupCards = ({ tabKey, notices, overrides }: GroupCardsProps) => {
  const { groups } = useSettings();
  const domains = TAB_DOMAINS[tabKey] ?? [];
  const tabGroups = groups.filter((g) => domains.includes(g.domain));
  if (!notices && tabGroups.length === 0) return null;
  return (
    <>
      {notices}
      {SECTIONS.map(({ kind, label, hint }) => {
        const sectionGroups = tabGroups.filter((g) => g.kind === kind);
        if (sectionGroups.length === 0) return null;
        return (
          <div key={kind}>
            <Divider orientation="left" orientationMargin={0} style={{ marginTop: 8 }}>
              <Typography.Text strong>{label}</Typography.Text>
              <Typography.Text type="secondary" style={{ marginLeft: 12, fontWeight: 400 }}>
                {hint}
              </Typography.Text>
            </Divider>
            {sectionGroups.map((group) => {
              const override = overrides?.[group.key];
              return override ? (
                <GroupCardOverride key={group.key} render={override} group={group} />
              ) : (
                <SettingGroupCard key={group.key} group={group} />
              );
            })}
          </div>
        );
      })}
      {tabGroups.length === 0 && (
        <Alert type="info" showIcon message="当前账号没有本页参数的查看权限" />
      )}
    </>
  );
};

const GroupCardOverride = ({
  render,
  group,
}: {
  render: (group: GroupState) => ReactElement;
  group: GroupState;
}) => render(group);

/** AI 参数说明：本页是全局兜底模型，多接入在「LLM 接入」页 */
export const AiTabNotice = () => (
  <Alert
    type="info"
    showIcon
    style={{ marginBottom: 16 }}
    message="模型接入统一在「LLM 接入」页维护"
    description="API 地址 / 密钥 / 模型都在「AI 与自动化 → LLM 接入」页配置；本页只做选择——「对话默认接入」供未单独选接入的对话场景使用，「向量接入」供知识库向量化使用。"
  />
);
