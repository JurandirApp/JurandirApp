# Conta dividida flexível — Etapa 2 (site) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No site, quem abre a conta divide em valores livres ou por item, acompanha as partes com link + QR de cada uma, edita antes do primeiro pagamento, e quem recebe o link paga a sua parte em `/pagar/<código>` por Pix, crédito ou débito.

**Architecture:** Continua na branch `feat/conta-dividida` (Etapa 1, servidor, ainda não publicada). Task 1 corrige duas falhas da Etapa 1 que o site expõe (retentativa após recusa travada; referência da cobrança imprevisível, o que impede abrir a sessão de cartão da Tuna antes de cobrar). Task 2 dá ao cartão da parte a sessão Tuna e a consulta de desfecho (3DS). Tasks 3–6 são o site: regras puras do editor, editor no checkout, acompanhamento/edição, e a página da parte reaproveitando o `TunaCardModal`.

**Tech Stack:** Next.js 16 (app router, server actions), next-intl (pt/en/es), Prisma/Neon, Vitest (ambiente node — sem testes de componente), Tuna (tokenização no navegador).

**Spec:** `docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md` (§6.1, §6.3, §6.5, §6.6, §7 etapa 2). Plano anterior: `docs/superpowers/plans/2026-12-01-conta-dividida-etapa1-servidor.md`.

## Global Constraints

- Banco: só alterações aditivas, aplicadas pela API HTTPS SQL do Neon (porta 5432 bloqueada); nunca `prisma db push`.
- 2 a 8 partes; mínimo R$ 5 por parte; soma exata (valores) / todas as unidades com dono (itens) — a regra é `planSplit` (Etapa 1), o site nunca reimplementa.
- Valor da parte vem SEMPRE do servidor; quem paga não informa nada além do cartão/CPF que a Tuna já exige.
- Link público: `https://jurandir.app.br/pagar/<CODE>`, `CODE` = `/^[A-Z2-9]{6}$/`.
- Nunca logar cartão, token de cartão, sessão Tuna, CPF ou o token do dono.
- Textos novos nas 3 línguas (`messages/pt.json`, `en.json`, `es.json`, namespace `app`).
- Carteiras (Google Pay/Apple Pay) NÃO entram na página da parte do site nesta etapa (ver Ruling no fim); entram no app (Etapa 3).
- Cartão na parte só quando o gateway do método no bar é `TUNA` e a Tuna está pronta (`est.gateways.credit/debit === "TUNA"` após `tunaPublicReadiness`); senão só Pix.

## Review Focus

1. **Recusa no 3DS e outro cartão na mesma parte:** quem paga tenta de novo na hora e precisa conseguir — sem esperar a trava de 10 min e sem a Tuna reaproveitar a cobrança recusada (Task 1, teste `retry after failed charge`).
2. **Dois celulares na mesma parte ao mesmo tempo depois de uma recusa:** só um cobra (Task 1, teste de concorrência com `attempt`).
3. **Soma do editor ≠ total do servidor por centavo:** o editor usa `computeTotals` (a mesma conta do servidor), nunca `fees()` só (Task 3, teste com total quebrado R$ 33,33 × 3).
4. **Link de parte de pedido já pago/cancelado/inexistente:** a página mostra o estado ("conta paga", "conta encerrada", "link inválido"), nunca um botão de pagar (Task 6, `getShareAction` + página).
5. **Bar com slug `pagar`:** a rota estática `/pagar/[code]` não pode sequestrar um cardápio — conferir que nenhum bar usa o slug e reservá-lo (Task 6, passo de verificação SQL).

---

### Task 1: Tentativas numeradas por parte (retentativa após recusa)

**Problema (Etapa 1):** (a) depois de uma cobrança recusada no 3DS a parte fica com `payingUntil` por até 10 min e `payShareByCode` responde `inPayment`; (b) a referência da retentativa usa sufixo aleatório, então a sessão de cartão (Task 2) não sabe qual referência/customer a cobrança vai usar.

