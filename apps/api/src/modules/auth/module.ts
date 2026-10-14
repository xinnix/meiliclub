import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { JWT_DEV_FALLBACK_SECRET } from '../../shared/jwt-fallback';

// 控制器
import { AuthController } from './rest/auth.controller';

// 服务
import { AuthService } from './services/auth.service';
import { JwtStrategy } from './services/jwt.strategy';

// 模块
import { WechatModule } from '../wechat/wechat.module';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    // registerAsync：useFactory 在模块实例化时执行（.env 已由 ConfigModule 加载），
    // 避免 register() 在模块文件 import 时过早求值 process.env 而拿到空值/fallback，
    // 导致签发与校验（请求时读 env）secret 不一致。
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET,
        signOptions: {
          expiresIn: (process.env.JWT_EXPIRES_IN || '1h') as any,
        },
      }),
    }),
    WechatModule,
    // OneidMergeService：手机号归并（bindPhone 后 fire-and-forget）
    WecomModule,
  ],
  controllers: [AuthController],
  providers: [
    {
      provide: AuthService,
      useClass: AuthService,
    },
    JwtStrategy,
  ],
  exports: [AuthService, PassportModule, JwtModule],
})
export class AuthModule {}
