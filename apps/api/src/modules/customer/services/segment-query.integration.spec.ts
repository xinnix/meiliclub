import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { CustomerSegmentSpecSchema } from '@meiliclub/shared';
import { buildMemberFromWhere, buildSegmentCondition } from './segment-query.service';

/**
 * 真实 PostgreSQL SQL 回归测试（P0 口径验证）。
 * - 仅在设置了 DATABASE_URL 时执行（CI 无 PG 自动跳过）。
 * - 全流程在一个事务内用 TEMP TABLE 构建最小表结构 + fixture，结束时 ROLLBACK，
 *   不读取也不写入任何业务数据，因此可安全指向本地/共享 dev 库。
 * 覆盖：contactId/userId 双口径归人、order_items 多明细、旧单 product_id 回退、
 * 兑换单（无 product_id）、tag any/all/source、累计消费聚合、GREATEST 最近活跃、
 * 订单来源/门店、券、会员等级、渠道绑定、UTM/建档时间。
 */
const databaseUrl = process.env.DATABASE_URL;

const DDL = `
CREATE TEMP TABLE contacts (
  id text PRIMARY KEY,
  user_id text,
  nickname text,
  phone text,
  union_id text,
  open_id text,
  gender int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ACTIVE',
  intent_level text NOT NULL DEFAULT 'UNKNOWN',
  owner_employee_id text,
  external_user_id text,
  last_active_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  avatar_url text,
  profile_summary text
);
CREATE TEMP TABLE users (
  id text PRIMARY KEY,
  nickname text,
  phone text,
  unionid text,
  openid text,
  "lastLoginAt" timestamptz,
  points_balance int,
  total_paid_fen int,
  level_id text
);
CREATE TEMP TABLE employees (id text PRIMARY KEY, name text);
CREATE TEMP TABLE products (
  id text PRIMARY KEY, name text, category text, category_id text
);
CREATE TEMP TABLE product_categories (id text PRIMARY KEY, name text);
CREATE TEMP TABLE orders (
  id text PRIMARY KEY,
  contact_id text,
  user_id text,
  status text NOT NULL,
  paid_at timestamptz,
  total_amount_fen int NOT NULL DEFAULT 0,
  refund_amount_fen int,
  store_id text,
  attribution_store_id text,
  product_id text,
  source text
);
CREATE TEMP TABLE order_items (id text PRIMARY KEY, order_id text, product_id text);
CREATE TEMP TABLE coupons (
  id text PRIMARY KEY,
  contact_id text,
  user_id text,
  claimed_user_id text,
  template_id text,
  status text,
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TEMP TABLE channel_bindings (
  id text PRIMARY KEY,
  user_id text,
  store_id text,
  store_staff_id text,
  status text
);
`;

const FIXTURES = `
INSERT INTO employees VALUES ('e1', '小美');
INSERT INTO users VALUES
  ('u2', '小程序昵称二', '13900000002', NULL, NULL, now() - interval '1 day', 300, 15000, 'lv1'),
  ('u3', '归档用户', NULL, NULL, NULL, now(), 0, 0, NULL),
  ('u4', '沉睡用户', NULL, NULL, NULL, now() - interval '200 days', 0, 30000, NULL),
  ('u5', '未购用户', NULL, NULL, NULL, NULL, 0, 0, NULL);
INSERT INTO contacts (id, user_id, nickname, phone, gender, status, owner_employee_id, external_user_id, last_active_at, created_at, tags, utm_campaign)
VALUES
  ('c1', NULL, '王女士', '13800000001', 2, 'ACTIVE', 'e1', 'ext1', now() - interval '10 days', now() - interval '60 days',
   '[{"name":"美白","source":"MANUAL"}]'::jsonb, '双十一'),
  ('c2', 'u2', '二女士', '13900000002', 1, 'ACTIVE', NULL, 'ext2', NULL, now() - interval '5 days',
   '[{"name":"美白","source":"MANUAL"},{"name":"干性","source":"AI"}]'::jsonb, NULL),
  ('c3', 'u3', '归档', NULL, 2, 'ARCHIVED', 'e1', 'ext3', now(), now(), '[]'::jsonb, NULL),
  ('c4', 'u4', '沉睡女士', NULL, 2, 'ACTIVE', 'e1', NULL, now() - interval '100 days', now() - interval '300 days',
   '[{"name":"美白","source":"AI"}]'::jsonb, NULL),
  ('c5', 'u5', '未购女士', NULL, 2, 'ACTIVE', NULL, 'ext5', NULL, now(), '[]'::jsonb, NULL);
INSERT INTO product_categories VALUES ('cat1', '美白提亮');
INSERT INTO products VALUES
  ('p1', '精华液', '美白提亮', NULL),
  ('p2', '面霜', NULL, NULL),
  ('p3', '爽肤水', NULL, 'cat1');
INSERT INTO orders (id, contact_id, user_id, status, paid_at, total_amount_fen, refund_amount_fen, store_id, attribution_store_id, product_id, source)
VALUES
  ('o1', 'c1', NULL, 'PAID', now() - interval '2 days', 10000, NULL, 's1', NULL, 'p1', 'KF'),
  ('o2', NULL, 'u2', 'PAID', now() - interval '3 days', 20000, 5000, 's2', NULL, NULL, 'MINIAPP'),
  ('o3', NULL, 'u4', 'COMPLETED', now() - interval '4 days', 30000, NULL, NULL, 's3', NULL, 'COUPON_REDEEM'),
  ('o4', 'c1', NULL, 'CANCELLED', now() - interval '1 day', 99999, NULL, 's1', NULL, 'p1', 'KF');
INSERT INTO order_items VALUES
  ('oi1', 'o2', 'p2'),
  ('oi2', 'o2', 'p3');
INSERT INTO coupons VALUES
  ('cp1', 'c1', NULL, NULL, 'tpl1', 'ISSUED', NULL, now() - interval '1 day'),
  ('cp2', NULL, 'u2', NULL, 'tpl1', 'REDEEMED', now() - interval '2 days', now() - interval '2 days'),
  ('cp3', NULL, 'u4', NULL, 'tpl2', 'REDEEMED', now() - interval '90 days', now() - interval '90 days');
INSERT INTO channel_bindings VALUES
  ('cb1', 'u2', 's1', 'staff1', 'ACTIVE'),
  ('cb2', 'u4', 's1', 'staff1', 'REVOKED');
`;

