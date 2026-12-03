-- Conector MCP do estabelecimento (2026-12-02). Aditivo e idempotente.
-- CreateTable
CREATE TABLE IF NOT EXISTS "McpClient" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "redirectUris" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpClient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "McpAuthCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpAuthCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "McpConnection" (
    "id" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "prevRefreshHash" TEXT,
    "rotatedAt" TIMESTAMP(3),
    "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "McpConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "McpAuditLog" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "McpAuthCode_codeHash_key" ON "McpAuthCode"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "McpConnection_refreshHash_key" ON "McpConnection"("refreshHash");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "McpConnection_prevRefreshHash_key" ON "McpConnection"("prevRefreshHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "McpConnection_establishmentId_idx" ON "McpConnection"("establishmentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "McpAuditLog_connectionId_createdAt_idx" ON "McpAuditLog"("connectionId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "McpAuditLog_establishmentId_createdAt_idx" ON "McpAuditLog"("establishmentId", "createdAt");

-- AddForeignKey
DO $$ BEGIN ALTER TABLE "McpAuthCode" ADD CONSTRAINT "McpAuthCode_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "McpClient"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN ALTER TABLE "McpAuthCode" ADD CONSTRAINT "McpAuthCode_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN ALTER TABLE "McpConnection" ADD CONSTRAINT "McpConnection_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN ALTER TABLE "McpConnection" ADD CONSTRAINT "McpConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "McpClient"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN ALTER TABLE "McpAuditLog" ADD CONSTRAINT "McpAuditLog_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "McpConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Revisão final: instante da última rotação do refresh (janela de tolerância).
ALTER TABLE "McpConnection" ADD COLUMN IF NOT EXISTS "rotatedAt" TIMESTAMP(3);

-- Revisão final: tentativas erradas de login na tela de permissão.
CREATE TABLE IF NOT EXISTS "McpLoginAttempt" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpLoginAttempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "McpLoginAttempt_key_createdAt_idx" ON "McpLoginAttempt"("key", "createdAt");

-- Fase 4: convite de garçom (link onde o garçom define login/senha).
CREATE TABLE IF NOT EXISTS "WaiterInvite" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "establishmentId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaiterInvite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "WaiterInvite_tokenHash_key" ON "WaiterInvite"("tokenHash");
CREATE INDEX IF NOT EXISTS "WaiterInvite_establishmentId_idx" ON "WaiterInvite"("establishmentId");
DO $$ BEGIN
  ALTER TABLE "WaiterInvite" ADD CONSTRAINT "WaiterInvite_establishmentId_fkey" FOREIGN KEY ("establishmentId") REFERENCES "Establishment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "WaiterInvite" ADD CONSTRAINT "WaiterInvite_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "McpConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
