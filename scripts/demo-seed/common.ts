/**
 * 演示造数公共模块（2026-12-16 甲方演示 · item 45）
 *
 * 职责：环境读取 / 数据库连接 / 演示数据常量 / manifest（行 id 清单）读写。
 * manifest 是复位脚本（reset-demo.ts）与清数的唯一依据——清数一律按具体行 id。
 *
 * 红线：dev 库是 owner 常用库，本目录所有脚本只写「演示前缀」标识的行，
 * 绝不 update/delete 他人数据；禁 truncate。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

// ─── 环境读取 ───────────────────────────────────────────────────────────

/** 解析 KEY=VALUE 行（忽略注释/空行），不 trim 值两端的引号语义保持原样 */
export function parseDotEnv(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(filePath)) return out;
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2];
  }
  return out;
}

// tsx 以 CJS 转译运行（本仓无 "type":"module"），import.meta 不可用；
// argv[1] 在 pnpm 转发下不可靠 → 约定从仓库根执行，用 cwd 推导并校验
const REPO_ROOT = resolve(process.cwd());
if (!existsSync(join(REPO_ROOT, 'scripts', 'demo-seed'))) {
  throw new Error('请在仓库根目录执行本脚本（pnpm tsx scripts/demo-seed/xxx.ts）');
}

// scripts/ 不在任何 workspace 包内（pnpm isolated 布局），依赖按归属包解析：
// Prisma 全家桶走 apps/api（@meiliclub/database workspace 链接 + adapter-pg + pg）；
// mysql2 只在 mono 仓 server（自包含约束：mono 脚本用 mono 侧依赖，不引新依赖入本仓）。
const apiRequire = createRequire(join(REPO_ROOT, 'apps/api/package.json'));
const monoRequire = createRequire('/Users/xinnix/code/luolifen-mono/server/package.json');
const { PrismaClient } = apiRequire('@meiliclub/database') as typeof import('@meiliclub/database');
/** 供子脚本复用：按 apps/api 依赖解析 workspace 包（@meiliclub/shared 等） */
export { apiRequire };
const MEILICLUB_ENV = parseDotEnv(join(REPO_ROOT, '.env'));

/** meiliclub PG 连接串：默认取本仓根 .env 的 DATABASE_URL，可用 DEMO_DATABASE_URL 覆盖（staging） */
export const DATABASE_URL = process.env.DEMO_DATABASE_URL || MEILICLUB_ENV.DATABASE_URL || '';

/** mono MySQL 连接参数：默认读主检出 mono 仓 server/.env（本地 dev），staging 用 DEMO_MONO_MYSQL_URL 整串覆盖 */
export function resolveMonoMysql(): {
  host: string;
  port: number;
  user: string;
  pass: string;
  database: string;
} {
  const url = process.env.DEMO_MONO_MYSQL_URL;
  if (url) {
    const u = new URL(url);
    return {
      host: u.hostname,
      port: Number(u.port || 3306),
      user: decodeURIComponent(u.username),
      pass: decodeURIComponent(u.password),
      database: u.pathname.replace(/^\//, ''),
    };
  }
  const monoEnv = parseDotEnv('/Users/xinnix/code/luolifen-mono/server/.env');
  return {
    host: monoEnv.MYSQL_HOST || '127.0.0.1',
    port: Number(monoEnv.MYSQL_PORT || 3306),
    user: monoEnv.MYSQL_USERNAME || 'root',
    pass: monoEnv.MYSQL_PASSWORD || '',
    database: monoEnv.MYSQL_DATABASE || 'yima-dev',
  };
}

/** 建共享 PrismaClient（PG；Prisma 7 driver-adapter 模式，对齐 apps/api PrismaService，无扩展链） */
export function newPrisma(): PrismaClient {
  if (!DATABASE_URL)
    throw new Error('DATABASE_URL 为空：确认工作树根 .env 或设置 DEMO_DATABASE_URL');
  const { PrismaPg } = apiRequire('@prisma/adapter-pg');
  const { Pool } = apiRequire('pg');
  const pool = new Pool({ connectionString: DATABASE_URL });
  return new PrismaClient({ adapter: new PrismaPg(pool) } as never);
}

/** 建 mono MySQL 连接（mysql2/promise），调用方负责 end() */
export async function newMonoConn() {
  const mysql = monoRequire('mysql2/promise');
  const cfg = resolveMonoMysql();
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.pass,
    database: cfg.database,
    charset: 'utf8mb4',
    multipleStatements: false,
  });
  return conn;
}

