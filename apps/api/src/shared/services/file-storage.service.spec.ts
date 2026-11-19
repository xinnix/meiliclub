import { describe, expect, it } from 'vitest';
import { FileStorageService } from './file-storage.service';

/**
 * 回归测试：平台参数页把 OSS_ENDPOINT 标为「选填，默认按 Region 拼接」，
 * 但 AliyunOssStrategy 构造函数曾把它列为必填，导致生产（provider=aliyun-oss、
 * endpoint 留空）在上传时抛「OSS 配置不完整，缺少环境变量: OSS_ENDPOINT」。
 * 本文件锁定：endpoint 缺省/空串 → SDK 按 region 派生；仅 Key/Secret/Bucket 必填。
 */

function createService(settingsMap: Record<string, string>) {
  const settings = {
    getVersion: () => 1,
    get: (key: string) => settingsMap[key],
  };
  const config = { get: (_key: string, defaultValue?: unknown) => defaultValue };
  return new FileStorageService(config as any, settings as any);
}

const OSS_BASE = {
  FILE_STORAGE_PROVIDER: 'aliyun-oss',
  OSS_REGION: 'oss-cn-hangzhou',
  OSS_ACCESS_KEY_ID: 'test-key-id',
  OSS_ACCESS_KEY_SECRET: 'test-key-secret',
  OSS_BUCKET: 'test-bucket',
};

describe('FileStorageService - AliyunOssStrategy 构造校验', () => {
  it('OSS_ENDPOINT 缺省时按 region 派生，getUploadCredentials 正常出凭证', async () => {
    const svc = createService({ ...OSS_BASE });
    const credentials = await svc.getUploadCredentials('images/product');
    expect(credentials.endpoint).toBe('https://test-bucket.oss-cn-hangzhou.aliyuncs.com');
    expect(credentials.policy).toBeTruthy();
    expect(credentials.signature).toBeTruthy();
  });

  it('OSS_ENDPOINT 为空串与缺省等价（settings.get 对空值回落）', async () => {
    const svc = createService({ ...OSS_BASE, OSS_ENDPOINT: '' });
    const credentials = await svc.getUploadCredentials('images/product');
    expect(credentials.endpoint).toBe('https://test-bucket.oss-cn-hangzhou.aliyuncs.com');
  });

  it('显式配置 OSS_ENDPOINT 时构造成功（返回凭证的 endpoint 按 region 拼，为既有行为）', async () => {
    const svc = createService({
      ...OSS_BASE,
      OSS_ENDPOINT: 'https://oss-cn-beijing.aliyuncs.com',
    });
    const credentials = await svc.getUploadCredentials('images/product');
    expect(credentials.endpoint).toBe('https://test-bucket.oss-cn-hangzhou.aliyuncs.com');
    expect(credentials.policy).toBeTruthy();
  });

  it('Key/Secret/Bucket 缺失时抛错并指向平台参数入口（不再误导为环境变量）', async () => {
    const svc = createService({ FILE_STORAGE_PROVIDER: 'aliyun-oss' });
    await expect(svc.getUploadCredentials('images/product')).rejects.toThrow(
      /OSS 配置不完整.*OSS_ACCESS_KEY_ID.*OSS_ACCESS_KEY_SECRET.*OSS_BUCKET/,
    );
    await expect(svc.getUploadCredentials('images/product')).rejects.not.toThrow(/环境变量/);
  });
});
