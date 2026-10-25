import { Injectable } from '@nestjs/common';
import type { WSClient } from 'aibot-node-sdk';

/**
 * SDK 客户端持有者（纯状态容器）。
 *
 * 存在的唯一理由：Gateway 建立连接、StreamSink 使用连接，
 * 若让 Sink 直接依赖 Gateway 会形成 Gateway→Chat→Sink→Gateway 的循环。
 * 把「谁持有 client」抽成无依赖的哑对象，两侧都只依赖它。
 */
@Injectable()
export class AibotClientHolder {
  private _client: WSClient | null = null;

  set(client: WSClient | null): void {
    this._client = client;
  }

  get(): WSClient | null {
    return this._client;
  }

  isConnected(): boolean {
    return Boolean(this._client?.isConnected);
  }
}
