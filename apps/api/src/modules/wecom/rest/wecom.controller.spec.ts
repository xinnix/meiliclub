import { describe, expect, it, vi } from 'vitest';
import { WecomController } from './wecom.controller';
import { WecomCryptoService } from '../services/wecom-crypto.service';

// 43 字符合法 Base64 EncodingAESKey（AES-256 = 32 字节）
const TEST_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const TEST_TOKEN = 'wecom-callback-token';
const TEST_CORP_ID = 'ww1234567890abcdef';

function makeRes() {
  const res: any = {
    headersSent: false,
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    set: vi.fn((k: string, v: string) => {
      res.headers[k] = v;
      return res;
    }),
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    send: vi.fn((body: any) => {
      res.body = body;
      res.headersSent = true;
      return res;
    }),
  };
  return res;
}

function makeController() {
  const crypto = new WecomCryptoService();
  const wecomConfigService = {
    resolveCallbackCredentials: vi.fn(async (configId?: string) => ({
      token: TEST_TOKEN,
      encodingAESKey: TEST_AES_KEY,
      corpId: TEST_CORP_ID,
      anchorId: configId ?? 'anchor-1',
      source: 'settings' as const,
    })),
  };
  const wecomMessageService = {
    logReceived: vi.fn(async () => ({})),
  };
  const wecomEventService = {
    logEvent: vi.fn(async () => ({})),
  };
  const externalContactService = {
    handleChangeEvent: vi.fn(async () => undefined),
  };
  const kfService = {
    parseKfCallback: vi.fn((xmlData: Record<string, string>) => {
      if (xmlData.Event !== 'kf_msg_or_event') return null;
      const openKfId = xmlData.open_kfid || xmlData.OpenKfId || '';
      if (!openKfId) return null;
      return { token: xmlData.Token || '', openKfId };
    }),
    handleCallbackAndSync: vi.fn(async () => undefined),
  };

  const acquisitionLinkCallbackService = {
    handleCustomerAcquisitionEvent: vi.fn(async () => undefined),
  };

  const controller = new WecomController(
    crypto,
    wecomConfigService as any,
    wecomMessageService as any,
    wecomEventService as any,
    externalContactService as any,
    kfService as any,
    acquisitionLinkCallbackService as any,
  );

  return {
    controller,
    crypto,
    wecomConfigService,
    wecomMessageService,
    wecomEventService,
    externalContactService,
    kfService,
    acquisitionLinkCallbackService,
  };
}

function buildEncryptedRequest(crypto: WecomCryptoService, plainXml: string) {
  const timestamp = '1700000000';
  const nonce = 'nonce123';
  const encrypt = crypto.encryptMessage(TEST_AES_KEY, TEST_CORP_ID, plainXml);
  const msgSignature = crypto.generateSignature(TEST_TOKEN, timestamp, nonce, encrypt);
  const rawBody = `<xml><ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName><Encrypt><![CDATA[${encrypt}]]></Encrypt></xml>`;
  return { timestamp, nonce, msgSignature, rawBody };
}

