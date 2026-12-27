import { Injectable, Logger, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { detectImageFormat } from '../../../shared/utils/image-format';

const WECOM_API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';
/** 企微 API 请求超时（ms）：避免网络挂起拖过欢迎语 20s 窗口 */
export const WECOM_FETCH_TIMEOUT = { tokenMs: 5_000, apiMs: 5_000, mediaMs: 10_000 } as const;

/** 未配置企业微信应用凭据（WX_WORK_CORP_ID / WX_WORK_SECRET） */
export class WecomNotConfiguredError extends Error {
  readonly code = 'WECOM_NOT_CONFIGURED';
  constructor(
    message = '企业微信登录未配置：请在「平台参数 → 企业微信」配置 WX_WORK_CORP_ID 与 WX_WORK_SECRET',
  ) {
    super(message);
    this.name = 'WecomNotConfiguredError';
  }
}

/** 企微 API 返回 errcode≠0 的业务错误（保留 errcode / errmsg 供上层映射） */
export class WecomApiError extends Error {
  constructor(
    readonly errcode: number,
    readonly errmsg: string,
    message = `企业微信 API 错误: ${errmsg} (errcode: ${errcode})`,
  ) {
    super(message);
    this.name = 'WecomApiError';
  }
}

/** OAuth2 授权未拿到 user_ticket：用户未同意 snsapi_privateinfo 敏感信息授权或应用权限不足 */
export class WecomOAuthConsentRequiredError extends Error {
  readonly code = 'WECOM_OAUTH_CONSENT_REQUIRED';
  constructor(message = '企业微信授权未获得敏感信息授权：请在授权页同意手机号授权后重试') {
    super(message);
    this.name = 'WecomOAuthConsentRequiredError';
  }
}

/** OAuth2 授权结果（mobile 已规范化为 11 位大陆手机号，缺失/非法时省略） */
export interface WecomOAuthUser {
  userid: string;
  mobile?: string;
  name?: string;
}

/**
 * 规范化手机号（口径同 person-master-backfill.normalizePhone）：
 * trim、去空格/连字符、去 +86/0086/86 前缀，校验 11 位大陆手机号；非法返回 null。
 */
export function normalizeWecomMobile(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let digits = String(raw).trim().replace(/[\s-]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+86')) digits = digits.slice(3);
  else if (digits.startsWith('0086')) digits = digits.slice(4);
  else if (/^861[3-9]\d{9}$/.test(digits)) digits = digits.slice(2);
  if (!/^1[3-9]\d{9}$/.test(digits)) return null;
  return digits;
}

@Injectable()
export class WecomApiService {
  private readonly logger = new Logger(WecomApiService.name);

  constructor(
    private readonly redisService: RedisService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  /**
   * 获取 access_token（带 Redis 缓存）
   * 缓存 key: wecom:access_token:{corpId}:{secretFp}（含 secret 指纹，避免多应用共用串用）
   * TTL: expires_in * 0.9（90% 安全裕度）
   */
  async getAccessToken(corpId: string, secret: string): Promise<string> {
    const secretFp = crypto.createHash('md5').update(secret).digest('hex').slice(0, 8);
    const cacheKey = `wecom:access_token:${corpId}:${secretFp}`;

    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch {
      this.logger.warn('Redis 缓存读取失败，将直接请求 API');
    }

    const url = `${WECOM_API_BASE}/gettoken?corpid=${corpId}&corpsecret=${secret}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.tokenMs),
    });
    const data = await response.json();

    if (data.errcode !== 0) {
      throw new Error(`获取企业微信 access_token 失败: ${data.errmsg} (errcode: ${data.errcode})`);
    }

    const ttlMs = Math.floor(data.expires_in * 0.9) * 1000;
    try {
      await this.redisService.set(cacheKey, data.access_token, ttlMs);
    } catch {
      this.logger.warn('Redis 缓存写入失败');
    }

    return data.access_token;
  }

  /**
   * 员工端企微小程序登录：js_code → 企微成员 userid
   * GET /cgi-bin/miniprogram/jscode2session?access_token=TOKEN&js_code=CODE&grant_type=authorization_code
   *
   * 凭据取平台参数 WX_WORK_CORP_ID / WX_WORK_SECRET（须为关联了员工端小程序的自建应用）；
   * code 一次性、5 分钟有效。只返回 userid，session_key 不透出；code / session_key 不落日志。
   */
  async jscode2session(code: string): Promise<{ userid: string }> {
    const corpId = this.settings?.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings?.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) {
      throw new WecomNotConfiguredError();
    }

    const accessToken = await this.getAccessToken(corpId, secret);
    const url =
      `${WECOM_API_BASE}/miniprogram/jscode2session` +
      `?access_token=${encodeURIComponent(accessToken)}` +
      `&js_code=${encodeURIComponent(code)}` +
      `&grant_type=authorization_code`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
    });
    const data = await response.json();

    if (data.errcode !== undefined && data.errcode !== 0) {
      this.logger.warn(`jscode2session 失败: errcode=${data.errcode} errmsg=${data.errmsg}`);
      throw new WecomApiError(data.errcode, data.errmsg ?? '');
    }
    if (!data.userid) {
      this.logger.warn(`jscode2session 未返回 userid: errcode=${data.errcode ?? 'none'}`);
      throw new WecomApiError(
        data.errcode ?? -1,
        data.errmsg ?? '未返回 userid',
        '企业微信登录失败：未返回 userid',
      );
    }
    return { userid: data.userid };
  }

  /**
   * 拼企微 OAuth2 授权页 URL（snsapi_privateinfo 敏感信息授权，用于取手机号）。
   * appid 取平台参数 WX_WORK_CORP_ID；corp secret 同取 WX_WORK 配置校验是否存在，
   * 缺失抛 WecomNotConfiguredError（与 jscode2session 同口径）。
   */
  buildOAuthUrl(redirectUri: string, state: string): string {
    const corpId = this.settings?.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings?.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) {
      throw new WecomNotConfiguredError();
    }
    return (
      `https://open.weixin.qq.com/connect/oauth2/authorize` +
      `?appid=${encodeURIComponent(corpId)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=code` +
      `&scope=snsapi_privateinfo` +
      `&state=${encodeURIComponent(state)}` +
      `#wechat_redirect`
    );
  }

  /**
   * 员工端企微 OAuth2 授权 code → userid + user_ticket → 手机号/姓名。
   * 1) GET /cgi-bin/auth/getuserinfo?access_token=TOKEN&code=CODE
   *    得 userid、user_ticket；无 user_ticket 抛 WecomOAuthConsentRequiredError。
   * 2) POST /cgi-bin/auth/getuserdetail?access_token=TOKEN  body { user_ticket }
   *    得 mobile/name；mobile 规范化（非法省略但保留 userid/name）。
   * 凭据取平台参数 WX_WORK_CORP_ID / WX_WORK_SECRET，access_token 复用 Redis 缓存；
   * code / user_ticket / mobile 不落日志。
   */
  async getOAuthUser(code: string): Promise<WecomOAuthUser> {
    const corpId = this.settings?.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings?.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) {
      throw new WecomNotConfiguredError();
    }

    const accessToken = await this.getAccessToken(corpId, secret);
    const tokenParam = encodeURIComponent(accessToken);

    const infoUrl =
      `${WECOM_API_BASE}/auth/getuserinfo` +
      `?access_token=${tokenParam}` +
      `&code=${encodeURIComponent(code)}`;
    const infoResponse = await fetch(infoUrl, {
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
    });
    const info = await infoResponse.json();
    if (info.errcode !== undefined && info.errcode !== 0) {
      this.logger.warn(`oauth getuserinfo 失败: errcode=${info.errcode}`);
      throw new WecomApiError(info.errcode, info.errmsg ?? '');
    }
    const userid = typeof info.userid === 'string' ? info.userid.trim() : '';
    if (!userid) {
      this.logger.warn(`oauth getuserinfo 未返回 userid: errcode=${info.errcode ?? 'none'}`);
      throw new WecomApiError(
        -1,
        info.errmsg ?? '未返回 userid',
        '企业微信授权失败：未返回 userid（可能不是企业成员或不在应用可见范围）',
      );
    }
    const userTicket = typeof info.user_ticket === 'string' ? info.user_ticket.trim() : '';
    if (!userTicket) {
      this.logger.warn(`oauth getuserinfo 未返回 user_ticket userid=${userid}`);
      throw new WecomOAuthConsentRequiredError();
    }

    const detailUrl = `${WECOM_API_BASE}/auth/getuserdetail?access_token=${tokenParam}`;
    const detailResponse = await fetch(detailUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_ticket: userTicket }),
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
    });
    const detail = await detailResponse.json();
    if (detail.errcode !== undefined && detail.errcode !== 0) {
      this.logger.warn(`oauth getuserdetail 失败: errcode=${detail.errcode} userid=${userid}`);
      throw new WecomApiError(detail.errcode, detail.errmsg ?? '');
    }

    const result: WecomOAuthUser = { userid };
    const mobile = normalizeWecomMobile(detail.mobile);
    if (mobile) {
      result.mobile = mobile;
    } else if (detail.mobile != null && String(detail.mobile).trim() !== '') {
      this.logger.warn(`oauth getuserdetail 手机号格式非法，已省略 mobile userid=${userid}`);
    }
    const name = typeof detail.name === 'string' ? detail.name.trim() : '';
    if (name) result.name = name;
    return result;
  }

  /**
   * 读取成员通讯录手机号（原始值，调用方负责规范化）。
   * 凭据取平台参数 WX_WORK_CORP_ID / WX_WORK_SECRET；access_token 复用 getAccessToken
   * （Redis 缓存，key 含 secret 指纹）。无权限/成员不可见由 upstream errcode 抛错；
   * 成员未填手机号返回 null。
   */
  async getMemberMobile(userid: string): Promise<string | null> {
    const corpId = this.settings?.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings?.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) {
      throw new WecomNotConfiguredError();
    }
    const accessToken = await this.getAccessToken(corpId, secret);
    const detail = await this.getMember(accessToken, userid);
    return typeof detail?.mobile === 'string' ? detail.mobile : null;
  }

  /**
   * 发送应用消息
   * POST /cgi-bin/message/send?access_token=TOKEN
   */
  async sendMessage(accessToken: string, params: Record<string, any>): Promise<any> {
    return this.post(`${WECOM_API_BASE}/message/send?access_token=${accessToken}`, params);
  }

  /**
   * 获取客服账号列表
   * POST /cgi-bin/kf/account/list
   */
  async getKfAccountList(accessToken: string, offset = 0, limit = 100): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/account/list?access_token=${accessToken}`, {
      offset,
      limit,
    });
  }

  /**
   * 获取客服会话状态
   * POST /cgi-bin/kf/service_state/get
   */
  async getKfServiceState(
    accessToken: string,
    openKfId: string,
    externalUserId: string,
  ): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/service_state/get?access_token=${accessToken}`, {
      open_kfid: openKfId,
      external_userid: externalUserId,
    });
  }

  /**
   * 批量获取微信客服访客基本信息（含 unionid，需企业绑定微信开放平台）
   * POST /cgi-bin/kf/customer/batchget
   */
  async getKfCustomers(accessToken: string, externalUserids: string[]): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/customer/batchget?access_token=${accessToken}`, {
      external_userid_list: externalUserids,
    });
  }

  /**
   * 获取客服账号链接（权威客服链接，与企微后台「接入链接」同源）
   * POST /cgi-bin/kf/add_contact_way
   * 请求 { open_kfid, scene? }；响应 { url }。url 不可手拼/改参（enc_scene 校验），
   * 二维码须由该 url 生成——open_kfid（wk 形态）直接拼 kfid URL 是无效链接
   */
  async addKfContactWay(accessToken: string, openKfId: string, scene?: string): Promise<string> {
    const params: Record<string, any> = { open_kfid: openKfId };
    if (scene) params.scene = scene;
    const result = await this.post(
      `${WECOM_API_BASE}/kf/add_contact_way?access_token=${accessToken}`,
      params,
    );
    return result?.url ?? '';
  }

  /**
   * 获取客服账号的接待人员列表（含实时接待状态）
   * GET /cgi-bin/kf/servicer/list
   * 返回 servicer_list: [{ userid, status }]，status: 0=接待中 1=停止接待
   * （service_state/trans 指定接待人要求对方「正在接待」，选人前须过滤）
   */
  async listKfServicers(accessToken: string, openKfId: string): Promise<any> {
    const url = `${WECOM_API_BASE}/kf/servicer/list?access_token=${accessToken}&open_kfid=${encodeURIComponent(openKfId)}`;
    return this.get(url);
  }

  /**
   * 添加接待人员
   * POST /cgi-bin/kf/servicer/add
   * 请求 { open_kfid, userid_list(1~100) }；响应 result_list: [{ userid, errcode, errmsg }] 逐人结果。
   * 前置：应用须配置在「微信客服-可调用接口的应用」，接待人员须在应用可见范围内
   */
  async addKfServicers(accessToken: string, openKfId: string, useridList: string[]): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/servicer/add?access_token=${accessToken}`, {
      open_kfid: openKfId,
      userid_list: useridList,
    });
  }

  /**
   * 删除接待人员
   * POST /cgi-bin/kf/servicer/del（契约同 add，响应 result_list 逐人结果）
   * 托管（通过API管理）的客服账号只能经此接口调整接待人员，企微后台不可改
   */
  async delKfServicers(accessToken: string, openKfId: string, useridList: string[]): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/servicer/del?access_token=${accessToken}`, {
      open_kfid: openKfId,
      userid_list: useridList,
    });
  }

  /**
   * 变更客服会话状态
   * POST /cgi-bin/kf/service_state/trans
   */
  async transKfServiceState(
    accessToken: string,
    openKfId: string,
    externalUserId: string,
    serviceState: number,
    servicerUserid?: string,
  ): Promise<any> {
    const params: Record<string, any> = {
      open_kfid: openKfId,
      external_userid: externalUserId,
      service_state: serviceState,
    };
    if (servicerUserid) {
      params.servicer_userid = servicerUserid;
    }
    return this.post(
      `${WECOM_API_BASE}/kf/service_state/trans?access_token=${accessToken}`,
      params,
    );
  }

  /**
   * 发送客服消息
   * POST /cgi-bin/kf/send_msg
   */
  async sendKfMessage(accessToken: string, params: Record<string, any>): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/send_msg?access_token=${accessToken}`, params);
  }

  /**
   * 发送事件响应消息（欢迎语等）
   * POST /cgi-bin/kf/send_msg_on_event
   * code 来自事件回调（enter_session 欢迎语 20 秒有效、仅 1 条），不要求 48h 交互窗口
   */
  async sendKfMsgOnEvent(accessToken: string, params: Record<string, any>): Promise<any> {
    return this.post(`${WECOM_API_BASE}/kf/send_msg_on_event?access_token=${accessToken}`, params);
  }

  /**
   * 升级服务：为客户指定专属服务专员（type=1）或客户群（type=2）
   * POST /cgi-bin/kf/customer/upgrade_service
   * 该接口为配置类操作（非消息下发），不受转接后 service_state=2/3 的 send_msg 限制。
   * 要求 userid/chat_id 已在企微「微信客服 → 升级服务」中配置，否则返回 95021。
   */
  async upgradeKfService(accessToken: string, params: Record<string, any>): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/kf/customer/upgrade_service?access_token=${accessToken}`,
      params,
    );
  }

  /**
   * 同步客服消息
   * POST /cgi-bin/kf/sync_msg
   */
  async syncKfMessage(
    accessToken: string,
    openKfId: string,
    cursor?: string,
    token?: string,
    limit = 1000,
  ): Promise<any> {
    const params: Record<string, any> = {
      open_kfid: openKfId,
      limit,
    };
    if (cursor) {
      params.cursor = cursor;
    }
    if (token) {
      params.token = token;
    }
    return this.post(`${WECOM_API_BASE}/kf/sync_msg?access_token=${accessToken}`, params);
  }

  /**
   * OAuth2 静默授权换取成员身份
   * GET /cgi-bin/auth/getuserinfo?code=CODE
   * 用「客户联系」应用 token（需开通客户联系权限）
   */
  async getMemberByCode(
    accessToken: string,
    code: string,
  ): Promise<{ userId?: string; openId?: string; errcode?: number }> {
    const url = `${WECOM_API_BASE}/auth/getuserinfo?access_token=${accessToken}&code=${encodeURIComponent(code)}`;
    const data = await this.get(url);
    return {
      userId: data.userid,
      openId: data.openid,
      errcode: data.errcode,
    };
  }

  /**
   * 获取部门成员基础列表（通讯录，需应用可见范围包含目标部门）
   * GET /cgi-bin/user/simplelist?department_id=ID&fetch_child=1
   */
  async listDepartmentSimpleUsers(
    accessToken: string,
    departmentId: number,
    fetchChild = true,
  ): Promise<any> {
    const url = `${WECOM_API_BASE}/user/simplelist?access_token=${accessToken}&department_id=${departmentId}&fetch_child=${fetchChild ? 1 : 0}`;
    return this.get(url);
  }

  /**
   * 获取部门列表（通讯录）：返回该部门及其全部子部门的平铺数组
   * GET /cgi-bin/department/list?id=ID（缺省 id=根部门）
   */
  async listDepartments(accessToken: string, departmentId?: number): Promise<any> {
    const q = departmentId ? `&id=${departmentId}` : '';
    const url = `${WECOM_API_BASE}/department/list?access_token=${accessToken}${q}`;
    return this.get(url);
  }

  /**
   * 读取成员详情（通讯录，含 avatar/position 基础字段）
   * GET /cgi-bin/user/get?userid=USERID
   */
  async getMember(accessToken: string, userid: string): Promise<any> {
    const url = `${WECOM_API_BASE}/user/get?access_token=${accessToken}&userid=${encodeURIComponent(userid)}`;
    return this.get(url);
  }

  /**
   * 获取客户详情（企微好友/客服访客，客户联系权限）
   * GET /cgi-bin/externalcontact/get?external_userid=XXX
   */
  async getExternalContact(accessToken: string, externalUserId: string): Promise<any> {
    const url = `${WECOM_API_BASE}/externalcontact/get?access_token=${accessToken}&external_userid=${encodeURIComponent(externalUserId)}`;
    return this.get(url);
  }

  /**
   * 客户标签勾选/移除（双写企微原生标签，销售聊天界面可见）
   * POST /cgi-bin/externalcontact/mark_tag
   */
  async markTags(
    accessToken: string,
    params: {
      externalUserId: string;
      addTag?: string[];
      removeTag?: string[];
    },
  ): Promise<any> {
    const body: Record<string, any> = {
      userid: params.externalUserId,
    };
    if (params.addTag?.length) body.add_tag = params.addTag;
    if (params.removeTag?.length) body.remove_tag = params.removeTag;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/mark_tag?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 发送加好友欢迎语（事件回调后 20 秒内、每个 WelcomeCode 仅一次有效）
   * POST /cgi-bin/externalcontact/send_welcome_msg
   * miniprogram 可选：福利卡片附件（text 与 attachments 同发，pic_media_id 为临时素材）
   */
  async sendWelcomeMsg(
    accessToken: string,
    params: {
      code: string;
      content: string;
      miniprogram?: { appid: string; title: string; picMediaId: string; page: string };
    },
  ): Promise<any> {
    const body: Record<string, any> = {
      welcome_code: params.code,
      text: { content: params.content },
    };
    if (params.miniprogram) {
      body.attachments = [
        {
          msgtype: 'miniprogram',
          miniprogram: {
            appid: params.miniprogram.appid,
            title: params.miniprogram.title,
            pic_media_id: params.miniprogram.picMediaId,
            page: params.miniprogram.page,
          },
        },
      ];
    }
    return this.post(
      `${WECOM_API_BASE}/externalcontact/send_welcome_msg?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 生成/更新「联系我」活码配置（F8 站外获客）
   * POST /cgi-bin/externalcontact/add_contact_way
   */
  async addContactWay(
    accessToken: string,
    params: {
      type: number; // 1 单人 / 2 多人
      scene: number; // 1 在小程序中联系 / 2 通过二维码联系
      user?: string[];
      party?: string[];
      state?: string;
      remark?: string;
      autoAddCustomerTag?: number;
      customerType?: number;
      skipVerify?: boolean; // 外部客户添加是否免验证（企微文档 96348），默认 true=免验证
    },
  ): Promise<any> {
    const { skipVerify, ...rest } = params;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/add_contact_way?access_token=${accessToken}`,
      { ...rest, skip_verify: skipVerify ?? true },
    );
  }

  /**
   * 编辑「联系我」活码配置（码面不变，改配置即换接待成员）
   * POST /cgi-bin/externalcontact/update_contact_way
   */
  async updateContactWay(
    accessToken: string,
    params: {
      configId: string;
      type: number; // 1 单人 / 2 多人
      scene: number; // 1 在小程序中联系 / 2 通过二维码联系
      user?: string[];
      party?: string[];
      state?: string;
      remark?: string;
      skipVerify?: boolean; // 外部客户添加是否免验证；仅传了才透传（局部更新语义，undefined 不进 body）
    },
  ): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/update_contact_way?access_token=${accessToken}`,
      {
        config_id: params.configId,
        type: params.type,
        scene: params.scene,
        user: params.user,
        party: params.party,
        state: params.state,
        remark: params.remark,
        skip_verify: params.skipVerify,
      },
    );
  }

  /**
   * 获取「联系我」配置（按 config_id 查询，返回 contact_way[0].qr_code）
   * 注意：此接口为 POST，config_id 走 body
   * POST /cgi-bin/externalcontact/get_contact_way?access_token=TOKEN
   */
  async getContactWay(accessToken: string, configId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/get_contact_way?access_token=${accessToken}`,
      { config_id: configId },
    );
  }

  /**
   * 删除「联系我」活码配置（活码停用）
   * POST /cgi-bin/externalcontact/del_contact_way
   */
  async delContactWay(accessToken: string, configId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/del_contact_way?access_token=${accessToken}`,
      {
        config_id: configId,
      },
    );
  }

  // ─── 客户群「加入群聊」add_join_way / 群聊列表（门店客户群）───

  /**
   * 获取客户群列表（按群主 userid 过滤，每次 ≤100 人，否则 81017）
   * POST /cgi-bin/externalcontact/groupchat/list
   * body: { cursor?, limit(必填 1~1000), owner_filter?: { userid_list: string[] (≤100) } }
   * 返回 { group_chat_list: [{ chat_id, status }], next_cursor }
   */
  async listGroupChats(
    accessToken: string,
    params: {
      cursor?: string;
      limit?: number;
      ownerUserids?: string[];
    },
  ): Promise<{
    group_chat_list?: Array<{ chat_id: string; status?: number }>;
    next_cursor?: string;
  }> {
    const body: Record<string, any> = { limit: params.limit ?? 1000 };
    if (params.cursor) body.cursor = params.cursor;
    if (params.ownerUserids?.length) {
      body.owner_filter = { userid_list: params.ownerUserids };
    }
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/list?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 获取客户群详情（群名/群主/成员列表）
   * POST /cgi-bin/externalcontact/groupchat/get
   * body: { chat_id, need_name: 1 }
   * 外部客户数 = member_list.filter(m => m.type === 2).length；总人数 = member_list.length
   */
  async getGroupChat(accessToken: string, chatId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/get?access_token=${accessToken}`,
      { chat_id: chatId, need_name: 1 },
    );
  }

  /**
   * 创建「客户群-加入群聊」配置（scene=2 二维码）
   * POST /cgi-bin/externalcontact/groupchat/add_join_way
   * 注意：add_join_way 不返回二维码，创建后须再调 getJoinWay 取 qr_code
   */
  async addJoinWay(
    accessToken: string,
    params: {
      scene?: number; // 2 = 通过二维码加入群聊
      remark?: string;
      autoCreateRoom?: boolean; // 满员自动建新群，默认 true
      roomBaseName?: string; // 自动建群群名前缀（≤40 字符）
      roomBaseId?: number; // 自动建群起始序号
      chatIdList: string[]; // 种子群 chat_id（1~5）
      state?: string; // ≤30 UTF-8 字节
    },
  ): Promise<{ config_id: string }> {
    const body: Record<string, any> = {
      scene: params.scene ?? 2,
      auto_create_room: params.autoCreateRoom === false ? 0 : 1,
      chat_id_list: params.chatIdList,
    };
    if (params.remark !== undefined) body.remark = params.remark;
    if (params.roomBaseName !== undefined) body.room_base_name = params.roomBaseName;
    if (params.roomBaseId !== undefined) body.room_base_id = params.roomBaseId;
    if (params.state !== undefined) body.state = params.state;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/add_join_way?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 获取「客户群-加入群聊」配置（含 qr_code）
   * POST /cgi-bin/externalcontact/groupchat/get_join_way
   */
  async getJoinWay(accessToken: string, configId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/get_join_way?access_token=${accessToken}`,
      { config_id: configId },
    );
  }

  /**
   * 更新「客户群-加入群聊」配置（全量覆盖，未传字段会被清空）
   * POST /cgi-bin/externalcontact/groupchat/update_join_way
   */
  async updateJoinWay(
    accessToken: string,
    params: {
      configId: string;
      scene?: number;
      remark?: string;
      autoCreateRoom?: boolean;
      roomBaseName?: string;
      roomBaseId?: number;
      chatIdList: string[];
      state?: string;
    },
  ): Promise<any> {
    const body: Record<string, any> = {
      config_id: params.configId,
      scene: params.scene ?? 2,
      auto_create_room: params.autoCreateRoom === false ? 0 : 1,
      chat_id_list: params.chatIdList,
    };
    if (params.remark !== undefined) body.remark = params.remark;
    if (params.roomBaseName !== undefined) body.room_base_name = params.roomBaseName;
    if (params.roomBaseId !== undefined) body.room_base_id = params.roomBaseId;
    if (params.state !== undefined) body.state = params.state;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/update_join_way?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 删除「客户群-加入群聊」配置（不影响已建好的群）
   * POST /cgi-bin/externalcontact/groupchat/del_join_way
   */
  async delJoinWay(accessToken: string, configId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/groupchat/del_join_way?access_token=${accessToken}`,
      { config_id: configId },
    );
  }

  // ─── 获客助手获客链接 customer_acquisition（线上活动/渠道加好友链接）───

  /**
   * 获取当前有效且本应用创建的获客链接 id 列表（不返回详情，需逐条 get）
   * POST /cgi-bin/externalcontact/customer_acquisition/list_link
   */
  async listAcquisitionLinks(
    accessToken: string,
    params: { limit?: number; cursor?: string } = {},
  ): Promise<{ link_id_list?: string[]; next_cursor?: string }> {
    const body: Record<string, any> = {};
    if (params.limit !== undefined) body.limit = params.limit;
    if (params.cursor) body.cursor = params.cursor;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/list_link?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 获取获客链接详情（link + range + priority_option）
   * POST /cgi-bin/externalcontact/customer_acquisition/get
   */
  async getAcquisitionLink(accessToken: string, linkId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/get?access_token=${accessToken}`,
      { link_id: linkId },
    );
  }

  /**
   * 创建获客链接
   * POST /cgi-bin/externalcontact/customer_acquisition/create_link
   * range.user_list 与 range.department_list 不可同时为空，覆盖总人数 ≤500；
   * priority_option.priority_type=2 时 priority_userid_list 必填（≤1000）。
   */
  async createAcquisitionLink(
    accessToken: string,
    params: {
      linkName: string;
      range: { userList?: string[]; departmentList?: number[] };
      skipVerify?: boolean;
      priorityOption?: { priorityType: 1 | 2; priorityUseridList?: string[] };
      markSource?: boolean;
    },
  ): Promise<{ link?: { link_id: string; link_name: string; url: string; create_time?: number } }> {
    const range: Record<string, any> = {};
    if (params.range.userList?.length) range.user_list = params.range.userList;
    if (params.range.departmentList?.length) range.department_list = params.range.departmentList;
    const body: Record<string, any> = {
      link_name: params.linkName,
      range,
    };
    if (params.skipVerify !== undefined) body.skip_verify = params.skipVerify;
    if (params.priorityOption) {
      body.priority_option = {
        priority_type: params.priorityOption.priorityType,
        ...(params.priorityOption.priorityUseridList?.length
          ? { priority_userid_list: params.priorityOption.priorityUseridList }
          : {}),
      };
    }
    if (params.markSource !== undefined) body.mark_source = params.markSource;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/create_link?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 更新获客链接（range / priority_option 覆盖式，传当前完整值）
   * POST /cgi-bin/externalcontact/customer_acquisition/update_link
   */
  async updateAcquisitionLink(
    accessToken: string,
    params: {
      linkId: string;
      linkName?: string;
      range?: { userList?: string[]; departmentList?: number[] };
      skipVerify?: boolean;
      priorityOption?: { priorityType: 1 | 2; priorityUseridList?: string[] } | null;
      markSource?: boolean;
    },
  ): Promise<{ errcode: number; errmsg?: string }> {
    const body: Record<string, any> = { link_id: params.linkId };
    if (params.linkName !== undefined) body.link_name = params.linkName;
    if (params.range !== undefined) {
      body.range = {
        user_list: params.range.userList ?? [],
        department_list: params.range.departmentList ?? [],
      };
    }
    if (params.skipVerify !== undefined) body.skip_verify = params.skipVerify;
    if (params.markSource !== undefined) body.mark_source = params.markSource;
    if (params.priorityOption) {
      body.priority_option = {
        priority_type: params.priorityOption.priorityType,
        ...(params.priorityOption.priorityUseridList?.length
          ? { priority_userid_list: params.priorityOption.priorityUseridList }
          : {}),
      };
    }
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/update_link?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 删除获客链接（删除后不可用；API 删除不触发 delete_link 回调）
   * POST /cgi-bin/externalcontact/customer_acquisition/delete_link
   */
  async deleteAcquisitionLink(accessToken: string, linkId: string): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/delete_link?access_token=${accessToken}`,
      { link_id: linkId },
    );
  }

  /**
   * 获取通过获客链接添加的客户列表（只读）
   * POST /cgi-bin/externalcontact/customer_acquisition/customer
   * limit ≤1000；返回 customer_list: [{ external_userid, userid, chat_status, state }]
   */
  async getAcquisitionCustomers(
    accessToken: string,
    params: { linkId: string; limit?: number; cursor?: string },
  ): Promise<{
    customer_list?: Array<{
      external_userid: string;
      userid?: string;
      chat_status?: number;
      state?: string;
    }>;
    next_cursor?: string;
  }> {
    const body: Record<string, any> = { link_id: params.linkId };
    if (params.limit !== undefined) body.limit = params.limit;
    if (params.cursor) body.cursor = params.cursor;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/customer?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 获客链接统计（仅可查最近 180 天，起止相差 ≤30 天，日粒度闭区间秒级时间戳）
   * POST /cgi-bin/externalcontact/customer_acquisition/statistic
   */
  async getAcquisitionStatistic(
    accessToken: string,
    params: { linkId: string; startTime: number; endTime: number },
  ): Promise<{ click_link_customer_cnt?: number; new_customer_cnt?: number }> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition/statistic?access_token=${accessToken}`,
      {
        link_id: params.linkId,
        start_time: params.startTime,
        end_time: params.endTime,
      },
    );
  }

  /**
   * 获取获客助手额度（GET）
   * GET /cgi-bin/externalcontact/customer_acquisition_quota
   * 返回 { total, balance, quota_list: [{ expire_date, balance }] }
   */
  async getAcquisitionQuota(accessToken: string): Promise<any> {
    return this.get(
      `${WECOM_API_BASE}/externalcontact/customer_acquisition_quota?access_token=${accessToken}`,
    );
  }

  /**
   * 上传临时素材（图片），返回 media_id（3 天有效）
   * POST /cgi-bin/media/upload?access_token=TOKEN&type=image
   */
  async uploadTempImage(
    accessToken: string,
    buffer: Buffer,
    filename = 'image.png',
  ): Promise<{ media_id: string; created_at?: string; type?: string }> {
    // 手拼 multipart 而非全局 FormData+Blob：Node 22.12 内置 undici 的 fetch+FormData
    // 上传存在请求体丢失 bug（实测 22.12.0 恒定被企微拒 44001 empty media data、22.21 正常，
    // FormData 序列化本身正常、丢在传输层）——手拼 Buffer body 对 Node 版本免疫
    // 企微 media/upload?type=image 只接受合法 JPG/PNG，按真实字节决定 MIME 与后缀，
    // 避免 webp/gif/HTML 兜底页顶着 image/png 上传报 40123 invalid image format。
    const format = detectImageFormat(buffer);
    if (format === 'unknown') {
      throw new Error(
        `unsupported image format for wecom media/upload (bytes=${buffer.length}, file=${filename})`,
      );
    }
    const contentType = format === 'png' ? 'image/png' : 'image/jpeg';
    const ext = format === 'png' ? '.png' : '.jpg';
    const safeName = filename.replace(/["\r\n]/g, '');
    const baseName = safeName.replace(/\.[^./\\]*$/, '') || 'image';
    const finalName = `${baseName}${ext}`;
    const boundary = `----meiliclub${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const head = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="media"; filename="${finalName}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`,
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat([head, buffer, tail]);

    const response = await fetch(
      `${WECOM_API_BASE}/media/upload?access_token=${accessToken}&type=image`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
      },
    );
    const data = await response.json();

    if (data.errcode && data.errcode !== 0) {
      this.logger.error(`上传临时素材失败: ${data.errmsg} (errcode: ${data.errcode})`);
      throw new Error(`企业微信 API 错误: ${data.errmsg} (errcode: ${data.errcode})`);
    }

    return data;
  }

  /**
   * 下载临时素材（GET /cgi-bin/media/get → Buffer；KF 入站媒体转存用，media_id 仅 3 天有效）。
   * 成功时响应体即素材二进制流（voice=amr / image=jpg / video=mp4 / file=原始字节）；
   * 失败时返回 JSON {errcode, errmsg}——按首字节判别。40007 = 素材过期（调用方按 EXPIRED 终态处理），
   * 60020 = 可信 IP 校验拒绝（调用方 kf-api 侧做自建应用 token 降级，与 uploadCardCoverBuffer 同范式）。
   */
  async getMedia(accessToken: string, mediaId: string): Promise<Buffer> {
    const response = await fetch(
      `${WECOM_API_BASE}/media/get?access_token=${accessToken}&media_id=${encodeURIComponent(mediaId)}`,
      { signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.mediaMs) },
    );
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf[0] === 0x7b /* '{' */) {
      try {
        const data = JSON.parse(buf.toString('utf8'));
        if (data.errcode !== undefined && data.errcode !== 0) {
          this.logger.error(`下载临时素材失败: ${data.errmsg} (errcode: ${data.errcode})`);
          throw new Error(`企业微信 API 错误: ${data.errmsg} (errcode: ${data.errcode})`);
        }
      } catch (err) {
        // JSON 解析失败但首字节是 '{'：非企微错误结构，按二进制素材放行（理论不可达，防御性）
        if ((err as Error).message.includes('errcode')) throw err;
      }
    }
    return buf;
  }

  /**
   * 获取 agent_config 的 ticket（wx.agentConfig 签名专用，与企业 jsapi_ticket 是两种 ticket，不可混用）
   * GET /cgi-bin/ticket/get?access_token=TOKEN&type=agent_config
   */
  async getAgentConfigTicket(accessToken: string): Promise<string> {
    return this.getTicketCached(accessToken, 'agent_config');
  }

  /**
   * 创建朋友圈发表任务（backlog Phase 3 #4：内容辅助，不自动发——
   * 本接口仅把内容任务推送到成员企微客户端，发表由成员手动确认）
   * POST /cgi-bin/externalcontact/add_moment_task?access_token=TOKEN
   * 返回 { errcode, jobid }（异步创建，结果经 getMomentTaskResult 轮询）
   */
  async addMomentTask(
    accessToken: string,
    params: {
      text?: { content: string };
      attachments?: Array<Record<string, any>>;
      visibleRange?: {
        senderList?: { userList?: string[]; departmentList?: number[] };
        externalContactList?: { tagList?: string[] };
      };
    },
  ): Promise<{ errcode: number; errmsg?: string; jobid?: string }> {
    const body: Record<string, any> = {};
    if (params.text) body.text = params.text;
    if (params.attachments?.length) {
      body.attachments = params.attachments;
    }
    if (params.visibleRange) {
      body.visible_range = {
        ...(params.visibleRange.senderList
          ? {
              sender_list: {
                ...(params.visibleRange.senderList.userList
                  ? { user_list: params.visibleRange.senderList.userList }
                  : {}),
                ...(params.visibleRange.senderList.departmentList
                  ? { department_list: params.visibleRange.senderList.departmentList }
                  : {}),
              },
            }
          : {}),
        ...(params.visibleRange.externalContactList
          ? {
              external_contact_list: {
                tag_list: params.visibleRange.externalContactList.tagList,
              },
            }
          : {}),
      };
    }
    return this.post(
      `${WECOM_API_BASE}/externalcontact/add_moment_task?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 查询朋友圈发表任务创建结果（jobid 24h 有效）
   * GET /cgi-bin/externalcontact/get_moment_task_result?access_token=TOKEN&jobid=JOBID
   * status: 1 开始 / 2 进行中 / 3 完成；status=3 时 result.errcode=0 → moment_id + invalid_sender_list
   */
  async getMomentTaskResult(accessToken: string, jobId: string): Promise<any> {
    const url = `${WECOM_API_BASE}/externalcontact/get_moment_task_result?access_token=${accessToken}&jobid=${encodeURIComponent(jobId)}`;
    return this.get(url);
  }

  /**
   * 获取朋友圈任务详情（P2.5 P0 发表回执）：按 moment_id 查每个成员的发表状态
   * POST /cgi-bin/externalcontact/get_moment_task?access_token=TOKEN  body: { moment_id, cursor? }
   * 返回 { errcode, next_cursor, task_list: [{userid, publish_status}] }（1=未发表 2=已发表）
   * 2026-10-21 真机实测结构；成员多时 next_cursor 分页，调用方需循环取全
   */
  async getMomentTask(
    accessToken: string,
    momentId: string,
    cursor = '',
  ): Promise<{ errcode?: number; errmsg?: string; next_cursor?: string; task_list?: any[] }> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/get_moment_task?access_token=${accessToken}`,
      { moment_id: momentId, ...(cursor ? { cursor } : {}) },
    );
  }

  /**
   * 获取朋友圈互动数据（P2.5 P1）：按 moment_id + userid 查指定成员发表的朋友圈的点赞/评论客户列表
   * POST /cgi-bin/externalcontact/get_moment_comments?access_token=TOKEN
   * body: { moment_id, userid, cursor, limit } → 顶层 { errcode, comment_list, like_list, next_cursor? }
   * 2026-10-21 真机实测：**userid 必传**——只传 moment_id 会被企微误报 60011 no privilege；
   * 成员未发表时返回空列表 errcode=0。红线10：互动数据仅作运营观察，不进考核指标
   */
  async getMomentComments(
    accessToken: string,
    momentId: string,
    userid: string,
    cursor = '',
    limit = 100,
  ): Promise<any> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/get_moment_comments?access_token=${accessToken}`,
      { moment_id: momentId, userid, cursor, limit },
    );
  }

  /**
   * 创建企业群发任务（PRD F11 计划群发）
   * POST /cgi-bin/externalcontact/add_msg_template
   * 官方语义：调用该接口并不会直接发送消息给客户——任务创建后每个成员的企微客户端
   * 收到「群发助手」通知，成员确认后才会执行发送（P1 人工确认红线的官方承载）。
   * 任务自动路由到每客户的「最后互动成员」（与本系统归属销售可能不一致，预检须提示）。
   * external_userid 单次 ≤10000（超限调用方分片）；text.content ≤4000 字节；attachments ≤9。
   * 返回 { msgid, fail_list }；官方频控（成员每月可接收条数=当月天数）在终端侧，调用方不可见。
   */
  async addMsgTemplate(
    accessToken: string,
    params: {
      externalUserids: string[];
      text?: { content: string };
      attachments?: Array<Record<string, any>>;
    },
  ): Promise<{ msgid?: string; fail_list?: string[] }> {
    const body: Record<string, any> = {
      chat_type: 'single',
      external_userid: params.externalUserids,
    };
    if (params.text) body.text = params.text;
    if (params.attachments?.length) body.attachments = params.attachments;
    return this.post(
      `${WECOM_API_BASE}/externalcontact/add_msg_template?access_token=${accessToken}`,
      body,
    );
  }

  /**
   * 获取群发成员发送任务列表（回执第一跳：sender 级）
   * POST /cgi-bin/externalcontact/get_groupmsg_task
   * sender status: 0未执行 / 1发送中 / 2已发送 / 3已过期（全部 ∈ {2,3} = 任务终态）
   */
  async getGroupMsgTask(
    accessToken: string,
    msgid: string,
  ): Promise<{ sender_list?: Array<{ userid: string; status: number; send_time?: number }> }> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/get_groupmsg_task?access_token=${accessToken}`,
      { msgid },
    );
  }

  /**
   * 获取企业群发成员执行结果（回执第二跳：逐 sender，cursor 分页）
   * POST /cgi-bin/externalcontact/get_groupmsg_send_result
   * send_list[].status: 0未发送 / 1已发送 / 2客户非好友 / 3客户已收到其他群发（官方频控拒绝的事后实证）
   */
  async getGroupMsgSendResult(
    accessToken: string,
    msgid: string,
    userid: string,
    cursor = '',
  ): Promise<{
    next_cursor?: string;
    send_list?: Array<{ external_userid: string; status: number; send_time?: number }>;
  }> {
    return this.post(
      `${WECOM_API_BASE}/externalcontact/get_groupmsg_send_result?access_token=${accessToken}`,
      { msgid, userid, cursor },
    );
  }

  /** 临时素材上传（群发 image/小程序封面用，media_id 3 天有效，派发时现传现用） */
  async uploadTempAsset(
    accessToken: string,
    buffer: Buffer,
    filename = 'image.png',
  ): Promise<{ media_id: string }> {
    const type = filename.toLowerCase().endsWith('.gif')
      ? 'image/gif'
      : filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : 'image/png';
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(buffer)], { type }), filename);
    const response = await fetch(
      `${WECOM_API_BASE}/media/upload?access_token=${accessToken}&type=image`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs) },
    );
    const data = await response.json();
    if (data.errcode && data.errcode !== 0) {
      throw new Error(`上传临时素材失败: ${data.errmsg} (errcode: ${data.errcode})`);
    }
    return data;
  }

  /**
   * 上传朋友圈图片资源（仅 JPG/PNG，≤10MB），返回 media_id（3 天有效，不落库复用）
   * POST /cgi-bin/media/upload_attachment?access_token=TOKEN&media_type=image&attachment_type=1
   * attachment_type: 1 = 朋友圈图片
   */
  async uploadMomentAttachment(
    accessToken: string,
    buffer: Buffer,
    filename = 'image.png',
  ): Promise<{ media_id: string }> {
    const ext =
      filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : 'image/png';
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(buffer)], { type: ext }), filename);

    const response = await fetch(
      `${WECOM_API_BASE}/media/upload_attachment?access_token=${accessToken}&media_type=image&attachment_type=1`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs) },
    );
    const data = await response.json();

    if (data.errcode && data.errcode !== 0) {
      this.logger.error(`上传朋友圈图片失败: ${data.errmsg} (errcode: ${data.errcode})`);
      throw new Error(`企业微信 API 错误: ${data.errmsg} (errcode: ${data.errcode})`);
    }

    return data;
  }

  /**
   * 获取 jsapi_ticket（侧边栏 JS-SDK 签名用，Redis 缓存 ~2h）
   * GET /cgi-bin/get_jsapi_ticket?access_token=TOKEN
   */
  async getJsapiTicket(accessToken: string): Promise<string> {
    return this.getTicketCached(accessToken, 'jsapi');
  }

  /**
   * ticket 通用获取（Redis 缓存 7000s；企微 ticket 有效期 7200s）
   * key 含 token 指纹：不同应用（secret）的 ticket 不同，防止多应用串用
   */
  private async getTicketCached(
    accessToken: string,
    type: 'jsapi' | 'agent_config',
  ): Promise<string> {
    const tokenFp = crypto.createHash('md5').update(accessToken).digest('hex').slice(0, 8);
    const cacheKey = `wecom:ticket:${type}:${tokenFp}`;
    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) return cached;
    } catch {
      this.logger.warn('Redis ticket 缓存读取失败，直接请求 API');
    }

    const url =
      type === 'jsapi'
        ? `${WECOM_API_BASE}/get_jsapi_ticket?access_token=${accessToken}`
        : `${WECOM_API_BASE}/ticket/get?access_token=${accessToken}&type=agent_config`;
    const data = await this.get(url);

    try {
      await this.redisService.set(cacheKey, data.ticket, 7000 * 1000);
    } catch {
      this.logger.warn('Redis ticket 缓存写入失败');
    }
    return data.ticket;
  }

  private async get(url: string): Promise<any> {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
    });
    const data = await response.json();

    if (data.errcode && data.errcode !== 0) {
      this.logger.error(`企业微信 API 调用失败: ${data.errmsg} (errcode: ${data.errcode})`);
      throw new Error(`企业微信 API 错误: ${data.errmsg} (errcode: ${data.errcode})`);
    }

    return data;
  }

  private async post(url: string, body: Record<string, any>): Promise<any> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WECOM_FETCH_TIMEOUT.apiMs),
    });
    const data = await response.json();

    if (data.errcode && data.errcode !== 0) {
      this.logger.error(`企业微信 API 调用失败: ${data.errmsg} (errcode: ${data.errcode})`);
      throw new Error(`企业微信 API 错误: ${data.errmsg} (errcode: ${data.errcode})`);
    }

    return data;
  }
}
