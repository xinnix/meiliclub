import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsService } from './settings.service';

function makePrisma(rows: { key: string; value: string; isSecret: boolean; group: string }[] = []) {
  return {
    systemSetting: {
      findMany: vi.fn(async () => rows),
      upsert: vi.fn(async ({ where, update }: any) => ({ key: where.key, ...update })),
    },
    $transaction: vi.fn(async (ops: Promise<any>[]) => Promise.all(ops)),
  } as any;
}

async function makeService(rows: Parameters<typeof makePrisma>[0] = []) {
  const prisma = makePrisma(rows);
  const service = new SettingsService(prisma);
  await service.onModuleInit();
  return { service, prisma };
}

describe('SettingsService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('DB 值优先于 env', async () => {
    vi.stubEnv('LLM_MODEL', 'env-model');
    const { service } = await makeService([
      { key: 'LLM_MODEL', value: 'db-model', isSecret: false, group: 'llm' },
    ]);
    expect(service.get('LLM_MODEL')).toBe('db-model');
    expect(service.getSource('LLM_MODEL')).toBe('db');
  });

  it('DB 无值时回落 env', async () => {
    vi.stubEnv('LLM_MODEL', 'env-model');
    const { service } = await makeService();
    expect(service.get('LLM_MODEL')).toBe('env-model');
    expect(service.getSource('LLM_MODEL')).toBe('env');
  });

  it('key 别名归一：MINIAPP_APPID 读到 WX_APP_ID 的 DB 值', async () => {
    const { service } = await makeService([
      { key: 'WX_APP_ID', value: 'wx123', isSecret: false, group: 'miniapp' },
    ]);
    expect(service.get('MINIAPP_APPID')).toBe('wx123');
  });

  it('软回退：影子 Secret（客服/侧边栏）未配置时共用主应用 Secret', async () => {
    const { service } = await makeService([
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
    ]);
    expect(service.get('WX_WORK_KF_SECRET')).toBe('main-secret');
    expect(service.get('WX_WORK_SIDEBAR_SECRET')).toBe('main-secret');
    expect(service.getSource('WX_WORK_KF_SECRET')).toBe('db');
  });

  it('软回退可覆盖：影子 Secret 自身配置后不再回退', async () => {
    const { service } = await makeService([
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_KF_SECRET', value: 'kf-secret', isSecret: true, group: 'kf_access' },
    ]);
    expect(service.get('WX_WORK_KF_SECRET')).toBe('kf-secret');
    expect(service.get('WX_WORK_SIDEBAR_SECRET')).toBe('main-secret');
  });

  it('软回退主值也缺失时返回 undefined（不产生假值）', async () => {
    const { service } = await makeService();
    expect(service.get('WX_WORK_KF_SECRET')).toBeUndefined();
    expect(service.getSource('WX_WORK_KF_SECRET')).toBe('none');
  });

  it('派生值：未显式配置 WX_PAY_NOTIFY_URL 时从 PUBLIC_API_URL 生成', async () => {
    const { service } = await makeService([
      { key: 'PUBLIC_API_URL', value: 'https://api.example.com/', isSecret: false, group: 'base' },
    ]);
    expect(service.get('WX_PAY_NOTIFY_URL')).toBe(
      'https://api.example.com/api/payments/wechat/callback',
    );
    expect(service.get('SIDEBAR_CALLBACK_URL')).toBe(
      'https://api.example.com/api/sidebar/oauth/callback',
    );
    expect(service.getSource('WX_PAY_NOTIFY_URL')).toBe('derived');
  });

  it('显式配置的回调 URL 优先于派生值', async () => {
    const { service } = await makeService([
      { key: 'PUBLIC_API_URL', value: 'https://api.example.com', isSecret: false, group: 'base' },
      {
        key: 'WX_PAY_NOTIFY_URL',
        value: 'https://custom.example.com/callback',
        isSecret: false,
        group: 'wepay',
      },
    ]);
    expect(service.get('WX_PAY_NOTIFY_URL')).toBe('https://custom.example.com/callback');
  });

  it('setMany：空值/null 表示留空不修改，derivedOnly 不落库', async () => {
    const { service, prisma } = await makeService([
      { key: 'LLM_API_KEY', value: 'old-key', isSecret: true, group: 'llm' },
    ]);
    await service.setMany('llm', {
      LLM_API_URL: 'https://api.new.com/v1',
      LLM_API_KEY: '',
      LLM_MODEL: null,
      WX_PAY_NOTIFY_URL: 'should-be-ignored',
      NOT_IN_CATALOG: 'x',
    } as any);

    const upsertKeys = prisma.systemSetting.upsert.mock.calls.map((c: any[]) => c[0].where.key);
    expect(upsertKeys).toEqual(['LLM_API_URL']);
    // 写后 reload 且 version 递增
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(service.getVersion()).toBeGreaterThan(0);
    expect(service.get('LLM_API_KEY')).toBe('old-key');
  });

  it('setMany 未知分组抛错', async () => {
    const { service } = await makeService();
    await expect(service.setMany('nope', {})).rejects.toThrow(/未知的配置分组/);
  });

  it('getGroupView：敏感值脱敏、非敏感值回传明文', async () => {
    const { service } = await makeService([
      { key: 'LLM_API_KEY', value: 'sk-secret-key-123', isSecret: true, group: 'llm' },
      { key: 'LLM_MODEL', value: 'deepseek-chat', isSecret: false, group: 'llm' },
    ]);
    const view = service.getGroupView('llm');
    const keyField = view.find((f) => f.key === 'LLM_API_KEY')!;
    const modelField = view.find((f) => f.key === 'LLM_MODEL')!;
    expect(keyField.isSet).toBe(true);
    expect(keyField.maskedValue).toBe('sk-s****');
    expect(keyField.value).toBeUndefined();
    expect(modelField.value).toBe('deepseek-chat');
  });

  it('onModuleInit 失败不抛错（env 兜底）', async () => {
    const prisma = {
      systemSetting: {
        findMany: vi.fn(async () => {
          throw new Error('db down');
        }),
      },
    } as any;
    const service = new SettingsService(prisma);
    service.onInitRetryAttempts = 1; // 测试不等待退避
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    vi.stubEnv('LLM_MODEL', 'env-fallback');
    expect(service.get('LLM_MODEL')).toBe('env-fallback');
    expect(service.isLoaded()).toBe(false);
  });

  it('启动竞态自愈：初始加载失败后 DB 恢复，get() 触发懒重载回填 DB 值', async () => {
    const prisma = {
      systemSetting: {
        findMany: vi
          .fn<(opts?: any) => Promise<any>>()
          .mockRejectedValueOnce(new Error('db not ready'))
          .mockResolvedValue([
            { key: 'LLM_MODEL', value: 'db-model', isSecret: false, group: 'llm' },
          ]),
      },
    } as any;
    const service = new SettingsService(prisma);
    service.onInitRetryAttempts = 1;
    await service.onModuleInit();
    expect(service.isLoaded()).toBe(false);

    vi.stubEnv('LLM_MODEL', 'env-fallback');
    // 同步读先拿 env 兑底，同时已触发后台重载
    expect(service.get('LLM_MODEL')).toBe('env-fallback');
    await vi.waitFor(() => {
      expect(service.get('LLM_MODEL')).toBe('db-model');
    });
    expect(service.isLoaded()).toBe(true);
    expect(service.getSource('LLM_MODEL')).toBe('db');
  });

  it('启动重试：DB 短暂不可用，退避重试后加载成功', async () => {
    const prisma = {
      systemSetting: {
        findMany: vi
          .fn<(opts?: any) => Promise<any>>()
          .mockRejectedValueOnce(new Error('db not ready'))
          .mockResolvedValue([
            { key: 'LLM_MODEL', value: 'db-model', isSecret: false, group: 'llm' },
          ]),
      },
    } as any;
    const service = new SettingsService(prisma);
    service.onInitRetryAttempts = 2;
    service.onInitRetryBackoffMs = 1;
    await service.onModuleInit();
    expect(service.isLoaded()).toBe(true);
    expect(service.get('LLM_MODEL')).toBe('db-model');
  });

  it('懒重载节流：未加载期间连续读不重复触发 reload', async () => {
    const prisma = {
      systemSetting: {
        findMany: vi.fn<(opts?: any) => Promise<any>>().mockRejectedValue(new Error('db down')),
      },
    } as any;
    const service = new SettingsService(prisma);
    service.onInitRetryAttempts = 1;
    await service.onModuleInit();
    const callsAfterInit = prisma.systemSetting.findMany.mock.calls.length;
    service.get('A');
    service.get('B');
    service.getSource('C');
    expect(prisma.systemSetting.findMany.mock.calls.length).toBe(callsAfterInit + 1);
  });
});