**Files:**
- Create: `docs/migrations/2026-12-01-conta-dividida-attempt.sql`
- Modify: `prisma/schema.prisma` (model `SplitShare`)
- Modify: `lib/db/split.ts` (`payShareByCode`, novo `shareReference`)
- Test: `tests/db/split-pay.test.ts`

**Interfaces:**
- Produces: `shareReference(orderCode: string, personIndex: number, attempt: number): string` exportada de `lib/db/split.ts` — `attempt 0` → `PED-X-P2`; `attempt n>0` → `PED-X-P2-R<n>`.
- Produces: coluna `SplitShare.attempt Int @default(0)` = nº de cobranças já criadas na parte.

- [ ] **Step 1: SQL aditivo + schema**

```sql
ALTER TABLE "SplitShare" ADD COLUMN IF NOT EXISTS "attempt" INTEGER NOT NULL DEFAULT 0;
```
`prisma/schema.prisma`: `attempt Int @default(0)` no `SplitShare`. Rodar `npx prisma generate`.

- [ ] **Step 2: Testes que falham** (ajustar o helper `share()` com `attempt: 0`)

```ts
it("referência: tentativa 0 = PED-X-P2; tentativa 2 = PED-X-P2-R2", () => {
  expect(shareReference("PED-AAAA", 1, 0)).toBe("PED-AAAA-P2");
  expect(shareReference("PED-AAAA", 1, 2)).toBe("PED-AAAA-P2-R2");
});

it("retry after failed charge: trava antiga não impede, cobra com -R1 e reivindica pela tentativa", async () => {
  m.shareFind.mockResolvedValue(share({ gatewayChargeId: "c-old", provider: "TUNA", method: "DEBIT", attempt: 1,
    payingUntil: new Date(Date.now() + 8 * 60_000) }));
  m.getChargeStatus.mockResolvedValue("failed");
  m.createCardTokenPayment.mockResolvedValue({ chargeId: "c2", status: "paid" });
  const r = await payShareByCode("BBBBBB", { method: "debit", cardToken: "tok" });
  expect(r.status).toBe("paid");
  expect(m.createCardTokenPayment.mock.calls[0][0].reference).toBe("PED-AAAA-P2-R1");
  const claim = m.shareUpdateMany.mock.calls[0][0];
  expect(claim.where).toMatchObject({ id: "s2", paid: false, attempt: 1 });
  expect(claim.where.OR).toBeUndefined(); // anterior recusada: a trava antiga não vale
  expect(claim.data).toMatchObject({ attempt: 2 });
});

it("primeira cobrança: reivindica com trava livre E tentativa 0 → 1", async () => {
  m.createPixCharge.mockResolvedValue({ chargeId: "ch1", pixPayload: "p", pixQrImage: "i", status: "pending" });
  await payShareByCode("BBBBBB", { method: "pix" });
  const claim = m.shareUpdateMany.mock.calls[0][0];
  expect(claim.where).toMatchObject({ attempt: 0 });
  expect(claim.where.OR).toBeDefined();
  expect(claim.data).toMatchObject({ attempt: 1 });
});
```
O teste existente "tentativa anterior falhou/venceu" passa a esperar `PED-AAAA-P2-R1` (share com `attempt: 1`).

- [ ] **Step 3: Rodar** `npx vitest run tests/db/split-pay.test.ts` — Expected: FAIL (`shareReference` não existe / `attempt` ausente no where).

- [ ] **Step 4: Implementar.** Em `payShareByCode`: remover o sufixo aleatório; `reference = shareReference(order.code, share.personIndex, share.attempt)`; a reivindicação vira `updateMany({ where: { id, paid: false, attempt: share.attempt, ...(prevFailed ? {} : { OR: [trava livre] }) }, data: { payingUntil, attempt: share.attempt + 1 } })`. `prevFailed` = havia `gatewayChargeId` e `getChargeStatus` respondeu `failed`. `attempt` igual garante um único vencedor entre celulares concorrentes. O caminho "Pix ainda válido → mesmo QR" não muda.

