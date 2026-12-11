import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';

@Injectable()
export class WechatKfApiService {
  private readonly logger = new Logger(WechatKfApiService.name);
  constructor(
    private readonly wecomApiService: WecomApiService,
    private readonly settings: SettingsService,
  ) {}

  get corpId(): string {
    return this.settings.get('WX_WORK_CORP_ID') ?? '';
  }

  get kfSecret(): string {
    return this.settings.get('WX_WORK_KF_SECRET') ?? '';
  }

  async getAccessToken(): Promise<string> {
    return this.wecomApiService.getAccessToken(this.corpId, this.kfSecret);
  }

  async getKfAccountList(offset = 0, limit = 100): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.getKfAccountList(accessToken, offset, limit);
  }

  async getKfServiceState(openKfId: string, externalUserId: string): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.getKfServiceState(accessToken, openKfId, externalUserId);
  }

  /** 接待人员列表（含实时接待状态）：[{ userid, status }]，status 0=接待中 1=停止接待 */
  async getKfServicerList(openKfId: string): Promise<Array<{ userid: string; status: number }>> {
    const accessToken = await this.getAccessToken();
    const result = await this.wecomApiService.listKfServicers(accessToken, openKfId);
    return result.servicer_list ?? [];
  }

  /** 客服账号的权威客服链接（kf/add_contact_way）；小程序入口与扫码二维码用它，勿手拼 kfid URL */
  async getKfContactWayUrl(openKfId: string, scene?: string): Promise<string> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.addKfContactWay(accessToken, openKfId, scene);
  }

  /** 添加接待人员（响应 result_list 逐人成败） */
  async addKfServicerList(openKfId: string, useridList: string[]): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.addKfServicers(accessToken, openKfId, useridList);
  }

  /** 删除接待人员（响应 result_list 逐人成败） */
  async delKfServicerList(openKfId: string, useridList: string[]): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.delKfServicers(accessToken, openKfId, useridList);
  }

  /** 名片指向 / 人工接待的企微成员 userid（WX_WORK_CONTACT_CARD_USERID，未配置时为空，调用侧跳过名片推送） */
  get humanServicerUserid(): string {
    return this.settings.get('WX_WORK_CONTACT_CARD_USERID') ?? '';
  }

  async transKfServiceState(
    openKfId: string,
    externalUserId: string,
    serviceState: number,
    servicerUserid?: string,
  ): Promise<any> {
    const accessToken = await this.getAccessToken();
    // service_state=3（人工接待）企微要求 servicer_userid 必填，缺省回退到配置的人工成员
    const servicer = servicerUserid ?? (serviceState === 3 ? this.humanServicerUserid : undefined);
    return this.wecomApiService.transKfServiceState(
      accessToken,
      openKfId,
      externalUserId,
      serviceState,
      servicer,
    );
  }

  async sendKfMessage(params: Record<string, any>): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.sendKfMessage(accessToken, params);
  }

  async sendText(openKfId: string, externalUserId: string, content: string): Promise<any> {
    return this.sendKfMessage({
      touser: externalUserId,
      open_kfid: openKfId,
      msgtype: 'text',
      text: { content },
    });
  }

  /** 事件响应消息：凭 enter_session 事件的 welcome_code 发欢迎语（20 秒有效、仅 1 条，不要求 48h 交互） */
  async sendMsgOnEvent(code: string, content: string): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.sendKfMsgOnEvent(accessToken, {
      code,
      msgtype: 'text',
      text: { content },
    });
  }

  async sendLink(
    openKfId: string,
    externalUserId: string,
    link: { title: string; desc: string; url: string; thumb_url?: string },
  ): Promise<any> {
    return this.sendKfMessage({
      touser: externalUserId,
      open_kfid: openKfId,
      msgtype: 'link',
      link,
    });
  }

  /**
   * 发送企业联系人名片（F2 引导加企微成员）
   * 客户点击名片即可添加该企微成员
   */
  async sendBusinessCard(openKfId: string, externalUserId: string, userid: string): Promise<any> {
    return this.sendKfMessage({
      touser: externalUserId,
      open_kfid: openKfId,
      msgtype: 'business_card',
      business_card: { userid },
    });
  }

  /**
   * 发送小程序卡片消息
   * 官方文档要求 pagepath 以 .html 为后缀，否则在微信中打开提示找不到页面
   */
  async sendMiniProgram(
    openKfId: string,
    externalUserId: string,
    miniProgram: {
      appid: string;
      title: string;
      thumbMediaId: string;
      pagePath: string;
    },
  ): Promise<any> {
    return this.sendKfMessage({
      touser: externalUserId,
      open_kfid: openKfId,
      msgtype: 'miniprogram',
      miniprogram: {
        appid: miniProgram.appid,
        title: miniProgram.title,
        thumb_media_id: miniProgram.thumbMediaId,
        pagepath: this.ensureHtmlSuffix(miniProgram.pagePath),
      },
    });
  }

  /** 上传临时图片素材（供小程序卡片封面等场景），media_id 3 天有效 */
  async uploadKfTempImage(buffer: Buffer, filename = 'cover.png'): Promise<string> {
    const accessToken = await this.getAccessToken();
    this.logger.log(
      `上传临时素材: bytes=${buffer.length}, filename=${filename}, tokenHead=${accessToken.slice(0, 8)}`,
    );
    const result = await this.wecomApiService.uploadTempImage(accessToken, buffer, filename);
    return result.media_id;
  }

  /**
   * 上传小程序卡片封面图（本地文件路径版，读文件后走 buffer 版）。
   * media/upload 属通用接口，按自建应用校验可信 IP（errcode 60020），
   * kf token 被拒时自动降级用自建应用 token 上传。
   */
  async uploadCardCover(coverPath: string): Promise<string> {
    return this.uploadCardCoverBuffer(fs.readFileSync(coverPath));
  }

  /** 小程序卡片封面图 buffer 版（商品图下载后上传复用同一套 60020 降级逻辑） */
  async uploadCardCoverBuffer(buffer: Buffer): Promise<string> {
    try {
      return await this.uploadKfTempImage(buffer, 'card-cover.png');
    } catch (err: any) {
      if (!err.message.includes('60020')) throw err;
      this.logger.warn('kf token 上传被 60020 拒绝，降级用自建应用 token');
      const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
      const appSecret = this.settings.get('WX_WORK_SECRET') ?? '';
      const appToken = await this.wecomApiService.getAccessToken(corpId, appSecret);
      const result = await this.wecomApiService.uploadTempImage(appToken, buffer, 'card-cover.png');
      return result.media_id;
    }
  }

  /**
   * 下载客服会话入站媒体（media/get → Buffer；40007 素材过期由调用方按 EXPIRED 终态处理）。
   * media/get 是否受 60020 可信 IP 校验官方文档未明确（真机 spike 挂账）——按受限设计先行：
   * kf token 被拒时自动降级用自建应用 token，无论 spike 结论都正确（uploadCardCoverBuffer 同范式）。
   */
  async getKfMedia(mediaId: string): Promise<Buffer> {
    const accessToken = await this.getAccessToken();
    try {
      return await this.wecomApiService.getMedia(accessToken, mediaId);
    } catch (err: any) {
      if (!err.message.includes('60020')) throw err;
      this.logger.warn('kf token 下载媒体被 60020 拒绝，降级用自建应用 token');
      const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
      const appSecret = this.settings.get('WX_WORK_SECRET') ?? '';
      const appToken = await this.wecomApiService.getAccessToken(corpId, appSecret);
      return this.wecomApiService.getMedia(appToken, mediaId);
    }
  }

  /** `pages/a/index?x=1` → `pages/a/index.html?x=1`（企微客服消息的 pagepath 要求） */
  private ensureHtmlSuffix(path: string): string {
    const [pathname, query] = path.split('?');
    const withSuffix = pathname.endsWith('.html') ? pathname : `${pathname}.html`;
    return query ? `${withSuffix}?${query}` : withSuffix;
  }

  /**
   * 升级服务：为客户指定专属服务专员（企微原生配置，非消息下发，
   * 故不受转接后 service_state=2/3 的 send_msg 限制）。
   * 要求 userid 已在企微「微信客服 → 升级服务」配置为专员服务，否则 95021。
   */
  async upgradeService(
    openKfId: string,
    externalUserId: string,
    userid: string,
    wording?: string,
  ): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.upgradeKfService(accessToken, {
      open_kfid: openKfId,
      external_userid: externalUserId,
      type: 1,
      member: wording ? { userid, wording } : { userid },
    });
  }

  async syncKfMessage(
    openKfId: string,
    cursor?: string,
    token?: string,
    limit = 1000,
  ): Promise<any> {
    const accessToken = await this.getAccessToken();
    return this.wecomApiService.syncKfMessage(accessToken, openKfId, cursor, token, limit);
  }
}
