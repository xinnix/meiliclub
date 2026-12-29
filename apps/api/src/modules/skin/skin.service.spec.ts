import { describe, expect, it, vi, beforeEach, beforeAll } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { ValidationException } from '../../core/exceptions';
import { setServerUrlResolver } from '../../shared/utils/file-url';
import { SkinService } from './skin.service';

// 模拟 main.ts 启动接线：stripFileUrl 依赖 SERVER_URL 解析器才能剥域名存相对路径
setServerUrlResolver(() => 'http://s');

const VALID_ASSESSMENT = {
  levels: { hydration: 2, oil: 3, pore: 3, texture: 3, tone: 3, sensitivity: 3 },
  skinType: '干性',
  concerns: ['缺水干燥'],
  summary: '肤质偏干，先做好保湿。',
  advice: ['早晚使用保湿霜', '避免过度清洁'],
};

/** 真实图片 buffer：normalizeOrThrow 过 sharp，假字节会报「图片无法读取」（beforeAll 生成） */
let IMAGE_BUF: Buffer;

function makeFile(mimetype = 'image/jpeg') {
  return {
    fieldname: 'image',
    originalname: 'test.jpg',
    encoding: '7bit',
    mimetype,
    size: IMAGE_BUF.length,
    buffer: IMAGE_BUF,
  };
}

function makeService(opts: { enabled?: boolean; dailyLimit?: string; retention?: string } = {}) {
  const prisma = {
    skinReport: {
      create: vi.fn(async ({ data }: any) => ({ id: 'r1', reportedAt: new Date(), ...data })),
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
      count: vi.fn(async () => 0),
      update: vi.fn(async () => ({})),
    },
    skinServiceItem: { findMany: vi.fn(async () => []) },
    product: { findMany: vi.fn(async () => []) },
  };
  const fileStorage = {
    upload: vi.fn(async () => ({ url: 'http://s/images/skin/x.jpg' })),
    delete: vi.fn(async () => undefined),
  };
  const vision = { extract: vi.fn() };
  const settings = {
    get: vi.fn((key: string) => {
      if (key === 'SKIN_SOFT_TEST_ENABLED') return opts.enabled === false ? 'false' : 'true';
      if (key === 'SKIN_DAILY_LIMIT') return opts.dailyLimit;
      if (key === 'SKIN_PHOTO_RETENTION_DAYS') return opts.retention;
      return undefined;
    }),
  };
  const events = { emit: vi.fn(async () => null) };
  const service = new SkinService(
    prisma as any,
    fileStorage as any,
    vision as any,
    settings as any,
    events as any,
  );
  return { service, prisma, fileStorage, vision, events, settings };
}

beforeAll(async () => {
  IMAGE_BUF = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#c4737e' },
  })
    .jpeg()
    .toBuffer();
});

describe('SkinService.softTest（入口校验）', () => {
  beforeEach(() => vi.clearAllMocks());

  it('开关关闭 → 拒绝，不碰文件', async () => {
    const { service, fileStorage } = makeService({ enabled: false });
    await expect(service.softTest('u1', makeFile(), undefined, 'true')).rejects.toMatchObject({
      message: expect.stringContaining('未开启'),
    });
    expect(fileStorage.upload).not.toHaveBeenCalled();
  });

  it('无 consent / 无文件 / 坏 MIME → 全部拒绝', async () => {
    const { service } = makeService();
    await expect(service.softTest('u1', makeFile(), undefined, undefined)).rejects.toBeInstanceOf(
      ValidationException,
    );
    await expect(service.softTest('u1', undefined, undefined, 'true')).rejects.toBeInstanceOf(
      ValidationException,
    );
    await expect(
      service.softTest('u1', makeFile('image/gif'), undefined, 'true'),
    ).rejects.toMatchObject({ message: expect.stringContaining('JPG、PNG、WEBP') });
  });

  it('问卷 JSON 坏格式 / 缺题 → 拒绝', async () => {
    const { service } = makeService();
    await expect(service.softTest('u1', makeFile(), '{broken', 'true')).rejects.toMatchObject({
      message: expect.stringContaining('格式'),
    });
    await expect(
      service.softTest('u1', makeFile(), JSON.stringify({ selfSkinType: '偏干' }), 'true'),
    ).rejects.toMatchObject({ message: expect.stringContaining('不完整') });
  });

  it('达到每日上限 → 拒绝，不做评估', async () => {
    const { service, vision } = makeService({ dailyLimit: '2' });
    vi.spyOn(service['prisma'].skinReport, 'count').mockResolvedValue(2);
    await expect(
      service.softTest(
        'u1',
        makeFile(),
        JSON.stringify({
          selfSkinType: '偏干',
          mainConcern: '暗沉',
          environment: '户外多',
          skincareHabit: '精简护肤',
        }),
        'true',
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining('上限') });
    expect(vision.extract).not.toHaveBeenCalled();
  });
});

