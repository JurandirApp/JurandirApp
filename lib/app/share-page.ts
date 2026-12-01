// Página pública da parte (`/pagar/<code>`): o que mostrar, pela visão do servidor.

import type { ShareView } from "@/lib/db/split";

export type SharePageState = "invalid" | "orderPaid" | "closed" | "sharePaid" | "paying" | "open";

/** Link inválido; conta inteira paga; conta encerrada (cancelada/expirada);
 *  esta parte já paga; alguém pagando agora; ou aberta para pagar. Só "open"
 *  mostra os métodos de pagamento. */
export function sharePageState(view: ShareView | null): SharePageState {
  if (!view) return "invalid";
  if (view.order.status !== "AWAITING_PAYMENT") {
    return view.order.paidCount >= view.order.shareCount ? "orderPaid" : "closed";
  }
  if (view.paid) return "sharePaid";
  if (view.inPayment) return "paying";
  return "open";
}
