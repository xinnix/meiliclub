import { Module } from '@nestjs/common';
import { WelcomeGiftService } from './services/welcome-gift.service';
import { WelcomeGiftController } from './rest/welcome-gift.controller';

@Module({
  controllers: [WelcomeGiftController],
  providers: [WelcomeGiftService],
  exports: [WelcomeGiftService],
})
export class WelcomeGiftModule {}
