import {
  Controller,
  Post,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffAsrService } from '../services/staff-asr.service';

/**
 * 员工端语音转文字（POST /api/staff/asr，StaffJwtGuard 鉴权）：
 * - multipart/form-data，字段名 file（mp3/aac/wav/m4a，上限 10MB）；
 * - 限流 20/min（对齐用户端 /api/assistant/asr）；
 * - 不绑定 MALL_ASSISTANT_ENABLED，经全局 TransformInterceptor 返回 { data: { text } }。
 */
@Controller('staff/asr')
@UseGuards(StaffJwtGuard)
export class StaffAsrController {
  constructor(private readonly asr: StaffAsrService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  transcribeVoice(
    @UploadedFile() file: { buffer: Buffer; size?: number; originalname?: string } | undefined,
    @Staff() staff: StaffIdentity,
  ) {
    if (!file) throw new UnprocessableEntityException('缺少音频文件');
    return this.asr.transcribeVoice(file, staff);
  }
}
