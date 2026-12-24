import * as crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let currentSettings: Record<string, string | undefined> = {};

const getWechatServiceMock = vi.fn();

vi.mock('../../../trpc/trpc', () => {
  const proc = (fn: unknown) => fn;
  const builder = {
    query: proc,
    mutation: proc,
    input: () => ({ query: proc, mutation: proc }),
  };
  return {
    router: (def: unknown) => def,
    permissionProcedure: () => ({
      query: (fn: unknown) => fn,
      mutation: (fn: unknown) => fn,
    }),
    protectedProcedure: builder,
    getSettingsService: () => ({
      get: (key: string) => currentSettings[key],
      getSource: (key: string) => (currentSettings[key] ? 'db' : 'none'),
      getVersion: () => 1,
      reload: async () => undefined,
    }),
    getRedisService: () => ({ ping: async () => true }),
    getWechatService: () => getWechatServiceMock(),
    getWecomApiService: () => ({}),
    getItemcodeClientService: () => ({}),
    getStoreLiveCodeBatchService: () => ({ preflight: async () => ({}) }),
  };
});

vi.mock('../../../prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import {
  buildConstraintChecks,
  systemRouter,
  __resetTradeManagedCacheForTest,
} from './system.router';

const BEGIN_PRIVATE = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const END_PRIVATE = ['-----END', 'PRIVATE KEY-----'].join(' ');
function generatePemPrivateKey(): string {
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return pair.privateKey;
}

function makePrisma() {
  return {
    llmConfig: { findUnique: async () => null },
    employee: { count: async () => 1 },
  } as any;
}

async function findCheck(key: string) {
  const checks = await buildConstraintChecks(makePrisma(), (k) => currentSettings[k] ?? '');
  return checks.find((c) => c.key === key);
}

async function runReport() {
  const handler = systemRouter.report as unknown as (opts: {
    ctx: { prisma: unknown };
  }) => Promise<any>;
  return handler({ ctx: { prisma: makePrisma() } });
}

beforeEach(() => {
  currentSettings = {};
  getWechatServiceMock.mockReset();
  __resetTradeManagedCacheForTest();
});

describe('system.report 体检分组免检口径', () => {
  it('wepay 兼容路径字段为可选，direct 模式下 missingCount 不含路径与 wepay_sp 凭据', async () => {
    currentSettings = { WX_PAY_MODE: 'direct' };
    const report = await runReport();
    const wepay = report.groups.find((g: any) => g.key === 'wepay');
    const pathFields = wepay.fields.filter((f: any) => f.key.endsWith('_PATH'));
    expect(pathFields.length).toBe(2);
    for (const f of pathFields) expect(f.optional).toBe(true);
    // direct 模式：we pay 缺少 WX_PAY_APP_ID / MCH_ID / API_KEY / SERIAL_NO / PRIVATE_KEY_PEM / PUBLIC_KEY_ID / PUBLIC_KEY_PEM
    expect(wepay.missingCount).toBe(7);
    // 路径字段不计入缺失
    expect(wepay.fields.filter((f: any) => !f.configured && f.optional)).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'WX_PAY_PRIVATE_KEY_PATH' })]),
    );
  });

  it('direct 模式下 wepay_sp 服务商 6 项凭据免检（missingCount=0）；partner 模式仍需必填', async () => {
    currentSettings = { WX_PAY_MODE: 'direct' };
    const directReport = await runReport();
    const directSp = directReport.groups.find((g: any) => g.key === 'wepay_sp');
    expect(directSp.missingCount).toBe(0);

    currentSettings = { WX_PAY_MODE: 'partner' };
    const partnerReport = await runReport();
    const partnerSp = partnerReport.groups.find((g: any) => g.key === 'wepay_sp');
    expect(partnerSp.missingCount).toBe(6);
  });

  it('AIBOT_ENABLED=false（或未设置）时 aibot 组免检；=true 时机器人凭据必填', async () => {
    currentSettings = { AIBOT_ENABLED: 'false' };
    const disabled = (await runReport()).groups.find((g: any) => g.key === 'aibot');
    expect(disabled.missingCount).toBe(0);

    currentSettings = { AIBOT_ENABLED: 'true' };
    const enabled = (await runReport()).groups.find((g: any) => g.key === 'aibot');
    expect(enabled.missingCount).toBe(2);
  });

  it('skin / growth / WX_WORK_KF_OPEN_KFID 均标 optional，全新部署不误报缺失', async () => {
    const groups = (await runReport()).groups;
    for (const key of ['skin', 'growth']) {
      expect(groups.find((g: any) => g.key === key).missingCount).toBe(0);
    }
    const kfOpen = groups
      .find((g: any) => g.key === 'kf_access')
      .fields.find((f: any) => f.key === 'WX_WORK_KF_OPEN_KFID');
    expect(kfOpen.optional).toBe(true);
  });
});

