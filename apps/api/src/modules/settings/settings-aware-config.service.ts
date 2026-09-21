import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from './settings.service';

/**
 * DB 优先的 ConfigService：get() 先查平台参数（SystemSetting），miss 再回落环境变量。
 *
 * 基础设施键（数据库/Redis/JWT/端口等进程启动依赖）永远走 env——
 * 数据库本身都还没连上时不可能从 DB 读到它们。
 *
 * 业务模块无需任何改动：原来 `configService.get('LLM_API_URL')` 即时读的点
 * 自动获得「平台参数页改完即生效」能力。
 */
@Injectable()
export class SettingsAwareConfigService extends ConfigService {
  /** 禁止从数据库读取的键：进程启动依赖 + 安全根密钥 */
  static readonly ENV_ONLY_KEYS = new Set([
    'DATABASE_URL',
    'REDIS_HOST',
    'REDIS_PORT',
    'REDIS_PASSWORD',
    'REDIS_DB',
    'PORT',
    'NODE_ENV',
    'TZ',
    'CORS_ORIGIN',
    'UPLOAD_PATH',
    'JWT_SECRET',
    'JWT_EXPIRES_IN',
    'JWT_REFRESH_EXPIRES_IN',
    'SETTING_ENCRYPTION_KEY',
    'SEED_BOOTSTRAP_EMAIL',
    'SEED_BOOTSTRAP_PASSWORD',
    'RATE_LIMIT_TTL_MS',
    'RATE_LIMIT_GENERAL',
    'RATE_LIMIT_AUTH',
  ]);

  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {
    super();
  }

  override get<T = any>(propertyPath: string, defaultValue?: T): T {
    if (!SettingsAwareConfigService.ENV_ONLY_KEYS.has(propertyPath)) {
      const fromDb = this.settings.get(propertyPath);
      if (fromDb !== undefined) return fromDb as unknown as T;
    }
    return super.get<T>(propertyPath as any, defaultValue);
  }
}
