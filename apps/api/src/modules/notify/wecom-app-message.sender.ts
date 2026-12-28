import { Injectable, Logger, Optional } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import { WecomApiService } from '../wecom/services/wecom-api.service';
import { StaffMonoClientService } from '../staff/services/staff-mono-client.service';
import { ItemcodeConfigError } from '../itemcode/services/itemcode-client.service';

/** 单条应用消息投递结果（与 Notification.status 对齐：SENT / SKIPPED / FAILED） */
export type WecomSendStatus = 'SENT' | 'SKIPPED' | 'FAILED';

export interface WecomSendResult {
  status: WecomSendStatus;
  error?: string;
}

export interface StaffCardInput {
  title: string;
  body: string;
  appid: string;
  page: string;
  /** 可选来源图标/头像（仅 https 公网地址生效；对应 template_card.source.icon_url） */
  avatarUrl?: string | null;
}

/**
 * template_card card_action.pagepath 后缀常量。
 * 企微官方示例为 pages/xxx/index.html，小程序 pagepath 通常无 .html 后缀；
 * 真实写法需真机实测一次定死——如实测需带后缀，只改此常量即可生效。
 */
export const WECOM_CARD_PAGEPATH_SUFFIX = '';

/** 拼装 pagepath（后缀只加在 path 段，query 保持在末尾） */
export function buildStaffCardPagePath(page: string): string {
  if (!WECOM_CARD_PAGEPATH_SUFFIX) return page;
  const qi = page.indexOf('?');
  const path = qi === -1 ? page : page.slice(0, qi);
  const query = qi === -1 ? '' : page.slice(qi);
  const withSuffix = path.endsWith(WECOM_CARD_PAGEPATH_SUFFIX)
    ? path
    : `${path}${WECOM_CARD_PAGEPATH_SUFFIX}`;
  return `${withSuffix}${query}`;
}

/**
 * 企微 message/send 模板卡片（文本通知型，点击跳小程序）请求体。
 * text_notice 唯一图片位是 source.icon_url（72×72 来源图标），头像放这里；
 * 仅接受 https 公网地址（企微客户端要求可直接加载的 https 图），不合法则不带头像字段。
 */
export function buildStaffCardPayload(params: {
  wecomUserid: string;
  agentid: number;
  title: string;
  body: string;
  appid: string;
  page: string;
  avatarUrl?: string | null;
}): Record<string, unknown> {
  const avatarUrl = typeof params.avatarUrl === 'string' ? params.avatarUrl.trim() : '';
  return {
    touser: params.wecomUserid,
    msgtype: 'template_card',
    agentid: params.agentid,
    template_card: {
      card_type: 'text_notice',
      ...(/^https:\/\//i.test(avatarUrl) ? { source: { icon_url: avatarUrl } } : {}),
      main_title: { title: params.title },
      sub_title_text: params.body,
      card_action: {
        type: 2,
        appid: params.appid,
        pagepath: buildStaffCardPagePath(params.page),
      },
    },
    enable_duplicate_check: 1,
  };
}

/** 企微纯文本应用消息 content 字节上限（UTF-8） */
export const WECOM_TEXT_MAX_BYTES = 2048;

/** 企微「模板卡片/小程序不可用」类错误码：降级纯文本重发（不重试卡片） */
export const CARD_FALLBACK_ERRCODES = new Set([90207, 90206, 40058]);

/** 降级纯文本成功时写入 Notification.error 的标记前缀（管理端据此识别并可重试回卡片） */
export const CARD_FALLBACK_ERROR_PREFIX = 'FALLBACK_TEXT';

/** 该错误是否来自「卡片被拒 → 降级纯文本已发送」的记录 */
export function isCardFallbackTextError(error: string | null | undefined): boolean {
  return typeof error === 'string' && error.startsWith(CARD_FALLBACK_ERROR_PREFIX);
}

/**
 * 降级纯文本的错误说明（写入 Notification.error 供管理端排查）：
 * 保留原始 errcode/errmsg + appid/pagepath 快照与修复提示，避免降级后错误被清空。
 */
export function buildCardFallbackError(opts: {
  errcode: number | null;
  errmsg: string;
  appid: string;
  page: string;
}): string {
  const message =
    `${CARD_FALLBACK_ERROR_PREFIX}: 卡片被拒(errcode=${opts.errcode ?? 'unknown'}) ${opts.errmsg}，` +
    `已降级纯文本发送；请确认企微后台已把小程序 ${opts.appid || '未配置'} 关联到发送自建应用` +
    `（系统设置 NOTIFY_STAFF_MINIAPP_APPID），修复后点重试可重发卡片；pagepath=${opts.page || '无'}`;
  return message.slice(0, 500);
}

/** 从错误信息中提取企微 errcode（无则 null） */
export function extractWecomErrcode(error: unknown): number | null {
  const message = error instanceof Error ? error.message : String(error);
  const errcodeMatch = message.match(/errcode:\s*(-?\d+)/i);
  return errcodeMatch ? Number(errcodeMatch[1]) : null;
}

/** 该错误是否应降级为纯文本应用消息（如 90207 invalid miniprogram appid） */
export function shouldFallbackToText(error: unknown): boolean {
  const errcode = extractWecomErrcode(error);
  return errcode !== null && CARD_FALLBACK_ERRCODES.has(errcode);
}

/** 按 UTF-8 字节截断文本，超长末尾补省略号 */
export function truncateWecomText(text: string, maxBytes = WECOM_TEXT_MAX_BYTES): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const ellipsis = '…';
  const budget = Math.max(0, maxBytes - Buffer.byteLength(ellipsis, 'utf8'));
  let out = '';
  let bytes = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > budget) break;
    out += ch;
    bytes += size;
  }
  return `${out}${ellipsis}`;
}

