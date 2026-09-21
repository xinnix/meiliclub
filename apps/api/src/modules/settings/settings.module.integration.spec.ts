import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsAwareConfigService } from './settings-aware-config.service';
import { SettingsModule } from './settings.module';
import { SettingsService } from './settings.service';

const prismaMock = {
  systemSetting: {
    findMany: vi.fn(async () => [
      { key: 'LLM_API_URL', value: 'https://from-db/v1', isSecret: false, group: 'llm' },
    ]),
  },
};

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: prismaMock }],
  exports: [PrismaService],
})
class PrismaStubModule {}

/** 模拟业务模块：仅注入全局 ConfigService（vitest 无装饰器元数据，须显式 @Inject） */
@Injectable()
class ProbeService {
  constructor(@Inject(ConfigService) public config: ConfigService) {}
}

@Module({ providers: [ProbeService], exports: [ProbeService] })
class FakeBusinessModule {}

/**
 * 决策门冒烟：验证 SettingsModule 注册顺序下，业务模块注入的
 * ConfigService 是 SettingsAwareConfigService 且 DB 值优先于 env。
 * 顺序若失效（拿到原版 ConfigService），需调整 AppModule.imports 中
 * SettingsModule 与 ConfigModule.forRoot 的相对位置。
 */
describe('SettingsModule ConfigService 覆写（集成）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    prismaMock.systemSetting.findMany.mockClear();
  });

  it('业务模块拿到的 ConfigService 是 DB 优先版本', async () => {
    vi.stubEnv('LLM_API_URL', 'https://from-env/v1');
    const moduleRef = await Test.createTestingModule({
      imports: [
        PrismaStubModule,
        SettingsModule,
        ConfigModule.forRoot({ isGlobal: true }),
        FakeBusinessModule,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const probe = app.get(ProbeService);
    expect(probe.config).toBeInstanceOf(SettingsAwareConfigService);
    // SettingsService.onModuleInit 已 reload，DB 值生效
    expect(probe.config.get('LLM_API_URL')).toBe('https://from-db/v1');

    await app.close();
  });

  it('ENV_ONLY_KEYS 不受覆写影响', async () => {
    vi.stubEnv('JWT_SECRET', 'env-jwt');
    const moduleRef = await Test.createTestingModule({
      imports: [
        PrismaStubModule,
        SettingsModule,
        ConfigModule.forRoot({ isGlobal: true }),
        FakeBusinessModule,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const probe = app.get(ProbeService);
    expect(probe.config.get('JWT_SECRET')).toBe('env-jwt');

    await app.close();
  });

  it('SettingsService 版本号在写入后递增', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PrismaStubModule,
        SettingsModule,
        ConfigModule.forRoot({ isGlobal: true }),
        FakeBusinessModule,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const settings = app.get(SettingsService);
    const before = settings.getVersion();
    await settings.reload();
    expect(settings.getVersion()).toBe(before + 1);

    await app.close();
  });
});
