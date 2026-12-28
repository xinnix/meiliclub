import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DATA_RESET_GROUPS,
  DATA_RESET_HARD_PROTECTED_TABLES,
  DATA_RESET_PRESET_TEST_TABLES,
  DATA_RESET_RESETTABLE_TABLES,
  DATA_RESET_TABLE_GROUP,
  computeDataResetClosure,
  type DataResetForeignKeyEdge,
} from '@meiliclub/shared';

/**
 * 分类防漏判守卫：解析 infra/database/prisma/schema.prisma，
 * 断言每张表恰好归入「可重置分组」或「硬保护清单」之一，
 * 且预设「测试业务数据」分组对真实外键闭合。新增表不归类时本测试失败。
 */

const schemaPath = resolve(__dirname, '../../../../../infra/database/prisma/schema.prisma');
const schemaSource = readFileSync(schemaPath, 'utf8');

interface SchemaModel {
  model: string;
  table: string;
  body: string;
}

function parseSchemaModels(source: string): SchemaModel[] {
  const models: SchemaModel[] = [];
  const re = /model\s+(\w+)\s*\{([\s\S]*?)\n\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const model = match[1];
    const body = match[2];
    const mapMatch = body.match(/@@map\("([^"]+)"\)/);
    models.push({ model, table: mapMatch ? mapMatch[1] : model, body });
  }
  return models;
}

function parseSchemaForeignKeyEdges(models: SchemaModel[]): DataResetForeignKeyEdge[] {
  const modelToTable = new Map(models.map((m) => [m.model, m.table]));
  const edges: DataResetForeignKeyEdge[] = [];
  for (const m of models) {
    for (const rel of m.body.matchAll(/@relation\(([^)]*)\)/g)) {
      const args = rel[1];
      if (!args.match(/fields:\s*\[/) || !args.match(/references:\s*\[/)) continue;
      const before = m.body.slice(0, rel.index ?? 0);
      const fieldMatches = Array.from(before.matchAll(/^\s*(\w+)\s+(\w+)/gm));
      const lastField = fieldMatches[fieldMatches.length - 1];
      if (!lastField) continue;
      const parentTable = modelToTable.get(lastField[2]);
      if (!parentTable) continue;
      edges.push({ child: m.table, parent: parentTable });
    }
  }
  return edges.filter(
    (e, i, arr) => arr.findIndex((x) => x.child === e.child && x.parent === e.parent) === i,
  );
}

const models = parseSchemaModels(schemaSource);
const allTables = models.map((m) => m.table).sort();
const schemaEdges = parseSchemaForeignKeyEdges(models);
const resettableTables = DATA_RESET_RESETTABLE_TABLES;
const hardTables = DATA_RESET_HARD_PROTECTED_TABLES.map((t) => t.name);

describe('数据重置表分类覆盖（schema.prisma 解析）', () => {
  it('能解析出 schema 模型与表（防正则失效导致假绿）', () => {
    expect(models.length).toBeGreaterThanOrEqual(100);
    expect(allTables).toContain('admins');
    expect(allTables).toContain('orders');
    expect(allTables).toContain('profit_sharing_ledgers');
    expect(schemaEdges.length).toBeGreaterThanOrEqual(60);
  });

  it('每张表恰好被归入可重置分组或硬保护清单之一', () => {
    const classified = [...resettableTables, ...hardTables];
    const counts = new Map<string, number>();
    for (const t of classified) counts.set(t, (counts.get(t) ?? 0) + 1);

    const duplicated = [...counts.entries()].filter(([, c]) => c > 1).map(([t]) => t);
    expect(duplicated).toEqual([]);

    const unclassified = allTables.filter((t) => !counts.has(t));
    expect(unclassified).toEqual([]);

    const stale = classified.filter((t) => !allTables.includes(t));
    expect(stale).toEqual([]);
  });

  it('硬保护清单包含全部凭据/权限/配置类核心表', () => {
    for (const name of [
      'admins',
      'roles',
      'permissions',
      'admin_roles',
      'role_permissions',
      'admin_refresh_tokens',
      'system_settings',
      'wecom_configs',
      'llm_configs',
      'agent_profiles',
      'merchants',
      'merchant_applyments',
    ]) {
      expect(hardTables, name).toContain(name);
    }
  });

  it('预设测试业务表 = test 分组的全部表，且不属于硬保护', () => {
    const testGroup = DATA_RESET_GROUPS.find((g) => g.key === 'test');
    expect(testGroup).toBeDefined();
    expect(DATA_RESET_PRESET_TEST_TABLES).toEqual(testGroup!.tables.map((t) => t.name));
    expect(DATA_RESET_PRESET_TEST_TABLES.length).toBeGreaterThan(30);
    for (const name of DATA_RESET_PRESET_TEST_TABLES) {
      expect(DATA_RESET_TABLE_GROUP[name]).toBe('test');
      expect(hardTables).not.toContain(name);
    }
  });

  it('「测试业务数据」分组对真实外键闭合：引用测试表的表也必须在测试分组内', () => {
    const testSet = new Set(DATA_RESET_PRESET_TEST_TABLES);
    const violations = schemaEdges
      .filter((e) => testSet.has(e.parent) && !testSet.has(e.child))
      .map((e) => `${e.child} -> ${e.parent}`);
    expect(violations).toEqual([]);
  });

  it('用 schema 真实外键计算测试预设闭包，无缺表 / 硬保护 / 未知表', () => {
    const closure = computeDataResetClosure(DATA_RESET_PRESET_TEST_TABLES, schemaEdges);
    expect(closure.missingTables).toEqual([]);
    expect(closure.hardProtectedTables).toEqual([]);
    expect(closure.unknownTables).toEqual([]);
    expect(closure.requiredTables).toEqual(DATA_RESET_PRESET_TEST_TABLES);
  });
});
