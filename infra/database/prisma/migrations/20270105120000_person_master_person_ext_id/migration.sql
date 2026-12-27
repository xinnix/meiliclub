-- 2027-01-05 人员主档批 2：meiliclub 三表追加 mono person 映射列（person_ext_id）
-- 幂等、可重复执行；只增可空列与普通索引，不改旧字段/旧主键。
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "person_ext_id" INTEGER;
CREATE INDEX IF NOT EXISTS "employees_person_ext_id_idx" ON "employees"("person_ext_id");
ALTER TABLE "channel_store_staff" ADD COLUMN IF NOT EXISTS "person_ext_id" INTEGER;
CREATE INDEX IF NOT EXISTS "channel_store_staff_person_ext_id_idx" ON "channel_store_staff"("person_ext_id");
ALTER TABLE "staff_accounts" ADD COLUMN IF NOT EXISTS "person_ext_id" INTEGER;
CREATE INDEX IF NOT EXISTS "staff_accounts_person_ext_id_idx" ON "staff_accounts"("person_ext_id");
