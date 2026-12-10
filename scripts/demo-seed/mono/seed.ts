/**
 * mono（MySQL）演示造数 —— 2026-12-16 甲方演示 · item 45
 *
 * 造：演示门店（dealer_dealer isStore=1）+ 员工账号×2（小芳=美容师 / 店长=store_manager 角色）
 *    + staff_staff 小程序登录行（账号密码登录时也会自动建，这里预建对齐手机号）。
 *
 * 幂等语义：业务键存在即跳过（INSERT-only，不 update 已有行，不复活被删行）。
 * 幂等键：dealer_dealer.dealerCode / user_expert.salerCode / base_sys_user.username /
 *         staff_staff.unionid / base_sys_user_role(userId,roleId)。
 * 跨仓对齐键：dealer_dealer.id → meiliclub Store.externalId；user_expert.id → StoreStaff.externalId
 *         与 StaffPointsAccount.identityExtId。行 id 写 manifest 供下游脚本与复位使用。
 *
 * 员工链参考（只读核实自 luolifen-mono server）：
 * - staff/service/scope.ts  scopeType 判定：expert 档案在 → SELF_EXPERT；无档案 + isStore → STORE；
 *   roles = base_sys_role.label（store_manager = 店长形态）
 * - staff/service/login.ts  accountLogin：base_sys_user username+md5(password) 校验，自动建/绑 staff_staff
 * - staff/service/provision.ts  美容师自动建号挂 self_expert 角色
 *
 * 用法：pnpm tsx scripts/demo-seed/mono/seed.ts
 * 可选环境变量：DEMO_MONO_MYSQL_URL（staging 连接串）、DEMO_STAFF_PASSWORD（演示口令，默认已定）
 */
import * as crypto from 'node:crypto';
import {
  newMonoConn,
  DEMO,
  readManifest,
  writeManifest,
  recordRun,
  printSummary,
  type DemoManifest,
} from '../common.js';

type Conn = Awaited<ReturnType<typeof newMonoConn>>;