- [ ] **Step 5: Rodar** `npx vitest run tests/db/split-pay.test.ts` — Expected: PASS. Depois `npx vitest run` — Expected: tudo verde.

- [ ] **Step 6: Aplicar o SQL no Neon** (API HTTPS, `DIRECT_URL` no header `Neon-Connection-String`) e conferir `SELECT column_name FROM information_schema.columns WHERE table_name='SplitShare' AND column_name='attempt'` → 1 linha.

- [ ] **Step 7: Commit** `fix(split): tentativas numeradas — retentativa logo apos recusa e referencia previsivel`

---

### Task 2: Sessão de cartão e desfecho por parte (servidor)

**Files:**
- Modify: `lib/db/split.ts` (novas `openShareCardSession`, `shareChargeStatus`, `refreshShareView`)
- Create: `app/api/public/split/[code]/session/route.ts` (POST)
- Create: `app/api/public/split/[code]/status/route.ts` (GET)
- Modify: `app/api/public/split/[code]/route.ts` (GET usa `refreshShareView`)
- Create: `lib/actions/split.ts` (server actions do site)
- Test: `tests/db/split-session.test.ts`, `tests/api/split-session-route.test.ts`

**Interfaces:**
- Consumes: `shareReference` (Task 1); `buildTunaCustomer`, `createTunaSession`, `ensureTunaMode`, `tunaTokenUrl` de `lib/payments/tuna`; `getTunaCardsEnabled` de `lib/db/settings`; `getShareView`, `payShareByCode` (Etapa 1).
- Produces:
  - `openShareCardSession(code: string, method: "credit" | "debit"): Promise<{ ok: true; sessionId: string; tokenUrl: string } | { ok: false; error: "notFound" | "closed" | "alreadyPaid" | "inPayment" | "notTuna" | "cardsDisabled" }>` — customer = `buildTunaCustomer(shareReference(order.code, personIndex, attempt), {}, mode)` (o MESMO que a cobrança vai usar).
  - `shareChargeStatus(code: string): Promise<"paid" | "pending" | "failed">` — parte paga → `paid`; sem cobrança → `pending`; senão `getChargeStatus` (`{ debit: method === "DEBIT" }`): `paid` → `reconcileOrder` e `paid`; erro → `pending`. Só leitura no gateway, nunca cobra.
  - `refreshShareView(code: string): Promise<ShareView | null>` — se a parte tem cobrança, não está paga e o pedido aguarda pagamento: `reconcileOrder(orderId)` (erro ignorado) e depois `getShareView`.
  - Server actions (`"use server"`, `lib/actions/split.ts`): `getShareAction(code)`, `payShareAction(code, input: SharePayInput sem client)`, `shareCardSessionAction(code, method)`, `shareCardStatusAction(code)`, `editSplitAction(orderId, ownerToken, shares)`. Todas validam `code` com `/^[A-Z2-9]{6}$/`; `payShareAction` acrescenta `client` = `clientInfoFromHeaders(headers(), "WEBSITE")` e saneia `tuna` com `parseTunaCardExtras`.
  - Rotas: `POST /session` body `{ method }` → 200 `{ sessionId, tokenUrl }` | 404 notFound | 409 closed/alreadyPaid/inPayment | 403 notTuna/cardsDisabled. `GET /status` → `{ status }`. Mesmo CORS das rotas da Etapa 1.

- [ ] **Step 1: Testes que falham** (`tests/db/split-session.test.ts`, mocks no padrão de `split-pay.test.ts`)

