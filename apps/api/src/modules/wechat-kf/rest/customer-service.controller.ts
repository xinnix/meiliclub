import { Controller, Get, Logger } from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';
import { WechatKfApiService } from '../services/kf-api.service';

/**
 * 小程序「在线咨询」入口配置（公开端点）：
 * corpId + 客服链接供 wx.openCustomerServiceChat 拉起微信客服会话。
 * 链接解析顺序：WX_WORK_KF_ENTRY_URL → OPEN_KFID 拼接 → 企微 kf/account/list 首个账号。
 * 缺配置返回空串，由前端判空提示，不抛 500。
 */
@Controller('customer-service')
export class CustomerServiceController {
  private readonly logger = new Logger(CustomerServiceController.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly kfApiService: WechatKfApiService,
  ) {}

  @Get('entry')
  async entry() {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const url = await this.resolveEntryUrl();
    const welcome = this.settings.get('WX_WORK_KF_WELCOME') ?? '';
    return { corpId, url, welcome };
  }

  private async resolveEntryUrl(): Promise<string> {
    const entryUrl = this.settings.get('WX_WORK_KF_ENTRY_URL') ?? '';
    if (entryUrl) return entryUrl;

    // 手拼 kfid/{open_kfid} 是无效链接：企微后台接入链接是 kf 形态，与 open_kfid 的 wk 形态
    // 不同源（2026-11-20 实证：手拼链接客户扫码报「客服账号不存在或系统异常」）——
    // 须经 kf/add_contact_way 向企微换取权威客服链接
    const openKfid = this.settings.get('WX_WORK_KF_OPEN_KFID') ?? '';
    if (openKfid) {
      const url = await this.kfApiService.getKfContactWayUrl(openKfid).catch(() => '');
      if (url) return url;
    }

    // 手填配置为空 → 从企微拉取首个客服账号（可信 IP 未配置时降级为空串）
    try {
      const list = await this.kfApiService.getKfAccountList();
      const first = list?.account_list?.[0]?.open_kfid;
      if (first) {
        const url = await this.kfApiService.getKfContactWayUrl(first).catch(() => '');
        if (url) return url;
      }
    } catch (err: any) {
      // 记录即可：客服入口降级为前端「客服暂未配置」提示
      this.logger.warn(`客服账号自动拉取失败: ${err.message}`);
    }
    return '';
  }
}
