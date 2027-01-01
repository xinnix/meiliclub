// apps/api/src/main.ts
import path from 'path';

import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './core/filters/http-exception.filter';
import { configureTrustProxy } from './core/trust-proxy';

import { PrismaService } from './prisma/prisma.service';
import { FileStorageService } from './shared/services/file-storage.service';
import { OrderService } from './modules/product/services/order.service';
import { InventoryService } from './modules/product/services/inventory.service';
import { WechatPayService } from './modules/payment/services/wechat-pay.service';
import { WechatKfApiService } from './modules/wechat-kf/services/kf-api.service';
import { WechatService } from './modules/wechat/wechat.service';
import { WecomApiService } from './modules/wecom/services/wecom-api.service';
import { OneidMergeService } from './modules/wecom/services/oneid-merge.service';
import { EventService } from './modules/event/services/event.service';
import { SettingsService } from './modules/settings/settings.service';
import { MasterDataGuardService } from './modules/masterdata/master-data-guard.service';
import { SettingsModule } from './modules/settings/settings.module';
import { ItemcodeDictSyncService } from './modules/itemcode/services/itemcode-dict-sync.service';
import { ItemcodeClientService } from './modules/itemcode/services/itemcode-client.service';
import { PersonMasterSyncService } from './modules/itemcode/services/person-master-sync.service';
import { ItemcodeEventInboxService } from './modules/staff/services/itemcode-event-inbox.service';
import { PointsService } from './modules/points/services/points.service';
import { MembershipService } from './modules/points/services/membership.service';
import { GiftService } from './modules/points/services/gift.service';
import { CouponGrantService } from './modules/coupon/services/coupon-grant.service';
import { WelcomeGiftService } from './modules/welcome-gift/services/welcome-gift.service';
import { StoreCouponClaimService } from './modules/channel/services/store-coupon-claim.service';
import { appRouter } from './trpc/app.router';
import {
  DEFAULT_CARD_COVER_REL_PATH,
  ensureDefaultCardCover,
} from './shared/utils/ensure-default-card-cover';
import {
  createContext,
  setPrismaService,
  setFileStorageService,
  setOrderService,
  setInventoryService,
  setWechatPayService,
  setWechatKfApiService,
  setWechatService,
  setWecomApiService,
  setOneidMergeService,
  setEventService,
  setSettingsService,
  setMasterDataGuardService,
  setItemcodeDictSyncService,
  setItemcodeClientService,
  setPersonMasterSyncService,
  setItemcodeEventInboxService,
  setPointsService,
  setMembershipService,
  setCouponGrantService,
  setWelcomeGiftService,
  setStoreCouponClaimService,
  setGiftService,
  setEmployeeService,
  setLiveCodeService,
  setAreaCodeService,
  setStoreGroupCodeService,
  setAcquisitionLinkService,
  setMomentDraftService,
  setMomentLlmService,
  setMomentPublishService,
  setContentTaskService,
  setRedisService,
  setKnowledgeService,
  setKnowledgeDocService,
  setCopilotTaskService,
  setCustomerProfileService,
  setContactMemoryService,
  setPreferenceQuestionsService,
  setStyleTrainingService,
  setAdvisorAssignService,
  setChannelPairingService,
  setWecomDeptMappingService,
  setStoreLiveCodeBatchService,
  setChannelBindingService,
  setChannelGuideStoresService,
  setBeauticianHandoverService,
  setNotifyService,
  setMerchantService,
  setSettlementService,
  setProfitSharingExecutionService,
  setProfitSharingBatchService,
  setAppInstance,
} from './trpc/trpc';
import { setServerUrlResolver } from './shared/utils/file-url';
import { EmployeeService } from './modules/employee/services/employee.service';
import { AdvisorAssignService } from './modules/employee/services/advisor-assign.service';
import { ChannelPairingService } from './modules/channel/services/channel-pairing.service';
import { WecomDeptMappingService } from './modules/channel/services/wecom-dept-mapping.service';
import { ChannelBindingService } from './modules/channel/services/channel-binding.service';
import { ChannelGuideStoresService } from './modules/channel/services/channel-guide-stores.service';
import { BeauticianHandoverService } from './modules/channel/services/beautician-handover.service';
import { NotifyService } from './modules/notify/notify.service';
import { ContactMemoryService } from './modules/contact-memory/services/contact-memory.service';
import { PreferenceQuestionsService } from './modules/service-desk/services/preference-questions.service';
import { LiveCodeService } from './modules/livecode/services/livecode.service';
import { StoreLiveCodeBatchService } from './modules/livecode/services/store-livecode-batch.service';
import { AreaCodeService } from './modules/areacode/services/area-code.service';
import { StoreGroupCodeService } from './modules/groupcode/services/store-group-code.service';
import { AcquisitionLinkService } from './modules/acquisitionlink/services/acquisition-link.service';
import { MomentDraftService } from './modules/moment/services/moment-draft.service';
import { MomentLlmService } from './modules/moment/services/moment-llm.service';
import { MomentPublishService } from './modules/moment/services/moment-publish.service';
import { ContentTaskService } from './modules/content/services/content-task.service';
import { RedisService } from './shared/services/redis.service';
import { KnowledgeService } from './modules/knowledge/services/knowledge.service';
import { KnowledgeDocService } from './modules/knowledge/services/knowledge-doc.service';
import { CopilotTaskService } from './modules/task/services/copilot-task.service';
import { CustomerProfileService } from './modules/customer-profile/services/customer-profile.service';
import { StyleTrainingService } from './modules/style-training/services/style-training.service';
import { MerchantService } from './modules/merchant/services/merchant.service';
import { SettlementService } from './modules/settlement/services/settlement.service';
import { ProfitSharingExecutionService } from './modules/settlement/services/profit-sharing-execution.service';
import { ProfitSharingBatchService } from './modules/settlement/services/profit-sharing-batch.service';
import * as trpcExpress from '@trpc/server/adapters/express';
import { ValidationPipe } from '@nestjs/common';
import express from 'express';
import { json } from 'express';
import helmet from 'helmet';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  // 启用 NestJS 优雅关闭钩子，确保 watch 模式重启时旧进程完全释放端口
  app.enableShutdownHooks();

  // 让 req.ip 取 X-Forwarded-For 中的真实客户端 IP（否则 ThrottlerGuard 按 nginx 容器内网 IP 计数）
  configureTrustProxy(app);

  const port = process.env.PORT || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  // Security headers (Helmet)
  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'", 'https://res.wx.qq.com'],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'https:'],
              connectSrc: ["'self'"],
              fontSrc: ["'self'"],
              objectSrc: ["'none'"],
              upgradeInsecureRequests: [],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // CORS with production validation
  const corsOrigin = process.env.CORS_ORIGIN || '*';
  if (isProduction && corsOrigin === '*') {
    console.warn('CORS_ORIGIN is "*" in production. This is insecure.');
  }
  app.enableCors({
    origin: corsOrigin === '*' ? true : corsOrigin.split(','),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'x-anon-id', 'x-client-host'],
  });

  // Body size limit + raw body capture for WeChat callbacks (XML body)
  app.use(
    json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString();
      },
    }),
  );
  // 额外捕获 text/xml 类型的原始 body（微信回调用 XML）
  app.use(express.text({ type: 'text/xml', limit: '10mb' }));

  // 配置静态文件服务（用于访问上传的文件）——与 FileStorageService 写入侧同源：
  // UPLOAD_PATH env 优先，未设时相对 CWD 的 ./uploads（写入侧默认一致；旧 __dirname 推导在 dev/容器下错位致静态 404）
  const uploadPath = process.env.UPLOAD_PATH || path.resolve(process.cwd(), 'uploads');
  // 欢迎卡片默认封面兜底：源图在 apps/api/assets/，静态托管目录为 uploads/images/
  const coverResult = ensureDefaultCardCover(uploadPath, path.resolve(__dirname, '../assets'));
  if (coverResult === 'copied') {
    console.log(
      `[startup] 已复制默认卡片封面到 ${path.resolve(uploadPath, DEFAULT_CARD_COVER_REL_PATH)}`,
    );
  } else if (coverResult === 'source-missing') {
    console.warn('[startup] 未找到 assets/default-card-cover.png，欢迎卡片默认封面可能 404');
  }
  app.use(express.static(uploadPath));

  // 侧边栏 H5 静态托管（同域：<domain>/sidebar/，供企微聊天工具栏加载）
  const sidebarDist = path.resolve(__dirname, '../../sidebar/dist');
  app.use(
    '/sidebar',
    express.static(sidebarDist, {
      index: 'index.html',
      setHeaders: (res, filePath) => {
        // index.html 禁缓存（企微客户端会缓存旧版，导致前端不更新）
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    }),
  );
  // SPA 兜底：/sidebar 下非静态资源一律回 index.html
  app.use('/sidebar', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(sidebarDist, 'index.html'), (err) => {
      if (err) next();
    });
  });

  // 区域码扫码 H5 落地页静态托管（同域：<domain>/scan/，单文件 index.html）
  // 源文件在 apps/api/public/scan/；__dirname 在 dev=dist、容器=/app/dist，../public/scan 三处一致
  const scanPublicDir = path.resolve(__dirname, '../public/scan');
  app.use(
    '/scan',
    express.static(scanPublicDir, {
      index: 'index.html',
      setHeaders: (res, filePath) => {
        // index.html 禁缓存（微信 webview 会缓存旧版）
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    }),
  );
  // 兜底：/scan/a/<code> 等带路径参数的 URL 一律回 index.html（页面 JS 从 pathname 解析 code）
  app.use('/scan', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(scanPublicDir, 'index.html'), (err) => {
      if (err) next();
    });
  });

  // Set global prefix for all REST API routes
  app.setGlobalPrefix('api');

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Global exception filter
  app.useGlobalFilters(new AllExceptionsFilter());

  // Set up tRPC middleware
  const prismaService = app.get(PrismaService);
  setPrismaService(prismaService.extended || prismaService);

  const fileStorageService = app.get(FileStorageService);
  setFileStorageService(fileStorageService);

  // tRPC 层使用的业务服务注册（修复模块级 new 绕过 DI 的问题）
  setOrderService(app.get(OrderService));
  setInventoryService(app.get(InventoryService));
  setWechatPayService(app.get(WechatPayService));
  setWechatKfApiService(app.get(WechatKfApiService));
  setWechatService(app.get(WechatService));
  setWecomApiService(app.get(WecomApiService));
  setOneidMergeService(app.get(OneidMergeService));
  setEventService(app.get(EventService));
  // SettingsService 唯一实例来自 @Global SettingsModule（禁止其他模块重复 provide）。
  // 显式从 SettingsModule 取（strict: true），不再依赖 app.get() 取「最后注册 provider」的隐式顺序。
  const settingsService = app.select(SettingsModule).get(SettingsService, { strict: true });
  setSettingsService(settingsService);
  setMasterDataGuardService(app.get(MasterDataGuardService));
  setItemcodeDictSyncService(app.get(ItemcodeDictSyncService));
  setItemcodeClientService(app.get(ItemcodeClientService));
  setPersonMasterSyncService(app.get(PersonMasterSyncService));
  setItemcodeEventInboxService(app.get(ItemcodeEventInboxService));
  // 图片 URL 拼装/剥离的基地址解析（prisma 扩展等无法注入 SettingsService 的场景）
  setServerUrlResolver(() => settingsService.get('SERVER_URL'));
  setPointsService(app.get(PointsService));
  setMembershipService(app.get(MembershipService));
  setGiftService(app.get(GiftService));
  setCouponGrantService(app.get(CouponGrantService));
  setWelcomeGiftService(app.get(WelcomeGiftService));
  setStoreCouponClaimService(app.get(StoreCouponClaimService));
  setEmployeeService(app.get(EmployeeService));
  setAdvisorAssignService(app.get(AdvisorAssignService));
  setChannelPairingService(app.get(ChannelPairingService));
  setWecomDeptMappingService(app.get(WecomDeptMappingService));
  setChannelBindingService(app.get(ChannelBindingService));
  setChannelGuideStoresService(app.get(ChannelGuideStoresService));
  setBeauticianHandoverService(app.get(BeauticianHandoverService));
  setNotifyService(app.get(NotifyService));
  setLiveCodeService(app.get(LiveCodeService));
  setStoreLiveCodeBatchService(app.get(StoreLiveCodeBatchService));
  setAreaCodeService(app.get(AreaCodeService));
  setStoreGroupCodeService(app.get(StoreGroupCodeService));
  setAcquisitionLinkService(app.get(AcquisitionLinkService));
  setMomentDraftService(app.get(MomentDraftService));
  setMomentLlmService(app.get(MomentLlmService));
  setMomentPublishService(app.get(MomentPublishService));
  setContentTaskService(app.get(ContentTaskService));
  setRedisService(app.get(RedisService));
  setKnowledgeService(app.get(KnowledgeService));
  setKnowledgeDocService(app.get(KnowledgeDocService));
  setCopilotTaskService(app.get(CopilotTaskService));
  setCustomerProfileService(app.get(CustomerProfileService));
  setContactMemoryService(app.get(ContactMemoryService));
  setPreferenceQuestionsService(app.get(PreferenceQuestionsService));
  setStyleTrainingService(app.get(StyleTrainingService));
  setMerchantService(app.get(MerchantService));
  setSettlementService(app.get(SettlementService));
  setProfitSharingExecutionService(app.get(ProfitSharingExecutionService));
  setProfitSharingBatchService(app.get(ProfitSharingBatchService));

  setAppInstance(app);

  // 平台参数兜底重载：onModuleInit 的 reload 可能因 Prisma 连接时序静默失败（生产实测 isLoaded=false），启动监听前强制重载一次
  try {
    await settingsService.reload();
    console.log('[settings-boot] reloaded OK');
  } catch (e) {
    console.error(String(e));
  }

  (app as any).use(
    '/trpc',
    trpcExpress.createExpressMiddleware({
      router: appRouter,
      createContext: (opts) => createContext(opts),
    }),
  );

  await app.listen(port);

  console.log(`Backend started: http://localhost:${port}/trpc`);
  console.log(`REST API: http://localhost:${port}/api`);
}
bootstrap();