// ─── 演示数据常量（幂等键都固定；改名 = 换一批新行，勿复用旧键） ───────────

export const DEMO = {
  /** mono：演示门店（dealer_dealer.dealerCode 唯一 = 幂等键） */
  mono: {
    storeCode: 'DEMO-STORE-001',
    storeName: '罗丽芬·演示旗舰店',
    storeAddress: '福建省漳州市芠城区演示大道 88 号（演示数据）',
    storePhone: '0596-8888000',
    /** 上级经销商 externalId（mono dealer_dealer.id；蒂蓓莉思，level=1） */
    parentId: 34,
    /** 门店品牌（mono brand_brand.id；黛昂丝=3，对齐上级经销商 brandIds） */
    brandId: 3,
    xiaofang: {
      salerCode: 'DEMO-STAFF-XF', // user_expert.salerCode 唯一 = 幂等键
      name: '演示·小芳',
      phone: '13900001001',
      username: 'demo_xiaofang', // base_sys_user.username 唯一 = 幂等键
      password: process.env.DEMO_STAFF_PASSWORD || 'Demo@2026',
      staffUnionid: 'demo-staff-xf',
      staffOpenid: 'demo-openid-xf',
    },
    manager: {
      name: '演示·店长',
      phone: '13900001002',
      username: 'demo_dianzhang',
      password: process.env.DEMO_STAFF_PASSWORD || 'Demo@2026',
      staffUnionid: 'demo-staff-dz',
      staffOpenid: 'demo-openid-dz',
    },
  },
  /** meiliclub：门店缓存与员工映射（externalId 对齐 mono 行） */
  store: {
    name: '罗丽芬·演示旗舰店',
    address: '福建省漳州市芠城区演示大道 88 号（演示数据）',
    phone: '0596-8888000',
  },
  xiaofang: {
    salerCode: 'DEMO-STAFF-XF',
    name: '演示·小芳',
    phone: '13900001001',
    /** dev 演练用 mock 企微成员（wecomUserid 唯一 = 幂等键）；staging 真实企微同步后以同步行为准 */
    wecomUserid: 'demo_wecom_xf',
    /** 员工积分预存（够兑换 199 分冰锤 + 富余） */
    pointsTopup: 500,
  },
  manager: {
    name: '演示·店长',
    phone: '13900001002',
    wecomUserid: 'demo_wecom_dz',
  },
  /** 商品 / 服务项目 / 券模板 / 策略（固定 id = 幂等键） */
  cream: {
    slug: 'demo-facial-cream',
    name: '罗丽芬 焕活保湿面霜 50g',
    priceFen: 29900,
    category: '基础护理',
  },
  service: {
    productSlug: 'demo-hydration-package',
    productName: '补水套餐（到店服务）',
    productPriceFen: 39800,
    itemId: 'demo-service-item-hydration',
    itemName: '补水套餐',
    durationMin: 60,
    concerns: ['缺水干燥'],
  },
  redeemTpl: {
    id: 'tpl-demo-redeem-0001',
    name: '演示 · 满赠面霜 0 元兑换券',
    validDays: 30,
  },
  storeVisitTpl: {
    id: 'tpl-demo-storevisit-0002',
    name: '演示 · 补水套餐到店体验券',
    validDays: 30,
    displayPriceFen: 39800,
    storeSettlementFen: 39800,
  },
  strategy: {
    id: 'strategy-skin-test-suggest-001',
    name: '测肤完成送券建议',
    couponTemplateId: 'tpl-skin-suggest-0001',
  },
  /** 演示顾客（顾客侧测试主体；真实顾客号是 owner 的微信，本行仅供发卡/归因断言挂靠） */
  wang: {
    id: 'u_demo_wang',
    username: 'demo_wang',
    nickname: '王女士（演示）',
    phone: '13900002001',
  },
  gf: { id: 'u_demo_gf', username: 'demo_gf', nickname: '闺蜜（演示）', phone: '13900002002' },
  wangContact: { openId: 'demo-contact-wang', nickname: '王女士（演示）' },
  /** 平台参数：到店券码 HMAC 密钥（存在即跳过，绝不覆盖） */
  hmacSettingKey: 'COUPON_CODE_HMAC_SECRET',
  /** 12-25 演示分账增量（v2）：固定 id / 前缀；只连 seed-settlement / verify-settlement / reset-settlement */
  settlement: {
    capBps: 3000,
    capSettingKey: 'PROFIT_SHARING_CAP_BPS',
    capSettingGroup: 'profit_sharing',
    enabledSettingKey: 'PROFIT_SHARING_ENABLED',
    collectModeSettingKey: 'WX_PAY_COLLECT_MODE',
    /** 规则固定 id（DEFAULT 维度一条规则覆盖各级比例；dealer 20% + store 10% = 30% ≤ cap 3000，品牌得余 70%） */
    rules: [
      {
        id: 'demo-ps-rule-default',
        dealerRateBps: 2000,
        storeRateBps: 1000,
        beauticianRateBps: 0,
        brandRateBps: 0,
      },
    ],
    /** 演示商品「分账演示商品」¥100（10000 分），ACTIVE、有库存、商城列表可见 */
    product: {
      id: 'demo-ps-product-100',
      slug: 'demo-settlement-product',
      name: '分账演示商品',
      priceFen: 10000,
      category: '演示专区',
      stock: 99,
    },
    /** 预造已完成订单 2–3 笔（固定 id / 订单号）；金额分 */
    orders: [
      { key: '100', id: 'demo-ps-order-100', orderNo: 'demoqs-100', totalAmountFen: 10000 },
      { key: '298', id: 'demo-ps-order-298', orderNo: 'demoqs-298', totalAmountFen: 29800 },
      { key: '398', id: 'demo-ps-order-398', orderNo: 'demoqs-398', totalAmountFen: 39800 },
    ],
  },
} as const;

