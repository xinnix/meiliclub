import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../core/guards/jwt.guard';
import { ForbiddenException } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/decorators';
import { SkinService } from './skin.service';

/**
 * 测肤顾客端 REST（小程序专用，user JWT；定制方案 §7.3）。
 * 提交是 multipart：image（照片）+ answers（问卷 JSON 字符串）+ consent（必须 "true"）。
 * 评估含一次 VLM 调用（最长 60s），小程序端调用需单独调高超时。
 */
@Controller('skin')
@UseGuards(JwtAuthGuard)
export class SkinController {
  constructor(private readonly skin: SkinService) {}

  @Get('meta')
  meta(@CurrentUser() user: { id: string; type?: string }) {
    this.assertMiniappUser(user);
    return this.skin.getMeta(user.id);
  }

  @Post('soft')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 12 * 1024 * 1024, files: 1 } }))
  soft(
    @CurrentUser() user: { id: string; type?: string },
    @UploadedFile() file: unknown,
    @Body() body: { answers?: string; consent?: string },
  ) {
    this.assertMiniappUser(user);
    return this.skin.softTest(
      user.id,
      file as Parameters<SkinService['softTest']>[1],
      body?.answers,
      body?.consent,
    );
  }

  @Get('reports')
  reports(@CurrentUser() user: { id: string; type?: string }) {
    this.assertMiniappUser(user);
    return this.skin.listReports(user.id);
  }

  @Get('reports/:id')
  report(@CurrentUser() user: { id: string; type?: string }, @Param('id') id: string) {
    this.assertMiniappUser(user);
    return this.skin.getReport(user.id, id);
  }

  @Delete('reports/:id/photo')
  deletePhoto(@CurrentUser() user: { id: string; type?: string }, @Param('id') id: string) {
    this.assertMiniappUser(user);
    return this.skin.deletePhoto(user.id, id);
  }

  /** 数据隔离：user JWT 才能进（admin token 的 id 不在 users 表，直接 403 而不是脏写） */
  private assertMiniappUser(user: { id: string; type?: string }): void {
    if (user?.type !== 'user') throw new ForbiddenException('仅小程序用户可访问测肤');
  }
}
