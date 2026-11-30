import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@meiliclub/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { softDeleteExtension } from './extensions/soft-delete';
import { auditExtension } from './extensions/audit';
import { fileUrlStripExtension } from './extensions/file-url';
import { resolveServerUrl } from '../shared/utils/file-url';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private _extendedClient: any;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is not set');
    }

    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);

    super({ adapter });

    // 扩展链必须在构造期构建：main.ts 在 app.listen（触发 onModuleInit）之前
    // 就取 .extended 注入 tRPC ctx，onModuleInit 里构建会拿到 undefined 兜底成原始 client
    // SERVER_URL 经 main.ts 注册的 resolver 读取（直接注入 SettingsService 会形成循环导入）
    this._extendedClient = this.$extends(softDeleteExtension())
      .$extends(auditExtension())
      .$extends(fileUrlStripExtension(() => resolveServerUrl()));
  }

  async onModuleInit() {
    await this.$connect();
    console.log('✅ PrismaClient connected to database with extensions');
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  get extended() {
    return this._extendedClient;
  }
}
