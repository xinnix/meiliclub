import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Req,
  Res,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Public } from '../../auth/decorators/decorators';
import { WechatKfService } from '../../wechat-kf/services/kf.service';
import { WecomCryptoService } from '../services/wecom-crypto.service';
import { WecomConfigService } from '../services/wecom-config.service';
import { WecomMessageService } from '../services/wecom-message.service';
import { WecomEventService } from '../services/wecom-event.service';
import { ExternalContactService } from '../services/external-contact.service';
import { AcquisitionLinkCallbackService } from '../../acquisitionlink/services/acquisition-link-callback.service';

@Controller('wecom')
export class WecomController {
  private readonly logger = new Logger(WecomController.name);

  constructor(
    private readonly wecomCryptoService: WecomCryptoService,
    private readonly wecomConfigService: WecomConfigService,
    private readonly wecomMessageService: WecomMessageService,
    private readonly wecomEventService: WecomEventService,
    private readonly externalContactService: ExternalContactService,
    @Inject(forwardRef(() => WechatKfService))
    private readonly kfService: WechatKfService,
    @Inject(forwardRef(() => AcquisitionLinkCallbackService))
    private readonly acquisitionLinkCallbackService?: AcquisitionLinkCallbackService,
  ) {}

  /**
   * 回调 URL 验证（GET，无参路径——单应用部署推荐形态，凭据直取平台参数）
   * 企业微信配置回调 URL 时发送 GET 请求验证：
   * 1. 验证签名: SHA1(sort([token, timestamp, nonce, echostr])) == msg_signature
   * 2. 解密 echostr: AES-256-CBC
   * 3. 返回解密后的明文 echostr
   */
  @Public()
  @Get('callback')
  verifyCallbackNoId(
    @Query('msg_signature') msgSignature: string,
    @Query('timestamp') timestamp: string,
    @Query('nonce') nonce: string,
    @Query('echostr') echostr: string,
    @Res() res: Response,
  ) {
    return this.handleVerify(undefined, msgSignature, timestamp, nonce, echostr, res);
  }

  /** 回调 URL 验证（GET，带 configId——存量部署已填在企微后台的路径，保持兼容） */
  @Public()
  @Get('callback/:configId')
  verifyCallback(
    @Param('configId') configId: string,
    @Query('msg_signature') msgSignature: string,
    @Query('timestamp') timestamp: string,
    @Query('nonce') nonce: string,
    @Query('echostr') echostr: string,
    @Res() res: Response,
  ) {
    return this.handleVerify(configId, msgSignature, timestamp, nonce, echostr, res);
  }

  private async handleVerify(
    configId: string | undefined,
    msgSignature: string,
    timestamp: string,
    nonce: string,
    echostr: string,
    res: Response,
  ) {
    const tag = configId ?? '-';
    try {
      const cred = await this.wecomConfigService.resolveCallbackCredentials(configId);

      const valid = this.wecomCryptoService.verifySignatureWithEncrypt(
        cred.token,
        timestamp,
        nonce,
        echostr,
        msgSignature,
      );
      if (!valid) {
        this.logger.warn(`回调验证签名失败: configId=${tag} source=${cred.source}`);
        return res.status(403).send('signature verification failed');
      }

      const decrypted = this.wecomCryptoService.decryptMessage(
        cred.encodingAESKey,
        cred.corpId,
        echostr,
      );

      this.logger.log(`回调验证成功: configId=${tag} source=${cred.source}`);
      res.set('Content-Type', 'text/plain');
      res.send(decrypted);
    } catch (error: any) {
      this.logger.error(`回调验证异常: configId=${tag}`, error);
      if (!res.headersSent) {
        res.status(500).send('verification failed');
      }
    }
  }

  /**
   * 接收消息/事件回调（POST，无参路径——凭据直取平台参数）
   * 1. 验证签名（含加密内容）  2. 解密消息  3. 解析 XML 区分消息/事件
   * 4. 写入数据库日志（挂归因锚行）  5. 返回 "success"
   */
  @Public()
  @Post('callback')
  receiveCallbackNoId(
    @Query('msg_signature') msgSignature: string,
    @Query('timestamp') timestamp: string,
    @Query('nonce') nonce: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.handleReceive(undefined, msgSignature, timestamp, nonce, req, res);
  }

  /** 接收消息/事件回调（POST，带 configId——存量兼容） */
  @Public()
  @Post('callback/:configId')
  receiveCallback(
    @Param('configId') configId: string,
    @Query('msg_signature') msgSignature: string,
    @Query('timestamp') timestamp: string,
    @Query('nonce') nonce: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.handleReceive(configId, msgSignature, timestamp, nonce, req, res);
  }

