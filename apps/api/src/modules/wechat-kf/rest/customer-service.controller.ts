import { Controller, Get, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
    private readonly configService: ConfigService,
    private readonly kfApiService: WechatKfApiService,
  ) {}

  @Get('entry')
  async entry() {
    const corpId = this.configService.get<string>('WX_WORK_CORP_ID', '');
    const url = await this.resolveEntryUrl();
    const welcome = this.configService.get<string>('WX_WORK_KF_WELCOME', '');
    return { corpId, url, welcome };
  }

  private async resolveEntryUrl(): Promise<string> {
    const entryUrl = this.configService.get<string>('WX_WORK_KF_ENTRY_URL', '');
    if (entryUrl) return entryUrl;

    const openKfid = this.configService.get<string>('WX_WORK_KF_OPEN_KFID', '');
    if (openKfid) return `https://work.weixin.qq.com/kfid/${openKfid}`;

    // 手填配置为空 → 从企微拉取首个客服账号（可信 IP 未配置时降级为空串）
    try {
      const list = await this.kfApiService.getKfAccountList();
      const first = list?.account_list?.[0]?.open_kfid;
      if (first) return `https://work.weixin.qq.com/kfid/${first}`;
    } catch (err: any) {
      // 记录即可：客服入口降级为前端「客服暂未配置」提示
      this.logger.warn(`客服账号自动拉取失败: ${err.message}`);
    }
    return '';
  }
}
