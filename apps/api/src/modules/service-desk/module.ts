import { Module } from '@nestjs/common';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { ServiceDeskController } from './rest/service-desk.controller';
import { PreferenceQuestionsService } from './services/preference-questions.service';
import { UserReminderService } from './services/user-reminder.service';
import { UserServiceProfileService } from './services/user-service-profile.service';

/**
 * 服务台模块（C 端）：用户服务档案（自声明偏好 + 简化授权设置）、
 * 服务提醒派生层、行为埋点上报。P2/P3 将从 product/task/assistant/
 * wechat-kf/sidebar 四方被 import（hook + 记忆注入），独立成模块避免循环依赖；
 * 带 @Cron 的 UserReminderService 在此单实例声明（customer-profile.module 铁律）。
 * EventModule @Global，EventService 零 import 注入；ContactMemoryModule 无业务依赖（记忆渲染复用）。
 */
@Module({
  imports: [ContactMemoryModule],
  controllers: [ServiceDeskController],
  providers: [PreferenceQuestionsService, UserReminderService, UserServiceProfileService],
  exports: [PreferenceQuestionsService, UserReminderService, UserServiceProfileService],
})
export class ServiceDeskModule {}
