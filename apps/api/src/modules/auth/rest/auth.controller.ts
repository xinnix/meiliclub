import { Controller, Post, Body, Get, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AuthService } from '../services/auth.service';
import { Public, CurrentUser } from '../decorators/decorators';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { WechatService } from '../../wechat/wechat.service';

import { LoginSchema, RegisterSchema, RefreshTokenSchema } from '@meiliclub/shared';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly wechatService: WechatService,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() body: typeof RegisterSchema) {
    const validatedData = RegisterSchema.parse(body);
    return this.authService.registerUser(validatedData);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: typeof LoginSchema) {
    const validatedData = LoginSchema.parse(body);
    return this.authService.loginUser(validatedData);
  }

  @Public()
  @Post('wechat/login')
  @HttpCode(HttpStatus.OK)
  async wechatLogin(@Body('code') code: string) {
    return this.authService.loginWithWechat(code);
  }

  @Public()
  @Post('admin/login')
  @HttpCode(HttpStatus.OK)
  async adminLogin(@Body() body: typeof LoginSchema) {
    const validatedData = LoginSchema.parse(body);
    return this.authService.loginAdmin(validatedData);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refreshToken(@Body() body: typeof RefreshTokenSchema) {
    const validatedData = RefreshTokenSchema.parse(body);
    return this.authService.refreshToken(validatedData);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getCurrentUser(@CurrentUser() user: any) {
    return this.authService.getCurrentUser(user.id);
  }

  @Post('me')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateCurrentUser(
    @CurrentUser() user: any,
    @Body() body: { nickname?: string; avatar?: string },
  ) {
    // phone 剥离：手机号只能经微信 getPhoneNumber 实名验证路径写入（bindPhone），
    // 自报 phone 会污染 User.phone 并被 OneID phone 匹配通道当成可信标识（联系人劫持面）
    return this.authService.updateUserProfile(user.id, {
      nickname: body.nickname,
      avatar: body.avatar,
    });
  }

  /**
   * 微信手机号授权：小程序 button open-type="getPhoneNumber" 的 code 换手机号
   * 文档: https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/user-info/phone-number/getPhoneNumber.html
   */
  @Post('getPhoneNumber')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getPhoneNumber(@CurrentUser() user: any, @Body('code') code: string) {
    const { phoneNumber } = await this.wechatService.getPhoneNumber(code);
    // 微信实名验证过的手机号：唯一可信写入路径，触达 OneID 手机号归并
    await this.authService.bindVerifiedPhone(user.id, phoneNumber);
    return { phoneNumber };
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async logout(@CurrentUser() user: any, @Body() body: z.infer<typeof RefreshTokenSchema>) {
    const validatedData = RefreshTokenSchema.parse(body);
    return this.authService.logout(user.id, validatedData.refreshToken);
  }
}
