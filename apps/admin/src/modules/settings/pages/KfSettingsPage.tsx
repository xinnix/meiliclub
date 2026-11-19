import { SettingGroupCard } from '../components/SettingGroupCard';
import { CallbackUrlBox } from '../components/CallbackUrlBox';
import { useSettings } from '../components/useSettings';
import type { SettingSection } from '../types';

/**
 * 微信客服 39 项参数的前端展示分段（同一后端分组 kf，一次保存）。
 * fieldKeys 与 infra/shared settings-catalog 中 kf 组字段一一对应（39/39 全覆盖），catalog 新增字段时须同步维护本清单。
 */
const KF_SECTIONS: SettingSection[] = [
  {
    title: '渠道接入',
    description: '凭据与回调，配置后一般不再改动',
    fieldKeys: [
      'WX_WORK_KF_SECRET',
      'WX_WORK_KF_TOKEN',
      'WX_WORK_KF_ENCODING_AES_KEY',
      'WX_WORK_KF_OPEN_KFID',
      'WX_WORK_KF_ENTRY_URL',
    ],
  },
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

/** 微信客服：渠道凭据 + AI 接待策略（分主题分段展示） */
export const KfSettingsPage = () => {
  const { groups, publicOrigin } = useSettings();
  const group = groups.find((g) => g.key === 'kf');
  if (!group) return null;

  return (
    <SettingGroupCard
      group={group}
      sections={KF_SECTIONS}
      extraContent={<CallbackUrlBox group="kf" apiOrigin={publicOrigin} />}
    />
  );
};
