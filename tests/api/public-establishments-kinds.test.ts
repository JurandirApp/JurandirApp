import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ listEsts: vi.fn(), kindsRows: vi.fn() }));

vi.mock("@/lib/db/establishments", () => ({ listEstablishments: m.listEsts }));
vi.mock("@/lib/db/menu", () => ({ listActiveMenuForKinds: m.kindsRows }));
vi.mock("@/lib/payments/tuna-public", () => ({
  tunaPublicReadiness: async () => () => ({ pixReady: false, cardReady: false }),
}));

import { GET } from "@/app/api/public/establishments/route";

const est = (id: string, status = "ACTIVE") => ({
  id, slug: id, name: id, status, neighborhood: null, city: null, cuisine: "Bar", type: "BAR",
  rankingOrders: 0, rating: null, weeklyHours: null, platformFeePct: 8, serviceFeePct: 10,
  lat: null, lng: null, logoImg: null, coverImg: null,
  gatewayPix: "PAGARME", gatewayCredit: "PAGARME", gatewayDebit: "PAGARME",
  gatewayApplePay: "PAGARME", gatewayGooglePay: "PAGARME",
  pagarmeRecipientId: null, asaasWalletId: null, appmaxRecipientHash: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.listEsts.mockResolvedValue([est("a"), est("b"), est("off", "INACTIVE")]);
  m.kindsRows.mockResolvedValue([
    { establishmentId: "a", name: "Heineken", category: "Bebidas", subcategory: "Cervejas" },
    { establishmentId: "a", name: "Caipirinha de limão", category: "Bebidas", subcategory: "Drinks" },
    { establishmentId: "b", name: "Batata frita", category: "Alimentos", subcategory: "Porções" },
  ]);
});

describe("GET /api/public/establishments — kinds (filtro da Home)", () => {
  it("cada bar traz as categorias que tem no cardápio", async () => {
    const body = await (await GET(new Request("https://jurandir.app.br/api/public/establishments"))).json();
    const byId = Object.fromEntries(body.establishments.map((e: { id: string; kinds: string[] }) => [e.id, e.kinds]));
    expect(byId).toEqual({ a: ["beers", "caipirinhas", "drinks"], b: ["portions"] });
    // Só busca o cardápio dos bares ativos.
    expect(m.kindsRows).toHaveBeenCalledWith(["a", "b"]);
  });
});