/** 卡片 title + body + page 拼成纯文本降级文案（截断到企微 text 限制内） */
export function buildStaffTextContent(card: { title: string; body: string; page: string }): string {
  const lines = [card.title, card.body, card.page ? `查看详情：${card.page}` : ''].filter(
    (line): line is string => Boolean(line && line.trim()),
  );
  return truncateWecomText(lines.join('\n'));
}

/** 企微 message/send 纯文本应用消息请求体（template_card 被拒时的降级通道） */
export function buildStaffTextPayload(params: {
  wecomUserid: string;
  agentid: number;
  title: string;
  body: string;
  page: string;
}): Record<string, unknown> {
  return {
    touser: params.wecomUserid,
    msgtype: 'text',
    agentid: params.agentid,
    text: {
      content: buildStaffTextContent({
        title: params.title,
        body: params.body,
        page: params.page,
      }),
    },
  };
}

/** 企微「成员不可达」类错误码：429/81013 等按 SKIPPED 记，不重试 */
const SKIPPED_ERRCODES = new Set([81013]);

/**
 * 企微发送错误分类：
 * - invaliduser / unlicenseduser / errcode 81013 → SKIPPED（成员不可达，重试无意义）
 * - 其余（网络错误、token 失败、5xx 等）→ FAILED（可重试）
 */
export function classifyWecomSendFailure(error: unknown): WecomSendResult {
  const message = error instanceof Error ? error.message : String(error);
  const errcode = extractWecomErrcode(error);
  const lower = message.toLowerCase();
  if (
    lower.includes('invaliduser') ||
    lower.includes('unlicenseduser') ||
    (errcode !== null && SKIPPED_ERRCODES.has(errcode))
  ) {
    return { status: 'SKIPPED', error: message.slice(0, 500) };
  }
  return { status: 'FAILED', error: message.slice(0, 500) };
}

/**
 * 企微应用消息发送器（通知中心 P0；支持 direct | mono 双模式）。
 * - direct（默认）：读取本品牌企微主应用三键凭据 → 取 access_token（Redis 缓存）→ message/send →
 *   按 errcode 归类 SENT/SKIPPED/FAILED（90207/90206/40058 降级纯文本）；
 * - mono：经中台集团企微应用统一推送（POST /open/mall/notify/staff-wecom），透传 SENT/SKIPPED/FAILED
 *   与 FALLBACK_TEXT 标记，ItemcodeConfigError → SKIPPED、其他错误 → FAILED（支持重试）。
 * 不抛异常：一切失败收敛为 WecomSendResult，由 NotifyService 落库。
 */
@Injectable()
export class WecomAppMessageSender {
  private readonly logger = new Logger(WecomAppMessageSender.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
    @Optional() private readonly monoClient?: StaffMonoClientService,
  ) {}

