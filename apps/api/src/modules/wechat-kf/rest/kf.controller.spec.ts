import { describe, expect, it, vi } from 'vitest';
import { KfController } from './kf.controller';
import { WecomCryptoService } from '../../wecom/services/wecom-crypto.service';
import { WechatKfCryptoService } from '../services/kf-crypto.service';

// 43 字符合法 Base64 EncodingAESKey（AES-256 = 32 字节）
const TEST_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const TEST_TOKEN = 'kf-test-token';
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
  const cryptoCore = new WecomCryptoService();
  const settings = {
    get: vi.fn((key: string) => {
      if (key === 'WX_WORK_KF_TOKEN') return TEST_TOKEN;
      if (key === 'WX_WORK_KF_ENCODING_AES_KEY') return TEST_AES_KEY;
      if (key === 'WX_WORK_CORP_ID') return TEST_CORP_ID;
      return undefined;
    }),
  };
  const kfCryptoService = new WechatKfCryptoService(cryptoCore, settings as any);
  const kfService = {
    parseKfCallback: vi.fn((xmlData: Record<string, string>) => {
      if (xmlData.Event !== 'kf_msg_or_event') return null;
      const openKfId = xmlData.open_kfid || xmlData.OpenKfId || '';
      if (!openKfId) return null;
      return { token: xmlData.Token || '', openKfId };
    }),
    handleCallbackAndSync: vi.fn(async () => undefined),
  };
  const externalContactService = {
    handleChangeEvent: vi.fn(async () => undefined),
  };
  const wecomEventService = {
    logEvent: vi.fn(async () => ({})),
  };
  const wecomConfigService = {
    resolveAnchorId: vi.fn(async () => 'anchor-kf'),
  };

  const controller = new KfController(
    kfCryptoService,
    kfService as any,
    externalContactService as any,
    wecomEventService as any,
    wecomConfigService as any,
  );

  return {
    controller,
    cryptoCore,
    kfService,
    externalContactService,
    wecomEventService,
    wecomConfigService,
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

describe('KfController 兼容回调事件落库', () => {
  it('kf_msg_or_event 返回 success、触发同步并落库一次 wecom_events', async () => {
    const { controller, cryptoCore, kfService, wecomEventService } = makeController();
    const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[kf_msg_or_event]]></Event>
<Token><![CDATA[ENC_KF_TOKEN_123456]]></Token>
<OpenKfId><![CDATA[wk_compat_001]]></OpenKfId>
</xml>`;
    const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(cryptoCore, plainXml);
    const res = makeRes();

    await controller.receiveCallback(msgSignature, timestamp, nonce, { rawBody } as any, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('success');
    expect(kfService.handleCallbackAndSync).toHaveBeenCalledWith(
      'ENC_KF_TOKEN_123456',
      'wk_compat_001',
    );
    expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
    expect(wecomEventService.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        configId: 'anchor-kf',
        eventType: 'kf_msg_or_event',
        rawXml: plainXml,
      }),
    );
  });

  it('change_external_contact 兜底分发归因并落库一次', async () => {
    const { controller, cryptoCore, externalContactService, wecomEventService } = makeController();
    const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[sys]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[change_external_contact]]></Event>
<ChangeType><![CDATA[add_external_contact]]></ChangeType>
<ExternalUserID><![CDATA[wm_ext_01]]></ExternalUserID>
</xml>`;
    const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(cryptoCore, plainXml);
    const res = makeRes();

    await controller.receiveCallback(msgSignature, timestamp, nonce, { rawBody } as any, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('success');
    expect(externalContactService.handleChangeEvent).toHaveBeenCalledWith(
      { corpId: TEST_CORP_ID },
      expect.objectContaining({
        Event: 'change_external_contact',
        ChangeType: 'add_external_contact',
      }),
    );
    expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
    expect(wecomEventService.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        configId: 'anchor-kf',
        eventType: 'change_external_contact',
        fromUser: 'sys',
        rawXml: plainXml,
      }),
    );
  });

  it('事件落库失败不阻断响应与业务处理', async () => {
    const { controller, cryptoCore, externalContactService, wecomEventService } = makeController();
    wecomEventService.logEvent.mockRejectedValueOnce(new Error('db down'));
    const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[sys]]></FromUserName>
<MsgType><![CDATA[event]]></MsgType>
<Event><![CDATA[change_external_contact]]></Event>
<ChangeType><![CDATA[del_external_contact]]></ChangeType>
<ExternalUserID><![CDATA[wm_ext_02]]></ExternalUserID>
</xml>`;
    const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(cryptoCore, plainXml);
    const res = makeRes();

    await controller.receiveCallback(msgSignature, timestamp, nonce, { rawBody } as any, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('success');
    expect(wecomEventService.logEvent).toHaveBeenCalledTimes(1);
    expect(externalContactService.handleChangeEvent).toHaveBeenCalledTimes(1);
  });

  it('普通消息（非 event）不写 wecom_events', async () => {
    const { controller, cryptoCore, wecomEventService } = makeController();
    const plainXml = `<xml>
<ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName>
<FromUserName><![CDATA[user01]]></FromUserName>
<MsgType><![CDATA[text]]></MsgType>
<Content><![CDATA[hello]]></Content>
</xml>`;
    const { timestamp, nonce, msgSignature, rawBody } = buildEncryptedRequest(cryptoCore, plainXml);
    const res = makeRes();

    await controller.receiveCallback(msgSignature, timestamp, nonce, { rawBody } as any, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('success');
    expect(wecomEventService.logEvent).not.toHaveBeenCalled();
  });
});
