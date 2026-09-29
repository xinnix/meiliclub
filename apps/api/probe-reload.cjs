// 临时探针 2：抓 reload 的真实异常
(async () => {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./dist/app.module.js');
  const { SettingsService } = require('./dist/modules/settings/settings.service.js');

  const app = await NestFactory.create(AppModule, { logger: false });
  const svc = app.get(SettingsService);
  try {
    await svc.reload();
    console.log('reload OK | isLoaded =', svc.isLoaded(), '| version =', svc.getVersion());
    console.log('corpId =', JSON.stringify(svc.get('WX_WORK_CORP_ID')));
  } catch (e) {
    console.log('RELOAD ERROR:', e && (e.stack || e.message || String(e)));
  }
  await app.close();
  process.exit(0);
})();
