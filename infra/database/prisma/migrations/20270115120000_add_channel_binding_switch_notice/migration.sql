-- 跨店扫美容师企微码：门店槽位随美容师切换（方案 C）后，小程序待展示给用户的提示时刻
-- 非空 = 有待用户查看的「本次切换消耗 1 次换绑」提示；用户 ack 后置空（只提示一次）
-- 幂等、可重复执行；只增可空列，不改旧字段。
ALTER TABLE "channel_bindings"
  ADD COLUMN IF NOT EXISTS "switch_notice_pending_at" TIMESTAMP(3);
