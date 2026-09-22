import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * 小程序「在线咨询」入口配置（公开端点）：
 * corpId + 客服链接供 wx.openCustomerServiceChat 拉起微信客服会话。
 * 缺配置返回空串，由前端判空提示，不抛 500。
 */
@Controller('customer-service')
export class CustomerServiceController {
  constructor(private readonly configService: ConfigService) {}

  @Get('entry')
  entry() {
    const corpId = this.configService.get<string>('WX_WORK_CORP_ID', '');
    const url =
      this.configService.get<string>('WX_WORK_KF_ENTRY_URL', '') ||
      `https://work.weixin.qq.com/kfid/${this.configService.get('WX_WORK_KF_OPEN_KFID', '')}`;
    const welcome = this.configService.get<string>('WX_WORK_KF_WELCOME', '');
    return { corpId, url, welcome };
  }
}
