-- Débito NA carteira (Apple Pay / Google Pay) com gateway próprio.
-- Null = carteira só no crédito. Aditivo; bares que hoje têm a carteira na Tuna
-- (único gateway com débito de carteira) mantêm o débito na Tuna.
ALTER TABLE "Establishment" ADD COLUMN IF NOT EXISTS "gatewayApplePayDebit" "PaymentProvider";
ALTER TABLE "Establishment" ADD COLUMN IF NOT EXISTS "gatewayGooglePayDebit" "PaymentProvider";
UPDATE "Establishment" SET "gatewayApplePayDebit" = 'TUNA' WHERE "gatewayApplePay" = 'TUNA' AND "gatewayApplePayDebit" IS NULL;
UPDATE "Establishment" SET "gatewayGooglePayDebit" = 'TUNA' WHERE "gatewayGooglePay" = 'TUNA' AND "gatewayGooglePayDebit" IS NULL;
