// "Pista/Bar": o cliente não está numa mesa — retira no balcão mostrando o QR
// de retirada do pedido. Sem dependência de servidor (usado também no navegador).

export const PICKUP_SPOT = "Pista/Bar";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function isPickupSpot(label: string | null | undefined): boolean {
  return !!label && norm(label) === norm(PICKUP_SPOT);
}
