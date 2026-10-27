/**
 * KF 消息 → LLM/展示可读文本的单源映射（docs/dev/kf-media-handling-plan.md §6）。
 * 纯函数零依赖，供历史加载（kf.service）、画像引擎（customer-profile）、侧边栏投影
 * （sidebar-profile）等多消费端统一使用；P1 理解层落 mediaText 后本函数自动升级为转写/描述。
 *
 * P0（无理解层）：媒体行恒占位——不编造内容，让 AI 至少承认收到媒体并引导文字补充；
 * TEXT 与未覆盖类型（LOCATION/LINK_CARD 等）原样返回。
 */
const MEDIA_LABELS: Record<string, string> = {
  IMAGE: '图片',
  VOICE: '语音',
  VIDEO: '视频',
  FILE: '文件',
};

/** 注入 LLM 的转写/描述截断预算（防挤占历史窗口 token） */
const MEDIA_TEXT_CAP = 400;

export interface DescribableKfMessage {
  type: string;
  content: string;
  /** P1 理解层回填：ASR 转写 / VLM 描述；空/null = 未理解 */
  mediaText?: string | null;
}

export function describeKfMessage(msg: DescribableKfMessage): string {
  const label = MEDIA_LABELS[msg.type];
  if (!label) return msg.content;
  if (msg.mediaText) {
    const kind = msg.type === 'VOICE' ? '语音转写' : `${label}描述`;
    return `[${kind}] ${msg.mediaText.slice(0, MEDIA_TEXT_CAP)}`;
  }
  return `[${label}]（顾客发来${label}，内容暂无法查看）`;
}
