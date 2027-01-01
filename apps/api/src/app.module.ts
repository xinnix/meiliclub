// apps/api/src/app.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_INTERCEPTOR, APP_GUARD } from '@nestjs/core';

// 基础模块
import { AuthModule } from './modules/auth/module';
import { UserModule } from './modules/user/module';
import { RoleModule } from './modules/role/module';
import { PermissionModule } from './modules/permission/module';
import { UploadModule } from './modules/upload/module';
import { WechatModule } from './modules/wechat/wechat.module';
import { PaymentModule } from './modules/payment/module';
import { WecomModule } from './modules/wecom/module';
import { WechatKfModule } from './modules/wechat-kf/module';
import { SystemModule } from './modules/system/module';
import { KnowledgeModule } from './modules/knowledge/module';
import { CouponModule } from './modules/coupon/module';
import { WelcomeGiftModule } from './modules/welcome-gift/module';
import { ProductModule } from './modules/product/module';
import { MallModule } from './modules/mall/module';
import { ExternalOrderModule } from './modules/external-order/module';
import { ArticleModule } from './modules/article/module';
import { PointsModule } from './modules/points/module';
import { EmployeeModule } from './modules/employee/module';
import { LivecodeModule } from './modules/livecode/module';
import { AreacodeModule } from './modules/areacode/module';
import { GroupcodeModule } from './modules/groupcode/module';
import { AcquisitionLinkModule } from './modules/acquisitionlink/module';
import { MomentModule } from './modules/moment/module';
import { ContentModule } from './modules/content/module';
import { SidebarModule } from './modules/sidebar/module';
import { SettingsModule } from './modules/settings/settings.module';
import { MasterDataModule } from './modules/masterdata/masterdata.module';
import { ItemcodeModule } from './modules/itemcode/module';
import { LlmTraceModule } from './modules/llm-trace/module';
import { AgentProfileModule } from './modules/agent-profile/module';
import { LlmConfigModule } from './modules/llm-config/module';
import { AgentRuntimeModule } from './modules/agent-runtime/module';
import { CustomerProfileModule } from './modules/customer-profile/customer-profile.module';
import { StyleTrainingModule } from './modules/style-training/style-training.module';
import { AssistantModule } from './modules/assistant/module';
import { StaffModule } from './modules/staff/module';
import { AgentTriggerModule } from './modules/agent-trigger/module';
import { CustomerModule } from './modules/customer/customer.module';
import { TagDefModule } from './modules/tag-def/tag-def.module';
import { CampaignModule } from './modules/campaign/campaign.module';
import { MarketingModule } from './modules/marketing/module';
import { ReferralModule } from './modules/referral/module';
import { AibotModule } from './modules/aibot/module';
import { ServiceDeskModule } from './modules/service-desk/module';
import { HomeModule } from './modules/home/module';
import { MerchantModule } from './modules/merchant/merchant.module';
import { VisionModule } from './modules/vision/module';
import { SkinModule } from './modules/skin/skin.module';
import { ChannelModule } from './modules/channel/module';
import { NotifyModule } from './modules/notify/module';
// 全局拦截器
import { TransformInterceptor } from './core/interceptors/transform.interceptor';
// 启动期 admin 导航 ↔ 权限表一致性校验
import { AdminNavConsistencyService } from './core/services/admin-nav-consistency.service';
import { FileStorageService } from './shared/services/file-storage.service';
import { OrderNoModule } from './common/order-no.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { EventModule } from './modules/event/module';

@Module({
  imports: [
    // 数据库模块（全局，必须在最前）
    PrismaModule,
    // 定时任务（F7 过期任务扫描等 @Cron）
    ScheduleModule.forRoot(),
    // 订单号生成（全局）：现金订单与积分兑换共用
    OrderNoModule,
    // 统一事件流（vision §4.3，全局）：EventEmitter=进程内订阅通知层，events 表=真理源
    EventEmitterModule.forRoot(),
    EventModule,
    // 平台参数（全局）：SettingsService 提供 DB → env → derived 三层兜底的配置读取，
    // 业务服务显式注入 SettingsService（历史覆盖 ConfigService 的方案已废弃，
    // 见 docs/dev/settings-config-injection-refactor.md）。
    SettingsModule,
    MasterDataModule,
    ItemcodeModule,
    LlmTraceModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    ThrottlerModule.forRoot([
      {
        ttl: Number(process.env.RATE_LIMIT_TTL_MS) || 60000,
        limit: Number(process.env.RATE_LIMIT_GENERAL) || 100,
      },
    ]),
    // 基础模块
    AuthModule,
    UserModule,
    RoleModule,
    PermissionModule,
    UploadModule,
    WechatModule,
    PaymentModule,
    WecomModule,
    WechatKfModule,
    SystemModule,
    KnowledgeModule,
    AgentProfileModule,
    LlmConfigModule,
    AgentRuntimeModule,
    CouponModule,
    WelcomeGiftModule,
    ProductModule,
    MallModule,
    ExternalOrderModule,
    MerchantModule, // 商户进件（main.ts 启动时 app.get(MerchantService) 依赖本模块可解析）
    VisionModule, // 视觉提取（测肤管线消费；A-P3 仪器报告导入复用）
    SkinModule, // 测肤（定制方案 §7.3）
    ChannelModule, // 渠道绑定（A-P3 渠道地基）
    NotifyModule, // 通知中心 P0（员工企微应用消息推送）
    ArticleModule,
    PointsModule,
    EmployeeModule,
    LivecodeModule,
    AreacodeModule,
    GroupcodeModule,
    AcquisitionLinkModule,
    MomentModule,
    ContentModule,
    SidebarModule,
    CustomerProfileModule,
    StyleTrainingModule,
    AssistantModule,
    StaffModule, // 员工端接入：票换会话 + staff_chat 对话（staffapp STAFFAPP 渠道）
    AgentTriggerModule,
    CustomerModule,
    TagDefModule,
    CampaignModule,
    MarketingModule,
    ReferralModule,
    AibotModule,
    ServiceDeskModule,
    HomeModule, // 小程序首页（今日一句护肤 tips 兜底位，2026-12-10）
  ],
  providers: [
    Reflector,
    FileStorageService,
    AdminNavConsistencyService,
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
