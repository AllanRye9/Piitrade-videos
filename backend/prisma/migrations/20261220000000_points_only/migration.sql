-- Points-only rewards: remove the mobile-money payment system, the legacy cash payout ledger and the cash commission.
-- Promotions are now bought with points alone.
--
-- DESTRUCTIVE: this drops "MomoPayment", "MomoPaymentEvent" and "PayoutEntry" and their rows. If any real payments or
-- payouts exist, export them first (Admin -> Payments -> Export CSV, or pg_dump of those tables) and keep them for accounting.

DROP TABLE IF EXISTS "MomoPaymentEvent";
DROP TABLE IF EXISTS "MomoPayment";
DROP TABLE IF EXISTS "PayoutEntry";

ALTER TABLE "Site" DROP COLUMN IF EXISTS "commissionPct";
ALTER TABLE "PromotionPackage" DROP COLUMN IF EXISTS "feeUgx";
ALTER TABLE "PromotionApplication" DROP COLUMN IF EXISTS "feeUgx";

-- A package or application that used to be "pay UGX, points optional" and had no points price would now be free.
-- Give such packages a points price so nothing becomes free by accident (admins can change it in Admin -> Promotions).
UPDATE "PromotionPackage" SET "pointsCost" = 100 WHERE "pointsCost" = 0 AND "active" = true;

-- Old payment methods on finished applications read as plain "points" history.
UPDATE "PromotionApplication" SET "paidWith" = 'points' WHERE "paidWith" IN ('momo', 'manual');

-- Remove the retired switches and permissions from stored settings and admin roles.
UPDATE "AppSetting" SET "value" = ("value"::jsonb #- '{promotions,mtn}' #- '{promotions,airtel}' #- '{promotions,allowPoints}')::text
  WHERE "key" = 'site' AND "value" LIKE '%"promotions"%';

UPDATE "AdminUser" SET "permissions" = array_remove(array_remove(array_remove(array_remove("permissions", 'payouts.view'), 'payouts.manage'), 'payments.view'), 'payments.manage');