```ts
it("abre sessão com o customer da PRÓXIMA cobrança (tentativa 1 → PED-AAAA-P2-R1)", async () => {
  m.shareFind.mockResolvedValue(share({ attempt: 1, gatewayChargeId: "c-old", method: "CREDIT" }));
  m.getChargeStatus.mockResolvedValue("failed");
  const r = await openShareCardSession("BBBBBB", "credit");
  expect(r).toEqual({ ok: true, sessionId: "sess", tokenUrl: "https://token" });
  expect(m.createTunaSession).toHaveBeenCalledWith({ id: "PED-AAAA-P2-R1", email: "pedido-ped-aaaa-p2-r1@jurandir.app.br" });
});
it("cobrança anterior em andamento → inPayment, sem sessão", ...);      // getChargeStatus "pending"
it("parte paga → alreadyPaid; pedido cancelado → closed; código inexistente → notFound", ...);
it("crédito do bar fora da Tuna → notTuna; chave dos cartões desligada → cardsDisabled", ...);
it("trava viva sem cobrança anterior (outro celular cobrando) → inPayment", ...);
it("shareChargeStatus: pago no gateway → reconcileOrder e 'paid'; erro do gateway → 'pending'", ...);
it("refreshShareView: parte com cobrança aberta reconcilia antes de ler; parte sem cobrança não chama reconcileOrder", ...);
```
Rota (`tests/api/split-session-route.test.ts`): 200 com corpo `{ sessionId, tokenUrl }`; `notTuna` → 403; código fora do formato → 404 sem chamar nada.

- [ ] **Step 2: Rodar** `npx vitest run tests/db/split-session.test.ts tests/api/split-session-route.test.ts` — Expected: FAIL (funções/rotas inexistentes).

- [ ] **Step 3: Implementar** as funções, as duas rotas, trocar o GET da parte para `refreshShareView`, e `lib/actions/split.ts`.

- [ ] **Step 4: Rodar** os dois arquivos — Expected: PASS; `npx vitest run` — Expected: verde.

- [ ] **Step 5: Commit** `feat(split): sessao de cartao Tuna e desfecho por parte`

---

### Task 3: Regras do editor + dados da parte no pedido do site

**Files:**
- Create: `lib/app/split-editor.ts`
- Modify: `lib/app/helpers.ts` (`Share` ganha `code?`, `label?`, `inPayment?`, `items?`)
- Modify: `lib/app/adapters.ts` (`toClientOrder` mapeia `code`, `label`, `payingUntil` → `inPayment`, `items`)
- Modify: `lib/actions/app.ts` (`createOrderAction` devolve `splitOwnerToken?: string`)
- Test: `tests/app/split-editor.test.ts`, `tests/app/adapters-split.test.ts`

**Interfaces:**
- Consumes: `planSplit`, `MIN_SHARE`, `MAX_SHARES`, `SplitPlanError` (`lib/domain/split-plan.ts`); `computeTotals`, `splitShares` (`lib/domain/pricing.ts`).
- Produces (`lib/app/split-editor.ts`, puro, roda no navegador):
  - `type EditorUnit = { itemIndex: number; name: string; unitPrice: number }` e `expandUnits(items: { name: string; qty: number; unitPrice: number }[]): EditorUnit[]` (uma entrada por unidade, na ordem do carrinho).
  - `type SplitDraft = { mode: "AMOUNTS"; parts: { label: string; amount: number }[] } | { mode: "ITEMS"; labels: string[]; owner: (number | null)[] }` — `owner[k]` = parte da unidade `k` de `expandUnits`.
  - `equalDraft(total: number, n: number): SplitDraft` (modo AMOUNTS, `splitShares`).
  - `amountLeft(total: number, draft: SplitDraft & { mode: "AMOUNTS" }): number` (em reais, conta em centavos; negativo = passou).
  - `draftAmounts(draft, units, total, subtotal): number[]` — valor de cada parte (ITEMS: o mesmo rateio do servidor, via `planSplit`; parte sem item = 0).
  - `buildSplitPayment(draft, units, total, subtotal): { ok: true; payment: { kind: "split"; mode: "AMOUNTS" | "ITEMS"; shares: { label?: string; amount?: number; items?: { itemIndex: number; units: number }[] }[] } } | { ok: false; error: SplitPlanError }` — valida com `planSplit`; label vazio vira ausente; ITEMS agrupa unidades por `itemIndex`.
  - `draftFromShares(shares: Share[], units: EditorUnit[], mode: "AMOUNTS" | "ITEMS"): SplitDraft` (para a edição, Task 5).
  - `orderTotals(subtotal: number, platformFeePct: number, serviceFeePct: number)` = `computeTotals` reexportado — o editor usa ESTE total.

