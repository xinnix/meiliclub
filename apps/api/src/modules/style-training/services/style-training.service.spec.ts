import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StyleTrainingService } from './style-training.service';

/**
 * 语气风格训练服务测试：批次创建校验、CAS 防双跑、apply/retire 状态机
 * 与 styleProfile 快照一致性清除（防误清新批次）、终态删除守卫。
 */

const SAMPLE_LOG = ['客户: 你好，有货吗', '客服: 亲，有货的'].join('\n');

function makeBatch(overrides: Record<string, unknown> = {}) {
  return {
    id: 'batch_1',
    sourceType: 'PASTE',
    fileName: null,
    rawContent: SAMPLE_LOG,
    status: 'DRAFT',
    parsedPairs: [{ customerMsg: '你好，有货吗', servicerReply: '亲，有货的' }],
    stats: { pairCount: 1, turnCount: 2, skippedLines: 0, errorLines: [] },
    styleProfileDraft: null,
    analysisStartedAt: null,
    analysisError: null,
    styleProfileApplied: null,
    appliedAt: null,
    appliedById: null,
    ...overrides,
  };
}

function makePrisma(batch = makeBatch()) {
  return {
    styleTrainingBatch: {
      create: vi.fn().mockResolvedValue({ id: 'batch_new' }),
      findUnique: vi.fn().mockResolvedValue(batch),
      update: vi.fn().mockResolvedValue(batch),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      delete: vi.fn().mockResolvedValue(batch),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    styleExample: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentProfile: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (ops: unknown[]) => {
      // 数组事务：逐个 await（各 op 为 mock 已 resolve 的 promise），返回结果数组
      return Promise.all(ops as Promise<unknown>[]);
    }),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  const styleExamples = { invalidate: vi.fn() };
  const service = new StyleTrainingService(
    prisma as never,
    { resolve: vi.fn() } as never,
    { chatJson: vi.fn() } as never,
    styleExamples as never,
  );
  return { service, styleExamples };
}

describe('StyleTrainingService.createBatch', () => {
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    prisma = makePrisma();
  });

  it('正常语料：解析 → DRAFT 批次 + stats', async () => {
    const { service } = makeService(prisma);
    const r = await service.createBatch({ sourceType: 'PASTE', content: SAMPLE_LOG });
    expect(r.pairCount).toBe(1);
    expect(prisma.styleTrainingBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DRAFT', sourceType: 'PASTE' }),
      }),
    );
  });

  it('fatal（空内容）拒收', async () => {
    const { service } = makeService(prisma);
    await expect(service.createBatch({ sourceType: 'PASTE', content: '   ' })).rejects.toThrow(
      '内容为空',
    );
    expect(prisma.styleTrainingBatch.create).not.toHaveBeenCalled();
  });

  it('零对话对拒收并提示角色标记', async () => {
    const { service } = makeService(prisma);
    await expect(
      service.createBatch({ sourceType: 'PASTE', content: '没有角色标记的一句话\n再来一句' }),
    ).rejects.toThrow('未解析出任何对话对');
  });
});

describe('StyleTrainingService.analyzeBatch（CAS 防双跑）', () => {
  it('抢占成功 accepted=true', async () => {
    const prisma = makePrisma();
    const { service } = makeService(prisma);
    const r = await service.analyzeBatch('batch_1');
    expect(r.accepted).toBe(true);
    expect(prisma.styleTrainingBatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch_1', status: 'DRAFT' },
      data: expect.objectContaining({ status: 'ANALYZING' }),
    });
  });

  it('已被抢占（count=0）accepted=false 不再触发', async () => {
    const prisma = makePrisma();
    prisma.styleTrainingBatch.updateMany.mockResolvedValue({ count: 0 });
    const { service } = makeService(prisma);
    const r = await service.analyzeBatch('batch_1');
    expect(r.accepted).toBe(false);
  });
});

