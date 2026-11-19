import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { WecomConfigService } from './wecom-config.service';

function makePrisma(rows: any[] = []) {
  return {
    wecomConfig: {
      findUnique: vi.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
      findFirst: vi.fn(async () => rows[0] ?? null),
      create: vi.fn(async ({ data }: any) => ({ id: 'new-shadow', ...data })),
    },
  } as any;
}

function makeSettings(values: Record<string, string | undefined> = {}) {
  return { get: vi.fn((k: string) => values[k]) } as any;
}

function makeService(rows: any[] = [], settingsValues: Record<string, string | undefined> = {}) {
  const prisma = makePrisma(rows);
  const settings = makeSettings(settingsValues);
  const service = new WecomConfigService(prisma, settings);
  return { service, prisma, settings };
}

const ROW = {
  id: 'row-1',
  name: '旧行',
  corpId: 'corp-row',
  token: 'row-token',
  encodingAESKey: 'row-aes',
  isActive: true,
};

describe('WecomConfigService.resolveCallbackCredentials', () => {
  it('平台参数已配置：settings 优先，行存在时归因锚=该行', async () => {
    const { service } = await makeService([ROW], {
      WX_WORK_CALLBACK_TOKEN: 's-token',
      WX_WORK_CALLBACK_AES_KEY: 's-aes',
      WX_WORK_CORP_ID: 'corp-s',
    });
    const cred = await service.resolveCallbackCredentials('row-1');
    expect(cred).toEqual({
      token: 's-token',
      encodingAESKey: 's-aes',
      corpId: 'corp-s',
      anchorId: 'row-1',
      source: 'settings',
    });
  });

  it('平台参数未配置：回退 configId 旧行凭据（存量回调 URL 不断），source=legacy', async () => {
    const { service } = await makeService([ROW], { WX_WORK_CORP_ID: 'corp-s' });
    const cred = await service.resolveCallbackCredentials('row-1');
    expect(cred.token).toBe('row-token');
    expect(cred.encodingAESKey).toBe('row-aes');
    expect(cred.corpId).toBe('corp-s');
    expect(cred.anchorId).toBe('row-1');
    expect(cred.source).toBe('legacy');
  });

  it('无 configId（新无参路由）：回退首个启用行凭据', async () => {
    const { service } = await makeService([ROW], {});
    const cred = await service.resolveCallbackCredentials();
    expect(cred.token).toBe('row-token');
    expect(cred.anchorId).toBe('row-1');
    expect(cred.source).toBe('legacy');
  });

  it('configId 无对应行：复用首个启用行做归因锚', async () => {
    const { service } = await makeService([ROW], {
      WX_WORK_CALLBACK_TOKEN: 's-token',
      WX_WORK_CALLBACK_AES_KEY: 's-aes',
      WX_WORK_CORP_ID: 'corp-s',
    });
    const cred = await service.resolveCallbackCredentials('nonexistent');
    expect(cred.anchorId).toBe('row-1');
  });

  it('无任何行：懒建影子行承接归因', async () => {
    const { service, prisma } = await makeService([], {
      WX_WORK_CALLBACK_TOKEN: 's-token',
      WX_WORK_CALLBACK_AES_KEY: 's-aes',
      WX_WORK_CORP_ID: 'corp-s',
    });
    const cred = await service.resolveCallbackCredentials();
    expect(cred.anchorId).toBe('new-shadow');
    expect(prisma.wecomConfig.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: '默认企微应用', corpId: 'corp-s', isActive: true }),
      }),
    );
  });

  it('平台参数与行凭据双缺：抛 NotFoundException', async () => {
    const { service } = await makeService([], {});
    await expect(service.resolveCallbackCredentials()).rejects.toThrow(NotFoundException);
  });
});
