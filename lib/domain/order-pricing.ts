/** Preço do pedido calculado pelo CARDÁPIO, nunca pelo que o cliente manda.
 *  O cliente (app/site) envia `unitPrice`/`priceDelta`/`name`, mas um cliente
 *  adulterado pode mandar qualquer valor — então aqui só vale o id do item e os
 *  nomes (grupo + opção) dos adicionais; preço e nome saem do cardápio do bar.
 *  Puro (sem banco) pra ser testável; `lib/db/order-pricing` busca o cardápio. */

export type PricingMenuItem = {
  id: string;
  name: string;
  price: number;
  active: boolean;
  optionGroups: {
    name: string;
    maxSelect: number;
    options: { name: string; priceDelta: number; active: boolean }[];
  }[];
};

export type PricingItemInput = {
  menuItemId?: string;
  name: string;
  qty: number;
  unitPrice: number;
  options?: { group: string; name: string; priceDelta: number }[];
};

export type PricedItem = {
  menuItemId: string;
  name: string;
  qty: number;
  unitPrice: number;
  options: { group: string; name: string; priceDelta: number }[];
};

export type PricingResult = { ok: true; items: PricedItem[] } | { ok: false; error: "itemUnavailable" };

const cents = (v: number) => Math.round(v * 100);

/** `menu` = itens do cardápio DO BAR do pedido (id → item); item de outro bar
 *  simplesmente não está no mapa. Recusa item inventado/pausado/inexistente,
 *  adicional inexistente/desligado, adicional repetido e grupo acima do máximo. */
export function priceOrderItems(items: PricingItemInput[], menu: Map<string, PricingMenuItem>): PricingResult {
  const fail = { ok: false, error: "itemUnavailable" } as const;
  const out: PricedItem[] = [];
  for (const it of items) {
    const m = it.menuItemId ? menu.get(it.menuItemId) : undefined;
    if (!m || !m.active) return fail;

    let unitC = cents(m.price);
    const options: PricedItem["options"] = [];
    const seen = new Set<string>();
    const perGroup = new Map<string, number>();
    for (const o of it.options ?? []) {
      const g = m.optionGroups.find((x) => x.name === o.group);
      const opt = g?.options.find((x) => x.name === o.name);
      if (!g || !opt || !opt.active) return fail;
      const key = `${g.name}\u0000${opt.name}`;
      if (seen.has(key)) return fail;
      seen.add(key);
      const n = (perGroup.get(g.name) ?? 0) + 1;
      if (n > Math.max(1, g.maxSelect)) return fail;
      perGroup.set(g.name, n);
      unitC += cents(opt.priceDelta);
      options.push({ group: g.name, name: opt.name, priceDelta: opt.priceDelta });
    }

    out.push({ menuItemId: m.id, name: m.name, qty: it.qty, unitPrice: Math.max(0, unitC) / 100, options });
  }
  return { ok: true, items: out };
}
