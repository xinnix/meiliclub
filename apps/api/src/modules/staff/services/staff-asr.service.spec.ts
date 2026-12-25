import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, HttpException, UnprocessableEntityException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { StaffAsrController } from '../rest/staff-asr.controller';
import { StaffAsrService } from './staff-asr.service';
import type { StaffIdentity } from '../staff.tokens';

const STAFF: StaffIdentity = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'STORE',
  dealerId: 88,
  name: '张小丽',
  identities: [],
};

function makeFile(overrides: Record<string, unknown> = {}) {
  return {
    buffer: Buffer.from('fake-audio'),
    size: 1024,
    originalname: 'voice.mp3',
    ...overrides,
  };
}

function makeService(
  opts: {
    asrCfg?: { apiUrl: string; apiKey: string; model: string; llmConfigId?: string } | null;
    transcribeResult?: string | Error;
  } = {},
) {
  const asrConfig = {
    resolve: vi.fn(async () =>
      'asrCfg' in opts
        ? opts.asrCfg
        : {
            apiUrl: 'https://asr.example.com/v1',
            apiKey: 'sk-asr',
            model: 'qwen3-asr-flash',
            llmConfigId: 'asr_cfg_1',
          },
    ),
  };
  const llm = {
    transcribeAudio:
      opts.transcribeResult instanceof Error
        ? vi.fn().mockRejectedValue(opts.transcribeResult)
        : vi.fn().mockResolvedValue(opts.transcribeResult ?? '查一下昨天银泰店的健康度'),
  };
  const service = new StaffAsrService(asrConfig as any, llm as any);
  return { service, asrConfig, llm };
}

describe('StaffAsrController（鉴权、限流与文件入口）', () => {
  it('控制器挂载 StaffJwtGuard（与用户端 OptionalUserJwtAuthGuard 隔离）', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, StaffAsrController);
    expect(guards).toContain(StaffJwtGuard);
  });

  it('缺少文件 → 422 UnprocessableEntityException；合法文件委托 StaffAsrService', async () => {
    const asr = { transcribeVoice: vi.fn().mockResolvedValue({ text: '你好小芬' }) };
    const controller = new StaffAsrController(asr as any);

    expect(() => controller.transcribeVoice(undefined, STAFF)).toThrow(
      UnprocessableEntityException,
    );
    expect(asr.transcribeVoice).not.toHaveBeenCalled();

    const file = makeFile();
    await expect(controller.transcribeVoice(file, STAFF)).resolves.toEqual({ text: '你好小芬' });
    expect(asr.transcribeVoice).toHaveBeenCalledWith(file, STAFF);
  });
});

describe('StaffAsrService（语音转写逻辑与错误分级）', () => {
  it('成功转写：返回 { text }，不依赖 MALL_ASSISTANT_ENABLED，埋点归因 staff_chat', async () => {
    const { service, llm } = makeService();
    const res = await service.transcribeVoice(makeFile({ originalname: 'REC.M4A' }), STAFF);

    expect(res).toEqual({ text: '查一下昨天银泰店的健康度' });
    expect(llm.transcribeAudio).toHaveBeenCalledTimes(1);
    const arg = llm.transcribeAudio.mock.calls[0][0];
    expect(arg).toMatchObject({
      audioBase64: Buffer.from('fake-audio').toString('base64'),
      format: 'm4a',
      apiUrl: 'https://asr.example.com/v1',
      apiKey: 'sk-asr',
      model: 'qwen3-asr-flash',
      timeoutMs: 15_000,
      trace: {
        sceneKey: 'staff_chat',
        refType: 'staffAccount',
        refId: 'acct_1',
        llmConfigId: 'asr_cfg_1',
      },
    });
  });

  it('支持 mp3 / aac / wav / m4a 四种格式白名单', async () => {
    for (const ext of ['mp3', 'aac', 'wav', 'm4a']) {
      const { service, llm } = makeService();
      await service.transcribeVoice(makeFile({ originalname: `clip.${ext}` }), STAFF);
      expect(llm.transcribeAudio.mock.calls[0][0].format).toBe(ext);
    }
  });

  it('空文件 / 超 10MB / 非法格式 → 400 BadRequestException，不打上游', async () => {
    const { service, llm } = makeService();

    await expect(
      service.transcribeVoice(makeFile({ buffer: Buffer.alloc(0) }), STAFF),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.transcribeVoice(makeFile({ size: 10 * 1024 * 1024 + 1 }), STAFF),
    ).rejects.toThrow('录音过长');
    await expect(
      service.transcribeVoice(makeFile({ originalname: 'clip.ogg' }), STAFF),
    ).rejects.toThrow('不支持的录音格式');
    await expect(
      service.transcribeVoice(makeFile({ originalname: 'noext' }), STAFF),
    ).rejects.toThrow('不支持的录音格式');
    expect(llm.transcribeAudio).not.toHaveBeenCalled();
  });

  it('ASR 未配置 → 400 可读提示', async () => {
    const { service, llm } = makeService({ asrCfg: null });
    await expect(service.transcribeVoice(makeFile(), STAFF)).rejects.toThrow(BadRequestException);
    await expect(service.transcribeVoice(makeFile(), STAFF)).rejects.toThrow('语音识别未配置');
    expect(llm.transcribeAudio).not.toHaveBeenCalled();
  });

  it('上游 ASR 异常 → 502 HttpException（可读文案不被过滤器吞）', async () => {
    const { service } = makeService({
      transcribeResult: new Error('ASR API error: 500 boom'),
    });
    await expect(service.transcribeVoice(makeFile(), STAFF)).rejects.toSatisfy((e: unknown) => {
      return (
        e instanceof HttpException && e.getStatus() === 502 && e.message.includes('语音识别失败')
      );
    });
  });
});