describe('WecomController', () => {
  describe('GET /wecom/callback 回调验签（VerifyURL）', () => {
    it('按企微协议使用 [token, timestamp, nonce, echostr] 验签并返回明文 echostr', async () => {
      const { controller, crypto } = makeController();
      const timestamp = '1700000000';
      const nonce = 'nonce-get';
      const echostr = crypto.encryptMessage(TEST_AES_KEY, TEST_CORP_ID, 'hello-wecom');
      const msgSignature = crypto.generateSignature(TEST_TOKEN, timestamp, nonce, echostr);
      const res = makeRes();

      await controller.verifyCallbackNoId(msgSignature, timestamp, nonce, echostr, res);

      expect(res.statusCode).toBe(200);
      expect(res.headers['Content-Type']).toBe('text/plain');
      expect(res.body).toBe('hello-wecom');
    });

    it('签名不合法（含缺少 echostr 的旧签名）返回 403', async () => {
      const { controller, crypto } = makeController();
      const timestamp = '1700000000';
      const nonce = 'nonce-get';
      const echostr = crypto.encryptMessage(TEST_AES_KEY, TEST_CORP_ID, 'hello-wecom');
      const res = makeRes();

      await controller.verifyCallbackNoId('invalid-sig', timestamp, nonce, echostr, res);

      expect(res.statusCode).toBe(403);
      expect(res.body).toBe('signature verification failed');
    });
  });

  describe('POST /wecom/callback 事件分发', () => {
    it('收到 kf_msg_or_event：立即返回 success 并异步触发 kfService.handleCallbackAndSync', async () => {
      const { controller, crypto, kfService, wecomEventService, externalContactService } =
        makeController();

      let resolveSync!: () => void;
      kfService.handleCallbackAndSync.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveSync = resolve;
          }),
      );

      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<CreateTime>1700000001</CreateTime>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_KF_TOKEN_123456]]></Token>
<OpenKfId><![CDATA[wk_brand_001]]></OpenKfId>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      // 不等待 sync_msg 即可立刻响应 success（避免微信 5s 超时重试）
      expect(res.statusCode).toBe(200);
      expect(res.headers['Content-Type']).toBe('text/plain');
      expect(res.body).toBe('success');
      expect(kfService.parseKfCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          Event: 'kf_msg_or_event',
          Token: 'ENC_KF_TOKEN_123456',
          OpenKfId: 'wk_brand_001',
        }),
      );
      expect(kfService.handleCallbackAndSync).toHaveBeenCalledWith(
        'ENC_KF_TOKEN_123456',
        'wk_brand_001',
      );
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          configId: 'anchor-1',
          eventType: 'kf_msg_or_event',
          rawXml: plainXml,
        }),
      );
      expect(externalContactService.handleChangeEvent).not.toHaveBeenCalled();

      resolveSync();
    });

    it('带 configId 的兼容路径收到 kf_msg_or_event 同样触发同步，且兼容字符串 req.body', async () => {
      const { controller, crypto, kfService, wecomConfigService, wecomEventService } =
        makeController();
      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_KF_TOKEN_LEGACY]]></Token>
<open_kfid><![CDATA[wk_legacy_002]]></open_kfid>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallback(
        'cfg-legacy',
        msgSignature,
        timestamp,
        nonce,
        { body: rawBody } as any,
        res,
      );

      expect(wecomConfigService.resolveCallbackCredentials).toHaveBeenCalledWith('cfg-legacy');
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(kfService.handleCallbackAndSync).toHaveBeenCalledWith(
        'ENC_KF_TOKEN_LEGACY',
        'wk_legacy_002',
      );
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ configId: 'cfg-legacy', eventType: 'kf_msg_or_event' }),
      );
    });

    it('kf_msg_or_event 缺少 OpenKfId 时返回 success 且不触发同步', async () => {
      const { controller, crypto, kfService, wecomEventService } = makeController();
      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_KF_TOKEN_NO_KFID]]></Token>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(kfService.handleCallbackAndSync).not.toHaveBeenCalled();
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ configId: 'anchor-1', eventType: 'kf_msg_or_event' }),
      );
    });

    it('kfService.handleCallbackAndSync 异步异常时被捕获，不影响已返回的 success', async () => {
      const { controller, crypto, kfService, wecomEventService } = makeController();
      kfService.handleCallbackAndSync.mockRejectedValueOnce(new Error('sync failed'));

      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_ERR]]></Token>
<OpenKfId><![CDATA[wk_err]]></OpenKfId>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);
      await Promise.resolve();

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(res.send).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
    });

    it('事件日志落库失败时仍返回 success，且不阻断 change_external_contact 归因', async () => {
      const { controller, crypto, wecomEventService, externalContactService } = makeController();
      wecomEventService.logEvent.mockRejectedValueOnce(new Error('db down'));

      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[sys]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[change_external_contact]]></Event>
<ChangeType><![CDATA[add_external_contact]]></ChangeType>
<ExternalUserID><![CDATA[wm_ext_01]]></ExternalUserID>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(externalContactService.handleChangeEvent).toHaveBeenCalledTimes(1);
    });

    it('kf_msg_or_event 日志落库失败时仍返回 success 且触发同步', async () => {
      const { controller, crypto, kfService, wecomEventService } = makeController();
      wecomEventService.logEvent.mockRejectedValueOnce(new Error('db down'));

      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_KF_TOKEN_LOGFAIL]]></Token>
