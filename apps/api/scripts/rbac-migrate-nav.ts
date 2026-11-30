#!/usr/bin/env tsx
/**
 * RBAC 迁移：menu:* → 资源级权限（2026-10-25 菜单/权限收口）
 *
 * 背景：旧模型里每个菜单项有一个 `menu:<name>` 权限，另有 `menu:<group>` 组权限
 * 「整组放行」。问题是叶子权限一半用真实资源（`order:read`）、一半用自造代号
 * （`menu:articles`），且组权限会让无叶子权限的页面出现在菜单里、点进去 403。
 *
 * 本次收口后**页面可见性 = 该页主资源的 :read**，menu:* 全部废弃。
 *
 * 本脚本做三件事（幂等，可重复执行）：
 *   1. 按 MAPPING 把每个角色持有的 menu:* 换成对应资源权限（补齐，不删除已有）
 *   2. 打印迁移前后每个角色的可见菜单页对比（用 shared canSeeNavPage 实算）
 *   3. 删除所有 menu:* 权限行（含 role_permissions 关联）
 *
 * 用法：
 *   pnpm --filter @meiliclub/api exec tsx scripts/rbac-migrate-nav.ts            # dry run
 *   pnpm --filter @meiliclub/api exec tsx scripts/rbac-migrate-nav.ts --apply    # 真正写库
 */

import { config } from 'dotenv';
config({ path: '../../.env' });
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';
import {
  ADMIN_NAV_PAGES,
  GRANT_PERMISSIONS,
  MENU_PERMISSION_MIGRATION_MAP,
  SETTING_DOMAIN_KEYS,
  canSeeNavPage,
  isSuperAdminUser,
} from '@meiliclub/shared';

const DRY_RUN = !process.argv.includes('--apply');

const MAPPING = MENU_PERMISSION_MIGRATION_MAP;
const SETTING_DOMAINS = SETTING_DOMAIN_KEYS;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('缺少 DATABASE_URL');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

type RoleSnapshot = {
  slug: string;
  name: string;
  permissions: Set<string>;
};

async function loadRoles(): Promise<RoleSnapshot[]> {
  const roles = await prisma.role.findMany({
    select: {
      slug: true,
      name: true,
      permissions: { select: { permission: { select: { resource: true, action: true } } } },
    },
    orderBy: { level: 'asc' },
  });
  return roles.map((r) => ({
    slug: r.slug,
    name: r.name,
    permissions: new Set(
      r.permissions.map((rp) => `${rp.permission.resource}:${rp.permission.action}`),
    ),
  }));
}

/** 每个角色当前可见的菜单页（与前端 AdminLayout 完全同一判定函数） */
function visiblePages(snapshot: RoleSnapshot): string[] {
  const user = {
    permissions: [...snapshot.permissions],
    roles: [{ slug: snapshot.slug }],
  };
  if (isSuperAdminUser(user)) return ADMIN_NAV_PAGES.map((p) => p.label);
  return ADMIN_NAV_PAGES.filter((p) => canSeeNavPage(p, user)).map((p) => p.label);
}

