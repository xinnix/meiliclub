import { z } from 'zod';
import {
  CreateWelcomeGiftPackSchema,
  UpdateWelcomeGiftPackSchema,
  WelcomeGiftPackStatusSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getWelcomeGiftService } from '../../../trpc/trpc';

export const welcomeGiftRouter = router({
  list: permissionProcedure('welcomeGift', 'read')
    .input(
      z
        .object({
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(100).optional(),
          status: WelcomeGiftPackStatusSchema.optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getWelcomeGiftService().list(input)),

  getOne: permissionProcedure('welcomeGift', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(({ input }) => getWelcomeGiftService().getOne(input.id)),

  create: permissionProcedure('welcomeGift', 'create')
    .input(z.object({ data: CreateWelcomeGiftPackSchema }))
    .mutation(({ input }) => getWelcomeGiftService().create(input.data)),

  update: permissionProcedure('welcomeGift', 'update')
    .input(z.object({ id: z.string().min(1), data: UpdateWelcomeGiftPackSchema }))
    .mutation(({ input }) => getWelcomeGiftService().update(input.id, input.data)),

  setStatus: permissionProcedure('welcomeGift', 'update')
    .input(z.object({ id: z.string().min(1), status: WelcomeGiftPackStatusSchema }))
    .mutation(({ input }) => getWelcomeGiftService().setStatus(input.id, input.status)),

  delete: permissionProcedure('welcomeGift', 'delete')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(({ input }) => getWelcomeGiftService().remove(input.id)),

  claims: permissionProcedure('welcomeGift', 'read')
    .input(
      z
        .object({
          packId: z.string().optional(),
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(100).optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(({ input }) => getWelcomeGiftService().listClaims(input ?? {})),
});
