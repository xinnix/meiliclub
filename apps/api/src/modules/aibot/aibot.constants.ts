/**
 * 经营洞察机器人（企微智能机器人）模块常量。
 * 单一职责：跨服务共享的字面量与限额，避免各服务重复硬编码。
 */

/** 经营洞察助手权限键（与 ADMIN_NAV / GRANT_GROUPS 同源，见 shared admin-nav.ts） */
export const ADMIN_AGENT_CHAT_PERMISSION = 'agentchat:read';

/** 平台参数 key（settings-catalog aibot 组） */
export const AIBOT_SETTING_KEYS = {
  enabled: 'AIBOT_ENABLED',
  botId: 'WX_WORK_AIBOT_ID',
  secret: 'WX_WORK_AIBOT_SECRET',
  dailyReportChatId: 'AIBOT_DAILY_REPORT_CHATID',
} as const;

/**
 * 单条消息内容上限：官方契约 20480 字节（utf8）。
 * 超限整条下发会失败，故本地先行截断并追加提示。
 */
export const AIBOT_MAX_CONTENT_BYTES = 20_480;

/**
 * 流式刷新节流间隔（ms）。
 * SDK 对同一 req_id 是「串行队列 + 等回执」，推太密会排队阻塞；
 * 500ms 在观感（接近逐字）与链路压力之间取平衡。
 */
export const AIBOT_STREAM_THROTTLE_MS = 500;

/**
 * 流式消息总时长上限：官方要求开流后 10 分钟内必须 finish=true。
 * boss loop 的 totalBudgetMs 默认 90s，此处留足余量做安全边界。
 */
export const AIBOT_STREAM_MAX_MS = 9 * 60_000;

/** 会话历史保留窗口（ms）：与 admin 聊天页「刷新即清空」不同，企微侧需服务端持久化 */
export const AIBOT_HISTORY_TTL_MS = 30 * 60_000;

/** 回调 msgid 幂等窗口（ms）：企微可能因网络等原因重复回调，需排重 */
export const AIBOT_MSG_DEDUPE_TTL_MS = 10 * 60_000;

/** 会话历史条数上限：沿用 shared BossChatHistorySchema 的 40 条契约 */
export const AIBOT_HISTORY_MAX_TURNS = 40;
