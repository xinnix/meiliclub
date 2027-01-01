import { router, protectedProcedure, getMasterDataGuardService } from '../../trpc/trpc';

/** 主数据托管模式只读查询（前端按域禁用按钮/字段用；与后端 guard 同口径、即时生效） */
export const masterdataRouter = router({
  mode: protectedProcedure.query(() => getMasterDataGuardService().getAllModes()),
});
