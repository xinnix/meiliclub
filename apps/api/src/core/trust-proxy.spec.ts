import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { configureTrustProxy } from './trust-proxy';

let server: http.Server;
let serverPort = 0;

/** 发起 GET 请求并返回响应体文本（headers 用于模拟反代追加的 X-Forwarded-For） */
function get(path: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: serverPort, path, method: 'GET', headers },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve(body));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('configureTrustProxy', () => {
  beforeAll(async () => {
    const app = express();
    const nestLikeApp = {
      getHttpAdapter: () => ({ getInstance: () => app }),
    } as unknown as INestApplication;
    configureTrustProxy(nestLikeApp);
    app.get('/ip', (req, res) => res.send(req.ip));
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    serverPort = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('单层反代：XFF 只有客户端地址时取该地址', async () => {
    expect(await get('/ip', { 'X-Forwarded-For': '203.0.113.9' })).toBe('203.0.113.9');
  });

  it('双层反代（1Panel → nginx → api）：跳过私网反代跳，取真实客户端 IP', async () => {
    expect(await get('/ip', { 'X-Forwarded-For': '203.0.113.9, 172.17.0.5' })).toBe('203.0.113.9');
  });

  it('客户端伪造更靠前的 XFF 条目不影响结果（取最右公网地址）', async () => {
    expect(await get('/ip', { 'X-Forwarded-For': '198.51.100.7, 203.0.113.9, 10.0.0.8' })).toBe(
      '203.0.113.9',
    );
  });
});