  private async handleReceive(
    configId: string | undefined,
    msgSignature: string,
    timestamp: string,
    nonce: string,
    req: Request,
    res: Response,
  ) {
    const tag = configId ?? '-';
    const rawBody = (req as any).rawBody || (typeof req.body === 'string' ? req.body : null);
    if (!rawBody) {
      this.logger.error('回调缺少 rawBody');
      return res.status(400).send('missing rawBody');
    }

    try {
      const cred = await this.wecomConfigService.resolveCallbackCredentials(configId);
      const anchorId = cred.anchorId;

      const encrypt = this.wecomCryptoService.extractEncryptFromXml(rawBody);

      const valid = this.wecomCryptoService.verifySignatureWithEncrypt(
        cred.token,
        timestamp,
        nonce,
        encrypt,
        msgSignature,
      );
      if (!valid) {
        this.logger.warn(`消息回调签名验证失败: configId=${tag} source=${cred.source}`);
        return res.status(403).send('signature verification failed');
      }

      const plainXml = this.wecomCryptoService.decryptMessage(
        cred.encodingAESKey,
        cred.corpId,
        encrypt,
      );

      const parsed = this.wecomCryptoService.parseXml(plainXml);

      // 微信客服消息/事件回调（企微后台统一在自建应用「接收消息」配置 /api/wecom/callback）：
      // 先返回 success 避免 5s 超时重试，再异步调 sync_msg 拉取持久化（对齐 KfController）
      if (parsed.Event === 'kf_msg_or_event') {
        const callbackEvent = this.kfService.parseKfCallback(parsed);
        res.set('Content-Type', 'text/plain');
        res.send('success');

        if (callbackEvent) {
          this.logger.log(
            `KF 事件通知: configId=${tag}, openKfId=${callbackEvent.openKfId}, token=${callbackEvent.token.slice(0, 8)}...`,
          );
          this.kfService
            .handleCallbackAndSync(callbackEvent.token, callbackEvent.openKfId)
            .catch((err) => this.logger.error('异步消息同步失败', err));
        }
        // 原始事件统一落库（best-effort，失败只告警，不阻断响应与同步）
        await this.logEventBestEffort(anchorId, parsed, plainXml);
        return;
      }

      if (parsed.MsgType === 'event') {
        // 所有事件（含 change_external_contact）先落库原始事件，失败不阻断业务处理
        await this.logEventBestEffort(anchorId, parsed, plainXml);
        // 客户联系事件：change_external_contact（好友添加/解除）走归因分发
        if (parsed.Event === 'change_external_contact') {
          await this.externalContactService.handleChangeEvent({ corpId: cred.corpId }, parsed);
        }
        // 获客助手事件：额度告警/链接失效 → 本地标记 + 通知（其余事件仅保留 WecomEvent 原始落库）
        if (parsed.Event === 'customer_acquisition') {
          await this.acquisitionLinkCallbackService?.handleCustomerAcquisitionEvent(parsed);
        }
        this.logger.log(
          `收到事件: configId=${tag}, anchor=${anchorId}, event=${parsed.Event}, from=${parsed.FromUserName}`,
        );
      } else {
        await this.wecomMessageService.logReceived({
          configId: anchorId,
          msgType: parsed.MsgType || 'unknown',
          fromUser: parsed.FromUserName,
          toUser: parsed.ToUserName,
          content: parsed.Content || JSON.stringify(parsed),
          rawXml: plainXml,
        });
        this.logger.log(
          `收到消息: configId=${tag}, anchor=${anchorId}, type=${parsed.MsgType}, from=${parsed.FromUserName}`,
        );
      }

      res.set('Content-Type', 'text/plain');
      res.send('success');
    } catch (error: any) {
      this.logger.error(`消息回调处理异常: configId=${tag}`, error);
      if (!res.headersSent) {
        res.status(500).send('processing failed');
      }
    }
  }

  /** 事件原样落库（best-effort）：落库失败仅告警，不影响回调响应与业务处理 */
  private async logEventBestEffort(
    configId: string,
    parsed: Record<string, string>,
    rawXml: string,
  ) {
    try {
      await this.wecomEventService.logEvent({
        configId,
        eventType: parsed.Event || 'unknown',
        eventKey: parsed.EventKey,
        fromUser: parsed.FromUserName,
        content: JSON.stringify(parsed),
        rawXml,
      });
    } catch (error: any) {
      this.logger.warn(
        `事件日志落库失败: event=${parsed.Event || 'unknown'} err=${error?.message ?? error}`,
      );
    }
  }
}
