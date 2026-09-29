// 临时探针 3：捕获 onModuleInit 中 reload 的真实异常
const { SettingsService } = require('./dist/modules/settings/settings.service.js');

const orig = SettingsService.prototype.onModuleInit;
SettingsService.prototype.onModuleInit = async function patched() {
  try {
    await orig.call(this);
    console.log('[patch] done | loaded =', this.isLoaded(), '| version =', this.getVersion());
  } catch (e) {
    console.log('[patch] THREW:', e && (e.stack || e.message || String(e)));
    throw e;
  }
};

(async () => {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./dist/app.module.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  const svc = app.get(SettingsService);
  console.log('[after init] loaded =', svc.isLoaded(), '| version =', svc.getVersion());
  await app.close();
  process.exit(0);
})();
