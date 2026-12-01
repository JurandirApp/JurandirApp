# Conta dividida flexível — Etapa 1 (servidor + dados) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O servidor aceita contas divididas em valores livres ou por item, dá a cada parte um link público e cobra cada parte pelo método que quem paga escolher (Pix, crédito, débito, Google/Apple Pay), confirmando o pedido quando todas caem.

**Architecture:** Amplia o `SplitShare` existente (abordagem A). Regras puras (planejamento das partes, validação, código do link) ficam em `lib/domain/split-plan.ts`; acesso a banco e cobrança por parte em `lib/db/split.ts`, reaproveitando os providers (`createPixCharge`, `createCardTokenPayment`, `createWalletPayment`) e a reconciliação existente (`reconcileOrder` → `reconcileSplitShares`). As cobranças das partes no modo novo são **sob demanda** (quando quem paga escolhe o método); o formato antigo (partes iguais, Pix na criação) continua igual para apps antigos.

**Tech Stack:** Next.js 16 (route handlers), Prisma/Neon, zod, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md`

## Global Constraints

- Banco: **só alterações aditivas** (colunas novas anuláveis), aplicadas via SQL no Neon antes do deploy; nunca `prisma db push`.
- 2 a 8 partes; **mínimo R$ 5,00 por parte**; soma das partes = `total` do pedido **exato em centavos**.
- Taxa do Jurandir por parte = `splitPlatformFee(platformFee, amounts)` (já existe; resto na última).
- Código do link: 6 caracteres do alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (sem 0/O/1/I), único.
- Referência de cobrança da parte: `${order.code}-P${personIndex + 1}` (mesma de hoje).
- Payload antigo `payment: { kind: "split", shares: [{ method }] }` (sem `amount`/`items`) mantém exatamente o comportamento atual.
- Tuna: nunca logar corpo cru; reaproveitar `tunaSafeMessage`/`tunaErrorDiagnostics` e o DiagEvent `pay_fail`.
- Prazo/“pagar o que falta”/estorno **não** entram nesta etapa (Etapa 4), mas as colunas `splitDeadline`/`splitGraceUntil` já são criadas e preenchidas (`createdAt + 20 min` / `+ 30 min`).

## Review Focus

1. Dois celulares pagando a MESMA parte ao mesmo tempo → só uma cobrança; o outro recebe "parte já em pagamento/paga" (teste em Task 5).
2. Valores com centavos que não fecham (ex.: R$ 100 em 3 partes digitadas 33,33/33,33/33,33) → recusa com "soma não bate", nunca arredonda escondido (Task 2).
3. Parte paga + dono tentando editar valores → recusado (Task 6).
4. Por item com quantidade > 1 repartida por unidade (2 chopes, 1 pra cada) → valores corretos e todas as unidades atribuídas (Task 2).
5. Cobrança de cartão recusada numa parte → parte volta a ficar disponível (trava liberada) e pode tentar outro método (Task 5).

---

### Task 1: Colunas novas (schema + SQL)

**Files:**
- Modify: `prisma/schema.prisma` (models `SplitShare`, `Order`)
- Create: `docs/migrations/2026-12-01-conta-dividida-flexivel.sql`

**Interfaces:**
- Produces (Prisma): `SplitShare.label String?`, `SplitShare.code String? @unique`, `SplitShare.items Json?`, `SplitShare.platformFee Decimal? @db.Decimal(10,2)`, `SplitShare.payingUntil DateTime?`, `SplitShare.cardMask String?`, `SplitShare.refundedAt DateTime?`, `SplitShare.refundStatus String?`; `Order.splitMode String?`, `Order.splitOwnerTokenHash String?`, `Order.splitDeadline DateTime?`, `Order.splitGraceUntil DateTime?`.

- [ ] **Step 1:** Adicionar os campos acima ao schema (comentário curto em cada um explicando o uso).
- [ ] **Step 2:** Escrever o SQL aditivo (`ALTER TABLE "SplitShare" ADD COLUMN IF NOT EXISTS ...`, `CREATE UNIQUE INDEX IF NOT EXISTS "SplitShare_code_key" ON "SplitShare"("code")`, idem `Order`).
- [ ] **Step 3:** `npx prisma generate` e `npx tsc --noEmit -p .` → sem erros.
- [ ] **Step 4:** Aplicar o SQL no Neon pelo endpoint HTTPS (mesmo método de `qrTent`/`webPush`) e conferir as colunas em `information_schema.columns`.
- [ ] **Step 5:** Commit `feat(split): colunas da conta dividida flexivel (aditivo)`.

### Task 2: Regras puras — planejar as partes

**Files:**
- Create: `lib/domain/split-plan.ts`
- Test: `tests/domain/split-plan.test.ts`

**Interfaces:**
- Produces:
  - `type SplitMode = "EQUAL" | "AMOUNTS" | "ITEMS"`
  - `type ItemUnit = { itemIndex: number; units: number }` (índice em `items[]` do pedido; `units` ≤ qty)
  - `type SharePlanInput = { label?: string; amount?: number; items?: ItemUnit[] }`
  - `planSplit(args: { mode: SplitMode; total: number; subtotal: number; items: { qty: number; unitPrice: number }[]; shares: SharePlanInput[] }): { ok: true; amounts: number[] } | { ok: false; error: SplitPlanError }`
  - `type SplitPlanError = "count" | "sum" | "min" | "itemsUnassigned" | "itemsOver" | "itemsMissing"`
  - `MIN_SHARE = 5`, `MAX_SHARES = 8`
  - `newShareCode(rand?: () => number): string`
- Regra ITEMS: valor da parte = soma(unitPrice × units dos seus itens) × (total / subtotal), centavos com resto na última parte (taxas rateadas proporcionalmente).

- [ ] **Step 1: Testes que falham**

```ts
expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: [], shares: [{ amount: 15 }, { amount: 25 }, { amount: 20 }, { amount: 40 }] })).toEqual({ ok: true, amounts: [15, 25, 20, 40] });
expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: [], shares: [{ amount: 33.33 }, { amount: 33.33 }, { amount: 33.33 }] })).toEqual({ ok: false, error: "sum" });
expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: [], shares: [{ amount: 96 }, { amount: 4 }] })).toEqual({ ok: false, error: "min" });
expect(planSplit({ mode: "EQUAL", total: 100, subtotal: 100, items: [], shares: [{}, {}, {}] })).toEqual({ ok: true, amounts: [33.33, 33.33, 33.34] });
expect(planSplit({ mode: "AMOUNTS", total: 100, subtotal: 100, items: [], shares: [{ amount: 100 }] })).toEqual({ ok: false, error: "count" });
// por item: 2 chopes de 10 (repartidos) + porção 30; total com taxa = 55 (subtotal 50)
const items = [{ qty: 2, unitPrice: 10 }, { qty: 1, unitPrice: 30 }];
expect(planSplit({ mode: "ITEMS", total: 55, subtotal: 50, items, shares: [{ items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] }, { items: [{ itemIndex: 0, units: 1 }] }] })).toEqual({ ok: true, amounts: [44, 11] });
expect(planSplit({ mode: "ITEMS", total: 55, subtotal: 50, items, shares: [{ items: [{ itemIndex: 0, units: 1 }] }, { items: [{ itemIndex: 1, units: 1 }] }] })).toEqual({ ok: false, error: "itemsUnassigned" });
expect(planSplit({ mode: "ITEMS", total: 55, subtotal: 50, items, shares: [{ items: [{ itemIndex: 0, units: 2 }, { itemIndex: 1, units: 1 }] }, { items: [{ itemIndex: 0, units: 1 }] }] })).toEqual({ ok: false, error: "itemsOver" });
expect(newShareCode(() => 0)).toBe("AAAAAA");
expect(newShareCode()).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
```

- [ ] **Step 2:** `npx vitest run tests/domain/split-plan.test.ts` → FAIL (módulo não existe).
- [ ] **Step 3:** Implementar `lib/domain/split-plan.ts` (tudo em centavos; `EQUAL` reaproveita `splitShares` de `lib/domain/pricing.ts`).
- [ ] **Step 4:** Rodar o teste → PASS.
- [ ] **Step 5:** Commit `feat(split): planejamento das partes (valores livres, por item, igual)`.

### Task 3: Payload do pedido (validação) + criação do pedido

**Files:**
- Modify: `lib/validation.ts` (ramo `kind: "split"`)
- Modify: `lib/db/orders.ts` (`createOrder`)
- Test: `tests/app/split-flex-order.test.ts` (mesmo padrão de mocks de `tests/app/split-fee-order.test.ts`)

**Interfaces:**
- Consumes: `planSplit`, `newShareCode` (Task 2); `splitPlatformFee` (pricing).
- Produces:
  - Payload novo: `payment: { kind: "split"; mode: "EQUAL"|"AMOUNTS"|"ITEMS"; shares: { label?: string; amount?: number; items?: { itemIndex: number; units: number }[] }[] }` (`label` ≤ 30, `amount` > 0). Sem `mode` = formato antigo.
  - `createOrder(input)` passa a devolver também `splitOwnerToken?: string` (texto puro, só na resposta; no banco vai `sha256` em `splitOwnerTokenHash`).
  - Modo novo: partes criadas com `amount`, `platformFee` (fatia), `label`, `items` (Json), `code` (único; até 5 tentativas em colisão), **sem cobrança**; `Order.splitMode`, `splitDeadline = now+20min`, `splitGraceUntil = now+30min`. Plano inválido → `OrderError("split_<erro>")` (HTTP 422 nas rotas).

- [ ] **Step 1: Testes que falham**
  - `modo AMOUNTS cria 4 partes com valores 15/25/20/40, códigos de 6 letras distintos, nenhuma createPixCharge chamada, platformFee das partes soma o do pedido`.
  - `modo ITEMS grava items de cada parte`.
  - `soma errada → rejeita com OrderError "split_sum" e não cria pedido`.
  - `payload antigo (sem mode) segue criando Pix por parte (createPixCharge chamado N vezes)` — o teste existente de `split-fee-order` continua passando.
  - `resposta traz splitOwnerToken e o banco guarda só o hash (≠ token)`.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3:** Implementar (zod: `mode` opcional; quando presente, `shares[].method` some; ramo de criação separado em função `createSplitShares(...)` dentro de `orders.ts`).
- [ ] **Step 4:** `npx vitest run tests/app/split-flex-order.test.ts tests/app/split-fee-order.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(split): pedido com partes livres/por item, codigo por parte e token do dono`.

### Task 4: Visão pública da parte

**Files:**
- Create: `lib/db/split.ts`
- Create: `app/api/public/split/[code]/route.ts` (GET, CORS como as demais rotas públicas)
- Test: `tests/db/split-view.test.ts`

**Interfaces:**
- Produces: `getShareView(code: string): Promise<ShareView | null>` com
  `type ShareView = { code: string; label: string | null; personIndex: number; amount: number; paid: boolean; inPayment: boolean; items: { name: string; units: number; unitPrice: number }[]; order: { code: string; status: string; total: number; paidCount: number; shareCount: number; remaining: number; deadline: string | null }; est: { name: string; slug: string; logo: string | null }; methods: { pix: boolean; credit: boolean; debit: boolean; googlePay: boolean; applePay: boolean } }`.
  - `methods` vem da mesma prontidão de gateways que o checkout usa hoje (função existente do payload público do bar).
  - Nunca expõe nome/telefone de quem abriu, nem tokens.

- [ ] **Step 1: Testes que falham** — `código inexistente → null`; `parte por item lista nomes/unidades a partir dos itens do pedido`; `andamento: paidCount/shareCount/remaining corretos`; `inPayment true quando payingUntil > agora`.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** PASS. 
- [ ] **Step 5:** Commit `feat(split): visao publica da parte (GET /api/public/split/[code])`.

### Task 5: Pagar uma parte (Pix, cartão, carteira) com trava anti-duplicidade

**Files:**
- Modify: `lib/db/split.ts`
- Create: `app/api/public/split/[code]/pay/route.ts` (POST)
- Test: `tests/db/split-pay.test.ts`

**Interfaces:**
- Consumes: providers de `@/lib/payments` (`getProvider`, `getProviderByName`, `resolveGateway`, `resolveWalletGateway`), `reconcileOrder` (`lib/db/payments.ts`), `tunaErrorDiagnostics`.
- Produces: `payShareByCode(code: string, input: SharePayInput): Promise<SharePayResult>`
  - `type SharePayInput = { method: "pix" } | { method: "credit" | "debit"; cardToken: string; installments?: number; customerDocument?: string; tuna?: CardTokenPaymentInput["tuna"]; client?: PaymentClientInfo } | { method: "google_pay" | "apple_pay"; token: string; funding?: "credit" | "debit"; deviceSessionId?: string; client?: PaymentClientInfo }`
  - `type SharePayResult = { status: "paid" | "pending" | "failed"; statusDetail?: string; pix?: { payload: string; qrImage: string }; challenge?: CardPaymentResult["challenge"]; error?: "notFound" | "alreadyPaid" | "inPayment" | "closed" }`
  - Trava: `updateMany({ where: { code, paid: false, OR: [{ payingUntil: null }, { payingUntil: { lt: now } }] }, data: { payingUntil: now + 3 min } })`; `count === 0` → `inPayment`/`alreadyPaid`. Pix mantém a trava até o vencimento do QR (15 min) para não gerar 2º QR; se a parte já tem Pix válido, devolve o mesmo QR em vez de criar outro.
  - Cobrança com `reference = ${order.code}-P${n}`, `total = share.amount`, `platformFee = share.platformFee`; grava `provider`, `gatewayChargeId`, `method`, `cardMask`.
  - `paid` → `reconcileOrder(order.id)` (confirma a parte e, se for a última, manda pra produção). `failed` (4xx definitivo) → limpa `payingUntil` e registra `pay_fail` como o fluxo de cartão. Incerto (5xx/rede) → `pending`, trava mantida.
  - Pedido fora de `AWAITING_PAYMENT` → `closed`.

- [ ] **Step 1: Testes que falham**
  - `duas chamadas simultâneas na mesma parte → só uma chega no provider; a outra recebe error "inPayment"`.
  - `Pix: cria cobrança com valor e fatia da parte e referência PED-X-P2; segunda chamada devolve o MESMO QR sem nova cobrança`.
  - `cartão aprovado → reconcileOrder chamado; parte gravada com gatewayChargeId`.
  - `cartão recusado (TunaError 4xx) → status failed, payingUntil limpo, DiagEvent pay_fail gravado`.
  - `parte já paga → error "alreadyPaid", provider não chamado`.
  - `débito com desafio 3DS → devolve challenge e status pending`.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar `payShareByCode` + rota (rota: valida corpo com zod, extrai IP/UA como a rota `orders/card`, 404/409/422 conforme `error`). **Step 4:** PASS + suíte completa `npx vitest run`.
- [ ] **Step 5:** Commit `feat(split): pagar parte por Pix/cartao/carteira com trava anti-duplicidade`.

### Task 6: Dono edita os valores antes de qualquer pagamento

**Files:**
- Modify: `lib/db/split.ts`
- Create: `app/api/public/split/order/[orderId]/route.ts` (PATCH)
- Test: `tests/db/split-edit.test.ts`

**Interfaces:**
- Consumes: `planSplit` (Task 2), `splitPlatformFee`.
- Produces: `editSplitShares(orderId: string, ownerToken: string, shares: SharePlanInput[]): Promise<{ ok: true } | { ok: false; error: "forbidden" | "started" | SplitPlanError }>`
  - Token conferido por `sha256(ownerToken) === order.splitOwnerTokenHash`.
  - Recusa `started` se qualquer parte tem `paid` ou `gatewayChargeId` ou `payingUntil` no futuro.
  - Mesma quantidade de partes ou diferente: recria partes (novos códigos para partes novas; mantém códigos das que continuam pelo `personIndex`).

- [ ] **Step 1: Testes que falham** — `token errado → forbidden`; `uma parte já paga → started`; `valores válidos → partes atualizadas e fatias recalculadas`; `soma errada → sum`.
- [ ] **Step 2–4:** FAIL → implementar → PASS.
- [ ] **Step 5:** Commit `feat(split): dono edita valores antes do primeiro pagamento`.

### Task 7: Fechamento da etapa

- [ ] **Step 1:** `npx tsc --noEmit -p .`, `npx eslint lib/domain/split-plan.ts lib/db/split.ts app/api/public/split`, `npx vitest run` → tudo limpo.
- [ ] **Step 2:** Teste manual pela API no **Leo Teste** (produção Tuna, valores de R$ 5): criar pedido AMOUNTS 2 partes → GET de cada código → pagar parte 1 por Pix (ver QR) e parte 2 por crédito → pedido vira `IN_PRODUCTION`. Somente com o ok do usuário (é cobrança real).
- [ ] **Step 3:** Pedir "pode publicar"; aplicar SQL antes; push para `main`.
