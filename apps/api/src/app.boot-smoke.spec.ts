// 启动冒烟：Nest 全图 DI 装配回归防线（item 58）
//
// 背景：PR#70 的 WechatKfModule 漏注册 FileStorageService，合并后 API 全环境启动即崩
// （UnknownDependenciesException），而既有单测全绿——Nest 的装配校验只在真实进程启动时
// 发生，单测直构/mock 测不出。本测试用 @nestjs/testing 编译整个 AppModule，
// 让同类装配缺口在 CI 测试阶段即红。
//
// compile() 只完成整图 DI 解析 + 构造器执行，不跑生命周期钩子（onModuleInit 等），
// 因此不需要真实 DB/Redis/外网；本仓各服务的外部连接均集中在 onModuleInit 或方法内
// 懒初始化（PrismaService/RedisService/WechatPayService/AibotGatewayService 等），
// 构造期唯一硬性 env 是 PrismaService 的 DATABASE_URL（缺失直接 throw）。
// 无需 overrideProvider 打桩：没有任何 provider 在构造期发起外部连接或读取凭据文件。
import { beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { SettingsService } from './modules/settings/settings.service';
import { SettingsModule } from './modules/settings/settings.module';
import { EmployeeService } from './modules/employee/services/employee.service';
import { SettlementService } from './modules/settlement/services/settlement.service';
import { ItemcodeEventInboxService } from './modules/staff/services/itemcode-event-inbox.service';
import { WecomApiService } from './modules/wecom/services/wecom-api.service';

describe('AppModule 启动冒烟（全图 DI 装配）', () => {
  beforeAll(() => {
    // PrismaService 构造期强制要求 DATABASE_URL（缺失 throw），CI 无 .env；
    // 注入假连接串即可：pg Pool 构造不发起真实连接，compile() 也不跑 onModuleInit，
    // 不会真正连库。不改 .env 模板，仅进程内注入。
    process.env.DATABASE_URL ??= 'postgresql://smoke:smoke@127.0.0.1:5432/smoke';
  });

  // 整图 60+ 模块数百 provider 的编译远超 vitest 默认 5s；给足余量（CI 机更慢）
  // 注：每次 compile() 很吃内存（~1GB），断言尽量合并进已有 compile，避免再起一轮全图编译。
  it('编译 AppModule 整图：所有 provider 可解析、构造器可执行', { timeout: 120_000 }, async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    expect(moduleRef).toBeDefined();

    // ItemcodeEventInboxService 停用 Employee 后清理企微个人码依赖 SettingsService（@Global）+
    // WecomApiService（StaffModule imports WecomModule，非 undefined 防 import type 退化静默空跑）。
    // 注：WecomApiService 在 MarketingModule 等有 re-provide 先例，只断类型/非空不跨模块比实例。
    const inbox = moduleRef.get(ItemcodeEventInboxService) as unknown as {
      settings?: unknown;
      wecomApiService?: unknown;
    };
    expect(inbox.settings instanceof SettingsService).toBe(true);
    expect(
      inbox.settings === moduleRef.select(SettingsModule).get(SettingsService, { strict: true }),
    ).toBe(true);
    expect(inbox.wecomApiService instanceof WecomApiService).toBe(true);
  });

  // 回归防线：SettingsModule 已 @Global 导出 SettingsService，任何业务模块不得在
  // providers 重复声明（MerchantModule/AibotModule 曾因此产生 3 份互不同步的缓存，
  // 保存平台参数只 reload 最后注册的那份，DI 注入方永远读旧值）。
  it(
    'SettingsService 全图唯一实例：与 SettingsModule strict 导出及业务注入为同一对象',
    { timeout: 120_000 },
    async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      expect(moduleRef.get(SettingsService, { each: true })).toHaveLength(1);
      const strict = moduleRef.select(SettingsModule).get(SettingsService, { strict: true });
      expect(moduleRef.get(SettingsService)).toBe(strict);
      expect(
        (moduleRef.get(EmployeeService) as unknown as { settings: SettingsService }).settings,
      ).toBe(strict);
    },
  );

  // 回归防线：SettlementService 曾用 import type 引入 ProfitSharingNotifyService，
  // emitDecoratorMetadata 下构造器参数类型退化为 Object，配合 @Optional() 被 Nest 静默注入
  // undefined，分账记账企微通知永远空跑。此处断言真实注入到位。
  it(
    'SettlementService 注入 ProfitSharingNotifyService（非 undefined）',
    { timeout: 120_000 },
    async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      const service = moduleRef.get(SettlementService) as unknown as {
        profitSharingNotify?: unknown;
      };
      expect(service.profitSharingNotify).toBeDefined();
    },
  );
});
