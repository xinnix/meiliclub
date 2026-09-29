// 终极探针：reload 真实异常 + 双副本 + onModuleInit 顺序
const path = require('path');
const { SettingsService } = require('./dist/modules/settings/settings.service.js');
const { PrismaService } = require('./dist/prisma/prisma.service.js');

console.log('[boot] settings svc file:', path.resolve('./dist/modules/settings/settings.service.js'));
const dupSettings = Object.keys(require.cache).filter((k) => k.includes('settings.service'));
const dupPrisma = Object.keys(require.cache).filter((k) => k.includes('prisma.service'));
console.log('[boot] settings.module copies:', dupSettings.length, '| prisma.service copies:', dupPrisma.length);

const origReload = SettingsService.prototype.reload;
SettingsService.prototype.reload = async function () {
  try {
    const r = await origReload.call(this);
    console.log('[reload] OK | version =', this.getVersion());
    return r;
  } catch (e) {
    console.log('[reload] ERR >>>', e && (e.message || String(e)));
    throw e;
  }
};
const origPrismaInit = PrismaService.prototype.onModuleInit;
PrismaService.prototype.onModuleInit = async function () {
  console.log('[prisma.onModuleInit] connecting...');
  await origPrismaInit.call(this);
  console.log('[prisma.onModuleInit] done');
};
const origSettingsInit = SettingsService.prototype.onModuleInit;
SettingsService.prototype.onModuleInit = async function () {
  console.log('[settings.onModuleInit] reloading...');
  await origSettingsInit.call(this);
  console.log('[settings.onModuleInit] done | loaded =', this.isLoaded());
};

(async () => {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./dist/app.module.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  const svc = app.get(SettingsService);
  console.log('[after] loaded =', svc.isLoaded(), '| corpId =', JSON.stringify(svc.get('WX_WORK_CORP_ID')));
  await app.close();
  process.exit(0);
})().catch((e) => {
  console.log('[FATAL]', e && e.message);
  process.exit(1);
});