- [ ] **Step 1: Testes que falham** (`tests/app/split-editor.test.ts`)

```ts
const items = [{ name: "Chopp", qty: 2, unitPrice: 12 }, { name: "Porção", qty: 1, unitPrice: 40 }];
const units = expandUnits(items); // 3 unidades

it("expandUnits: uma entrada por unidade", () => {
  expect(units.map((u) => u.itemIndex)).toEqual([0, 0, 1]);
});
it("valores: falta distribuir e payment válido", () => {
  const d: SplitDraft = { mode: "AMOUNTS", parts: [{ label: "Ana", amount: 15 }, { label: "", amount: 25 }, { label: "", amount: 20 }, { label: "", amount: 40 }] };
  expect(amountLeft(100, d)).toBe(0);
  expect(buildSplitPayment(d, units, 100, 100)).toEqual({ ok: true, payment: { kind: "split", mode: "AMOUNTS",
    shares: [{ label: "Ana", amount: 15 }, { amount: 25 }, { amount: 20 }, { amount: 40 }] } });
});
it("valores: soma errada → sum; parte abaixo de R$ 5 → min", () => {
  expect(buildSplitPayment({ mode: "AMOUNTS", parts: [{ label: "", amount: 60 }, { label: "", amount: 30 }] }, units, 100, 100)).toEqual({ ok: false, error: "sum" });
  expect(buildSplitPayment({ mode: "AMOUNTS", parts: [{ label: "", amount: 97 }, { label: "", amount: 3 }] }, units, 100, 100)).toEqual({ ok: false, error: "min" });
});
it("total quebrado: equalDraft(100, 3) soma exatamente 100 (33,33 + 33,33 + 33,34)", () => {
  const d = equalDraft(100, 3);
  expect(d.mode === "AMOUNTS" && d.parts.map((p) => p.amount)).toEqual([33.33, 33.33, 33.34]);
  expect(buildSplitPayment(d, units, 100, 100).ok).toBe(true);
});
it("itens: chopp repartido por unidade; agrupa por itemIndex", () => {
  const d: SplitDraft = { mode: "ITEMS", labels: ["", ""], owner: [0, 1, 1] };
  expect(buildSplitPayment(d, units, 64, 64)).toEqual({ ok: true, payment: { kind: "split", mode: "ITEMS",
    shares: [{ items: [{ itemIndex: 0, units: 1 }] }, { items: [{ itemIndex: 0, units: 1 }, { itemIndex: 1, units: 1 }] }] } });
});
it("itens: unidade sem dono → itemsUnassigned", () => {
  expect(buildSplitPayment({ mode: "ITEMS", labels: ["", ""], owner: [0, null, 1] }, units, 64, 64)).toEqual({ ok: false, error: "itemsUnassigned" });
});
it("orderTotals é a conta do servidor (computeTotals)", () => {
  expect(orderTotals(64, 8, 10)).toEqual(computeTotals(64, 8, 10));
});
```
`tests/app/adapters-split.test.ts`: share com `code: "K7Q2MD", label: "Ana", payingUntil: <futuro>, items: [{ itemIndex: 0, units: 1 }]` vira `{ code: "K7Q2MD", label: "Ana", inPayment: true, items: [...] }`; `payingUntil` passado → `inPayment: false`; share antigo (sem code) continua sem `code`.

