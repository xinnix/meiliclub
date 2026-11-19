import type { ReactElement, ReactNode } from 'react';
import { Alert } from 'antd';
import { SETTING_KIND_LABELS, type SettingKind } from '@wesale/shared';
import { useSettings } from '../components/useSettings';
import { SettingGroupCard } from '../components/SettingGroupCard';
import type { GroupState } from '../types';

interface GroupCardsProps {
  /** 本页渲染的参数性质（系统/业务），分组清单按 kind 过滤 */
  kind: SettingKind;
  /** 页顶说明（消除「配置双写」的表达混乱：同一职责在不同页面各有一处配置时，页面必须自解释） */
  notices?: ReactNode;
  /**
   * 分组渲染覆盖：标准 SettingGroupCard 满足不了的特殊展示
   * （如 kf_access 附回调 URL、kf_strategy 按主题分段）。
   */
  overrides?: Partial<Record<string, (group: GroupState) => ReactElement>>;
}

/** 按参数性质渲染分组卡片。后端 settings.groups 已按配置域过滤，无权限的组天然不出现 */
export const GroupCards = ({ kind, notices, overrides }: GroupCardsProps) => {
  const { groups } = useSettings();
  const kindGroups = groups.filter((g) => g.kind === kind);
  if (!notices && kindGroups.length === 0) return null;
  return (
    <>
      {notices}
      {kindGroups.map((group) => {
        const override = overrides?.[group.key];
        return override ? (
          <GroupCardOverride key={group.key} render={override} group={group} />
        ) : (
          <SettingGroupCard key={group.key} group={group} />
        );
      })}
      {kindGroups.length === 0 && (
        <Alert
          type="info"
          showIcon
          message={`当前账号没有${SETTING_KIND_LABELS[kind]}的查看权限`}
        />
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
    message="这里配置的是全局兜底 LLM"
    description="多接入 / 多模型请在「AI 与自动化 → LLM 接入」维护；AI 场景未关联具体接入时，才会回落使用本页的模型与 Key。"
  />
);

/** 渠道凭据说明：区分「调 API 的凭据」与「收回调的配置」 */
export const WechatTabNotice = () => (
  <Alert
    type="info"
    showIcon
    style={{ marginBottom: 16 }}
    message="这里填的是「调用企微 API 的凭据」"
    description="发消息、活码、JS-SDK、OAuth 都走本页的企业 ID / Secret / AgentId。而「接收企微消息回调」的 Token / EncodingAESKey 在「渠道与集成 → 企微应用」按应用单独维护——两者用途不同，不能互填。"
  />
);
