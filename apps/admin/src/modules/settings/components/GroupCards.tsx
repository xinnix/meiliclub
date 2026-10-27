import type { ReactNode } from 'react';
import { Alert } from 'antd';
import { TAB_GROUPS } from '../constants';
import { useSettings } from '../components/useSettings';
import { SettingGroupCard } from '../components/SettingGroupCard';

/**
 * 按子页渲染其所属分组卡片（普通子页通用：base / wechat / ai / rules）。
 *
 * `notice` 用于消除「配置双写」的表达混乱：同一职责在不同页面各有一处配置时，
 * 页面必须自解释「这个管什么、那个管什么」，否则运营必然填错或重复填。
 */
export const GroupCards = ({ tabKey, notice }: { tabKey: string; notice?: ReactNode }) => {
  const { groups } = useSettings();
  return (
    <>
      {notice}
      {(TAB_GROUPS[tabKey] ?? []).map((key) => {
        const group = groups.find((g) => g.key === key);
        return group ? <SettingGroupCard key={key} group={group} /> : null;
      })}
    </>
  );
};

/** AI 参数页说明：本页是全局兜底模型，多接入在「LLM 接入」页 */
export const AiTabNotice = () => (
  <Alert
    type="info"
    showIcon
    style={{ marginBottom: 16 }}
    message="本页是全局兜底模型配置"
    description="多接入 / 多模型请在「AI 与自动化 → LLM 接入」维护；AI 场景未关联具体接入时，才会回落使用本页的模型与 Key。"
  />
);

/** 微信生态页说明：区分「调 API 的凭据」与「收回调的配置」 */
export const WechatTabNotice = () => (
  <Alert
    type="info"
    showIcon
    style={{ marginBottom: 16 }}
    message="这里填的是「调用企微 API 的凭据」"
    description="发消息、活码、JS-SDK、OAuth 都走本页的企业 ID / Secret / AgentId。而「接收企微消息回调」的 Token / EncodingAESKey 在「渠道与集成 → 企微应用」按应用单独维护——两者用途不同，不能互填。"
  />
);
