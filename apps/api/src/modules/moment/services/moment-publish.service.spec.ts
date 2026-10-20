import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
}));

import * as fs from 'fs/promises';
import { MomentPublishService } from './moment-publish.service';

/**
 * MomentPublishService.readImageBuffer 分流测试：
 * 本域绝对 URL（存量草稿）/ 相对路径 → fs 本地读（禁止回环请求自身）；
 * 外部 URL → FileStorage 签名后 fetch。
 */

const readFileMock = vi.mocked(fs.readFile);

const SERVER_URL = 'https://wesale.classmaster.cn';

function createService(serverUrl: string = SERVER_URL) {
  const settings = {
    get: (key: string) => (key === 'SERVER_URL' ? serverUrl : undefined),
  };
  const fileStorage = {
    getSignedUrl: vi.fn().mockResolvedValue('https://signed.example.com/x?sig=1'),
  };
  const config = { get: () => './uploads' };
  const service = new MomentPublishService(
    {} as any,
    settings as any,
    {} as any,
    fileStorage as any,
    config as any,
  );
  return { service, fileStorage };
}

describe('MomentPublishService.readImageBuffer', () => {
  beforeEach(() => {
    readFileMock.mockReset();
    readFileMock.mockResolvedValue(Buffer.from('img-bytes'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('本域绝对 URL（存量数据）：剥域后走 fs 本地读，不 fetch、不签名', async () => {
    const { service, fileStorage } = createService();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await (service as any).readImageBuffer(
      `${SERVER_URL}/images/moment_draft/1792410127584-abc.png`,
    );

    expect(readFileMock).toHaveBeenCalledWith(
      expect.stringContaining('uploads/images/moment_draft/1792410127584-abc.png'),
    );
    expect(fileStorage.getSignedUrl).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.filename).toBe('1792410127584-abc.png');
  });

  it('相对路径：直接 fs 本地读', async () => {
    const { service, fileStorage } = createService();

    const result = await (service as any).readImageBuffer('images/moment_draft/local.png');

    expect(readFileMock).toHaveBeenCalledWith(
      expect.stringContaining('uploads/images/moment_draft/local.png'),
    );
    expect(fileStorage.getSignedUrl).not.toHaveBeenCalled();
    expect(result.filename).toBe('local.png');
  });

  it('外部 URL：签名后 fetch，文件名取 pathname 末段', async () => {
    const { service, fileStorage } = createService();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
    });
    vi.stubGlobal('fetch', fetchMock);
    fileStorage.getSignedUrl.mockResolvedValue('https://cdn.example.com/signed?sig=1');

    const result = await (service as any).readImageBuffer('https://cdn.example.com/raw/photo.jpg');

    expect(fileStorage.getSignedUrl).toHaveBeenCalledWith('https://cdn.example.com/raw/photo.jpg');
    expect(fetchMock).toHaveBeenCalledWith('https://cdn.example.com/signed?sig=1');
    expect(result.filename).toBe('photo.jpg');
  });

  it('外部 URL fetch 失败：抛出含状态码的错误', async () => {
    const { service } = createService();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));

    await expect(
      (service as any).readImageBuffer('https://cdn.example.com/gone.png'),
    ).rejects.toThrow('图片读取失败(HTTP 404)');
  });

  it('SERVER_URL 与落库域名不一致时：URL 视为外部，走 fetch 分支（不误写本地）', async () => {
    const { service } = createService('https://other.example.com');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
    );

    await (service as any).readImageBuffer(`${SERVER_URL}/images/moment_draft/a.png`);

    expect(readFileMock).not.toHaveBeenCalled();
  });
});