function now(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

async function queryOne<T>(conn: Conn, sql: string, params: unknown[]): Promise<T | null> {
  const [rows] = await conn.query(sql, params);
  return (rows as T[])[0] ?? null;
}

async function insert(conn: Conn, sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query(sql, params);
  return (res as { insertId: number }).insertId;
}

async function main() {
  const conn = await newMonoConn();
  const m: DemoManifest = readManifest('mono');
  const items: Array<[string, string, 'CREATED' | 'EXISTS' | 'INFO']> = [];
  const ts = now();
  const mono = DEMO.mono;

  try {
    // ── 1. 演示门店（dealer_dealer，isStore=1）────────────────────────────
    let storeId = m.mono.storeIds[0] ?? null;
    const byCode = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM dealer_dealer WHERE dealerCode = ? LIMIT 1',
      [mono.storeCode],
    );
    if (byCode) {
      storeId = byCode.id;
      items.push(['mono dealer_dealer（门店）', String(storeId), 'EXISTS']);
    } else {
      storeId = await insert(
        conn,
        `INSERT INTO dealer_dealer
           (createTime, updateTime, name, level, status, address, contact, phone,
            parentId, brandIds, isStore, dealerCode, isDeleted)
         VALUES (?, ?, ?, 2, 1, ?, ?, ?, ?, ?, 1, ?, 0)`,
        [
          ts,
          ts,
          mono.storeName,
          mono.storeAddress,
          '演示数据',
          mono.storePhone,
          mono.parentId,
          String(mono.brandId),
          mono.storeCode,
        ],
      );
      items.push(['mono dealer_dealer（门店）', String(storeId), 'CREATED']);
    }
    if (!m.mono.storeIds.includes(storeId)) m.mono.storeIds.push(storeId);

    // store_manager 角色行（按 label；mono dealer.ts 同款取法）
    const managerRole = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_role WHERE label = ? LIMIT 1',
      ['store_manager'],
    );
    if (!managerRole)
      throw new Error(
        'base_sys_role 缺 store_manager 角色行（label），先在 mono admin 角色管理确认',
      );
    // self_expert 角色（provision.ts ensureRoles 同款：按 name 查，无则建）
    let expertRole = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_role WHERE name = ? LIMIT 1',
      ['self_expert'],
    );
    if (!expertRole) {
      const roleId = await insert(
        conn,
        `INSERT INTO base_sys_role
           (userId, name, label, level, remark, menuIdList, departmentIdList, relevance, createTime, updateTime)
         VALUES ('1', 'self_expert', '美容师', 0, '员工端自动账号供给角色(无后台菜单权限)', '', '', 0, ?, ?)`,
        [ts, ts],
      );
      expertRole = { id: roleId };
      items.push(['mono base_sys_role（self_expert）', String(roleId), 'CREATED']);
    } else {
      items.push(['mono base_sys_role（self_expert）', String(expertRole.id), 'EXISTS']);
    }

    // ── 2. 小芳：base_sys_user + user_expert + self_expert 角色 + staff_staff ──
    const xf = mono.xiaofang;
    let xfAdminId = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_user WHERE username = ? AND isDeleted = 0 LIMIT 1',
      [xf.username],
    ).then((r) => r?.id ?? null);
    if (xfAdminId == null) {
      xfAdminId = await insert(
        conn,
        `INSERT INTO base_sys_user
           (createTime, updateTime, departmentId, name, username, password, nickName, phone,
            status, dealerId, dealerName, brandIds, isDeleted, remark)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, ?)`,
        [
          ts,
          ts,
          xf.name,
          xf.username,
          crypto.createHash('md5').update(xf.password).digest('hex'),
          xf.name,
          xf.phone,
          storeId,
          mono.storeName,
          String(mono.brandId),
          '演示造数：美容师（staffapp 账号密码登录）',
        ],
      );
      items.push(['mono base_sys_user（小芳）', String(xfAdminId), 'CREATED']);
    } else {
      items.push(['mono base_sys_user（小芳）', String(xfAdminId), 'EXISTS']);
    }
    if (!m.mono.adminUserIds.includes(xfAdminId)) m.mono.adminUserIds.push(xfAdminId);

    let xfExpertId = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM user_expert WHERE salerCode = ? LIMIT 1',
      [xf.salerCode],
    ).then((r) => r?.id ?? null);
    if (xfExpertId == null) {
      xfExpertId = await insert(
        conn,
        `INSERT INTO user_expert
           (createTime, updateTime, salerCode, name, phone, dealerId, dealerName, storeId, storeName, status, isDeleted, adminUserId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`,
        [
          ts,
          ts,
          xf.salerCode,
          xf.name,
          xf.phone,
          mono.parentId,
          '蒂蓓莉思（厦门）贸易有限公司',
          storeId,
          mono.storeName,
          xfAdminId,
        ],
      );
      items.push(['mono user_expert（小芳）', String(xfExpertId), 'CREATED']);
    } else {
      items.push(['mono user_expert（小芳）', String(xfExpertId), 'EXISTS']);
      // adminUserId 仅空回填（provision.ts 同口径，不覆盖人工指认）
      await conn.query(
        'UPDATE user_expert SET adminUserId = ? WHERE id = ? AND (adminUserId IS NULL OR adminUserId = 0)',
        [xfAdminId, xfExpertId],
      );
    }
    if (!m.mono.expertIds.includes(xfExpertId)) m.mono.expertIds.push(xfExpertId);

    const xfRoleHit = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_user_role WHERE userId = ? AND roleId = ? LIMIT 1',
      [xfAdminId, expertRole.id],
    );
    if (!xfRoleHit) {
      await conn.query(
        'INSERT INTO base_sys_user_role (createTime, updateTime, userId, roleId) VALUES (?, ?, ?, ?)',
        [ts, ts, xfAdminId, expertRole.id],
      );
      items.push([
        'mono base_sys_user_role（小芳↔self_expert）',
        `${xfAdminId}↔${expertRole.id}`,
        'CREATED',
      ]);
    } else {
      items.push([
        'mono base_sys_user_role（小芳↔self_expert）',
        `${xfAdminId}↔${expertRole.id}`,
        'EXISTS',
      ]);
    }

    // ── 3. 店长：base_sys_user + store_manager 角色 + staff_staff（无 expert 档案 → scope=STORE）──
    const mg = mono.manager;
    let mgAdminId = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_user WHERE username = ? AND isDeleted = 0 LIMIT 1',
      [mg.username],
    ).then((r) => r?.id ?? null);
    if (mgAdminId == null) {
      mgAdminId = await insert(
        conn,
        `INSERT INTO base_sys_user
           (createTime, updateTime, departmentId, name, username, password, nickName, phone,
            status, dealerId, dealerName, brandIds, isDeleted, remark)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, ?)`,
        [
          ts,
          ts,
          mg.name,
          mg.username,
          crypto.createHash('md5').update(mg.password).digest('hex'),
          mg.name,
          mg.phone,
          storeId,
          mono.storeName,
          String(mono.brandId),
          '演示造数：店长（store_manager 角色）',
        ],
      );
      items.push(['mono base_sys_user（店长）', String(mgAdminId), 'CREATED']);
    } else {
      items.push(['mono base_sys_user（店长）', String(mgAdminId), 'EXISTS']);
    }
    if (!m.mono.adminUserIds.includes(mgAdminId)) m.mono.adminUserIds.push(mgAdminId);

    const mgRoleHit = await queryOne<{ id: number }>(
      conn,
      'SELECT id FROM base_sys_user_role WHERE userId = ? AND roleId = ? LIMIT 1',
      [mgAdminId, managerRole.id],
    );
    if (!mgRoleHit) {
      await conn.query(
        'INSERT INTO base_sys_user_role (createTime, updateTime, userId, roleId) VALUES (?, ?, ?, ?)',
        [ts, ts, mgAdminId, managerRole.id],
      );
      items.push([
        'mono base_sys_user_role（店长↔store_manager）',
        `${mgAdminId}↔${managerRole.id}`,
        'CREATED',
      ]);
    } else {
      items.push([
        'mono base_sys_user_role（店长↔store_manager）',
        `${mgAdminId}↔${managerRole.id}`,
        'EXISTS',
      ]);
    }

    // ── 4. staff_staff ×2（小程序登录行；账号密码登录会自动建，这里预建保手机号对齐早报映射）──
    for (const [person, adminId, staffKey] of [
      [xf, xfAdminId, 'xf'],
      [mg, mgAdminId, 'dz'],
    ] as const) {
      let staffId = await queryOne<{ id: number }>(
        conn,
        'SELECT id FROM staff_staff WHERE unionid = ? LIMIT 1',
        [person.staffUnionid],
      ).then((r) => r?.id ?? null);
      if (staffId == null) {
        staffId = await insert(
          conn,
          `INSERT INTO staff_staff (createTime, updateTime, openid, unionid, avatar, gender, nickname, status, phone, adminId, isDeleted)
           VALUES (?, ?, ?, ?, '', 0, ?, 1, ?, ?, 0)`,
          [ts, ts, person.staffOpenid, person.staffUnionid, person.name, person.phone, adminId],
        );
        items.push([
          `mono staff_staff（${staffKey === 'xf' ? '小芳' : '店长'}）`,
          String(staffId),
          'CREATED',
        ]);
      } else {
        items.push([
          `mono staff_staff（${staffKey === 'xf' ? '小芳' : '店长'}）`,
          String(staffId),
          'EXISTS',
        ]);
      }
      if (!m.mono.staffIds.includes(staffId)) m.mono.staffIds.push(staffId);
    }

    writeManifest('mono', m);
    recordRun(
      'mono',
      'mono/seed.ts',
      items.filter((i) => i[2] === 'CREATED').length,
      items.filter((i) => i[2] === 'EXISTS').length,
    );
    printSummary('mono/seed.ts', items);
    console.log(`
对齐键（meiliclub 侧消费）：
  storeExternalId  = ${storeId}
  expertExternalId = ${xfExpertId}（小芳）
  managerAdminId   = ${mgAdminId} / xfAdminId = ${xfAdminId}
mono 侧断言（verify 用）：
  店长形态 = base_sys_user_role(店长)→store_manager；美容师 scope = user_expert(status=1, adminUserId=${xfAdminId})`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('mono/seed.ts 失败:', err);
  process.exit(1);
});
