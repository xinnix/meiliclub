import { z } from 'zod';
import { protectedProcedure, router, getSettingsService } from '../../../trpc/trpc';
import { TRPCError } from '@trpc/server';

/**
 * Upload tRPC Router
 *
 * 文件上传路由，提供：
 * - getUploadCredentials: 询问上传通道 —— mode='server' 走服务端中转（local 存储），
 *   mode='oss' 携带直传凭证（阿里云 OSS）
 */
export const uploadRouter = router({
  /**
   * 询问上传通道（本地存储返回 mode='server'，不返回直传凭证）
   */
  getUploadCredentials: protectedProcedure
    .input(z.object({ type: z.string() }))
    .query(async ({ input, ctx }) => {
      const provider = getSettingsService().get('FILE_STORAGE_PROVIDER') ?? 'local';
      if (provider !== 'aliyun-oss') {
        return { mode: 'server' as const };
      }
      if (!ctx.fileStorage) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: '文件存储服务未初始化',
        });
      }

      const dirPath = `images/${input.type}`;
      const credentials = await ctx.fileStorage.getUploadCredentials(dirPath);
      return { ...credentials, mode: 'oss' as const };
    }),
});