- [ ] **Step 2: Rodar** `npx vitest run tests/app/split-editor.test.ts tests/app/adapters-split.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implementar** `split-editor.ts`, o mapeamento no adapter (o `DbOrder.splitShares` ganha `code`, `label`, `payingUntil`, `items` opcionais) e `splitOwnerToken` no retorno de `createOrderAction` (só quando `created.splitOwnerToken` existe).

- [ ] **Step 4: Rodar** os arquivos — Expected: PASS; `npx vitest run` e `npx tsc --noEmit` — Expected: verdes.

- [ ] **Step 5: Commit** `feat(split): regras do editor e partes com link no pedido do site`

---

### Task 4: Editor no checkout do site

**Files:**
- Create: `components/app/SplitEditor.tsx`
- Modify: `components/app/screens/CheckoutScreen.tsx` (o painel "Dividir conta" vira o editor)
- Modify: `components/app/ClientApp.tsx` (`finish` recebe o `payment` do split; guarda o token do dono)
- Modify: `components/app/context.tsx` (tipos de `finish`)
- Create: `lib/app/split-owner.ts` (+ teste `tests/app/split-owner.test.ts`)
- Modify: `messages/pt.json`, `en.json`, `es.json`

**Interfaces:**
- Consumes: tudo de `lib/app/split-editor.ts` (Task 3); `createOrderAction(...).splitOwnerToken` (Task 3).
- Produces:
  - `<SplitEditor units total subtotal draft onChange />` — controla `SplitDraft`; abas "Valores" | "Por item"; Valores: lista de partes (apelido opcional ≤ 30, valor), botões +/− parte (2–8), atalho "Dividir igual" (`equalDraft`), linha "Falta distribuir R$ X" / "Passou R$ X"; Por item: cada unidade com seletor de parte (chips 1..n), valor de cada parte ao vivo (`draftAmounts`).
  - `finish(split: { payment: ...; } | null, where?)` em `ClientApp` (substitui o `Share[]` do split antigo); o site passa a mandar SEMPRE o formato novo (`mode` AMOUNTS/ITEMS) — o split antigo por Pix sai do site (o app antigo continua usando o formato antigo no servidor).
  - `lib/app/split-owner.ts`: `saveOwnerToken(orderId, token)`, `ownerTokenFor(orderId): string | null` em `localStorage["jur_split_owner"]` (mapa `{ [orderId]: token }`, no máximo 20 entradas, try/catch em toda leitura/escrita).
- Erros do servidor: `split_sum`/`split_min`/… → toast com a mensagem da regra (mesmas chaves do editor); `closed`/`kitchenClosed` como hoje.

- [ ] **Step 1: Teste que falha** (`tests/app/split-owner.test.ts`, com `localStorage` falso em `globalThis`): salva e lê o token; 21ª entrada descarta a mais antiga; `localStorage` que lança → `ownerTokenFor` devolve `null` sem lançar.
- [ ] **Step 2: Rodar** `npx vitest run tests/app/split-owner.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implementar** `split-owner.ts`, `SplitEditor`, a troca no `CheckoutScreen` (botão pagar desabilitado enquanto `buildSplitPayment` não for `ok`; rótulo `payCreateSplit` = "Gerar links da conta (R$ X)") e o `finish` no `ClientApp` (salva o token com `saveOwnerToken` ao criar). Textos: `splitByAmounts`, `splitByItems`, `splitEqual`, `splitLeft`, `splitOver`, `splitPartLabel` ("Pessoa {n}"), `splitNickPh`, `splitAddPart`, `splitErr.sum|min|count|itemsUnassigned|itemsOver|itemsMissing`, `payCreateSplit`.
- [ ] **Step 4: Rodar** o teste — PASS; `npx vitest run`, `npx tsc --noEmit`, `npx eslint components/app lib/app` — Expected: verdes.
- [ ] **Step 5: Ver no navegador** (`npm run dev`, cardápio do Leo Teste): 100 = 15+25+20+40 habilita o botão; 60+30 mostra "Falta distribuir R$ 10,00" e desabilita; por item com 2 chopes repartidos mostra os valores por parte. Não cria pedido nesta checagem.
- [ ] **Step 6: Commit** `feat(split): editor de conta dividida no checkout do site`

