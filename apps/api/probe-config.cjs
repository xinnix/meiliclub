// 临时探针：对比 SettingsService 与 ConfigService 的运行态
(async () => {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./dist/app.module.js');
  const { SettingsService } = require('./dist/modules/settings/settings.service.js');
  const { ConfigService } = require('@nestjs/config');

  const app = await NestFactory.create(AppModule, { logger: false });
  const svc = app.get(SettingsService);
  const cfg = app.get(ConfigService);

  console.log('NODE_ENV =', process.env.NODE_ENV);
  console.log('svc.isLoaded() =', svc.isLoaded(), '| version =', svc.getVersion());
  console.log('svc.get(WX_WORK_CORP_ID) =', JSON.stringify(svc.get('WX_WORK_CORP_ID')));
  console.log('svc.get(PUBLIC_API_URL) =', JSON.stringify(svc.get('PUBLIC_API_URL')));
  console.log('svc.get(SIDEBAR_CALLBACK_URL) =', JSON.stringify(svc.get('SIDEBAR_CALLBACK_URL')));
  console.log('cfg_ctor =', cfg.constructor.name);
  console.log('cfg_get_corpId =', JSON.stringify(cfg.get('WX_WORK_CORP_ID', 'EMPTY')));
  console.log('cfg.settings === svc =', cfg.settings === svc);
  await app.close();
  process.exit(0);
})();
