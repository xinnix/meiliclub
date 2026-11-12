import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdvisorAssignService } from './advisor-assign.service';

/**
 * 专属顾问分配（advisor-assignment-plan §2.2-2.3 / §10 验收）
 *
 * 覆盖点（方案 §5 Phase A 第 2 条 ≥14 例的核心语义）：
 * - 粘性：已有 ACTIVE 直接返回、不重算负载、不新建记录
 * - 新分配：负载最少优先、tie-break(sort → createdAt → id)
 * - 承接上限：达上限顾问移出池；池耗尽 ALLOW 仍分配 / BLOCK 返回空
 * - 投递能力：无 qrUrl 且无 pluginConfigId 的顾问不进池
 * - 并发：partial unique 冲突（P2002）→ 重查收敛返回既有记录
 * - 换人：配额超限抛 ADVISOR_ROTATE_LIMIT、排除当前与被换下顾问、旧记录 REPLACED
 * - 顾问停用：lazy 收回 + 重分配
 * - 匿名升级：已有 USER 分配时收回 anon；无 USER 分配则原地升级
 * - 事件：分配与换人各打一条
 */

const NOW = new Date('2026-10-27T00:00:00Z');

interface EmployeeRow {
  id: string;
  name: string;
  sort: number;
  createdAt: Date;
  pluginConfigId: string | null;
  qrUrl: string | null;
  maxActiveCustomers: number | null;
}

function emp(id: string, over: Partial<EmployeeRow> = {}): EmployeeRow {
  return {
    id,
    name: `顾问${id}`,
    sort: 0,
    createdAt: NOW,
    pluginConfigId: null,
    qrUrl: 'https://qrcode.example.com/qr.png',
    maxActiveCustomers: null,
    ...over,
  };
}

