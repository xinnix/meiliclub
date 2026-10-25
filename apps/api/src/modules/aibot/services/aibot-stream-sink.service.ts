import { Injectable, Logger } from '@nestjs/common';
import type { WsFrame } from 'aibot-node-sdk';
import { AibotClientHolder } from './aibot-client-holder.service';
import { AIBOT_STREAM_SINK, type AibotStreamSink } from './aibot-chat.service';

/**
 * 流式下发适配：ChatService 只表达「推这段内容、是否收尾」，
 * 本服务负责把它翻译成 SDK 的 replyStream(frame, streamId, content, finish)。
 *
 * 解耦动机：replyStream 需要一个「回调帧」透传 req_id；ChatService 不该知道传输层帧结构。
 * 用 streamId → frame 映射表把两者隔开，收尾后释放，避免帧泄漏。
 */
@Injectable()
export class AibotStreamSinkService implements AibotStreamSink {
  private readonly logger = new Logger(AibotStreamSinkService.name);
  private readonly frames = new Map<string, WsFrame>();

  constructor(private readonly holder: AibotClientHolder) {}

  /** 会话开始前登记回调帧（streamId → frame） */
  bindFrame(streamId: string, frame: WsFrame): void {
    this.frames.set(streamId, frame);
  }

  releaseFrame(streamId: string): void {
    this.frames.delete(streamId);
  }

  async push(streamId: string, content: string, finish: boolean): Promise<void> {
    const frame = this.frames.get(streamId);
    if (!frame) {
      this.logger.warn(`未登记的 streamId=${streamId}，跳过推送`);
      return;
    }
    const client = this.holder.get();
    if (!client) {
      this.logger.warn('SDK 客户端未就绪，跳过推送');
      return;
    }
    try {
      await client.replyStream(frame, streamId, content, finish);
    } finally {
      // 收尾（finish=true）无论成功与否都释放，避免 Map 无限增长
      if (finish) this.releaseFrame(streamId);
    }
  }
}

/** 以字符串 token 暴露给 ChatService（便于单测替换为假 sink） */
export const AIBOT_STREAM_SINK_PROVIDER = {
  provide: AIBOT_STREAM_SINK,
  useExisting: AibotStreamSinkService,
} as const;