<OpenKfId><![CDATA[wk_logfail]]></OpenKfId>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(kfService.handleCallbackAndSync).toHaveBeenCalledWith(
        'ENC_KF_TOKEN_LOGFAIL',
        'wk_logfail',
      );
    });

    it('原有 change_external_contact 行为回归：落库一次并走 externalContactService.handleChangeEvent', async () => {
      const { controller, crypto, externalContactService, kfService, wecomEventService } =
        makeController();
      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[sys]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[change_external_contact]]></Event>
<ChangeType><![CDATA[add_external_contact]]></ChangeType>
<UserID><![CDATA[staff01]]></UserID>
<ExternalUserID><![CDATA[wm_ext_01]]></ExternalUserID>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(externalContactService.handleChangeEvent).toHaveBeenCalledWith(
        { corpId: TEST_CORP_ID },
        expect.objectContaining({
          Event: 'change_external_contact',
          ChangeType: 'add_external_contact',
          ExternalUserID: 'wm_ext_01',
        }),
      );
      expect(kfService.handleCallbackAndSync).not.toHaveBeenCalled();
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          configId: 'anchor-1',
          eventType: 'change_external_contact',
          fromUser: 'sys',
          rawXml: plainXml,
        }),
      );
    });

    it('普通事件与普通消息维持日志落库', async () => {
      const { controller, crypto, wecomEventService, wecomMessageService } = makeController();

      const eventXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[user01]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[subscribe]]></Event>
</xml>`;
      const req1 = buildEncryptedRequest(crypto, eventXml);
      const res1 = makeRes();
      await controller.receiveCallbackNoId(
        req1.msgSignature,
        req1.timestamp,
        req1.nonce,
        { rawBody: req1.rawBody } as any,
        res1,
      );
      expect(res1.body).toBe('success');
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          configId: 'anchor-1',
          eventType: 'subscribe',
          fromUser: 'user01',
        }),
      );

      const msgXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[user01]]></FromUserName>
<MsgType><![CDATA[text]]></MsgType>
<Content><![CDATA[hello]]></Content>
</xml>`;
      const req2 = buildEncryptedRequest(crypto, msgXml);
      const res2 = makeRes();
      await controller.receiveCallbackNoId(
        req2.msgSignature,
        req2.timestamp,
        req2.nonce,
        { rawBody: req2.rawBody } as any,
        res2,
      );
      expect(res2.body).toBe('success');
      expect(wecomMessageService.logReceived).toHaveBeenCalledWith(
        expect.objectContaining({ configId: 'anchor-1', msgType: 'text', content: 'hello' }),
      );
      // 仅事件落 wecom_events，普通消息走 wecomMessageService 不重复写
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
    });

    it('customer_acquisition 事件：先落 WecomEvent 一次，再分发回调服务（不触发 change_external_contact）', async () => {
      const {
        controller,
        crypto,
        wecomEventService,
        externalContactService,
        acquisitionLinkCallbackService,
      } = makeController();
      const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[sys]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[customer_acquisition]]></Event>
<ChangeType><![CDATA[balance_low]]></ChangeType>
<Balance><![CDATA[15]]></ChangeType>
</xml>`;
      const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(crypto, plainXml);
      const res = makeRes();

      await controller.receiveCallbackNoId(msgSignature, timestamp, nonce, { rawBody } as any, res);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('success');
      expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
      expect(wecomEventService.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'customer_acquisition' }),
      );
      expect(acquisitionLinkCallbackService.handleCustomerAcquisitionEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          Event: 'customer_acquisition',
          ChangeType: 'balance_low',
        }),
      );
      expect(externalContactService.handleChangeEvent).not.toHaveBeenCalled();
    });
  });
});