---

### Task 5: Acompanhamento da conta dividida + edição pelo dono

**Files:**
- Create: `components/app/SplitTracker.tsx`
- Modify: `components/app/screens/DoneScreen.tsx`, `components/app/screens/MyOrdersScreen.tsx` (pedido com `splits[0].code` → `SplitTracker`; sem `code` → `SplitSharesPix` como hoje)
- Modify: `messages/*.json`

**Interfaces:**
- Consumes: `Share.code/label/inPayment/items` (Task 3); `ownerTokenFor` (Task 4); `editSplitAction` (Task 2); `SplitEditor`, `draftFromShares`, `buildSplitPayment` (Tasks 3–4); `qrSvg` de `lib/qr/encode`.
- Produces: `<SplitTracker order={ClientOrder} onEdited={() => void} />`:
  - topo: "{pagas} de {n} pagas — falta R$ X";
  - por parte: apelido ou "Pessoa N", valor, status (Paga / Em pagamento / Aberta), QR do link (`qrSvg("https://jurandir.app.br/pagar/" + code)`), botões "Copiar link" e "Enviar no WhatsApp" (`https://wa.me/?text=` + texto `splitShareMsg` com bar, valor e link) e, se `navigator.share` existir, "Compartilhar";
  - "Editar valores": só se `ownerTokenFor(order.dbId)` existe E nenhuma parte está paga/em pagamento; abre o `SplitEditor` com `draftFromShares`; salvar → `editSplitAction`; `started` → aviso "Alguém já começou a pagar — não dá mais pra mudar"; `forbidden` → some o botão.
  - a atualização ao vivo é o polling que "Meus pedidos" já faz (`getMyOrdersAction` reconcilia).
- Textos: `splitTrackTitle`, `splitProgress`, `splitStatusPaid|Paying|Open`, `splitCopyLink`, `splitLinkCopied`, `splitWhats`, `splitShareMsg`, `splitEdit`, `splitEditSave`, `splitEditStarted`.

- [ ] **Step 1: Implementar** `SplitTracker` e a troca nas duas telas (sem lógica nova de regra: tudo vem das Tasks 2–4).
- [ ] **Step 2: Verificar** `npx tsc --noEmit`, `npx eslint components/app` — Expected: limpos; `npx vitest run` — verde.
- [ ] **Step 3: Ver no navegador** com um pedido real no Leo Teste (cria pedido aguardando pagamento; NÃO paga): QR de cada parte lê o link certo; editar 50/50 → 70/30 reflete na tela; o pedido continua em "Meus pedidos".
- [ ] **Step 4: Commit** `feat(split): acompanhamento com QR por parte e edicao pelo dono`

---

### Task 6: Página da parte `/pagar/<código>`

**Files:**
- Modify: `components/app/TunaCardModal.tsx` (genérico + `requestSession` opcional)
- Create: `app/[locale]/pagar/[code]/page.tsx` (server)
- Create: `components/app/SharePayView.tsx` (client)
- Modify: `messages/*.json`
- Test: `tests/app/share-page-state.test.ts` (regra pura de estado da página)

