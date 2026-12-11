/** Erro de negócio na criação do pedido, com código estável pra API/app.
 *  `closed` = bar fechado agora (só quando ele TEM horário configurado).
 *  Fica fora de lib/db/orders pra rotas/testes não dependerem do módulo do banco. */
export type OrderErrorCode =
  | "closed"
  // Consumo abaixo do mínimo do bar (só no modo "block" — ver min-order.ts).
  | "minOrder"
  // Item/adicional que não bate com o cardápio do bar (inventado, pausado, de outro bar).
  | "itemUnavailable"
  // Conta dividida flexível: plano de partes inválido (ver lib/domain/split-plan.ts).
  | "split_count"
  | "split_sum"
  | "split_min"
  | "split_itemsUnassigned"
  | "split_itemsOver"
  | "split_itemsMissing";

export class OrderError extends Error {
  constructor(public code: OrderErrorCode) {
    super(code);
    this.name = "OrderError";
  }
}

/** Pedido recusado por estar abaixo do consumo mínimo do bar (modo "block"). */
export function isMinOrderError(e: unknown): boolean {
  return e instanceof OrderError && e.code === "minOrder";
}

export function isClosedError(e: unknown): boolean {
  return e instanceof OrderError && e.code === "closed";
}