describe('SkinService.softTest（评估与落库）', () => {
  it('happy path：落库 + 发事件；响应绝不含照片 URL', async () => {
    const { service, prisma, vision, events, fileStorage } = makeService();
    vision.extract.mockResolvedValueOnce({ data: VALID_ASSESSMENT, attempts: 1, ms: 100 });
    const view = await service.softTest('u1', makeFile(), undefined, 'true');

    expect(view).toMatchObject({ skinType: '干性', hasPhoto: true });
    expect(JSON.stringify(view)).not.toContain('photoUrl');
    expect(JSON.stringify(view)).not.toContain('images/skin');
    expect(prisma.skinReport.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          source: 'SOFT',
          consentAt: expect.any(Date),
        }),
      }),
    );
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'behavior.skin_test_completed', userId: 'u1' }),
    );
    expect(fileStorage.delete).not.toHaveBeenCalled();
  });

  it('居家搭配候选池排除营销辅助品与仅展示分类商品：product.findMany where 带 marketingOnly:false + 排除 displayOnly', async () => {
    const { service, prisma, vision } = makeService();
    vision.extract.mockResolvedValueOnce({ data: VALID_ASSESSMENT, attempts: 1, ms: 100 });
    await service.softTest('u1', makeFile(), undefined, 'true');
    const findMany = (prisma as any).product.findMany;
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: 'ACTIVE',
      deletedAt: null,
      marketingOnly: false,
    });
    expect(where.OR).toEqual([
      { categoryRef: { is: null } },
      { categoryRef: { is: { displayOnly: false } } },
    ]);
  });

  it('违规词 → 整体重写一次后通过（第二次输出不违规）', async () => {
    const { service, vision } = makeService();
    vision.extract
      .mockResolvedValueOnce({
        data: { ...VALID_ASSESSMENT, summary: '建议到院诊断', attempts: 1, ms: 100 },
        attempts: 1,
        ms: 100,
      })
      .mockResolvedValueOnce({ data: VALID_ASSESSMENT, attempts: 1, ms: 100 });
    const view = await service.softTest('u1', makeFile(), undefined, 'true');
    expect(view.summary).toBe(VALID_ASSESSMENT.summary);
    expect(vision.extract).toHaveBeenCalledTimes(2);
    const secondInstruction = vision.extract.mock.calls[1][0].instruction;
    expect(secondInstruction).toContain('诊断');
  });

  it('重写后仍违规 → 报错且照片已删（不留孤儿文件）', async () => {
    const { service, vision, fileStorage } = makeService();
    const bad = { ...VALID_ASSESSMENT, summary: '需要药物治疗' };
    vision.extract.mockResolvedValue({ data: bad, attempts: 1, ms: 100 });
    await expect(service.softTest('u1', makeFile(), undefined, 'true')).rejects.toMatchObject({
      message: expect.stringContaining('不合规'),
    });
    expect(vision.extract).toHaveBeenCalledTimes(2);
    expect(fileStorage.delete).toHaveBeenCalledWith('images/skin/x.jpg');
  });

  it('VLM 失败 → 错误透出且照片已删', async () => {
    const { service, vision, fileStorage } = makeService();
    vision.extract.mockRejectedValue(
      Object.assign(new Error('视觉识别未启用'), { reason: 'NOT_CONFIGURED' }),
    );
    await expect(service.softTest('u1', makeFile(), undefined, 'true')).rejects.toThrow('未启用');
    expect(fileStorage.delete).toHaveBeenCalled();
  });
});

describe('SkinService（档案与隔离）', () => {
  it('listReports / getReport 恒带 userId 过滤', async () => {
    const { service, prisma } = makeService();
    await service.listReports('u1');
    expect(prisma.skinReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1' } }),
    );

    prisma.skinReport.findFirst.mockResolvedValueOnce({ id: 'r1', photoUrl: null });
    await expect(service.getReport('u1', 'r1')).resolves.toBeTruthy();
    await expect(service.getReport('u1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletePhoto：清字段 + 删文件；无图时不动', async () => {
    const { service, prisma, fileStorage } = makeService();
    prisma.skinReport.findFirst.mockResolvedValueOnce({ id: 'r1', photoUrl: 'images/skin/x.jpg' });
    await expect(service.deletePhoto('u1', 'r1')).resolves.toEqual({ deleted: true });
    expect(prisma.skinReport.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { photoUrl: null } }),
    );
    expect(fileStorage.delete).toHaveBeenCalledWith('images/skin/x.jpg');

    prisma.skinReport.findFirst.mockResolvedValueOnce({ id: 'r2', photoUrl: null });
    await expect(service.deletePhoto('u1', 'r2')).resolves.toEqual({ deleted: false });
    expect(fileStorage.delete).toHaveBeenCalledTimes(1);
  });

  it('留存清理：到期照片删文件置空；0 天 = 永久保留', async () => {
    const { service, prisma, fileStorage, settings } = makeService({ retention: '180' });
    prisma.skinReport.findMany.mockResolvedValueOnce([
      { id: 'r1', photoUrl: 'images/skin/old.jpg' },
    ]);
    await service.purgeExpiredPhotos();
    expect(prisma.skinReport.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'r1' } }),
    );
    expect(fileStorage.delete).toHaveBeenCalledWith('images/skin/old.jpg');

    settings.get.mockReturnValue('0');
    await service.purgeExpiredPhotos();
    expect(prisma.skinReport.findMany).toHaveBeenCalledTimes(1);
  });
});