function createService(
  opts: {
    employees?: EmployeeRow[];
    /** employeeId → ACTIVE 分配数 */
    assignmentCounts?: Record<string, number>;
    /** employeeId → 30 天新增好友数 */
    friendCounts?: Record<string, number>;
    activeAssignment?: any;
    settingsMap?: Record<string, string | undefined>;
    createError?: any;
    replacedCount?: number;
    recentEnded?: Array<{ employeeId: string }>;
    employeeAvailability?: Record<string, boolean>;
    /** User.unionid（缺省 undefined → user.findUnique 返回 null = 无 OneID 桥接） */
    userUnionid?: string | null;
    /** OneID 桥接命中的 Contact 归属：userId 路径（缺省 null = 查无归属） */
    contactOwner?: string | null;
    /** OneID 桥接命中的 Contact 归属：unionid 路径（userId 未反写的中间态） */
    contactOwnerByUnionid?: string | null;
  } = {},
) {
  const assignments = new Map<string, any>();
  const created: any[] = [];

  const prisma = {
    employee: {
      // 模拟 DB where：isActive / id.notIn / 投递能力 OR（maxActiveCustomers 在服务层过滤）
      findMany: vi.fn().mockImplementation(({ where }: any) => {
        const pool = (opts.employees ?? []).filter((e) => {
          if (where?.isActive === true && opts.employeeAvailability?.[e.id] === false) return false;
          const notIn = where?.id?.notIn as string[] | undefined;
          if (notIn && notIn.includes(e.id)) return false;
          if (where?.OR && e.qrUrl === null && e.pluginConfigId === null) return false;
          return true;
        });
        return Promise.resolve(pool);
      }),
      findUnique: vi.fn().mockImplementation(({ where, select }: any) => {
        const found = (opts.employees ?? []).find((e) => e.id === where.id);
        if (!found) return Promise.resolve(null);
        if (select?.isActive !== undefined) {
          return Promise.resolve({
            isActive: opts.employeeAvailability?.[found.id] ?? true,
            wecomUserid: `uid_${found.id}`,
          });
        }
        if (select?.wecomUserid !== undefined && select?.pluginConfigId !== undefined) {
          return Promise.resolve({
            id: found.id,
            wecomUserid: `uid_${found.id}`,
            pluginConfigId: found.pluginConfigId,
            qrUrl: found.qrUrl,
          });
        }
        if (select?.name !== undefined) {
          return Promise.resolve({
            id: found.id,
            name: found.name,
            title: '顾问',
            bio: null,
            avatar: null,
          });
        }
        return Promise.resolve({
          id: found.id,
          name: found.name,
          isActive: true,
          wecomUserid: `uid_${found.id}`,
        });
      }),
      update: vi.fn().mockResolvedValue({}),
    },
    advisorAssignment: {
      findFirst: vi.fn().mockImplementation(({ where }: any) => {
        if (where.subjectType && where.subjectId) {
          const key = `${where.subjectType}:${where.subjectId}`;
          return Promise.resolve(assignments.get(key) ?? opts.activeAssignment ?? null);
        }
        return Promise.resolve(opts.activeAssignment ?? null);
      }),
      findMany: vi.fn().mockResolvedValue(opts.recentEnded ?? []),
      count: vi.fn().mockImplementation(({ where }: any) => {
        if (where.status === 'REPLACED') return Promise.resolve(opts.replacedCount ?? 0);
        return Promise.resolve(0);
      }),
      create: vi.fn().mockImplementation(({ data }: any) => {
        if (opts.createError) return Promise.reject(opts.createError);
        const row = {
          id: `asg_${created.length + 1}`,
          assignedAt: NOW,
          status: 'ACTIVE',
          ...data,
        };
        created.push(row);
        assignments.set(`${data.subjectType}:${data.subjectId}`, row);
        return Promise.resolve(row);
      }),
      update: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockImplementation(({ by, where }: any) => {
        if (by?.[0] === 'employeeId') {
          return Promise.resolve(
            Object.entries(opts.assignmentCounts ?? {}).map(([employeeId, count]) => ({
              employeeId,
              _count: { _all: count },
            })),
          );
        }
        void where;
        return Promise.resolve([]);
      }),
    },
    contact: {
      // 模拟 DB where：按 OR 成员分派 userId / unionId 两条桥接路径
      findFirst: vi.fn().mockImplementation(({ where }: any) => {
        const or = (where?.OR ?? []) as Array<Record<string, string>>;
        const byUserId = or.some((c) => 'userId' in c) ? (opts.contactOwner ?? null) : null;
        const byUnionId = or.some((c) => 'unionId' in c)
          ? (opts.contactOwnerByUnionid ?? null)
          : null;
        const owner = byUserId ?? byUnionId;
        return Promise.resolve(owner ? { ownerEmployeeId: owner } : null);
      }),
      groupBy: vi.fn().mockImplementation(() => {
        return Promise.resolve(
          Object.entries(opts.friendCounts ?? {}).map(([ownerEmployeeId, count]) => ({
            ownerEmployeeId,
            _count: { _all: count },
          })),
        );
      }),
    },
    $transaction: vi.fn().mockImplementation(async (fn: any) => fn(prisma)),
  };

  (prisma as any).user = {
    findUnique: vi
      .fn()
      .mockImplementation(({ where }: any) =>
        Promise.resolve(
          opts.userUnionid === undefined ? null : { id: where.id, unionid: opts.userUnionid },
        ),
      ),
  };

  const settings = {
    get: vi.fn((key: string) => opts.settingsMap?.[key]),
  };
  const contactWayService = {
    resolveForMember: vi.fn().mockResolvedValue({
      qrUrl: 'https://qrcode.example.com/qr.png',
      state: 'emp_x',
      configId: 'cfg_x',
    }),
  };
  const eventService = { emit: vi.fn().mockResolvedValue(undefined) };

  const service = new AdvisorAssignService(
    prisma as any,
    settings as any,
    contactWayService as any,
    eventService as any,
  );
  return { service, prisma, settings, contactWayService, eventService, created };
}