const spec = (spec: unknown) => CustomerSegmentSpecSchema.parse(spec);

describe.skipIf(!databaseUrl)('segment SQL 回归（真实 PG / TEMP TABLE 事务回滚）', () => {
  let client: Client;

  const ids = async (filterSpec: unknown): Promise<string[]> => {
    const where = buildMemberFromWhere(buildSegmentCondition(spec(filterSpec)));
    const res = await client.query(`SELECT c.id ${where.text} ORDER BY c.id`, where.values);
    return res.rows.map((r) => r.id as string);
  };

  beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await client.query('BEGIN');
    await client.query(DDL);
    await client.query(FIXTURES);
  });

  afterAll(async () => {
    if (!client) return;
    try {
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });

  it('tag match=any → OR 命中任一标签（旧实现恒 AND 会只命中 c2）', async () => {
    expect(await ids({ conditions: [{ type: 'tag', names: ['美白', '干性'] }] })).toEqual([
      'c1',
      'c2',
      'c4',
    ]);
  });

  it('tag match=all → 必须同时含全部标签', async () => {
    expect(
      await ids({ conditions: [{ type: 'tag', names: ['美白', '干性'], match: 'all' }] }),
    ).toEqual(['c2']);
  });

  it('tag sources 过滤 → 仅 MANUAL 来源', async () => {
    expect(
      await ids({
        conditions: [{ type: 'tag', names: ['美白'], match: 'any', sources: ['MANUAL'] }],
      }),
    ).toEqual(['c1', 'c2']);
  });

  it('purchase 商品名 → order_items 多明细第二项命中 + 无明细旧单 product_id 回退', async () => {
    expect(
      await ids({ conditions: [{ type: 'purchase', productKeyword: '爽肤水', minCount: 1 }] }),
    ).toEqual(['c2']);
    expect(
      await ids({ conditions: [{ type: 'purchase', productKeyword: '精华', minCount: 1 }] }),
    ).toEqual(['c1']);
  });

  it('purchase 品类 → 同时匹配 ProductCategory.name（明细 p3）与 Product.category 文本（回退 p1）', async () => {
    expect(
      await ids({ conditions: [{ type: 'purchase', category: '美白提亮', minCount: 1 }] }),
    ).toEqual(['c1', 'c2']);
  });

  it('purchase 按 userId 归人 → 小程序单（contact_id 为空）命中；取消单不计', async () => {
    // c2 的 o2 是小程序单（contact_id NULL），按老口径无法命中
    expect(await ids({ conditions: [{ type: 'purchase', minCount: 1 }] })).toEqual([
      'c1',
      'c2',
      'c4',
    ]);
  });

  it('purchase 不限商品 → 无 product_id 的兑换单也命中（不再被 INNER JOIN products 排除）', async () => {
    expect(
      await ids({ conditions: [{ type: 'purchase', minCount: 1, withinDays: 30 }] }),
    ).toContain('c4');
  });

  it('purchase 时间窗/未购 → withinDays 过滤 + exclude 覆盖无订单客户', async () => {
    expect(await ids({ conditions: [{ type: 'purchase', minCount: 1, withinDays: 2 }] })).toEqual([
      'c1',
    ]);
    expect(
      await ids({
        conditions: [{ type: 'purchase', minCount: 1, exclude: true, withinDays: 30 }],
      }),
    ).toEqual(['c5']);
  });

  it('purchase 订单来源/门店 → source::text + store_id/attribution_store_id', async () => {
    expect(
      await ids({ conditions: [{ type: 'purchase', minCount: 1, orderSources: ['MINIAPP'] }] }),
    ).toEqual(['c2']);
    expect(
      await ids({ conditions: [{ type: 'purchase', minCount: 1, storeIds: ['s2'] }] }),
    ).toEqual(['c2']);
    expect(
      await ids({ conditions: [{ type: 'purchase', minCount: 1, storeIds: ['s3'] }] }),
    ).toEqual(['c4']);
  });

  it('paidAmount → 全渠道订单聚合（含退款扣减、兑换单），不再读空字段', async () => {
    // c2: 20000-5000=15000；c4: 30000；c1: 10000；取消单 99999 不计
    expect(await ids({ conditions: [{ type: 'paidAmount', minFen: 15000 }] })).toEqual([
      'c2',
      'c4',
    ]);
    expect(
      await ids({ conditions: [{ type: 'paidAmount', minFen: 15000, maxFen: 20000 }] }),
    ).toEqual(['c2']);
  });

  it('lastActiveWithin → GREATEST(contact.last_active_at, user.lastLoginAt)', async () => {
    // c2 contact lastActiveAt 为 NULL，但 user lastLogin 1 天前 → 命中
    expect(await ids({ conditions: [{ type: 'lastActiveWithin', days: 30 }] })).toEqual([
      'c1',
      'c2',
    ]);
    // 两侧活跃时间都为 NULL 的客户（c5）GREATEST 为 NULL，按 SQL 语义不落入「沉默」集
    expect(
      await ids({ conditions: [{ type: 'lastActiveWithin', days: 30, negate: true }] }),
    ).toEqual(['c4']);
  });

  it('keyword → 同时搜 Contact 与归并 User 侧字段', async () => {
    expect(await ids({ conditions: [{ type: 'keyword', keyword: '小程序昵称' }] })).toEqual(['c2']);
    expect(await ids({ conditions: [{ type: 'keyword', keyword: '13800000001' }] })).toEqual([
      'c1',
    ]);
  });

  it('gender FEMALE → 整型 2 匹配（归档客户恒排除）', async () => {
    expect(await ids({ conditions: [{ type: 'gender', value: 'FEMALE' }] })).toEqual([
      'c1',
      'c4',
      'c5',
    ]);
  });

  it('storeBinding → 仅 ACTIVE 渠道绑定按 userId 关联', async () => {
    expect(
      await ids({ conditions: [{ type: 'storeBinding', bound: true, storeIds: ['s1'] }] }),
    ).toEqual(['c2']);
  });

  it('coupon → 三通归属（contactId / userId）与状态/模板/时间窗', async () => {
    // HELD=持有过（任意状态，含已核销）；UNUSED=当前未核销（status=ISSUED）
    expect(await ids({ conditions: [{ type: 'coupon', state: 'HELD' }] })).toEqual([
      'c1',
      'c2',
      'c4',
    ]);
    expect(await ids({ conditions: [{ type: 'coupon', state: 'UNUSED' }] })).toEqual(['c1']);
    expect(
      await ids({ conditions: [{ type: 'coupon', state: 'REDEEMED', templateIds: ['tpl1'] }] }),
    ).toEqual(['c2']);
    expect(
      await ids({ conditions: [{ type: 'coupon', state: 'REDEEMED', withinDays: 30 }] }),
    ).toEqual(['c2']);
  });

  it('memberLevel / utm / createdAt / mergeStatus', async () => {
    expect(await ids({ conditions: [{ type: 'memberLevel', levelIds: ['lv1'] }] })).toEqual(['c2']);
    expect(
      await ids({ conditions: [{ type: 'utm', field: 'campaign', values: ['双十一'] }] }),
    ).toEqual(['c1']);
    const future = new Date(Date.now() + 3600_000).toISOString();
    const tenDaysAgo = new Date(Date.now() - 10 * 86400_000).toISOString();
    // 近 10 天建档：c2(5天前)、c5(now)；c1(60天前)/c4(300天前) 排除
    expect(
      await ids({ conditions: [{ type: 'createdAt', from: tenDaysAgo, to: future }] }),
    ).toEqual(['c2', 'c5']);
    expect(await ids({ conditions: [{ type: 'mergeStatus', values: ['CONTACT_ONLY'] }] })).toEqual([
      'c1',
    ]);
  });

  it('V2 条件组 → 顶层 OR + 嵌套 AND + tag any', async () => {
    const v2 = {
      version: 2,
      root: {
        combinator: 'OR',
        children: [
          {
            combinator: 'AND',
            children: [
              { type: 'gender', value: 'FEMALE' },
              { type: 'paidAmount', minFen: 25000 },
            ],
          },
          { type: 'tag', names: ['干性', '不存在的标签'], match: 'any' },
        ],
      },
    };
    expect(await ids(v2)).toEqual(['c2', 'c4']);
  });
});
