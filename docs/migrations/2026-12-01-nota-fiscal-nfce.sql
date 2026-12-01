-- Nota fiscal (NFC-e) — Fase 1 da emissão automática, entra DESLIGADA
-- (fiscalMode = OFF para todos). Só acréscimos; idempotente.

DO $$ BEGIN CREATE TYPE "FiscalMode" AS ENUM ('AUTO_ON_PRINT', 'MANUAL', 'OFF'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "FiscalEnv" AS ENUM ('HOMOLOGACAO', 'PRODUCAO'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "FiscalDocStatus" AS ENUM ('QUEUED', 'PROCESSING', 'AUTHORIZED', 'REJECTED', 'ERROR'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE "PrintJobKind" ADD VALUE IF NOT EXISTS 'FISCAL';

ALTER TABLE "Establishment"
  ADD COLUMN IF NOT EXISTS "cnpj" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalCity" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalCsc" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalCscId" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalDistrict" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalEnv" "FiscalEnv" NOT NULL DEFAULT 'HOMOLOGACAO',
  ADD COLUMN IF NOT EXISTS "fiscalMode" "FiscalMode" NOT NULL DEFAULT 'OFF',
  ADD COLUMN IF NOT EXISTS "fiscalNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalStreet" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalUf" TEXT,
  ADD COLUMN IF NOT EXISTS "fiscalZip" TEXT,
  ADD COLUMN IF NOT EXISTS "focusToken" TEXT,
  ADD COLUMN IF NOT EXISTS "ie" TEXT,
  ADD COLUMN IF NOT EXISTS "nfceSerie" INTEGER,
  ADD COLUMN IF NOT EXISTS "regimeTributario" TEXT;

ALTER TABLE "MenuItem"
  ADD COLUMN IF NOT EXISTS "cClassTrib" TEXT,
  ADD COLUMN IF NOT EXISTS "cest" TEXT,
  ADD COLUMN IF NOT EXISTS "cfop" TEXT,
  ADD COLUMN IF NOT EXISTS "csosnIcms" TEXT,
  ADD COLUMN IF NOT EXISTS "cstIcms" TEXT,
  ADD COLUMN IF NOT EXISTS "ncm" TEXT,
  ADD COLUMN IF NOT EXISTS "origem" TEXT,
  ADD COLUMN IF NOT EXISTS "unidadeComercial" TEXT DEFAULT 'UN';

CREATE TABLE IF NOT EXISTS "FiscalDocument" (
  "id" TEXT NOT NULL,
  "establishmentId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "ref" TEXT NOT NULL,
  "model" INTEGER NOT NULL DEFAULT 65,
  "status" "FiscalDocStatus" NOT NULL DEFAULT 'QUEUED',
  "env" "FiscalEnv" NOT NULL,
  "numero" INTEGER,
  "serie" INTEGER,
  "chave" TEXT,
  "protocolo" TEXT,
  "xmlUrl" TEXT,
  "danfeUrl" TEXT,
  "qrcodeUrl" TEXT,
  "rejeicao" TEXT,
  "providerRaw" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalDocument_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "FiscalDocument_orderId_key" ON "FiscalDocument"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "FiscalDocument_ref_key" ON "FiscalDocument"("ref");
CREATE INDEX IF NOT EXISTS "FiscalDocument_establishmentId_status_idx" ON "FiscalDocument"("establishmentId", "status");
DO $$ BEGIN ALTER TABLE "FiscalDocument" ADD CONSTRAINT "FiscalDocument_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "FiscalDocument" ADD CONSTRAINT "FiscalDocument_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
