-- 分账手续费：记账流水快照手续费率与手续费金额（存量流水默认 0，不重算历史）
-- 幂等，可重复执行。

ALTER TABLE "profit_sharing_ledgers"
  ADD COLUMN IF NOT EXISTS "fee_rate_bps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "fee_amount_fen" INTEGER NOT NULL DEFAULT 0;
