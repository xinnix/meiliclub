import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { LiveCodeService } from './livecode.service';

/** 每批门店数与批间隔（企微 add_contact_way 配额保护，约 13 家/分钟） */
const BATCH_SIZE = 20;
const BATCH_DELAY_MS = 1_500;
/** QPS 类 errcode 退避重试等待 */
const QPS_RETRY_DELAY_MS = 2_000;

/** 门店批量员工项（来源标记供报表判断数据质量） */
export interface StoreBatchEmployeeItem {
  employeeId: string;
  name: string;
  wecomUserid: string;
  source: 'PAIRING' | 'DEPT';
}

/** 待生成桶（含员工明细与映射部门名） */
export interface StoreBatchCreateBucket {
  storeId: string;
  storeName: string;
  /** 映射到本店的部门名（无映射但有配对员工时为空数组） */
  deptNames: string[];
  employees: StoreBatchEmployeeItem[];
}

export interface StoreBatchSkipItem {
  storeId: string;
  storeName: string;
  /** 该门店已绑定活码的二维码 URL（待生成时为空） */
  qrUrl: string | null;
}

/** 缺员工桶（细分原因，指导运营补数据） */
export interface StoreBatchMissingItem {
  storeId: string;
  storeName: string;
  /** 有部门映射但部门下无在职成员 / 无映射也无配对 */
  reason: 'MAPPED_NO_EMPLOYEE' | 'NO_MAPPING';
  deptNames: string[];
}

export interface StoreBatchPreflight {
  credentialReady: boolean;
  toCreate: StoreBatchCreateBucket[];
  skippedBound: StoreBatchSkipItem[];
  missingEmployees: StoreBatchMissingItem[];
}

export interface StoreBatchExecuteResult {
  created: number;
  failed: Array<{ storeId: string; storeName: string; reason: string }>;
}

/** 从企微错误 message（「... (errcode: N)」）提取频率类错误码 */
function isQpsError(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /errcode: (45009|-1)\b/.test(m);
}

/**
 * 门店活码批量生成绑定（区域码强化）：一店一码、店内员工多人随机接待。
 * 员工来源 = StoreStaff 手机号配对（PAIRING）∪ 部门映射员工（DEPT，店级精确），
 * 按 employeeId 去重 PAIRING 优先。
 * 已绑定门店永不覆盖（updateMany liveCodeId:null 条件写，并发下手工绑定胜出并回滚批量结果）；
 * 幂等可重跑：执行前重算待生成桶，失败门店不影响整轮，重跑自动补漏。
 */
@Injectable()
export class StoreLiveCodeBatchService {
  private readonly logger = new Logger(StoreLiveCodeBatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
    private readonly liveCodeService: LiveCodeService,
  ) {}

  private hasCredential(): boolean {
    return Boolean(
      (this.settings.get('WX_WORK_CORP_ID') ?? '') && (this.settings.get('WX_WORK_SECRET') ?? ''),
    );
  }

  /** 门店员工汇总：StoreStaff 配对 ∪ 部门映射员工（isActive 过滤，去重 PAIRING 优先） */
  private async listEmployeesForStore(
    storeId: string,
    deptIds: number[],
  ): Promise<StoreBatchEmployeeItem[]> {
    const [staffPaired, deptEmployees] = await Promise.all([
      this.prisma.storeStaff.findMany({
        where: { storeId, isActive: true, employeeId: { not: null } },
        select: {
          employee: {
            select: { id: true, name: true, wecomUserid: true, isActive: true },
          },
        },
      }),
      deptIds.length > 0
        ? this.prisma.employee.findMany({
            where: { isActive: true, wecomDeptId: { in: deptIds } },
            select: { id: true, name: true, wecomUserid: true },
          })
        : Promise.resolve([]),
    ]);

    const byId = new Map<string, StoreBatchEmployeeItem>();
    for (const ss of staffPaired) {
      const emp = ss.employee;
      if (emp.isActive) {
        byId.set(emp.id, {
          employeeId: emp.id,
          name: emp.name,
          wecomUserid: emp.wecomUserid,
          source: 'PAIRING',
        });
      }
    }
    for (const emp of deptEmployees) {
      if (!byId.has(emp.id)) {
        byId.set(emp.id, {
          employeeId: emp.id,
          name: emp.name,
          wecomUserid: emp.wecomUserid,
          source: 'DEPT',
        });
      }
    }
    return [...byId.values()];
  }