describe('StyleTrainingService.applyBatch', () => {
  const draft = {
    overview: '热情亲切',
    traits: ['称呼姐妹'],
    vocabulary: ['宝子'],
    taboos: [],
    formality: 'FRIENDLY',
  };

  it('非 PENDING_REVIEW 拒绝', async () => {
    const prisma = makePrisma(makeBatch({ status: 'DRAFT' }));
    const { service } = makeService(prisma);
    await expect(service.applyBatch('batch_1', 'admin_1')).rejects.toThrow('待复核');
  });

  it('PENDING_REVIEW：事务内归档旧示例 + CAS 生效 + upsert kf_reception + 缓存失效', async () => {
    const prisma = makePrisma(makeBatch({ status: 'PENDING_REVIEW', styleProfileDraft: draft }));
    const { service, styleExamples } = makeService(prisma);
    await service.applyBatch('batch_1', 'admin_1');

    expect(prisma.styleExample.updateMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE', batchId: { not: 'batch_1' } },
      data: { status: 'ARCHIVED' },
    });
    expect(prisma.styleTrainingBatch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch_1', status: 'PENDING_REVIEW' },
      data: expect.objectContaining({ status: 'APPLIED', styleProfileApplied: draft }),
    });
    expect(prisma.agentProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sceneKey: 'kf_reception' },
        update: { styleProfile: draft },
      }),
    );
    expect(styleExamples.invalidate).toHaveBeenCalled();
  });

  it('CAS 落空（count=0）抛错且不写 AgentProfile', async () => {
    const prisma = makePrisma(makeBatch({ status: 'PENDING_REVIEW', styleProfileDraft: draft }));
    prisma.styleTrainingBatch.updateMany.mockResolvedValue({ count: 0 });
    const { service } = makeService(prisma);
    await expect(service.applyBatch('batch_1')).rejects.toThrow('状态已变化');
    expect(prisma.agentProfile.upsert).not.toHaveBeenCalled();
  });
});

describe('StyleTrainingService.retireBatch', () => {
  const applied = {
    overview: '热情亲切',
    traits: [],
    vocabulary: [],
    taboos: [],
    formality: 'FRIENDLY',
  };

  it('非 APPLIED 拒绝', async () => {
    const prisma = makePrisma(makeBatch({ status: 'PENDING_REVIEW' }));
    const { service } = makeService(prisma);
    await expect(service.retireBatch('batch_1')).rejects.toThrow('已生效');
  });

  it('当前 styleProfile 与批次快照一致 → 清字段', async () => {
    const prisma = makePrisma(makeBatch({ status: 'APPLIED', styleProfileApplied: applied }));
    prisma.agentProfile.findUnique.mockResolvedValue({
      sceneKey: 'kf_reception',
      styleProfile: applied,
    });
    const { service, styleExamples } = makeService(prisma);
    await service.retireBatch('batch_1');
    expect(prisma.agentProfile.update).toHaveBeenCalledWith({
      where: { sceneKey: 'kf_reception' },
      data: { styleProfile: null },
    });
    expect(prisma.styleExample.updateMany).toHaveBeenCalledWith({
      where: { batchId: 'batch_1' },
      data: { status: 'ARCHIVED' },
    });
    expect(styleExamples.invalidate).toHaveBeenCalled();
  });

  it('当前 styleProfile 已被新批次覆盖（不一致）→ 不清字段', async () => {
    const newProfile = { ...applied, overview: '新批次画像' };
    const prisma = makePrisma(makeBatch({ status: 'APPLIED', styleProfileApplied: applied }));
    prisma.agentProfile.findUnique.mockResolvedValue({
      sceneKey: 'kf_reception',
      styleProfile: newProfile,
    });
    const { service } = makeService(prisma);
    await service.retireBatch('batch_1');
    expect(prisma.agentProfile.update).not.toHaveBeenCalled();
  });
});

describe('StyleTrainingService.deleteBatch', () => {
  it('APPLIED 拒删（保审计链）', async () => {
    const prisma = makePrisma(makeBatch({ status: 'APPLIED' }));
    const { service } = makeService(prisma);
    await expect(service.deleteBatch('batch_1')).rejects.toThrow('先回滚');
    expect(prisma.styleTrainingBatch.delete).not.toHaveBeenCalled();
  });

  it('RETIRED 可删', async () => {
    const prisma = makePrisma(makeBatch({ status: 'RETIRED' }));
    const { service } = makeService(prisma);
    await service.deleteBatch('batch_1');
    expect(prisma.styleTrainingBatch.delete).toHaveBeenCalledWith({ where: { id: 'batch_1' } });
  });

  it('不存在静默返回', async () => {
    const prisma = makePrisma();
    prisma.styleTrainingBatch.findUnique.mockResolvedValue(null);
    const { service } = makeService(prisma);
    await expect(service.deleteBatch('nope')).resolves.toBeUndefined();
  });
});
