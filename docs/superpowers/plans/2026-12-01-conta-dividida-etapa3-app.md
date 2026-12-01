# Conta dividida flexível — Etapa 3 (app Flutter) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No app, quem abre a conta divide por valores ou por item, acompanha as partes (QR + link + WhatsApp, edição antes do 1º pagamento), e quem recebe o link `jurandir.app.br/pagar/<código>` paga a sua parte no app por Pix, crédito, débito (3DS), Google Pay ou Apple Pay.

**Architecture:** Servidor e site já estão no ar (Etapas 1–2, `main` b136ea5): o app só consome `/api/public/orders` (formato novo de split) e `/api/public/split/<code>{,/pay,/session,/status}` + `/split/order/<id>` (PATCH). Regras da divisão portadas para Dart puro (mesmos números do servidor, testadas). A cobrança da parte reaproveita o fluxo de cartão/carteira do checkout: os helpers privados do checkout (CPF, carteira) viram um arquivo compartilhado; o desafio 3DS usa `runTunaChallenge` com um adaptador.

**Tech Stack:** Flutter (Riverpod 3, go_router, dio, app_links, pay 3.3, shared_preferences), `qr_flutter` (novo), testes `flutter test`.

**Spec:** `jurandir-perf/docs/superpowers/specs/2026-12-01-conta-dividida-flexivel-design.md` (§6.1, §6.3, §6.5, §6.6, §7 etapa 3). Planos anteriores: `...-etapa1-servidor.md`, `...-etapa2-site.md`.

## Global Constraints

- Repositórios: app em `jurandir-app` (branch nova `feat/conta-dividida-app` a partir de `feat/app-1019`); servidor em `jurandir-perf` (branch nova a partir de `main`) só para o AASA.
- Regras da divisão = as do servidor: 2–8 partes, mín. R$ 5,00 por parte, soma exata em centavos (valores), todas as unidades com dono (itens), rateio por item = itens × total/subtotal com o centavo na última parte. Total do pedido = `computeTotals` do servidor (`serviceFee = round2(sub*svc%)`, `base = round2(sub+serviceFee)`, `platformFee = round2(base*plat%)`, `total = round2(base+platformFee)`).
- Link público: `https://jurandir.app.br/pagar/<CODE>`, `CODE` = `^[A-Z2-9]{6}$`.
- Nunca logar cartão, token, sessão Tuna, CPF ou o token do dono (`ownerToken`).
- Textos novos nas 3 línguas do app (`lib/l10n/ns/*.dart`, namespace `split`), com os testes de paridade/uso de chaves passando.
- App antigo (formato de split antigo) continua funcionando no servidor; pedidos antigos (partes sem `code`) continuam abrindo a tela antiga.
- Publicação do app (.aab / iOS) só com o ok do usuário.

## Review Focus

1. **Total do app ≠ total do servidor por centavo:** o checkout do app calcula a taxa da plataforma sobre o subtotal (o servidor calcula sobre subtotal + taxa do bar). O editor tem que usar `computeTotals` portado, senão "valores" nunca fecha a soma (Task 1, teste `orderTotals(64, 8, 10)` → total 76,03; a conta local do checkout daria 75,52).
2. **Recusa no 3DS e outro cartão na mesma parte:** a segunda tentativa abre sessão nova e cobra (o servidor numera a tentativa); o app não pode ficar preso em "processando" (Task 6, o fluxo volta ao seletor de método após `TunaChallengeDeclined`).
3. **Link aberto com o app fechado (abertura a frio) e em primeiro uso:** `/pagar/<código>` precisa chegar à tela da parte mesmo passando por splash/idioma (Task 3, teste do parser + caminho pendente igual ao do cardápio).
4. **Parte já paga / conta encerrada / código inválido:** a tela mostra o estado, nunca métodos de pagamento (Task 2, `sharePageState` portado com os 6 casos).
5. **Timeout de rede ao cobrar:** pode ter cobrado → a tela da parte mostra "processando" e consulta o desfecho, nunca "recusado" (Task 6, ramo `catch` do pagamento).

---

### Task 1: Regras da divisão em Dart (puro)

**Files:**
- Create: `lib/features/split/split_plan.dart`
- Test: `test/split_plan_test.dart`