**Interfaces:**
- Consumes: `refreshShareView` (Task 2) no servidor; `getShareAction`, `payShareAction`, `shareCardSessionAction`, `shareCardStatusAction` (Task 2); `getEstablishmentBySlug`, `tunaPublicReadiness`, `toAppEstablishment` (como em `app/[locale]/[slug]/page.tsx`); `useTunaFingerprint`.
- Produces:
  - `TunaCardModal<T extends { dbId?: string }>`: `createOrder` devolve `{ order: T }`; `charge`, `checkStatus`, `onApproved`, `onUncertain` usam `T`; nova prop opcional `requestSession?: (id: string) => Promise<TunaSessionResult>` (padrão `requestTunaSession`). Os dois usos atuais no `ClientApp` não mudam de comportamento.
  - `sharePageState(view: ShareView | null): "invalid" | "orderPaid" | "closed" | "sharePaid" | "paying" | "open"` em `lib/app/share-page.ts` — `null` → invalid; pedido não-`AWAITING_PAYMENT` e todas pagas → orderPaid; pedido não aguardando → closed; parte paga → sharePaid; `inPayment` → paying; senão open.
  - Página: logo/nome do bar, "Sua parte: R$ X" (+ apelido), itens (se por item), andamento "{pagas} de {n} pagas"; métodos: Pix (gera/mostra o QR + copia-e-cola via `payShareAction`), Crédito e Débito só se `est.gateways.credit/debit === "TUNA"` (abre `TunaCardModal` com `createOrder = async () => ({ order: { dbId: code } })`, `requestSession = (code) => shareCardSessionAction(code, method)` adaptado a `TunaSessionResult`, `charge` → `payShareAction(code, { method, cardToken, customerDocument: cpf, tuna: { ...extras, deviceSessionId } })`, `checkStatus` → `shareCardStatusAction`); polling `getShareAction` a cada 5 s enquanto a parte não estiver paga (para quando a aba some — `visibilitychange`). Sucesso: "Parte paga! Obrigado" + andamento. Sem `generateMetadata` com dados de quem paga (título = nome do bar).
- Textos: `sharePay.title`, `.yourPart`, `.progress`, `.invalid`, `.closed`, `.orderPaid`, `.sharePaid`, `.paying`, `.pix`, `.credit`, `.debit`, `.thanks`.

- [ ] **Step 1: Teste que falha** (`tests/app/share-page-state.test.ts`): um caso por estado da tabela acima (6 casos, `ShareView` mínimos).
- [ ] **Step 2: Rodar** `npx vitest run tests/app/share-page-state.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implementar** `share-page.ts`, a generalização do `TunaCardModal`, a página e o `SharePayView`.
- [ ] **Step 4: Rodar** o teste — PASS; `npx vitest run`, `npx tsc --noEmit`, `npx eslint app components lib` — Expected: verdes.
- [ ] **Step 5: Slug reservado** — SQL (somente leitura) `SELECT slug FROM "Establishment" WHERE lower(slug) = 'pagar'` → 0 linhas; se o cadastro de bar tiver lista de slugs proibidos, incluir `pagar` (senão ledger: Ruling).
- [ ] **Step 6: Ver no navegador**: link inválido (`/pagar/AAAAAA`) mostra "link inválido"; link de parte aberta do pedido da Task 5 mostra valor, itens e os métodos; Pix gera o QR e reabrir a página mostra o MESMO QR; não pagar (cobrança real só com o ok do usuário).
- [ ] **Step 7: Commit** `feat(split): pagina publica da parte com Pix e cartao`

---

### Task 7: Verificação final

- [ ] `npx vitest run` → tudo verde; `npx tsc --noEmit` e `npx eslint .` limpos; `npx next build` conclui.
- [ ] Teste real ponta a ponta no Leo Teste (R$ 10 em 2 partes: uma Pix, uma cartão) — **somente com o ok do usuário** (cobrança real).
- [ ] Publicação (`main`) — **somente com "pode publicar"**; o SQL da Task 1 já estará aplicado.

## Rulings deste plano (para o ledger)

- Carteiras fora da página da parte no site nesta etapa — Google Pay web aguarda aprovação e Apple Pay web aguarda certificados; o app (Etapa 3) já as tem — custo se errado: quem abre o link no navegador paga por Pix/cartão em vez de carteira.
- Site deixa de gerar o split antigo (Pix por pessoa na criação) e passa ao formato novo — site e servidor publicam juntos; apps antigos seguem no formato antigo — custo se errado: nenhum para apps; no site o fluxo muda para "links por parte".
- Cartão na parte só pela Tuna — produção é Tuna; outros gateways de cartão no site são checkout hospedado e não cobram por referência de parte — custo se errado: bar fora da Tuna vê só Pix na parte.
