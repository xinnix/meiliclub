import { describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsModule } from './settings.module';
import { SettingsService } from './settings.service';
import { EmployeeService } from '../employee/services/employee.service';
import { ContactWayService } from '../wecom/services/contact-way.service';
import { WecomApiService } from '../wecom/services/wecom-api.service';

describe('SettingsService DI 单例与热更新', () => {
  it('保存平台参数后，DI 注入的 EmployeeService 立即读到新值（读到旧值 = 多实例缓存回归）', async () => {
    const rows = new Map<string, { key: string; value: string; isSecret: boolean; group: string }>([
      [
        'WX_WORK_STAFF_DEPARTMENT_ID',
        { key: 'WX_WORK_STAFF_DEPARTMENT_ID', value: '3', isSecret: false, group: 'wecom' },
      ],
    ]);
    const prisma = {
      systemSetting: {
        findMany: async () => [...rows.values()],
        upsert: async ({ where, update }: any) => {
          rows.set(where.key, {
            key: where.key,
            value: update.value,
            isSecret: update.isSecret,
            group: update.group,
          });
          return rows.get(where.key);
        },
        deleteMany: async () => ({ count: 0 }),
      },
      $transaction: async (ops: Promise<any>[]) => Promise.all(ops),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, SettingsModule],
      providers: [
        EmployeeService,
        { provide: ContactWayService, useValue: {} },
        { provide: WecomApiService, useValue: {} },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    const settings = moduleRef.select(SettingsModule).get(SettingsService, { strict: true });
    expect(moduleRef.get(SettingsService)).toBe(settings);
    await settings.reload();

    const employee = moduleRef.get(EmployeeService) as unknown as { settings: SettingsService };
    expect(employee.settings).toBe(settings);
    expect(employee.settings.get('WX_WORK_STAFF_DEPARTMENT_ID')).toBe('3');

    await settings.setMany('wecom', { WX_WORK_STAFF_DEPARTMENT_ID: '4' });
    expect(employee.settings.get('WX_WORK_STAFF_DEPARTMENT_ID')).toBe('4');
  });
});
