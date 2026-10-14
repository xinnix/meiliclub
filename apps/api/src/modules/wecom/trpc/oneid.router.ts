import { permissionProcedure, router } from '../../../trpc/trpc';

/**
 * OneID 归并率报表（只读）：unionid + 手机号双通道归并的覆盖情况一览。
 * 归并明细在 Contact 列表（userId 关联列），这里只出聚合水位，供运营观测归并率趋势。
 */
export const oneidRouter = router({
  stats: permissionProcedure('contact', 'read').query(async ({ ctx }) => {
    const [
      totalContacts,
      contactsMerged,
      withUnionid,
      withPhone,
      totalUsers,
      usersWithPhone,
      usersWithUnionid,
    ] = await Promise.all([
      ctx.prisma.contact.count(),
      ctx.prisma.contact.count({ where: { userId: { not: null } } }),
      ctx.prisma.contact.count({ where: { unionId: { not: null } } }),
      ctx.prisma.contact.count({ where: { phone: { not: null } } }),
      ctx.prisma.user.count(),
      ctx.prisma.user.count({ where: { phone: { not: null } } }),
      ctx.prisma.user.count({ where: { unionid: { not: null } } }),
    ]);

    return {
      totalContacts,
      contactsMerged,
      /** 归并率 = 已关联小程序用户的 Contact 占比（北极星：越高则画像/记忆按人聚合越完整） */
      mergeRate: totalContacts > 0 ? Math.round((contactsMerged / totalContacts) * 1000) / 10 : 0,
      contacts: { withUnionid, withPhone },
      users: { total: totalUsers, withPhone: usersWithPhone, withUnionid: usersWithUnionid },
    };
  }),
});