**Interfaces:**
- Produces:
  - `({double serviceFee, double platformFee, double total}) orderTotals(double subtotal, double platformFeePct, double serviceFeePct)`
  - `List<double> equalAmounts(double total, int n)` (porta de `splitShares`: base truncada em centavos, resto na última)
  - `class EditorUnit { final int itemIndex; final String name; final double unitPrice; }` e `List<EditorUnit> expandUnits(List<({String name, int qty, double unitPrice})> items)`
  - `sealed class SplitDraft` com `AmountsDraft(List<({String label, double amount})> parts)` e `ItemsDraft(List<String> labels, List<int?> owner)`
  - `double amountLeft(double total, AmountsDraft d)`
  - `List<double> draftAmounts(SplitDraft d, List<EditorUnit> units, double total, double subtotal)`
  - `sealed class SplitBuild` → `SplitOk(Map<String, dynamic> payment)` | `SplitErr(String error)` com `error ∈ {count, sum, min, itemsUnassigned, itemsOver, itemsMissing}`; `SplitBuild buildSplitPayment(SplitDraft d, List<EditorUnit> units, double total, double subtotal)` — `payment = {'kind':'split','mode':'AMOUNTS'|'ITEMS','shares':[{'label'?, 'amount'?|'items':[{'itemIndex','units'}]}]}`
  - `SplitDraft draftFromShares(List<ClientShare> shares, List<EditorUnit> units, {required bool byItems})`
  - Constantes `kMinShare = 5.0`, `kMaxShares = 8`.