describe('AdvisorAssignService.resolve', () => {
  it('粘性命中：已有 ACTIVE 分配直接返回，不重算负载、不新建记录', async () => {
    const { service, prisma, eventService } = createService({
      employees: [emp('a'), emp('b')],
      activeAssignment: { id: 'asg_old', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(res.assignmentId).toBe('asg_old');
    expect(res.view.assignment?.sticky).toBe(true);
    expect(res.view.advisor?.id).toBe('a');
    expect(prisma.advisorAssignment.create).not.toHaveBeenCalled();
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it('无主 → 负载最少优先：ACTIVE 分配少的顾问胜出', async () => {
    const { service, created } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 5, b: 1 },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('b');
    expect(created[0].reason).toBe('LEAST_LOAD');
  });

  it('同分 tie-break：sort 小者优先', async () => {
    const { service, created } = createService({
      employees: [emp('a', { sort: 5 }), emp('b', { sort: 1 })],
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('b');
  });

  it('已加好友的 +0.5 权重参与评分：分配多的顾问即使好友少也可能输', async () => {
    const { service, created } = createService({
      // a: 2 分配 0 好友 → 2.0；b: 1 分配 2 好友 → 1 + 1 = 2.0 → tie-break 回到 sort
      employees: [emp('a', { sort: 0 }), emp('b', { sort: 1 })],
      assignmentCounts: { a: 2, b: 1 },
      friendCounts: { b: 2 },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    // 同分 → sort asc → a
    expect(created[0].employeeId).toBe('a');
    expect(created[0].scoreSnapshot.score).toBe(2);
  });

  it('承接上限：达上限顾问移出候选池', async () => {
    const { service, created } = createService({
      employees: [emp('a', { maxActiveCustomers: 1, sort: 0 }), emp('b', { sort: 9 })],
      assignmentCounts: { a: 1 },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('b');
  });

  it('池耗尽 + ALLOW（默认）：仍分配 score 最小者', async () => {
    const { service, created } = createService({
      employees: [emp('a', { maxActiveCustomers: 1 }), emp('b', { maxActiveCustomers: 1 })],
      assignmentCounts: { a: 3, b: 7 },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('a');
  });

  it('池耗尽 + BLOCK：不分配，返回空视图', async () => {
    const { service, created } = createService({
      employees: [emp('a', { maxActiveCustomers: 1 })],
      assignmentCounts: { a: 3 },
      settingsMap: { ADVISOR_OVERFLOW_POLICY: 'BLOCK' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created).toHaveLength(0);
    expect(res.assignmentId).toBeNull();
    expect(res.view.advisor).toBeNull();
  });

  it('无投递能力的顾问不进候选池（无 qrUrl 且无 pluginConfigId 被 DB where 排除）', async () => {
    const { service, prisma } = createService({ employees: [emp('a')] });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    const where = (prisma.employee.findMany as any).mock.calls[0][0].where;
    expect(where.OR).toEqual([{ pluginConfigId: { not: null } }, { qrUrl: { not: null } }]);
    expect(where.acceptingNew).toBe(true);
    expect(where.isActive).toBe(true);
  });

  it('并发冲突 P2002 → 重查收敛，返回既有记录（不抛错）', async () => {
    const raced = { id: 'asg_raced', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' };
    const { service, prisma } = createService({
      employees: [emp('a')],
      createError: { code: 'P2002' },
    });
    // 第一次 findFirst 返回 null（视为无主）→ create 抛 P2002 → 重查返回竞态记录
    (prisma.advisorAssignment.findFirst as any)
      .mockImplementationOnce(() => Promise.resolve(null))
      .mockImplementation(() => Promise.resolve(raced));

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(res.assignmentId).toBe('asg_raced');
    expect(res.view.assignment?.sticky).toBe(true);
  });

  it('顾问停用 → lazy 收回旧记录并按 REASSIGN 重分配', async () => {
    const { service, prisma, created } = createService({
      employees: [emp('a'), emp('b', { sort: 9 })],
      activeAssignment: { id: 'asg_old', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
      employeeAvailability: { a: false, b: true },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(prisma.advisorAssignment.update).toHaveBeenCalledWith({
      where: { id: 'asg_old' },
      data: expect.objectContaining({ status: 'REVOKED', endedReason: 'ADVISOR_INACTIVE' }),
    });
    expect(created[0].reason).toBe('REASSIGN');
    expect(res.view.advisor?.id).toBe('b');
  });

  it('临时主体（无 JWT 无 anon-id）：不落库，只做展示性分配', async () => {
    const { service, created, prisma } = createService({ employees: [emp('a')] });

    const res = await service.resolve(null, 'STAFF_PAGE');

    expect(created).toHaveLength(0);
    expect(prisma.advisorAssignment.create).not.toHaveBeenCalled();
    expect(res.view.advisor?.id).toBe('a');
    expect(res.view.assignment).toBeNull();
  });

  it('分配打点：lifecycle.advisor_assigned 含可解释快照', async () => {
    const { service, eventService } = createService({
      employees: [emp('a')],
      assignmentCounts: { a: 2 },
      friendCounts: { a: 1 },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lifecycle.advisor_assigned',
        userId: 'u1',
        payload: expect.objectContaining({
          employeeId: 'a',
          source: 'STAFF_PAGE',
          subjectType: 'USER',
          reason: 'LEAST_LOAD',
          activeAssignments: 2,
          newFriends30d: 1,
        }),
      }),
    );
  });

  it('投递形态：门控关 + mp-weixin → QR 兜底（不碰 scene=1）', async () => {
    const { service, contactWayService } = createService({
      employees: [emp('a')],
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE', {
      host: 'mp-weixin',
    });

    expect(res.view.delivery?.mode).toBe('QR');
    expect(res.view.delivery?.qrUrl).toBe('https://qrcode.example.com/qr.png');
    // 已有 qrUrl 缓存 → 完全不调企微，也不碰 scene=1
    expect(contactWayService.resolveForMember).not.toHaveBeenCalled();
  });

  it('投递形态：门控开 + mp-weixin + 插件 config_id 就绪 → PLUGIN', async () => {
    const { service, contactWayService } = createService({
      employees: [emp('a', { pluginConfigId: 'cfg_plugin' })],
      settingsMap: { ADVISOR_PLUGIN_ENABLED: 'true' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE', {
      host: 'mp-weixin',
    });

    expect(res.view.delivery?.mode).toBe('PLUGIN');
    expect(res.view.delivery?.configId).toBe('cfg_plugin');
    // PLUGIN 模式仍附带 qrUrl 作前端降级兜底
    expect(res.view.delivery?.qrUrl).toBe('https://qrcode.example.com/qr.png');
    expect(contactWayService.resolveForMember).not.toHaveBeenCalled();
  });

  it('投递形态：门控开但宿主为 H5 → 仍 QR（插件不支持 H5）', async () => {
    const { service } = createService({
      employees: [emp('a')],
      settingsMap: { ADVISOR_PLUGIN_ENABLED: 'true' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE', {
      host: 'h5',
    });

    expect(res.view.delivery?.mode).toBe('QR');
  });

  // ─── OWNER 固定（企微归属对齐）──────────────────────────────────

  it('OWNER 固定：有企微归属 + 无分配单 → 直接建 OWNER 单，不经负载打分', async () => {
    const { service, created } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 5, b: 1 }, // 负载指向 b，但归属是 a → a 胜
      contactOwner: 'a',
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('a');
    expect(created[0].reason).toBe('OWNER');
    expect(res.view.advisor?.id).toBe('a');
  });

  it('OWNER 固定：分配单指向他人 → 旧单 REPLACED/OWNER_ALIGN，新单 OWNER', async () => {
    const { service, created, prisma } = createService({
      employees: [emp('a'), emp('b')],
      contactOwner: 'b',
      activeAssignment: { id: 'asg_old', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(prisma.advisorAssignment.update).toHaveBeenCalledWith({
      where: { id: 'asg_old' },
      data: expect.objectContaining({ status: 'REPLACED', endedReason: 'OWNER_ALIGN' }),
    });
    expect(created[0].employeeId).toBe('b');
    expect(created[0].reason).toBe('OWNER');
    expect(res.view.advisor?.id).toBe('b');
  });

  it('OWNER 固定：分配单已指向归属顾问 → 粘性短路，不新建不替换', async () => {
    const { service, prisma, eventService } = createService({
      employees: [emp('a')],
      contactOwner: 'a',
      activeAssignment: { id: 'asg_old', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(res.assignmentId).toBe('asg_old');
    expect(res.view.assignment?.sticky).toBe(true);
    expect(prisma.advisorAssignment.create).not.toHaveBeenCalled();
    expect(prisma.advisorAssignment.update).not.toHaveBeenCalled();
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it('OWNER 固定：归属顾问在冷却窗内被换走 → 不拉回，走正常粘性/分配', async () => {
    const { service, created } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 5, b: 1 },
      contactOwner: 'a',
      recentEnded: [{ employeeId: 'a' }], // a 刚被换人/改派下台
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('b'); // 正常负载打分，a 未被拉回
    expect(created[0].reason).toBe('LEAST_LOAD');
  });

  it('OWNER 固定：归属顾问已停用 → 跳过对齐，走正常分配', async () => {
    const { service, created } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 5, b: 1 },
      contactOwner: 'a',
      employeeAvailability: { a: false },
    });

    await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].employeeId).toBe('b');
    expect(created[0].reason).toBe('LEAST_LOAD');
  });

  it('OWNER 固定：ANON 主体不触发对齐（临时身份无企微归属）', async () => {
    const { service, created, prisma } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 5, b: 1 },
      contactOwner: 'a',
    });

    await service.resolve({ type: 'ANON', id: 'anon1' }, 'STAFF_PAGE');

    expect((prisma as any).user.findUnique).not.toHaveBeenCalled();
    expect(created[0].employeeId).toBe('b'); // 正常负载打分
  });

  it('OWNER 固定：unionid 兜底桥接命中（userId 未反写的中间态）', async () => {
    const { service, created } = createService({
      employees: [emp('a')],
      userUnionid: 'un_x',
      contactOwnerByUnionid: 'a',
    });

    const res = await service.resolve({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(created[0].reason).toBe('OWNER');
    expect(res.view.advisor?.id).toBe('a');
  });
});

describe('AdvisorAssignService.rotate', () => {
  it('配额超限 → 抛 ADVISOR_ROTATE_LIMIT', async () => {
    const { service } = createService({
      employees: [emp('a'), emp('b')],
      activeAssignment: { id: 'asg_cur', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
      replacedCount: 3,
      settingsMap: { ADVISOR_ROTATE_LIMIT: '3' },
    });

    await expect(service.rotate({ type: 'USER', id: 'u1' }, 'STAFF_PAGE')).rejects.toMatchObject({
      errorCode: 'ADVISOR_ROTATE_LIMIT',
    });
  });

  it('rotate 关闭（limit=0）→ 抛 ADVISOR_ROTATE_DISABLED', async () => {
    const { service } = createService({
      employees: [emp('a')],
      settingsMap: { ADVISOR_ROTATE_LIMIT: '0' },
    });

    await expect(service.rotate({ type: 'USER', id: 'u1' }, 'STAFF_PAGE')).rejects.toMatchObject({
      errorCode: 'ADVISOR_ROTATE_DISABLED',
    });
  });

  it('正常换人：旧记录 REPLACED + 新记录 source=USER_ROTATE + 事件打点', async () => {
    const { service, prisma, created, eventService } = createService({
      employees: [emp('a'), emp('b', { sort: 9 })],
      activeAssignment: { id: 'asg_cur', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
      replacedCount: 0,
    });

    const res = await service.rotate({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    expect(prisma.advisorAssignment.update).toHaveBeenCalledWith({
      where: { id: 'asg_cur' },
      data: expect.objectContaining({ status: 'REPLACED', endedReason: 'USER_ROTATE' }),
    });
    expect(created[0].source).toBe('USER_ROTATE');
    expect(created[0].employeeId).toBe('b');
    expect(res.view.advisor?.id).toBe('b');
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lifecycle.advisor_rotated',
        payload: expect.objectContaining({
          fromEmployeeId: 'a',
          toEmployeeId: 'b',
          rotateIndex: 1,
        }),
      }),
    );
  });

  it('排除当前顾问与窗口内被换下的顾问', async () => {
    const { service, prisma } = createService({
      employees: [emp('a'), emp('b'), emp('c', { sort: 9 })],
      activeAssignment: { id: 'asg_cur', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
      recentEnded: [{ employeeId: 'b' }],
      replacedCount: 1,
    });

    await service.rotate({ type: 'USER', id: 'u1' }, 'STAFF_PAGE');

    const where = (prisma.employee.findMany as any).mock.calls[0][0].where;
    expect(where.id.notIn).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('无其他可换顾问 → 抛 ADVISOR_POOL_EXHAUSTED', async () => {
    const { service } = createService({
      employees: [emp('a')],
      activeAssignment: { id: 'asg_cur', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
    });

    await expect(service.rotate({ type: 'USER', id: 'u1' }, 'STAFF_PAGE')).rejects.toMatchObject({
      errorCode: 'ADVISOR_POOL_EXHAUSTED',
    });
  });
});

describe('AdvisorAssignService 匿名升级 / 管理端', () => {
  it('upgradeAnon：无 USER 分配 → 原地升级（subjectType/subjectId 改写）', async () => {
    const { service, prisma } = createService({
      employees: [emp('a')],
      activeAssignment: { id: 'asg_anon', employeeId: 'a', assignedAt: NOW, source: 'STAFF_PAGE' },
    });
    // 第一次查 anon 命中，第二次查 USER 未命中
    (prisma.advisorAssignment.findFirst as any)
      .mockImplementationOnce(() => Promise.resolve({ id: 'asg_anon', employeeId: 'a' }))
      .mockImplementationOnce(() => Promise.resolve(null));

    await service.upgradeAnon('anon-12345678', 'u1');

    expect(prisma.advisorAssignment.update).toHaveBeenCalledWith({
      where: { id: 'asg_anon' },
      data: { subjectType: 'USER', subjectId: 'u1' },
    });
  });

  it('upgradeAnon：已有 USER 分配 → 收回 anon 记录（不改 USER 归属）', async () => {
    const { service, prisma } = createService({
      employees: [emp('a')],
    });
    (prisma.advisorAssignment.findFirst as any)
      .mockImplementationOnce(() => Promise.resolve({ id: 'asg_anon', employeeId: 'a' }))
      .mockImplementationOnce(() => Promise.resolve({ id: 'asg_user', employeeId: 'b' }));

    await service.upgradeAnon('anon-12345678', 'u1');

    expect(prisma.advisorAssignment.update).toHaveBeenCalledWith({
      where: { id: 'asg_anon' },
      data: expect.objectContaining({ status: 'REVOKED', endedReason: 'ANON_MERGED' }),
    });
  });

  it('reassign：目标顾问不可用 → 抛 ADVISOR_EMPLOYEE_UNAVAILABLE', async () => {
    const { service } = createService({
      employees: [emp('a')],
      employeeAvailability: { a: false },
    });

    await expect(
      service.reassign({ subjectType: 'USER', subjectId: 'u1', employeeId: 'a' }),
    ).rejects.toMatchObject({ errorCode: 'ADVISOR_EMPLOYEE_UNAVAILABLE' });
  });

  it('getEmployeeStats：将 groupBy 结果装配成 employeeId → 指标映射', async () => {
    const { service } = createService({
      employees: [emp('a'), emp('b')],
      assignmentCounts: { a: 3 },
      friendCounts: { a: 2 },
    });

    const stats = await service.getEmployeeStats(['a', 'b']);

    expect(stats.get('a')).toEqual({ activeAssignments: 3, newFriends30d: 2 });
    expect(stats.get('b')).toEqual({ activeAssignments: 0, newFriends30d: 0 });
  });
});
