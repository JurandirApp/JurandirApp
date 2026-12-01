-- Relatório para nota fiscal (fase sem custo): marca "nota emitida" por pedido.
-- Aditivo e idempotente.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "invoiceIssuedAt" TIMESTAMP(3);
