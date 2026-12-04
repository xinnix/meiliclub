import { Body, Controller, Logger, Post } from '@nestjs/common';
import { MerchantService } from '../services/merchant.service';

/**
 * 微信支付进件状态回调（POST /api/merchants/wechat/applyment-notify）。
 * 无守卫（微信服务端调用，来源凭 AES-GCM 密钥隐式认证，与支付回调同口径）。
 * 应答契约：处理成功返回 {"code":"SUCCESS"}，异常抛错由微信重试（最多 15 小时）。
 */
@Controller('merchants/wechat')
export class MerchantNotifyController {
  private readonly logger = new Logger(MerchantNotifyController.name);

  constructor(private readonly merchantService: MerchantService) {}

  @Post('applyment-notify')
  async onApplymentNotify(@Body() body: any) {
    this.logger.log(
      `进件状态回调: event=${body?.event_type || 'UNKNOWN'}, summary=${body?.summary || ''}`,
    );
    await this.merchantService.handleNotify(body);
    return { code: 'SUCCESS', message: '成功' };
  }
}
