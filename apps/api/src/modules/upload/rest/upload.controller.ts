import { Controller, Post, UseInterceptors, UploadedFile, Body, UseGuards } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { UploadService } from '../services/upload.service';

@Controller('upload')
@UseGuards(JwtAuthGuard)
export class UploadController {
  constructor(private readonly uploadService: UploadService) {}

  /**
   * 上传头像
   */
  @Post('avatar')
  @UseInterceptors(FileInterceptor('file'))
  async uploadAvatar(@UploadedFile() file: any, @Body('userId') userId: string) {
    const result = await this.uploadService.uploadFile(file, 'avatars');
    return {
      success: true,
      data: result,
    };
  }

  /**
   * 通用文件上传
   */
  @Post('image')
  @UseInterceptors(FileInterceptor('file'))
  async uploadImage(@UploadedFile() file: any, @Body('type') type: string = 'general') {
    const result = await this.uploadService.uploadFile(file, type);
    return {
      success: true,
      data: result,
    };
  }

  /**
   * 素材上传（F10 P1 素材库）：图片 / 视频 / 文档，落 assets/{kind} 目录。
   * 服务端中转而非 OSS 直传——体积与 MIME 校验必须在服务端生效（直传可绕过）。
   */
  @Post('asset')
  @UseInterceptors(FileInterceptor('file'))
  async uploadAsset(@UploadedFile() file: any) {
    const result = await this.uploadService.uploadAssetFile(file);
    return {
      success: true,
      data: result,
    };
  }

  /**
   * 知识文档上传（F5.1）：PDF/DOCX/XLSX/MD/TXT，落 knowledge-docs/ 目录。
   * 独立 MIME 白名单（含 .doc/.xls 老格式拒收），不动素材库 ASSET_RULES。
   */
  @Post('knowledge-doc')
  @UseInterceptors(FileInterceptor('file'))
  async uploadKnowledgeDoc(@UploadedFile() file: any) {
    const result = await this.uploadService.uploadKnowledgeDocFile(file);
    return {
      success: true,
      data: result,
    };
  }
}