- [ ] **Step 1: Testes que falham** — os MESMOS casos do site (`jurandir-perf/tests/app/split-editor.test.ts`) em Dart: itens `Chopp 2×12`, `Porção 1×40`; 15+25+20+40 de 100 → ok e corpo com `label` só quando preenchido; 60+30 → `sum`; 97+3 → `min`; `equalAmounts(100,3)` = `[33.33,33.33,33.34]` e passa; itens `owner [0,1,1]` de 64 → `shares [{items:[{0,1}]},{items:[{0,1},{1,1}]}]`; `owner [0,null,1]` → `itemsUnassigned`; `draftAmounts` com total 70,4/sub 64 → `[13.2, 57.2]` e `[26.4, 0, 0]` com parte vazia; `draftFromShares` reconstrói `owner [0,1,1]` e labels; **`orderTotals(64, 8, 10)` → `(serviceFee: 6.4, platformFee: 5.63, total: 76.03)`**; 9 partes → `count`.
- [ ] **Step 2: Rodar** `flutter test test/split_plan_test.dart` — Expected: FAIL (arquivo não existe).
- [ ] **Step 3: Implementar** `split_plan.dart` (contas em centavos `int`, como o servidor).
- [ ] **Step 4: Rodar** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(split): regras da conta dividida em Dart (iguais ao servidor)`

---

### Task 2: Modelos + API da conta dividida

**Files:**
- Modify: `lib/core/data/models.dart` (`ClientShare` + `code`, `label`, `inPayment`, `items`)
- Create: `lib/features/split/share_view.dart` (`ShareView` + `sharePageState`)
- Modify: `lib/core/data/public_api.dart` (métodos novos)
- Create: `lib/features/split/split_owner.dart` (token do dono em `SharedPreferences`)
- Test: `test/split_api_test.dart` (no padrão `_FakeAdapter` de `public_api_tuna_test.dart`), `test/share_view_test.dart`

**Interfaces:**
- Produces (PublicApi):
  - `Future<({ClientOrder order, String? ownerToken})> createSplitOrder(Map<String, dynamic> payload)` — POST `/orders`; lê `order` e `split.ownerToken`; erro `split_*` (422) → lança `SplitRuleException(String rule)`; bar fechado → `BarClosedException` (mesmo `_closedGuard`).
  - `Future<ShareView?> shareView(String code)` — GET `/split/<code>`; 404 → null.
  - `Future<({({String sessionId, String tokenUrl})? session, String? error})> shareSession(String code, String method)` — POST `/split/<code>/session`; 404 notFound / 409 conflito / 403 notTuna|cardsDisabled / outro → `unavailable`; nunca lança.
  - `Future<SharePayResult> payShare(String code, Map<String, dynamic> body)` — POST `/split/<code>/pay` (receiveTimeout 60 s; timeout/rede PROPAGA); `SharePayResult { String status; String? error; String? detail; ({String payload, String qrImage})? pix; TunaChallenge? challenge }` lendo também respostas 404/409 (`validateStatus` aceita 4xx).
  - `Future<String?> shareStatus(String code)` — GET `/split/<code>/status`; null em erro.
  - `Future<({bool ok, String? error})> editSplit(String orderId, String ownerToken, List<Map<String, dynamic>> shares)` — PATCH `/split/order/<id>`; 403 forbidden / 409 started / 422 `split_*`.
- Produces: `ShareView.fromJson`, `String sharePageState(ShareView? v)` ∈ `invalid|orderPaid|closed|sharePaid|paying|open` (mesma regra do site); `ClientOrder challengeOrder(ShareView v)` (status `producao` se a parte está paga, senão `aguardando`; código do pedido) para `runTunaChallenge`.
- Produces: `splitOwnerProvider` com `save(orderId, token)` / `tokenFor(orderId)` (chave `split_owner`, máx. 20 entradas).

- [ ] **Step 1: Testes que falham**: `createSplitOrder` envia o corpo e devolve `ownerToken`; 422 `{error:'split_sum'}` → `SplitRuleException('sum')`; `shareView` 404 → null e 200 → campos; `payShare` Pix → `pix.payload`; 409 `{error:'inPayment'}` → `error == 'inPayment'`; `shareSession` 403 → `error 'cardsDisabled'|'notTuna'` sem lançar; `editSplit` 409 → `started`; `ClientShare.fromJson` com `code/label/payingUntil` futuro → `inPayment true` (o servidor manda `inPayment` pronto: ler o booleano); `sharePageState` 6 casos; `splitOwner` 21 entradas descarta a 1ª.
- [ ] **Step 2: Rodar** `flutter test test/split_api_test.dart test/share_view_test.dart` — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** — PASS; `flutter test` inteiro — verde.
- [ ] **Step 5: Commit** `feat(split): modelos e API da conta dividida no app`

---

### Task 3: Link `/pagar/<código>` abre a parte no app

**Files:**
- Modify: `lib/core/deeplink/menu_link.dart` (`parseShareLink`, roteamento no `DeepLinkListener`, `pagar` em `_reserved`)
- Modify: `lib/core/router/app_router.dart` (rota `/pagar/:code` → `SharePayScreen` — placeholder até a Task 6)
- Modify (servidor): `jurandir-perf/app/.well-known/apple-app-site-association/route.ts` (componente `{ "/": "/pagar/*" }` antes do `/*`)
- Test: `test/menu_link_test.dart`

**Interfaces:**
- Produces: `String? parseShareLink(Uri uri)` — `https://jurandir.app.br/pagar/K7Q2MD` (com ou sem `/en|/es`, maiúsc./minúsc.) → `K7Q2MD`; outro host/caminho/código inválido → null. `parseMenuLink` passa a devolver null para `/pagar/...`.
- Abertura a frio / primeiro uso: guardar o código num provider `pendingShareCodeProvider`; as telas que hoje consomem `takePendingMenuLink` passam a checar primeiro `takePendingShareCode(ref)` e ir para `/pagar/<code>`.

- [ ] **Step 1: Testes que falham** no `menu_link_test.dart`: `parseShareLink` aceita `/pagar/k7q2md` → `K7Q2MD`, `/en/pagar/K7Q2MD`; recusa `/pagar/K7Q2M` (5), `/pagar/K7Q2M0` (0 fora do alfabeto), outro host; `parseMenuLink(/pagar/K7Q2MD)` → null.
- [ ] **Step 2: Rodar** `flutter test test/menu_link_test.dart` — FAIL.
- [ ] **Step 3: Implementar** parser, provider pendente, rota e o AASA (servidor; o Android já aceita o domínio inteiro no `AndroidManifest`).
- [ ] **Step 4: Rodar** — PASS; `flutter analyze` limpo.
- [ ] **Step 5: Commits** app: `feat(split): link /pagar/<codigo> abre a parte no app`; servidor: `feat(split): universal link /pagar/* no AASA`.

---

### Task 4: Helpers de pagamento compartilhados (sem mudar comportamento)

**Files:**
- Create: `lib/features/checkout/presentation/pay_helpers.dart`
- Modify: `lib/features/checkout/presentation/checkout_screen.dart` (passa a usar os helpers)

**Interfaces:**
- Produces:
  - `Future<bool> ensureCpf(BuildContext context, WidgetRef ref)` (move `_CpfSheet` + `_ensureCpf`).
  - `String? walletTokenFrom(Map<String, dynamic> result)` (move `_walletToken`).
  - `Future<Map<String, dynamic>> googlePaySelect(Pay client, PayProvider provider, List<PaymentItem> items)` (move `_googlePaySelect` + `_gpayResultChannel`).
  - `Future<({String walletType, String token})?> pickWalletToken(BuildContext context, WidgetRef ref, {required double amount, required String gateway, bool debit = false})` — o miolo de `_startWallet` (config por gateway, merchant id Tuna, folha, cancelamento silencioso, toasts de indisponível) devolvendo o token; o checkout chama e segue com `_onWallet`.
- [ ] **Step 1: Mover** sem mudar lógica; `_startWallet` vira chamada a `pickWalletToken` + `_onWallet`.
- [ ] **Step 2: Verificar** `flutter analyze` limpo e `flutter test` verde (nenhum teste muda).
- [ ] **Step 3: Commit** `refactor(checkout): helpers de CPF e carteira compartilhados`

---

### Task 5: Editor no checkout + acompanhamento da conta

**Files:**
- Create: `lib/features/split/split_editor.dart` (widget)
- Create: `lib/features/split/split_tracker_screen.dart`
- Modify: `lib/features/checkout/presentation/checkout_screen.dart` (`_splitCard` → `SplitEditor`; `_paySplit` usa `buildSplitPayment` + `createSplitOrder`; rótulo do botão)
- Modify: `lib/features/checkout/presentation/split_screen.dart` (pedido com `splits.first.code != null` → `SplitTrackerScreen`; senão a tela antiga)
- Modify: `pubspec.yaml` (`qr_flutter`)
- Modify: `lib/l10n/ns/*` (namespace `split`)

**Interfaces:**
- Consumes: Task 1 (regras), Task 2 (`createSplitOrder`, `editSplit`, `splitOwnerProvider`, `ClientShare.code`).
- Produces: `SplitEditor({required List<EditorUnit> units, required double total, required double subtotal, required SplitDraft draft, required ValueChanged<SplitDraft> onChanged})` — abas Valores | Por item; +/− pessoas (2–8); apelido ≤ 30; valor por parte (teclado decimal, aceita vírgula); "Dividir igual"; "Falta distribuir R$ X" / "Passou R$ X" / "Soma certinha"; por item: chips 1..n por unidade, valor ao vivo por parte, "N sem dono".
- Checkout: total do editor = `orderTotals(subtotal, est.platformFeePct, est.serviceFeePct).total` (NÃO o `grand` local); botão "Gerar links da conta — R$ X" desabilitado até `SplitOk`; erro `SplitRuleException` → toast da regra; sucesso → salva o token (`splitOwnerProvider`), adiciona o id em "Pedidos", limpa o carrinho e vai pra `/split` com o pedido.
- `SplitTrackerScreen(order)`: polling `myOrders` (BackoffPoller, como a tela antiga); "X de N pagas — falta R$ Y"; por parte: nome/valor/status (Paga / Pagando agora / Aguardando), "Ver QR" (`QrImageView` do link), "Copiar link", "WhatsApp" (`wa.me/?text=`); "Editar valores" só com token salvo e nenhuma parte paga/em pagamento (abre `SplitEditor` com `draftFromShares`; `editSplit` → `started` avisa, `forbidden` some o botão); pedido pago → `/done`.

- [ ] **Step 1:** `flutter pub add qr_flutter`.
- [ ] **Step 2: Implementar** editor, troca no checkout, tracker e textos.
- [ ] **Step 3: Verificar** `flutter analyze` limpo, `flutter test` verde (paridade/uso de chaves i18n incluídos).
- [ ] **Step 4: Ver no celular do usuário** (adb, Redmi): checkout → Dividir conta → Valores 15+25+20+40 libera; 60+30 bloqueia; Por item com 2 chopes; criar a conta no Leo Teste (sem pagar) e ver QR/links; editar 50/50→70/30.
- [ ] **Step 5: Commit** `feat(split): editor e acompanhamento da conta dividida no app`

---

### Task 6: Tela da parte (`/pagar/<código>`) com todos os métodos

**Files:**
- Create: `lib/features/split/share_pay_screen.dart`
- Modify: `lib/core/router/app_router.dart` (troca o placeholder)
- Modify: `lib/l10n/ns/*`

**Interfaces:**
- Consumes: Task 2 (`shareView`, `shareSession`, `payShare`, `shareStatus`, `sharePageState`, `challengeOrder`), Task 4 (`ensureCpf`, `pickWalletToken`), `showCardSheet`, `runTunaDdc`, `tunaThreeDsBlock`, `newTunaThreeDsCode`, `runTunaChallenge`, `TunaFingerprintCollector` (fingerprint como no checkout).
- Produces: `SharePayScreen(code)`:
  - cabeçalho do bar (logo/nome), "Sua parte R$ X" (+ apelido), itens, "X de N pagas · falta R$ Y"; polling `shareView` a cada 5 s enquanto não terminal;
  - estados `invalid/closed/orderPaid/sharePaid/paying` = aviso sem métodos (em `paying`, botão "Já gerei o Pix — ver o QR" chama Pix e devolve o mesmo QR);
  - **Pix:** `payShare({method:'pix'})` → QR (imagem base64) + copia-e-cola;
  - **Crédito/Débito** (só se `view.gateways` do método = `TUNA`): `ensureCpf` → `showCardSheet(amount, debit, tuna: true, tunaCardsSession: …)` → `shareSession(code, method)` → `tokenize` (débito com `newTunaThreeDsCode` + `runTunaDdc`) → `payShare({method, cardToken, installments:1, customerDocument, tuna:{sessionId, brand, deviceSessionId, deviceKey, threeDs, browser}})`; `paid` → sucesso; `pending`+`challenge` → `runTunaChallenge(fetchOrder: shareView→challengeOrder, fetchChargeStatus: shareStatus)`; `Declined/Cancelled` → toast e volta aos métodos; `Timeout`/`pending`/exceção → estado "processando" com polling (nunca "recusado"); recusa → toast débito/crédito como no checkout;
  - **Google Pay / Apple Pay** (se `view.methods.googlePay/applePay` e o gateway da carteira permite): `pickWalletToken(amount, gateway)` → `payShare({method:'google_pay'|'apple_pay', token, funding:'credit', deviceSessionId})`.
  - Sucesso: "Parte paga! Obrigado" + andamento.

- [ ] **Step 1: Implementar** a tela e a rota.
- [ ] **Step 2: Verificar** `flutter analyze` limpo, `flutter test` verde.
- [ ] **Step 3: Ver no celular** (adb): abrir `https://jurandir.app.br/pagar/<código da Task 5>` pelo `adb shell am start -a android.intent.action.VIEW -d …` → tela da parte; Pix gera QR e reabrir mostra o mesmo; código inválido mostra aviso. Cobrança real só com ok do usuário.
- [ ] **Step 4: Commit** `feat(split): tela da parte com Pix, cartao (3DS) e carteiras no app`

---

### Task 7: Verificação final

- [ ] `flutter analyze` sem problemas; `flutter test` verde (incl. i18n).
- [ ] Build de debug no celular do usuário e passada completa (criar conta dividida, abrir link, Pix).
- [ ] Servidor: push do AASA só com "pode publicar"; app: versão nova (.aab + iOS) só com ok.

## Rulings deste plano (para o ledger)

- Carteira na parte cobra como crédito (`funding: credit`) — o débito na carteira depende de flag por bar já tratada no checkout; a parte tem débito pelo cartão — custo se errado: quem quer débito via Google Pay usa o cartão.
- `qr_flutter` novo no app (o app não tem gerador de QR) — custo: +1 dependência pequena e madura.
- O desafio 3DS da parte usa `runTunaChallenge` com um `ClientOrder` sintético (`challengeOrder`) em vez de generalizar a tela — custo: um adaptador em vez de mexer numa tela de pagamento sensível.
