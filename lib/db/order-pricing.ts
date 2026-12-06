import { prisma } from "@/lib/db/prisma";
import { OrderError } from "@/lib/domain/order-errors";
import {
  priceOrderItems,
  type PricedItem,
  type PricingItemInput,
  type PricingMenuItem,
} from "@/lib/domain/order-pricing";

/** Reprecifica os itens do pedido pelo cardápio do bar (ver lib/domain/order-pricing).
 *  Só busca itens DESTE bar: id de outro bar não volta e o item é recusado.
 *  Lança OrderError("itemUnavailable") se algo não bate com o cardápio. */
export async function priceItemsFromMenu(establishmentId: string, items: PricingItemInput[]): Promise<PricedItem[]> {
  const ids = [...new Set(items.map((i) => i.menuItemId).filter((x): x is string => !!x))];
  const rows = ids.length
    ? await prisma.menuItem.findMany({
        where: { id: { in: ids }, establishmentId },
        select: {
          id: true,
          name: true,
          price: true,
          active: true,
          optionGroups: {
            select: { name: true, maxSelect: true, options: { select: { name: true, priceDelta: true, active: true } } },
          },
        },
      })
    : [];
  const menu = new Map<string, PricingMenuItem>(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        price: Number(r.price),
        active: r.active,
        optionGroups: r.optionGroups.map((g) => ({
          name: g.name,
          maxSelect: g.maxSelect,
          options: g.options.map((o) => ({ name: o.name, priceDelta: Number(o.priceDelta), active: o.active })),
        })),
      },
    ]),
  );
  const r = priceOrderItems(items, menu);
  if (!r.ok) throw new OrderError("itemUnavailable");
  return r.items;
}
