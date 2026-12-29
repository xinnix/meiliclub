import type { INestApplication } from '@nestjs/common';
import type { Application } from 'express';

/**
 * 配置 Express `trust proxy`，让 `req.ip` 取到真实客户端 IP 而非反代容器内网 IP
 * （ThrottlerGuard 默认按 `req.ip` 计数，缺此配置时所有扫码用户共享同一个限流桶）。
 *
 * 部署链路为「1Panel OpenResty → admin 容器 nginx → api」（双层反代），且 nginx 用
 * `$proxy_add_x_forwarded_for` 追加 XFF，因此 XFF 形如「真实客户端, 外层反代 IP」。
 * 信任 loopback + 私网段（`uniquelocal`）：逐跳跳过内网反代，取第一个公网地址作为
 * 客户端 IP；公网直连的 socket 对端不可信、不会读取客户端伪造的 XFF。不写死跳数，
 * 单层反代与双层反代拓扑都成立。
 */
export function configureTrustProxy(app: INestApplication): void {
  const instance: Application = app.getHttpAdapter().getInstance();
  instance.set('trust proxy', 'loopback, uniquelocal');
}
