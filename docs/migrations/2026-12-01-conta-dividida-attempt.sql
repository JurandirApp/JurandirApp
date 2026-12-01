-- Conta dividida: tentativas numeradas por parte (referência PED-X-P<n>-R<k>).
-- Aditivo e idempotente.
ALTER TABLE "SplitShare" ADD COLUMN IF NOT EXISTS "attempt" INTEGER NOT NULL DEFAULT 0;