/** 读取平台参数有效值（DB SystemSetting 优先，缺省取 env；只读，不写） */
export async function getEffectiveSetting(
  prisma: ReturnType<typeof newPrisma>,
  key: string,
): Promise<{ value: string | undefined; source: 'db' | 'env' | 'none' }> {
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  if (row && row.value !== null && row.value !== '') return { value: row.value, source: 'db' };
  const envVal = process.env[key];
  if (envVal !== undefined && envVal !== '') return { value: envVal, source: 'env' };
  return { value: undefined, source: 'none' };
}

/**
 * 12-25 演示红线（只读校验，绝不写这两个开关）：
 *   PROFIT_SHARING_ENABLED 必须为 false（不得开启真实资金分账）
 *   WX_PAY_COLLECT_MODE 必须为 BRAND（或未配置，默认 BRAND）
 */
export async function assertSettlementSwitchesSafe(
  prisma: ReturnType<typeof newPrisma>,
): Promise<{ enabled: string; collectMode: string }> {
  const enabled = await getEffectiveSetting(prisma, DEMO.settlement.enabledSettingKey);
  const collectMode = await getEffectiveSetting(prisma, DEMO.settlement.collectModeSettingKey);
  const enabledVal = (enabled.value ?? 'false').trim().toLowerCase();
  const modeVal = (collectMode.value ?? 'BRAND').trim().toUpperCase();
  if (enabledVal === 'true') {
    throw new Error(
      `PROFIT_SHARING_ENABLED=${enabled.value}（来源 ${enabled.source}）：12-25 演示红线要求保持 false，本脚本不写该开关，请人工改回`,
    );
  }
  if (modeVal !== 'BRAND') {
    throw new Error(
      `WX_PAY_COLLECT_MODE=${collectMode.value}（来源 ${collectMode.source}）：12-25 演示红线要求保持 BRAND，本脚本不写该开关，请人工改回`,
    );
  }
  return { enabled: enabledVal, collectMode: modeVal };
}