async function main(): Promise<void> {
  console.log(`\n=== RBAC 迁移（${DRY_RUN ? 'DRY RUN，不写库' : 'APPLY'}）===\n`);

  const roles = await loadRoles();
  const before = new Map(roles.map((r) => [r.slug, visiblePages(r)]));

  // ── 1. 解析要补齐的权限 ────────────────────────────────────────────────
  const grants = new Map<string, Set<string>>(); // roleSlug → 应补的权限
  const unknownMenu: string[] = [];

  for (const role of roles) {
    const add = new Set<string>();
    for (const perm of role.permissions) {
      const [resource, ...rest] = perm.split(':');
      const action = rest.join(':');

      if (resource === 'menu') {
        const mapped = MAPPING[`menu:${action}`];
        if (mapped === undefined) {
          unknownMenu.push(`${role.slug} → ${perm}`);
          continue;
        }
        for (const m of mapped) add.add(m);
      }

      // setting:read / setting:update → 5 个配置域
      if (resource === 'setting' && (action === 'read' || action === 'update')) {
        for (const domain of SETTING_DOMAINS) add.add(`setting:${domain}:${action}`);
      }
    }
    // 已在角色上、无需改动的权限排除掉
    for (const p of add) if (role.permissions.has(p)) add.delete(p);
    if (add.size > 0) grants.set(role.slug, add);
  }

  if (unknownMenu.length > 0) {
    console.warn('⚠️  以下 menu:* 权限没有映射规则（将被直接删除，不做补偿）：');
    for (const u of unknownMenu) console.warn(`   ${u}`);
    console.warn('');
  }

  // ── 2. 校验目标权限都存在 ────────────────────────────────────────────
  const dbPerms = await prisma.permission.findMany({
    where: { deletedAt: null },
    select: { id: true, resource: true, action: true },
  });
  const idByKey = new Map(dbPerms.map((p) => [`${p.resource}:${p.action}`, p.id]));

  const grantable = new Set(GRANT_PERMISSIONS);
  const allTargets = new Set([...grants.values()].flatMap((s) => [...s]));
  const missingPerms = [...allTargets].filter((p) => !idByKey.has(p));
  if (missingPerms.length > 0) {
    console.error('❌ 目标权限在数据库中不存在，请先执行 seed：');
    for (const m of missingPerms) console.error(`   ${m}`);
    process.exit(1);
  }
  const notGrantable = [...allTargets].filter((p) => !grantable.has(p));
  if (notGrantable.length > 0) {
    console.warn('⚠️  以下目标权限不在 GRANT_GROUPS 里（角色页勾不到，但会生效）：');
    for (const p of notGrantable) console.warn(`   ${p}`);
    console.warn('');
  }

  // ── 3. 打印计划 ────────────────────────────────────────────────────
  for (const role of roles) {
    const add = grants.get(role.slug);
    if (!add || add.size === 0) continue;
    console.log(`【${role.name}（${role.slug}）】将补 ${add.size} 条权限`);
    for (const p of [...add].sort()) console.log(`   + ${p}`);
  }
  console.log('');

  if (DRY_RUN) {
    console.log('DRY RUN 结束。加 --apply 执行写入。\n');
    await prisma.$disconnect();
    return;
  }

  // ── 4. 写库：补权限 ────────────────────────────────────────────────
  let granted = 0;
  for (const [roleSlug, add] of grants) {
    const role = await prisma.role.findUnique({ where: { slug: roleSlug }, select: { id: true } });
    if (!role) continue;
    for (const perm of add) {
      const permissionId = idByKey.get(perm)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
      granted++;
    }
  }
  console.log(`✅ 补齐 ${granted} 条角色权限`);

  // ── 5. 写库：删除全部 menu:* 权限 ────────────────────────────────────
  const menuPerms = dbPerms.filter((p) => p.resource === 'menu');
  if (menuPerms.length > 0) {
    const ids = menuPerms.map((p) => p.id);
    await prisma.rolePermission.deleteMany({ where: { permissionId: { in: ids } } });
    await prisma.permission.deleteMany({ where: { id: { in: ids } } });
    console.log(`✅ 删除 ${ids.length} 条 menu:* 权限`);
  } else {
    console.log('menu:* 权限已清理过，跳过');
  }

  // ── 6. 迁移后对比可见菜单 ────────────────────────────────────────
  const after = await loadRoles();
  console.log('\n=== 可见菜单页对比 ===');
  for (const role of after) {
    const beforePages = new Set(before.get(role.slug) ?? []);
    const afterPages = visiblePages(role);
    const afterSet = new Set(afterPages);
    const lost = [...beforePages].filter((p) => !afterSet.has(p));
    const gained = afterPages.filter((p) => !beforePages.has(p));
    const status = lost.length === 0 && gained.length === 0 ? '不变' : '有变化';
    console.log(`\n【${role.name}（${role.slug}）】${status}：${afterPages.length} 个可见页`);
    if (lost.length > 0) console.log(`   失去：${lost.join('、')}  ← 请人工确认是否预期`);
    if (gained.length > 0) console.log(`   获得：${gained.join('、')}`);
  }
  console.log('');

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