  async sendStaffCard(wecomUserid: string, card: StaffCardInput): Promise<WecomSendResult> {
    if (!wecomUserid) {
      return { status: 'SKIPPED', error: 'SKIPPED_NO_WECOM_USERID' };
    }

    if (this.settings.get('NOTIFY_WECOM_DELIVERY_MODE')?.trim() === 'mono') {
      return this.sendViaMono(wecomUserid, card);
    }

    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    const agentid = Number(this.settings.get('WX_WORK_AGENT_ID') ?? '0');
    if (!corpId || !secret || !agentid) {
      return { status: 'SKIPPED', error: 'SKIPPED_WECOM_NOT_CONFIGURED' };
    }

    try {
      const accessToken = await this.wecomApi.getAccessToken(corpId, secret);
      try {
        const payload = buildStaffCardPayload({
          wecomUserid,
          agentid,
          title: card.title,
          body: card.body,
          appid: card.appid,
          page: card.page,
          avatarUrl: card.avatarUrl,
        });
        const result = await this.wecomApi.sendMessage(accessToken, payload);
        // sendMessage 正常路径对 errcode≠0 已抛错；此处兜底 mock/兼容返回体
        if (result && typeof result.errcode === 'number' && result.errcode !== 0) {
          throw new Error(`企业微信 API 错误: ${result.errmsg ?? ''} (errcode: ${result.errcode})`);
        }
        return { status: 'SENT' };
      } catch (cardErr) {
        if (!shouldFallbackToText(cardErr)) throw cardErr;
        return await this.sendTextFallback(wecomUserid, agentid, accessToken, card, cardErr);
      }
    } catch (err) {
      const result = classifyWecomSendFailure(err);
      this.logger.warn(
        `企微应用消息发送未成功 touser=${wecomUserid} status=${result.status}: ${result.error ?? ''}`,
      );
      return result;
    }
  }

  /** mono 模式：委托中台集团企微应用统一发送（POST /open/mall/notify/staff-wecom） */
  private async sendViaMono(wecomUserid: string, card: StaffCardInput): Promise<WecomSendResult> {
    if (!this.monoClient) {
      return { status: 'SKIPPED', error: 'SKIPPED_MONO_CLIENT_UNAVAILABLE' };
    }

    const rawBrandId = Number(this.settings.get('ITEMCODE_BRAND_ID'));
    const brandId = Number.isInteger(rawBrandId) && rawBrandId > 0 ? rawBrandId : undefined;
    const brandName = this.settings.get('NOTIFY_BRAND_NAME')?.trim() || undefined;
    const avatarUrl =
      typeof card.avatarUrl === 'string' && card.avatarUrl.trim()
        ? card.avatarUrl.trim()
        : undefined;

    try {
      const res = await this.monoClient.sendStaffWecomNotify({
        wecomUserId: wecomUserid,
        msgType: 'template_card',
        title: card.title,
        body: card.body,
        ...(card.appid ? { appid: card.appid } : {}),
        ...(card.page ? { page: card.page } : {}),
        ...(brandId ? { brandId } : {}),
        ...(brandName ? { brandName } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
      });
      return {
        status: res.status,
        ...(res.error ? { error: res.error } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof ItemcodeConfigError) {
        return { status: 'SKIPPED', error: msg.slice(0, 500) };
      }
      this.logger.warn(`企微应用消息经中台发送未成功 touser=${wecomUserid} status=FAILED: ${msg}`);
      return { status: 'FAILED', error: msg.slice(0, 500) };
    }
  }

  /** template_card 被企微拒绝（如 90207 小程序 appid 未关联）时降级纯文本重发 */
  private async sendTextFallback(
    wecomUserid: string,
    agentid: number,
    accessToken: string,
    card: StaffCardInput,
    cardErr: unknown,
  ): Promise<WecomSendResult> {
    const errcode = extractWecomErrcode(cardErr);
    const cardMessage = cardErr instanceof Error ? cardErr.message : String(cardErr);
    this.logger.warn(
      `template_card 被拒（errcode=${errcode ?? 'unknown'}）appid=${card.appid} pagepath=${card.page}，已降级纯文本，请检查企微后台小程序关联/appid 配置 touser=${wecomUserid}: ${cardMessage}`,
    );
    const fallbackError = buildCardFallbackError({
      errcode,
      errmsg: cardMessage,
      appid: card.appid,
      page: card.page,
    });
    try {
      const payload = buildStaffTextPayload({
        wecomUserid,
        agentid,
        title: card.title,
        body: card.body,
        page: card.page,
      });
      const result = await this.wecomApi.sendMessage(accessToken, payload);
      if (result && typeof result.errcode === 'number' && result.errcode !== 0) {
        throw new Error(`企业微信 API 错误: ${result.errmsg ?? ''} (errcode: ${result.errcode})`);
      }
      this.logger.warn(`企微应用消息已降级纯文本发送成功 touser=${wecomUserid}`);
      // 保留降级标记：status 仍 SENT（不自动重试），但 error 记录降级原因，管理端可识别并重试回卡片
      return { status: 'SENT', error: fallbackError };
    } catch (textErr) {
      const result = classifyWecomSendFailure(textErr);
      this.logger.warn(
        `企微应用消息纯文本降级也失败 touser=${wecomUserid} status=${result.status}: ${result.error ?? ''}`,
      );
      return result;
    }
  }
}