// ─── manifest（行 id 清单）：复位/清数的唯一依据 ─────────────────────────

export interface DemoManifest {
  /** 本次造数产生的行 id（按表分组；reset-demo.ts 按 id 清数） */
  mono: { storeIds: number[]; adminUserIds: number[]; staffIds: number[]; expertIds: number[] };
  pg: {
    dealerIds: string[];
    storeIds: string[];
    storeStaffIds: string[];
    productIds: string[];
    serviceItemIds: string[];
    couponTemplateIds: string[];
    couponIds: string[];
    couponGrantIds: string[];
    orderIds: string[];
    userIds: string[];
    contactIds: string[];
    staffPointsAccountIds: string[];
    healthSnapshotIds: string[];
    employeeIds: string[];
  };
  /** 记录时间与环境（演练记录引用） */
  runs: Array<{ script: string; at: string; env: string; created: number; skipped: number }>;
}

const STATE_DIR = join(REPO_ROOT, 'scripts', 'demo-seed', '.state');

export function manifestPath(scope: string): string {
  mkdirSync(STATE_DIR, { recursive: true });
  return join(STATE_DIR, `manifest-${scope}.json`);
}

export function readManifest(scope: string): DemoManifest {
  const p = manifestPath(scope);
  const empty: DemoManifest = {
    mono: { storeIds: [], adminUserIds: [], staffIds: [], expertIds: [] },
    pg: {
      dealerIds: [],
      storeIds: [],
      storeStaffIds: [],
      productIds: [],
      serviceItemIds: [],
      couponTemplateIds: [],
      couponIds: [],
      couponGrantIds: [],
      orderIds: [],
      userIds: [],
      contactIds: [],
      staffPointsAccountIds: [],
      healthSnapshotIds: [],
      employeeIds: [],
    },
    runs: [],
  };
  if (!existsSync(p)) return empty;
  return { ...empty, ...JSON.parse(readFileSync(p, 'utf8')) };
}

export function writeManifest(scope: string, m: DemoManifest): void {
  writeFileSync(manifestPath(scope), JSON.stringify(m, null, 2));
}

/** 追加一次运行记录（幂等跑第二遍也留痕：created=0 才是幂等达标的证据） */
export function recordRun(scope: string, script: string, created: number, skipped: number): void {
  const m = readManifest(scope);
  m.runs.push({
    script,
    at: new Date().toISOString(),
    env: process.env.DEMO_DATABASE_URL ? 'custom' : 'dev',
    created,
    skipped,
  });
  writeManifest(scope, m);
}

/** 输出脚本结果摘要（演练记录直接复制） */
export function printSummary(
  script: string,
  items: Array<[string, string, 'CREATED' | 'EXISTS' | 'INFO']>,
): void {
  const created = items.filter(([, , s]) => s === 'CREATED').length;
  const skipped = items.filter(([, , s]) => s === 'EXISTS').length;
  console.log(`\n=== ${script} 摘要 ===`);
  for (const [key, id, status] of items) {
    console.log(`  [${status}] ${key}: ${id}`);
  }
  console.log(`  新增 ${created} / 跳过 ${skipped}（幂等验收：第二遍新增必须为 0）`);
}
