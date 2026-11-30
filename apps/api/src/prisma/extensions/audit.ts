import { Prisma } from '@meiliclub/database';

let currentUserId: string | undefined;

export function setCurrentUserId(id: string | undefined) {
  currentUserId = id;
}

// audit 字段能力表：只对拥有对应字段的模型注入。给缺字段的模型注入会在 Prisma
// union 校验层炸出误导性的 Unknown argument（真凶是注入的字段本身，报错却指向
// 被 relation 覆盖的其他 FK——LiveCode/updatedById 事故的根源）。
// dmmf.datamodel 与生成产物同源，进程启动期同步可得。
const AUDIT_MODELS = (() => {
  const created = new Set<string>();
  const updated = new Set<string>();
  for (const m of Prisma.dmmf.datamodel.models) {
    if (m.fields.some((f) => f.name === 'createdById')) created.add(m.name);
    if (m.fields.some((f) => f.name === 'updatedById')) updated.add(m.name);
  }
  return { created, updated };
})();

export function auditExtension() {
  return Prisma.defineExtension({
    name: 'audit',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (currentUserId && model && args && 'data' in args) {
            const raw = (args as { data: unknown }).data;
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              const data = raw as Record<string, unknown>;
              if (operation === 'create') {
                if (AUDIT_MODELS.created.has(model)) data.createdById ??= currentUserId;
                if (AUDIT_MODELS.updated.has(model)) data.updatedById ??= currentUserId;
              } else if (operation === 'update') {
                if (AUDIT_MODELS.updated.has(model)) data.updatedById = currentUserId;
              }
            }
          }
          return query(args);
        },
      },
    },
  });
}
