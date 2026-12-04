import { describe, it, expect } from "vitest";
import { appToEnum, toClientOrder, toAppMenuItem } from "@/lib/app/adapters";
import { fees } from "@/lib/app/helpers";

describe("appToEnum", () => {
  it("maps app pay id → Prisma enum", () => {
    expect(appToEnum("credito")).toBe("CREDIT");
    expect(appToEnum("pix")).toBe("PIX");
    expect(appToEnum("usdc")).toBe("USDC");
  });
});

describe("fees", () => {
  it("comissão da plataforma SOMADA ao que o cliente paga (grand)", () => {
    // est=12, base=112, fee=9% de 112=10.08, grand=112+10.08=122.08
    expect(fees(100, 9, 12)).toEqual({ fee: 10.08, est: 12, grand: 122.08 });
  });
  it("usa os defaults 8%/10% quando nenhuma % é passada", () => {
    // est=10, base=110, fee=8% de 110=8.8, grand=110+8.8=118.8
    expect(fees(100)).toEqual({ fee: 8.8, est: 10, grand: 118.8 });
  });
});

describe("toAppMenuItem", () => {
  const make = (id: string, sortOrder: number) =>
    toAppMenuItem({
      id, name: "Caipirinha", description: "d", price: 22, oldPrice: 28,
      photo: "p", measure: 300, unit: "ml", category: "Bebidas", subcategory: "Drinks", sortOrder,
    } as never);

  it("id numérico é derivado do dbId (único e estável), não do sortOrder", () => {
    const a = make("cuid1", 0);
    expect(a.dbId).toBe("cuid1");
    expect(a.price).toBe(22);
    expect(a.old).toBe(28);
    expect(typeof a.id).toBe("number");
    // Estável: o mesmo dbId sempre gera o mesmo id.
    expect(make("cuid1", 5).id).toBe(a.id);
  });

  it("itens com o MESMO sortOrder têm ids DIFERENTES (corrige a colisão do carrinho)", () => {
    // Antes o id era o sortOrder (default 0) → todos colidiam no mesmo id, e
    // adicionar um item ao carrinho fazia todos aparecerem como adicionados.
    expect(make("cuidA", 0).id).not.toBe(make("cuidB", 0).id);
  });
});

describe("toClientOrder", () => {
  const base = {
    id: "o1", number: 12, code: "PED-ABC", status: "IN_PRODUCTION",
    customerName: "Rômulo", customerPhone: "47999998888", note: "sem gelo",
    establishment: { waiterModuleEnabled: true },
    createdAt: new Date("2026-07-01T12:00:00Z"),
    subtotal: 121, platformFee: 9.68, serviceFee: 12.1,
    items: [
      { qty: 1, name: "Combo Casal", unitPrice: 99, qtyReady: 1, qtyOutForDelivery: 0, qtyDelivered: 0 },
      { qty: 1, name: "Caipirinha", unitPrice: 22, qtyReady: 0, qtyOutForDelivery: 0, qtyDelivered: 0 },
    ],
  };
  it("maps a full-payment order", () => {
    const o = toClientOrder({
      ...base, payment: { method: "CREDIT", installments: 3 }, splitShares: [],
    } as never);
    expect(o.id).toBe(12);
    expect(o.dbId).toBe("o1");
    expect(o.code).toBe("PED-ABC");
    expect(o.code4).toBe("8888"); // últimos 4 do customerPhone
    expect(o.status).toBe("producao");
    expect(o.total).toBe(121); // subtotal
    expect(o.fee).toBe(9.68);
    expect(o.est).toBe(12.1);
    expect(o.grand).toBe(142.78); // subtotal + serviço + comissão (o que o cliente paga)
    expect(o.pay).toEqual({ id: "credito", parc: 3 });
    expect(o.splits).toBeNull();
    expect(o.name).toBe("Rômulo");
    expect(o.items[0]).toEqual({
      name: "Combo Casal", qty: 1, price: 99, options: [],
      ready: 1, outForDelivery: 0, delivered: 0,
    });
    expect(o.items[1]).toEqual({
      name: "Caipirinha", qty: 1, price: 22, options: [],
      ready: 0, outForDelivery: 0, delivered: 0,
    });
  });
  it("code4 usa fallback do número do pedido quando não há telefone", () => {
    const o = toClientOrder({
      ...base, customerPhone: null, payment: { method: "CREDIT", installments: 1 }, splitShares: [],
    } as never);
    expect(o.code4).toBe("0012"); // últimos 4 de `number`, zero-padded
  });
  it("estSlug: slug do bar quando vem do banco (retomar pagamento); ausente sem ele", () => {
    const pay = { payment: { method: "CREDIT", installments: 1 }, splitShares: [] };
    const com = toClientOrder({ ...base, ...pay, establishment: { waiterModuleEnabled: true, slug: "leo-teste" } } as never);
    expect(com.estSlug).toBe("leo-teste");
    const sem = toClientOrder({ ...base, ...pay } as never);
    expect(sem).not.toHaveProperty("estSlug");
  });
  it("pickupQr: só em pedido Pista/Bar já pago (QR de retirada)", () => {
    process.env.AUTH_SECRET = "segredo-de-teste";
    const pay = { payment: { method: "CREDIT", installments: 1 }, splitShares: [] };
    const pista = toClientOrder({ ...base, ...pay, locationLabel: "Pista/Bar" } as never);
    expect(pista.pickupQr).toMatch(/^JURRET1\.o1\./);
    const mesa = toClientOrder({ ...base, ...pay, locationLabel: "Mesa 3" } as never);
    expect(mesa).not.toHaveProperty("pickupQr");
    const naoPago = toClientOrder({ ...base, ...pay, status: "AWAITING_PAYMENT", locationLabel: "Pista/Bar" } as never);
    expect(naoPago).not.toHaveProperty("pickupQr");
  });
  it("code4 fica indefinido quando o Módulo do Garçom está desligado", () => {
    const o = toClientOrder({
      ...base, establishment: { waiterModuleEnabled: false },
      payment: { method: "CREDIT", installments: 1 }, splitShares: [],
    } as never);
    expect(o.code4).toBeUndefined();
  });
  it("maps a split order", () => {
    const o = toClientOrder({
      ...base, status: "AWAITING_PAYMENT", payment: null,
      splitShares: [{ personIndex: 0, method: "PIX", paid: true, amount: 71.39 }, { personIndex: 1, method: null, paid: false, amount: 71.39 }],
    } as never);
    expect(o.status).toBe("aguardando");
    expect(o.pay).toBeNull();
    expect(o.splits).toMatchObject([{ m: "pix", amount: 71.39 }, { m: null, amount: 71.39 }]);
  });
});
