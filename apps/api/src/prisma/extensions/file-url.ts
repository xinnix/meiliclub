import { Prisma } from '@meiliclub/database';
import { stripFileUrlsDeep } from '../../shared/utils/file-url';

/**
 * 写入入口规范化：把白名单图片字段的完整 URL 剥离为相对路径落库
 * （幂等：非本域 URL 原样放行，覆盖企微同步等外部写入）
 *
 * 注意：只覆盖走 extended client 的写入（tRPC ctx）。
 * REST service 直接注入的 PrismaService 不经过本扩展（见 auth.service updateUserProfile 的显式 strip）。
 */
export function fileUrlStripExtension(getServerUrl: () => string) {
  const strip = (data: unknown) => stripFileUrlsDeep(data, getServerUrl());

  return Prisma.defineExtension({
    name: 'fileUrlStrip',
    query: {
      $allModels: {
        async create({ args, query }) {
          if (args.data) strip(args.data);
          return query(args);
        },
        async createMany({ args, query }) {
          if (args.data) strip(args.data);
          return query(args);
        },
        async update({ args, query }) {
          if (args.data) strip(args.data);
          return query(args);
        },
        async updateMany({ args, query }) {
          if (args.data) strip(args.data);
          return query(args);
        },
        async upsert({ args, query }) {
          if (args.create) strip(args.create);
          if (args.update) strip(args.update);
          return query(args);
        },
      },
    },
  });
}
