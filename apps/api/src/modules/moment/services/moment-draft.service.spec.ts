import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MomentDraftService } from './moment-draft.service';

/**
 * MomentDraftService 写入规范化测试：
 * DI 注入的是原始 client（不走 extended client 的 file-url 扩展），
 * images 须在 service 层显式剥本域前缀落库。
 */

const SERVER_URL = 'https://wesale.classmaster.cn';

function createService(serverUrl: string = SERVER_URL) {
  const prisma = {
    momentDraft: {
      create: vi.fn().mockImplementation(({ data }) => data),
      findFirst: vi.fn().mockResolvedValue({ id: 'd1', status: 'DRAFT', deletedAt: null }),
      update: vi.fn().mockImplementation(({ data }) => data),
    },
  };
  const settings = {
    get: (key: string) => (key === 'SERVER_URL' ? serverUrl : undefined),
  };
  const service = new MomentDraftService(prisma as any, settings as any);
  return { service, prisma };
}

describe('MomentDraftService images 入库规范化', () => {
  let prisma: ReturnType<typeof createService>['prisma'];
  let service: MomentDraftService;

  beforeEach(() => {
    ({ service, prisma } = createService());
  });

  it('createDraft：本域绝对 URL 剥域、外部 URL 与相对路径原样', async () => {
    await service.createDraft({
      title: '618 造势',
      images: [
        `${SERVER_URL}/images/moment_draft/a.png`,
        'https://cdn.example.com/ext.jpg',
        'images/moment_draft/local.png',
      ],
    } as any);

    const data = prisma.momentDraft.create.mock.calls[0][0].data;
    expect(data.images).toEqual([
      'images/moment_draft/a.png',
      'https://cdn.example.com/ext.jpg',
      'images/moment_draft/local.png',
    ]);
  });

  it('createDraft：未传 images 落空数组（保持原行为）', async () => {
    await service.createDraft({ title: '纯文案' } as any);

    const data = prisma.momentDraft.create.mock.calls[0][0].data;
    expect(data.images).toEqual([]);
  });

  it('updateDraft：传入 images 时剥域落库', async () => {
    await service.updateDraft('d1', {
      images: [`${SERVER_URL}/images/moment_draft/b.png`],
    } as any);

    const data = prisma.momentDraft.update.mock.calls[0][0].data;
    expect(data.images).toEqual(['images/moment_draft/b.png']);
  });

  it('updateDraft：未传 images 时不写入 images 字段', async () => {
    await service.updateDraft('d1', { content: '改文案' } as any);

    const data = prisma.momentDraft.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('images');
  });
});
