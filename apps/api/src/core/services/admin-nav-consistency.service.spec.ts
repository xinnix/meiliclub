import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN_NAV_PERMISSIONS, GRANT_PERMISSIONS } from '@meiliclub/shared';
import { AdminNavConsistencyService } from './admin-nav-consistency.service';
import type { PrismaService } from '../../prisma/prisma.service';

function makeService(rows: Array<{ resource: string; action: string }>) {
  const prisma = {
    permission: {
      findMany: vi.fn().mockResolvedValue(rows),
    },
  } as unknown as PrismaService;
  return new AdminNavConsistencyService(prisma);
}

describe('AdminNavConsistencyService', () => {
  it('按 ADMIN_NAV_PERMISSIONS ∪ GRANT_PERMISSIONS 拆分写入 DB 后双向零漂移', async () => {
    const declared = Array.from(new Set([...ADMIN_NAV_PERMISSIONS, ...GRANT_PERMISSIONS]));
    const seededRows = declared.map((perm) => {
      const idx = perm.lastIndexOf(':');
      return { resource: perm.slice(0, idx), action: perm.slice(idx + 1) };
    });

    const service = makeService(seededRows);
    const result = await service.check();
    expect(result).toEqual({ missing: [], zombie: [] });
  });

  it('能检出缺失权限与僵尸权限（如已废弃的 wecom_config:*）', async () => {
    const declared = Array.from(new Set([...ADMIN_NAV_PERMISSIONS, ...GRANT_PERMISSIONS]));
    const rows = declared
      .filter((p) => p !== 'merchant:read' && p !== 'contacttag:review')
      .map((perm) => {
        const idx = perm.lastIndexOf(':');
        return { resource: perm.slice(0, idx), action: perm.slice(idx + 1) };
      });
    rows.push({ resource: 'wecom_config', action: 'read' });

    const service = makeService(rows);
    const result = await service.check();
    expect(result.missing).toEqual(['contacttag:review', 'merchant:read']);
    expect(result.zombie).toEqual(['wecom_config:read']);
  });

  it('infra/database/prisma/seed.ts 直接消费 shared 权限清单且不写入 wecom_config 僵尸项', () => {
    const candidates = [
      resolve(process.cwd(), 'infra/database/prisma/seed.ts'),
      resolve(process.cwd(), '../../infra/database/prisma/seed.ts'),
    ];
    const seedPath = candidates.find((p) => existsSync(p));
    expect(seedPath, '找不到 infra/database/prisma/seed.ts').toBeDefined();

    const seedSource = readFileSync(seedPath!, 'utf8');
    expect(seedSource).toContain('ADMIN_NAV_PERMISSIONS');
    expect(seedSource).toContain('GRANT_PERMISSIONS');
    expect(seedSource).not.toMatch(/resource:\s*['"]wecom_config['"]/);
  });
});
