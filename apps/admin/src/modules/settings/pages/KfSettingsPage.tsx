import { SettingGroupCard } from '../components/SettingGroupCard';
import { CallbackUrlBox } from '../components/CallbackUrlBox';
import { useSettings } from '../components/useSettings';
import type { SettingSection } from '../types';

/**
 * 微信客服 34 项接待策略的前端展示分段（同一后端分组 kf_strategy，一次保存）。
 * fieldKeys 与 infra/shared settings-catalog 中 kf_strategy 组字段一一对应（34/34 全覆盖），
 * catalog 新增字段时须同步维护本清单。
 */
const KF_STRATEGY_SECTIONS: SettingSection[] = [
  {
    title: '会话与欢迎语',
    fieldKeys: [
      'WX_WORK_KF_WELCOME',
      'KF_DEBOUNCE_MS',
      'KF_SESSION_TTL_MINUTES',
      'KF_ENTER_WELCOME_ENABLED',
      'KF_ENTER_WELCOME_MODE',
      'KF_ENTER_WELCOME_TEXT',
    ],
  },
  {
    title: '意图路由与转人工',
    fieldKeys: [
      'KF_INTENT_ROUTING_ENABLED',
      'KF_OFF_TOPIC_REPLY',
      'KF_PRODUCT_CARD_GUIDE',
      'KF_ESCALATE_REPLY',
      'KF_ESCALATE_TURN_THRESHOLD',
      'KF_ESCALATION_NOTIFY_ENABLED',
      'KF_ESCALATION_NOTIFY_TEMPLATE',
      'KF_HUMAN_IDLE_RECLAIM_MINUTES',
      'KF_RECLAIM_REPLY',
      'KF_AFTERSALE_TRANSFER',
      'KF_ADVISOR_NOTIFY_REPLY',
      'KF_POOL_RETAIN_ENABLED',
      'KF_POOL_RETAIN_REPLY',
      'KF_UPGRADE_WORDING',
    ],
  },
  {
    title: '多媒体回执',
    fieldKeys: [
      'KF_MEDIA_REPLY_ENABLED',
      'KF_MEDIA_ACK_TEXT_IMAGE',
      'KF_MEDIA_ACK_TEXT_VOICE',
      'KF_MEDIA_ACK_TEXT_VIDEO',
      'KF_MEDIA_ACK_TEXT_FILE',
    ],
  },
  {
    title: '合规红线',
    fieldKeys: [
      'KF_COMPLIANCE_ENABLED',
      'KF_COMPLIANCE_BLOCKED_WORDS',
      'KF_COMPLIANCE_FALLBACK_REPLY',
    ],
  },
  {
    title: '工具与查询增强（进阶）',
    description: '灰度门控与检索增强能力，默认走内置流程',
    fieldKeys: [
      'KF_QUERY_FIX_ENABLED',
      'AGENT_TRIGGER_ENABLED',
      'MARKETING_ENGINE_ENABLED',
      'KF_TOOLS_ENABLED',
      'MALL_ASSISTANT_ENABLED',
      'ASSISTANT_SESSION_TTL_MINUTES',
    ],
  },
];

/** 微信客服接入（系统参数）：凭据 + 回调 URL 展示 */
export const KfAccessGroupCard = () => {
  const { groups, publicOrigin } = useSettings();
  const group = groups.find((g) => g.key === 'kf_access');
  if (!group) return null;
  return (
    <SettingGroupCard
      group={group}
      extraContent={<CallbackUrlBox group="kf_access" apiOrigin={publicOrigin} />}
    />
  );
};

/** 微信客服接待策略（业务参数）：分主题分段展示 */
export const KfStrategyGroupCard = () => {
  const { groups } = useSettings();
  const group = groups.find((g) => g.key === 'kf_strategy');
  if (!group) return null;
  return <SettingGroupCard group={group} sections={KF_STRATEGY_SECTIONS} />;
};