describe('system.report 不再被动外呼 isTradeManaged', () => {
  it('checks 不含 wechat_trade_managed，且 report 不调用 WechatService', async () => {
    getWechatServiceMock.mockImplementation(() => {
      throw new Error('report 不应调用 WechatService');
    });
    const report = await runReport();
    expect(report.checks.some((c: any) => c.key === 'wechat_trade_managed')).toBe(false);
    expect(getWechatServiceMock).not.toHaveBeenCalled();
  });
});

describe('system.probeTradeManaged 主动探针', () => {
  it('外呼 isTradeManaged 并短缓存结果', async () => {
    getWechatServiceMock.mockReturnValue({
      isTradeManaged: vi.fn(async () => true),
    });
    const handler = systemRouter.probeTradeManaged as unknown as () => Promise<any>;
    const first = await handler();
    expect(first.ok).toBe(true);
    expect(first.managed).toBe(true);
    expect(first.cached).toBe(false);

    const second = await handler();
    expect(second.cached).toBe(true);
    expect(getWechatServiceMock().isTradeManaged).toHaveBeenCalledTimes(1);
  });

  it('外呼异常归一化为 managed:null 不抛错', async () => {
    getWechatServiceMock.mockReturnValue({
      isTradeManaged: vi.fn(async () => {
        throw new Error('network');
      }),
    });
    const handler = systemRouter.probeTradeManaged as unknown as () => Promise<any>;
    const res = await handler();
    expect(res.ok).toBe(false);
    expect(res.managed).toBeNull();
    expect(res.message).toContain('无法查询');
  });
});

describe('wepay 私钥解析校验（canParsePrivateKey）', () => {
  it('未配置私钥时不暴露解析检查项', async () => {
    currentSettings = {};
    expect(await findCheck('wepay_private_key')).toMatchObject({ ok: false });
    expect(await findCheck('wepay_private_key_parse')).toBeUndefined();
  });

  it('合法 PEM 内容 → 两项均 ok', async () => {
    currentSettings = { WX_PAY_PRIVATE_KEY_PEM: generatePemPrivateKey() };
    expect(await findCheck('wepay_private_key')).toMatchObject({ ok: true });
    expect(await findCheck('wepay_private_key_parse')).toMatchObject({
      ok: true,
      message: '已配置且可解析',
    });
  });

  it('非法 PEM 内容 → 解析校验失败并带原因；partner 模式读取 SP 私钥', async () => {
    currentSettings = { WX_PAY_PRIVATE_KEY_PEM: 'garbage' };
    const bad = await findCheck('wepay_private_key_parse');
    expect(bad).toMatchObject({ ok: false });
    expect(bad!.message).toContain('无法解析');

    currentSettings = { WX_PAY_MODE: 'partner', WX_PAY_SP_PRIVATE_KEY_PEM: 'garbage' };
    const spBad = await findCheck('wepay_private_key_parse');
    expect(spBad).toMatchObject({ ok: false });
    expect(spBad!.label).toContain('服务商');

    currentSettings = {
      WX_PAY_MODE: 'partner',
      WX_PAY_SP_PRIVATE_KEY_PEM: generatePemPrivateKey(),
    };
    expect(await findCheck('wepay_private_key_parse')).toMatchObject({ ok: true });
  });
});