  /** 待生成桶计算（预检与执行共用；幂等核心） */
  private async computeBuckets(): Promise<{
    toCreate: StoreBatchCreateBucket[];
    skippedBound: StoreBatchSkipItem[];
    missingEmployees: StoreBatchMissingItem[];
  }> {
    const stores = await this.prisma.store.findMany({
      where: { deletedAt: null, status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        liveCodeId: true,
        liveCode: { select: { qrUrl: true } },
      },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
    });
    const deptRows = await this.prisma.wecomDepartment.findMany({
      where: { storeId: { not: null } },
      select: { deptId: true, name: true, storeId: true },
    });
    const deptIdsByStore = new Map<string, number[]>();
    const deptNamesByStore = new Map<string, string[]>();
    for (const row of deptRows) {
      if (!row.storeId) continue;
      const ids = deptIdsByStore.get(row.storeId) ?? [];
      ids.push(row.deptId);
      deptIdsByStore.set(row.storeId, ids);
      const names = deptNamesByStore.get(row.storeId) ?? [];
      names.push(row.name);
      deptNamesByStore.set(row.storeId, names);
    }

    const toCreate: StoreBatchCreateBucket[] = [];
    const skippedBound: StoreBatchSkipItem[] = [];
    const missingEmployees: StoreBatchMissingItem[] = [];
    for (const store of stores) {
      if (store.liveCodeId) {
        skippedBound.push({
          storeId: store.id,
          storeName: store.name,
          qrUrl: store.liveCode?.qrUrl ?? null,
        });
        continue;
      }
      const deptIds = deptIdsByStore.get(store.id) ?? [];
      const deptNames = deptNamesByStore.get(store.id) ?? [];
      const employees = await this.listEmployeesForStore(store.id, deptIds);
      if (employees.length === 0) {
        missingEmployees.push({
          storeId: store.id,
          storeName: store.name,
          reason: deptIds.length > 0 ? 'MAPPED_NO_EMPLOYEE' : 'NO_MAPPING',
          deptNames,
        });
        continue;
      }
      toCreate.push({ storeId: store.id, storeName: store.name, deptNames, employees });
    }
    return { toCreate, skippedBound, missingEmployees };
  }

  /** 预检报表（只读；admin 页面确认后执行） */
  async preflight(): Promise<StoreBatchPreflight> {
    const buckets = await this.computeBuckets();
    return { credentialReady: this.hasCredential(), ...buckets };
  }

  /** 执行批量生成绑定（分批限速 + QPS 退避 + 失败明细，可重复执行只补漏） */
  async execute(adminId?: string): Promise<StoreBatchExecuteResult> {
    if (!this.hasCredential()) {
      throw new Error('企微凭证未配置，无法批量生成活码（请先在平台参数配置企业微信）');
    }
    const { toCreate } = await this.computeBuckets();
    const failed: StoreBatchExecuteResult['failed'] = [];
    let created = 0;

    for (let i = 0; i < toCreate.length; i++) {
      const bucket = toCreate[i];
      try {
        await this.createAndBindForStore(bucket, adminId);
        created++;
      } catch (err: unknown) {
        // QPS 类错误退避重试一次，仍败则入失败明细
        if (isQpsError(err)) {
          await this.sleep(QPS_RETRY_DELAY_MS);
          try {
            await this.createAndBindForStore(bucket, adminId);
            created++;
          } catch (retryErr: unknown) {
            failed.push({
              storeId: bucket.storeId,
              storeName: bucket.storeName,
              reason: retryErr instanceof Error ? retryErr.message : String(retryErr),
            });
          }
        } else {
          failed.push({
            storeId: bucket.storeId,
            storeName: bucket.storeName,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if ((i + 1) % BATCH_SIZE === 0 && i + 1 < toCreate.length) {
        await this.sleep(BATCH_DELAY_MS);
      }
    }

    this.logger.log(
      `门店活码批量完成: 生成=${created}, 失败=${failed.length}, 待生成=${toCreate.length}`,
    );
    return { created, failed };
  }

  /** 单店：创建活码 → 条件写绑定；绑定冲突（并发下已被手工绑定）回滚企微侧配置 */
  private async createAndBindForStore(
    bucket: StoreBatchCreateBucket,
    adminId?: string,
  ): Promise<void> {
    const created = await this.liveCodeService.createWithWecom(
      {
        name: `${bucket.storeName}·门店活码`,
        memberUserids: bucket.employees.map((e) => e.wecomUserid),
        autoTags: [],
      },
      adminId,
    );
    const bound = await this.prisma.store.updateMany({
      where: { id: bucket.storeId, liveCodeId: null },
      data: { liveCodeId: created.id },
    });
    if (bound.count === 0) {
      // 并发下门店已被手工绑定 → 回滚本批量产物（防双活码）
      await this.rollbackLiveCode(created.id, created.contactWayConfigId);
      throw new Error('绑定冲突：门店执行期间已被绑定，本批活码已回滚');
    }
  }

  /** 回滚批量产物：删本地行 + 删企微配置（configId 为空或 mock 行跳过远端） */
  private async rollbackLiveCode(liveCodeId: string, configId: string): Promise<void> {
    try {
      if (configId && !configId.startsWith('mock_')) {
        const accessToken = await this.wecomApiService.getAccessToken(
          this.settings.get('WX_WORK_CORP_ID') ?? '',
          this.settings.get('WX_WORK_SECRET') ?? '',
        );
        await this.wecomApiService.delContactWay(accessToken, configId);
      }
    } catch (err: any) {
      this.logger.warn(`批量活码回滚删企微配置失败 config_id=${configId}: ${err.message}`);
    }
    await this.prisma.liveCode.delete({ where: { id: liveCodeId } }).catch(() => undefined);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
