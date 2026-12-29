import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsService } from './settings.service';

function makePrisma(rows: { key: string; value: string; isSecret: boolean; group: string }[] = []) {
  return {
    systemSetting: {
      findMany: vi.fn(async () => rows),
      upsert: vi.fn(async ({ where, update }: any) => ({ key: where.key, ...update })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
    llmConfig: {
      findMany: vi.fn(async () => [
        {
          id: 'cfg1',
          name: 'DeepSeek 官方',
          model: 'deepseek-flash',
          enabled: true,
          apiUrl: 'https://api.deepseek.com/v1',
        },
        {
          id: 'cfg2',
          name: '千问',
          model: 'qwen3.6-flash',
          enabled: false,
          apiUrl: 'http://localhost:11434/v1',
        },
      ]),
    },
    agentProfile: {
      count: vi.fn(async (_where?: any) => 18),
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
    expect(service.get('WX_WORK_KF_TOKEN')).toBeUndefined();
    expect(service.getSource('WX_WORK_KF_TOKEN')).toBe('none');
    expect(service.get('WX_WORK_KF_ENCODING_AES_KEY')).toBeUndefined();
    expect(service.getSource('WX_WORK_KF_ENCODING_AES_KEY')).toBe('none');
  });

  it('软回退：WX_WORK_KF_TOKEN / AES_KEY 未配置或空串时回退主应用回调凭据，显式配置时优先显式值', async () => {
    const { service } = await makeService([
      { key: 'WX_WORK_CALLBACK_TOKEN', value: 'main-cb-token', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_AES_KEY', value: 'main-cb-aes', isSecret: true, group: 'wecom' },
      // 空串行也应视作未配置并回退
      { key: 'WX_WORK_KF_TOKEN', value: '', isSecret: true, group: 'kf_access' },
    ]);
    expect(service.get('WX_WORK_KF_TOKEN')).toBe('main-cb-token');
    expect(service.get('WX_WORK_KF_ENCODING_AES_KEY')).toBe('main-cb-aes');
    expect(service.getSource('WX_WORK_KF_TOKEN')).toBe('db');
    expect(service.getSource('WX_WORK_KF_ENCODING_AES_KEY')).toBe('db');

    const inheritedView = await service.getGroupView('kf_access');
    const kfToken = inheritedView.find((f) => f.key === 'WX_WORK_KF_TOKEN')!;
    const kfAes = inheritedView.find((f) => f.key === 'WX_WORK_KF_ENCODING_AES_KEY')!;
    expect(kfToken.isSet).toBe(true);
    expect(kfToken.selfSet).toBe(false);
    expect(kfToken.inherit?.active).toBe(true);
    expect(kfToken.inherit?.fromKey).toBe('WX_WORK_CALLBACK_TOKEN');
    expect(kfAes.isSet).toBe(true);
    expect(kfAes.selfSet).toBe(false);
    expect(kfAes.inherit?.active).toBe(true);
    expect(kfAes.inherit?.fromKey).toBe('WX_WORK_CALLBACK_AES_KEY');

    // 显式填写旧独立版 KF 凭据后优先显式值
    const { service: overrideService } = await makeService([
      { key: 'WX_WORK_CALLBACK_TOKEN', value: 'main-cb-token', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_CALLBACK_AES_KEY', value: 'main-cb-aes', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_KF_TOKEN', value: 'kf-explicit-token', isSecret: true, group: 'kf_access' },
      {
        key: 'WX_WORK_KF_ENCODING_AES_KEY',
        value: 'kf-explicit-aes',
        isSecret: true,
        group: 'kf_access',
      },
    ]);
    expect(overrideService.get('WX_WORK_KF_TOKEN')).toBe('kf-explicit-token');
    expect(overrideService.get('WX_WORK_KF_ENCODING_AES_KEY')).toBe('kf-explicit-aes');
    const explicitView = await overrideService.getGroupView('kf_access');
    expect(explicitView.find((f) => f.key === 'WX_WORK_KF_TOKEN')!.selfSet).toBe(true);
    expect(explicitView.find((f) => f.key === 'WX_WORK_KF_TOKEN')!.inherit?.active).toBe(false);
    expect(explicitView.find((f) => f.key === 'WX_WORK_KF_ENCODING_AES_KEY')!.selfSet).toBe(true);
    expect(explicitView.find((f) => f.key === 'WX_WORK_KF_ENCODING_AES_KEY')!.inherit?.active).toBe(
      false,
    );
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

  it('setMany：空值/null 表示留空不修改，组外 key 不落库', async () => {
    const { service, prisma } = await makeService([
      { key: 'EMBEDDING_MODEL', value: 'old-model', isSecret: false, group: 'embedding' },
    ]);
    await service.setMany('embedding', {
      EMBEDDING_LLM_CONFIG_ID: 'cfg-9',
      EMBEDDING_MODEL: '',
      EMBEDDING_DIM: null,
      LLM_API_URL: 'should-be-ignored',
      NOT_IN_CATALOG: 'x',
    } as any);

    const upsertKeys = prisma.systemSetting.upsert.mock.calls.map((c: any[]) => c[0].where.key);
    expect(upsertKeys).toEqual(['EMBEDDING_LLM_CONFIG_ID']);
    // 写后 reload 且 version 递增
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(service.getVersion()).toBeGreaterThan(0);
    expect(service.get('EMBEDDING_MODEL')).toBe('old-model');
  });

  it('setMany 未知分组抛错', async () => {
    const { service } = await makeService();
    await expect(service.setMany('nope', {})).rejects.toThrow(/未知的配置分组/);
  });

  it('setMany clearKeys：删除已存值恢复软回退继承，且清除优先于同 key 写入', async () => {
    const rows = [
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_KF_SECRET', value: 'kf-secret', isSecret: true, group: 'kf_access' },
    ];
    const prisma = makePrisma(rows);
    (prisma.systemSetting.findMany as any).mockImplementation(async () => rows);
    // mock 删行动态生效：reload 后不再返回被清除的 key
    (prisma.systemSetting.deleteMany as any).mockImplementation(async ({ where }: any) => {
      const keys: string[] = where.key.in;
      for (let i = rows.length - 1; i >= 0; i--) {
        if (keys.includes(rows[i].key)) rows.splice(i, 1);
      }
      return { count: keys.length };
    });
    const service = new SettingsService(prisma);
    await service.onModuleInit();
    await service.setMany('kf_access', { WX_WORK_KF_SECRET: '' }, ['WX_WORK_KF_SECRET']);

    expect(prisma.systemSetting.deleteMany).toHaveBeenCalledWith({
      where: { key: { in: ['WX_WORK_KF_SECRET'] } },
    });
    // 清除后按回退链读到主应用 Secret
    expect(service.get('WX_WORK_KF_SECRET')).toBe('main-secret');
  });

  it('setMany clearKeys：目录外/跨组 key 抛错（防越权删除他组凭据）', async () => {
    const { service, prisma } = await makeService([
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
    ]);
    // 目录外 key
    await expect(service.setMany('base', {}, ['NOT_IN_CATALOG'])).rejects.toThrow(/禁止跨组清除/);
    // 持 kf_access 组写权限删 channel 域主应用 Secret 的越权路径
    await expect(service.setMany('kf_access', {}, ['WX_WORK_SECRET'])).rejects.toThrow(
      /禁止跨组清除/,
    );
    expect(prisma.systemSetting.deleteMany).not.toHaveBeenCalled();
  });

  it('getGroupView 继承态：影子 Secret 未配置时 selfSet=false、inherit.active=true（掩码为继承目标值）', async () => {
    const { service } = await makeService([
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
    ]);
    const view = await service.getGroupView('kf_access');
    const kfSecret = view.find((f) => f.key === 'WX_WORK_KF_SECRET')!;
    expect(kfSecret.isSet).toBe(true); // 功能可用性口径：继承生效即视为已设置
    expect(kfSecret.selfSet).toBe(false);
    expect(kfSecret.inherit?.active).toBe(true);
    expect(kfSecret.inherit?.fromKey).toBe('WX_WORK_SECRET');
    expect(kfSecret.inherit?.maskedValue).toBe('main****');
    // 主应用也未配置：继承不生效
    const viewNone = await makeService().then(({ service: s }) => s.getGroupView('kf_access'));
    expect(viewNone.find((f) => f.key === 'WX_WORK_KF_SECRET')!.inherit?.active).toBe(false);
  });

  it('getGroupView 独立配置态：影子 Secret 自身已配置时 selfSet=true、inherit.active=false', async () => {
    const { service } = await makeService([
      { key: 'WX_WORK_SECRET', value: 'main-secret', isSecret: true, group: 'wecom' },
      { key: 'WX_WORK_KF_SECRET', value: 'kf-secret', isSecret: true, group: 'kf_access' },
    ]);
    const view = await service.getGroupView('kf_access');
    const kfSecret = view.find((f) => f.key === 'WX_WORK_KF_SECRET')!;
    expect(kfSecret.selfSet).toBe(true);
    expect(kfSecret.inherit?.active).toBe(false);
    expect(kfSecret.maskedValue).toBe('kf-s****');
  });

  it('getGroupView llm 组：「对话默认接入」附场景绑定统计，其他字段/组不带', async () => {
    const { service, prisma } = await makeService([
      { key: 'LLM_DEFAULT_CONFIG_ID', value: 'cfg1', isSecret: false, group: 'llm' },
    ]);
    prisma.agentProfile.count.mockImplementation(async (where?: any) =>
      where?.where?.llmConfigId ? 17 : 18,
    );
    const view = await service.getGroupView('llm');
    const selectField = view.find((f) => f.key === 'LLM_DEFAULT_CONFIG_ID')!;
    expect(selectField.sceneBinding).toEqual({ total: 18, bound: 17 });
    expect(view.find((f) => f.key !== 'LLM_DEFAULT_CONFIG_ID')?.sceneBinding).toBeUndefined();

    const miniappView = await service.getGroupView('miniapp');
    expect(miniappView.every((f) => f.sceneBinding === undefined)).toBe(true);
  });

  it('getGroupView：敏感值脱敏、非敏感值回传明文', async () => {
    const { service } = await makeService([
      { key: 'WX_APP_SECRET', value: 'sk-secret-key-123', isSecret: true, group: 'miniapp' },
      { key: 'WX_APP_ID', value: 'wx123456', isSecret: false, group: 'miniapp' },
    ]);
    const view = await service.getGroupView('miniapp');
    const keyField = view.find((f) => f.key === 'WX_APP_SECRET')!;
    const idField = view.find((f) => f.key === 'WX_APP_ID')!;
    expect(keyField.isSet).toBe(true);
    expect(keyField.maskedValue).toBe('sk-s****');
    expect(keyField.value).toBeUndefined();
    expect(idField.value).toBe('wx123456');
  });

  it('getGroupView：optionsFrom 字段动态填充 LLM 接入下拉（停用项带后缀），无动态字段的组不查询', async () => {
    const { service, prisma } = await makeService([
      { key: 'LLM_DEFAULT_CONFIG_ID', value: 'cfg2', isSecret: false, group: 'llm' },
    ]);

    const llmView = await service.getGroupView('llm');
    const selectField = llmView.find((f) => f.key === 'LLM_DEFAULT_CONFIG_ID')!;
    expect(selectField.options).toEqual([
      { label: 'DeepSeek 官方（deepseek-flash · api.deepseek.com）', value: 'cfg1' },
      { label: '千问（已停用 · localhost:11434）', value: 'cfg2' },
    ]);
    expect(selectField.value).toBe('cfg2');
    expect(prisma.llmConfig.findMany).toHaveBeenCalledTimes(1);

    await service.getGroupView('miniapp');
    expect(prisma.llmConfig.findMany).toHaveBeenCalledTimes(1); // 无 optionsFrom 字段 → 不查询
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

describe('SettingsService 支付组合保存校验', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('partner + 品牌分账开启但缺 WX_PAY_SUB_MCH_ID / WX_PAY_SP_BRAND_MCH_NAME：拒绝保存', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'partner', isSecret: false, group: 'wepay' },
      { key: 'WX_PAY_BRAND_SHARING_ENABLED', value: 'true', isSecret: false, group: 'wepay' },
    ]);
    await expect(service.setMany('wepay', { WX_PAY_APP_ID: 'wx123' })).rejects.toThrow(
      /开启连锁品牌分账.*必填/,
    );
    await expect(service.setMany('wepay', { WX_PAY_APP_ID: 'wx123' })).rejects.toThrow(
      /WX_PAY_SUB_MCH_ID/,
    );
    await expect(service.setMany('wepay', { WX_PAY_APP_ID: 'wx123' })).rejects.toThrow(
      /WX_PAY_SP_BRAND_MCH_NAME/,
    );
  });

  it('单独保存 wepay 开关为 true（缺品牌全称）被跨组校验拦截；同批提供字段值通过校验', async () => {
    const rows = [
      { key: 'WX_PAY_MODE', value: 'partner', isSecret: false, group: 'wepay' },
      { key: 'WX_PAY_SUB_MCH_ID', value: '1900000100', isSecret: false, group: 'wepay' },
    ];
    const { service } = await makeService(rows);
    await expect(
      service.setMany('wepay', { WX_PAY_BRAND_SHARING_ENABLED: 'true' }),
    ).rejects.toThrow(/WX_PAY_SP_BRAND_MCH_NAME/);

    await expect(
      service.setMany('wepay', {
        WX_PAY_BRAND_SHARING_ENABLED: 'true',
        WX_PAY_SUB_MCH_ID: '1900000100',
        WX_PAY_SP_BRAND_MCH_NAME: '品牌子公司有限公司',
      }),
    ).resolves.toBeUndefined();
  });

  it('partner + 品牌分账开启且两项必填已存：正常保存', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'partner', isSecret: false, group: 'wepay' },
      { key: 'WX_PAY_BRAND_SHARING_ENABLED', value: 'true', isSecret: false, group: 'wepay' },
      { key: 'WX_PAY_SUB_MCH_ID', value: '1900000100', isSecret: false, group: 'wepay' },
      {
        key: 'WX_PAY_SP_BRAND_MCH_NAME',
        value: '品牌子公司有限公司',
        isSecret: false,
        group: 'wepay_sp',
      },
    ]);
    await expect(service.setMany('wepay', { WX_PAY_APP_ID: 'wx123' })).resolves.toBeUndefined();

    // 清除品牌全称同样触发校验
    await expect(service.setMany('wepay', {}, ['WX_PAY_SP_BRAND_MCH_NAME'])).rejects.toThrow(
      /WX_PAY_SP_BRAND_MCH_NAME/,
    );
  });

  it('普通服务商分账（brandSharingEnabled=false）：不需要 WX_PAY_SP_BRAND_MCH_NAME', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'partner', isSecret: false, group: 'wepay' },
      { key: 'WX_PAY_SUB_MCH_ID', value: '1900000108', isSecret: false, group: 'wepay' },
    ]);
    await expect(
      service.setMany('wepay', { WX_PAY_BRAND_SHARING_ENABLED: 'false' }),
    ).resolves.toBeUndefined();
  });

  it('PROFIT_SHARING_ENABLED=true 仅支持 partner：direct 模式保存被拒', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'direct', isSecret: false, group: 'wepay' },
    ]);
    await expect(
      service.setMany('profit_sharing', { PROFIT_SHARING_ENABLED: 'true' }),
    ).rejects.toThrow(/PROFIT_SHARING_ENABLED=true 仅支持 WX_PAY_MODE=partner/);
    await expect(
      service.setMany('wepay', { WX_PAY_MODE: 'direct', PROFIT_SHARING_ENABLED: 'true' }),
    ).rejects.toThrow(/PROFIT_SHARING_ENABLED=true 仅支持 WX_PAY_MODE=partner/);
  });

  it('PROFIT_SHARING_FEE_BPS 仅接受 0–10000 整数 bps；留空/清除走默认值', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'direct', isSecret: false, group: 'wepay' },
    ]);
    await expect(
      service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '0' }),
    ).resolves.toBeUndefined();
    await expect(
      service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '60' }),
    ).resolves.toBeUndefined();
    await expect(
      service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '10000' }),
    ).resolves.toBeUndefined();
    await expect(service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '1.5' })).rejects.toThrow(
      /分账手续费率须为 0–10000 之间的整数/,
    );
    await expect(service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '-1' })).rejects.toThrow(
      /分账手续费率须为 0–10000 之间的整数/,
    );
    await expect(service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '10001' })).rejects.toThrow(
      /分账手续费率须为 0–10000 之间的整数/,
    );
    await expect(service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: 'abc' })).rejects.toThrow(
      /分账手续费率须为 0–10000 之间的整数/,
    );
    // 留空/清除不触发校验（回落默认 60）
    await expect(service.setMany('wepay', { PROFIT_SHARING_FEE_BPS: '' })).resolves.toBeUndefined();
    await expect(service.setMany('wepay', {}, ['PROFIT_SHARING_FEE_BPS'])).resolves.toBeUndefined();
  });

  it('partner 模式开启 PROFIT_SHARING_ENABLED 正常保存；无关分组不受支付组合校验影响', async () => {
    const { service } = await makeService([
      { key: 'WX_PAY_MODE', value: 'partner', isSecret: false, group: 'wepay' },
    ]);
    await expect(
      service.setMany('profit_sharing', { PROFIT_SHARING_ENABLED: 'true' }),
    ).resolves.toBeUndefined();
    await expect(service.setMany('base', { SITE_NAME: 'x' })).resolves.toBeUndefined();
  });
});
