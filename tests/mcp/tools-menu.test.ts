import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const db = vi.hoisted(() => ({
  listMenu: vi.fn(),
  upsertMenuItem: vi.fn(),
  patchMenuItem: vi.fn(),
  setItemsActive: vi.fn(),
  deleteMenuItems: vi.fn(),
  bulkAdjustPrices: vi.fn(),
  setItemOptionGroups: vi.fn(),
}));
vi.mock("@/lib/db/menu", () => db);
// Lista de categorias do bar: a padrão da plataforma (sem banco no teste).
vi.mock("@/lib/db/menu-taxonomy", async () => {
  const { DEFAULT_TAXONOMY } = await import("@/lib/domain/menu-taxonomy");
  return { getMenuTaxonomy: async () => DEFAULT_TAXONOMY };
});

import { registerMenuTools } from "@/lib/mcp/tools/menu";
import { McpUserError, type McpCtx } from "@/lib/mcp/context";

const ctx = {
  establishmentId: "e1",
  connectionId: "conn1",
  audit: vi.fn(),
  assertWriteBudget: vi.fn(),
} satisfies McpCtx;

async function client() {
  const server = new McpServer({ name: "t", version: "1" });
  registerMenuTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "c", version: "1" });
  await c.connect(b);
  return c;
}
type Res = { isError?: boolean; content: { type: string; text: string }[] };
const call = async (name: string, args: Record<string, unknown>) =>
  (await (await client()).callTool({ name, arguments: args })) as Res;
const txt = (r: Res) => r.content.map((c) => c.text).join("\n");

const row = (id: string, name: string, price: number, extra: Record<string, unknown> = {}) => ({
  id, name, price, description: null, category: "Bebidas", subcategory: "Cervejas",
  active: true, photo: null, measure: null, unit: null, optionGroups: [], ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  ctx.assertWriteBudget.mockResolvedValue(undefined);
  db.listMenu.mockResolvedValue([row("i1", "Heineken", 12), row("i2", "Coxinha", 8, { category: "Snacks", subcategory: "Salgados", photo: "x" })]);
  db.upsertMenuItem.mockImplementation(async (i: { name: string }) => ({ id: `new-${i.name}` }));
});

const ITENS = [
  { nome: "Chopp Pilsen", preco: 14.9, categoria: "Bebidas", subcategoria: "Chopp" },
  { nome: "Batata frita", preco: 32, categoria: "Alimentos", descricao: "Porção 400g" },
];

describe("cardapio_listar", () => {
  it("lista itens com preço e foto e as categorias permitidas", async () => {
    const t = txt(await call("cardapio_listar", {}));
    expect(t).toContain("Heineken");
    expect(t).toContain("R$ 12,00");
    expect(t).toContain("i1");
    expect(t).toContain("Sobremesas");
    expect(db.listMenu).toHaveBeenCalledWith("e1");
  });
  it("filtra por busca", async () => {
    const t = txt(await call("cardapio_listar", { busca: "cox" }));
    expect(t).toContain("Coxinha");
    expect(t).not.toContain("Heineken");
  });
});

describe("cardapio_criar_itens", () => {
  it("sem confirmar → só prévia", async () => {
    const r = await call("cardapio_criar_itens", { itens: ITENS });
    expect(r.isError).toBeFalsy();
    expect(txt(r)).toContain("Chopp Pilsen");
    expect(txt(r)).toContain("R$ 14,90");
    expect(db.upsertMenuItem).not.toHaveBeenCalled();
    expect(ctx.audit).not.toHaveBeenCalled();
  });
  it("prévia avisa nome repetido e preço zero", async () => {
    const t = txt(await call("cardapio_criar_itens", { itens: [{ nome: "heineken", preco: 0, categoria: "Bebidas" }] }));
    expect(t).toMatch(/já existe/i);
    expect(t).toMatch(/preço zero/i);
  });
  it("confirmar → cria no bar do token, subcategoria padrão e audita uma vez", async () => {
    const r = await call("cardapio_criar_itens", { itens: ITENS, confirmar: true });
    expect(r.isError).toBeFalsy();
    expect(db.upsertMenuItem).toHaveBeenCalledTimes(2);
    const second = db.upsertMenuItem.mock.calls[1][0];
    expect(second.establishmentId).toBe("e1");
    expect(second.subcategory).toBe("Porções");
    expect(second.description).toBe("Porção 400g");
    expect(ctx.assertWriteBudget).toHaveBeenCalled();
    expect(ctx.audit).toHaveBeenCalledTimes(1);
    expect(ctx.audit.mock.calls[0][1]).toContain("2 itens");
    expect(txt(r)).toContain("cardapio_link_fotos");
  });
  it("falha no meio do lote → diz o que foi criado, onde parou, e audita o que entrou", async () => {
    db.upsertMenuItem
      .mockImplementationOnce(async (i: { name: string }) => ({ id: `new-${i.name}` }))
      .mockRejectedValueOnce(new Error("db caiu"));
    const r = await call("cardapio_criar_itens", { itens: ITENS, confirmar: true });
    const t = txt(r);
    expect(r.isError).toBe(true);
    expect(t).toContain("Chopp Pilsen");
    expect(t).toMatch(/Criados 1 de 2/);
    expect(t).toMatch(/falhou em "Batata frita"/i);
    expect(t).not.toContain("db caiu");
    expect(ctx.audit).toHaveBeenCalledTimes(1);
    expect(ctx.audit.mock.calls[0][1]).toContain("Chopp Pilsen");
    expect(ctx.audit.mock.calls[0][1]).not.toContain("Batata frita");
  });
  it("categoria fora da lista → erro, nada criado", async () => {
    const r = await call("cardapio_criar_itens", {
      itens: [{ nome: "X", preco: 1, categoria: "Bebidas", subcategoria: "Pizzas" }],
      confirmar: true,
    });
    expect(r.isError).toBe(true);
    expect(db.upsertMenuItem).not.toHaveBeenCalled();
  });
  it("mais de 100 itens → erro de validação", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ nome: `I${i}`, preco: 1, categoria: "Bebidas" }));
    const r = await call("cardapio_criar_itens", { itens: many });
    expect(r.isError).toBe(true);
    expect(db.upsertMenuItem).not.toHaveBeenCalled();
  });
  it("limite de alterações estourado → não grava", async () => {
    ctx.assertWriteBudget.mockRejectedValue(new McpUserError("Muitas alterações seguidas; aguarde um minuto."));
    const r = await call("cardapio_criar_itens", { itens: ITENS, confirmar: true });
    expect(r.isError).toBe(true);
    expect(txt(r)).toContain("aguarde");
    expect(db.upsertMenuItem).not.toHaveBeenCalled();
  });
});

describe("cardapio_editar_item", () => {
  it("item de outro bar → não encontrado", async () => {
    db.patchMenuItem.mockResolvedValue(false);
    const r = await call("cardapio_editar_item", { id: "x", preco: 10 });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/não encontrado/i);
    expect(ctx.audit).not.toHaveBeenCalled();
  });
  it("mapeia campos em português e audita", async () => {
    db.patchMenuItem.mockResolvedValue(true);
    await call("cardapio_editar_item", { id: "i1", preco: 13.5, ncm: "22030000", unidade: "ml", medida: 600 });
    expect(db.patchMenuItem).toHaveBeenCalledWith("e1", "i1", { price: 13.5, ncm: "22030000", unit: "ml", measure: 600 });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("subcategoria tem que ser da categoria", async () => {
    const r = await call("cardapio_editar_item", { id: "i1", categoria: "Snacks", subcategoria: "Drinks" });
    expect(r.isError).toBe(true);
    expect(db.patchMenuItem).not.toHaveBeenCalled();
  });
});

describe("cardapio_disponibilidade", () => {
  it("marca esgotado no bar do token", async () => {
    db.setItemsActive.mockResolvedValue(1);
    const r = await call("cardapio_disponibilidade", { ids: ["i1"], disponivel: false });
    expect(db.setItemsActive).toHaveBeenCalledWith("e1", ["i1"], false);
    expect(txt(r)).toMatch(/1 item/);
  });
});

describe("cardapio_apagar_itens", () => {
  it("sem confirmar → prévia com nomes, nada apagado", async () => {
    const r = await call("cardapio_apagar_itens", { ids: ["i1"] });
    expect(txt(r)).toContain("Heineken");
    expect(db.deleteMenuItems).not.toHaveBeenCalled();
  });
  it("confirmar → apaga no bar do token", async () => {
    db.deleteMenuItems.mockResolvedValue(1);
    await call("cardapio_apagar_itens", { ids: ["i1"], confirmar: true });
    expect(db.deleteMenuItems).toHaveBeenCalledWith("e1", ["i1"]);
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("ids de outro bar não aparecem na prévia", async () => {
    const r = await call("cardapio_apagar_itens", { ids: ["de-outro-bar"] });
    expect(r.isError).toBe(true);
    expect(txt(r)).toMatch(/nenhum/i);
  });
});

describe("cardapio_reajustar_precos", () => {
  it("sem confirmar → dryRun com os itens da categoria", async () => {
    db.bulkAdjustPrices.mockResolvedValue({ changes: [{ id: "i1", name: "Heineken", oldPrice: 12, newPrice: 13.2, options: [] }], applied: false });
    const t = txt(await call("cardapio_reajustar_precos", { categoria: "Bebidas", percentual: 10 }));
    expect(db.bulkAdjustPrices).toHaveBeenCalledWith("e1", {
      itemIds: ["i1"], percent: 10, rounding: "exact", includeAddons: false, dryRun: true,
    });
    expect(t).toContain("R$ 13,20");
    expect(ctx.audit).not.toHaveBeenCalled();
  });
  it("confirmar → aplica e audita", async () => {
    db.bulkAdjustPrices.mockResolvedValue({ changes: [{ id: "i1", name: "Heineken", oldPrice: 12, newPrice: 12.9, options: [] }], applied: true });
    await call("cardapio_reajustar_precos", { ids: ["i1"], percentual: 5, arredondamento: "final90", confirmar: true });
    expect(db.bulkAdjustPrices.mock.calls[0][1]).toMatchObject({ rounding: "end90", dryRun: false });
    expect(ctx.audit).toHaveBeenCalled();
  });
  it("sem filtro nenhum → erro (não reajusta o cardápio todo por engano)", async () => {
    const r = await call("cardapio_reajustar_precos", { percentual: 10 });
    expect(r.isError).toBe(true);
    expect(db.bulkAdjustPrices).not.toHaveBeenCalled();
  });
});

describe("cardapio_adicionais", () => {
  it("substitui os grupos do item do bar", async () => {
    db.setItemOptionGroups.mockResolvedValue(true);
    await call("cardapio_adicionais", {
      itemId: "i1",
      grupos: [{ grupo: "Adicionais", max: 3, opcoes: [{ nome: "Bacon", preco: 4 }] }],
    });
    expect(db.setItemOptionGroups).toHaveBeenCalledWith("e1", "i1", [
      { name: "Adicionais", required: false, minSelect: 0, maxSelect: 3, options: [{ name: "Bacon", priceDelta: 4, active: true }] },
    ]);
  });
  it("item de outro bar → não encontrado", async () => {
    db.setItemOptionGroups.mockResolvedValue(false);
    const r = await call("cardapio_adicionais", { itemId: "x", grupos: [] });
    expect(r.isError).toBe(true);
  });
});

describe("cardapio_link_fotos", () => {
  it("devolve o link de 24 h do bar e quantos itens estão sem foto", async () => {
    process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";
    process.env.APP_BASE_URL = "https://jurandir.app.br";
    const t = txt(await call("cardapio_link_fotos", {}));
    expect(t).toMatch(/https:\/\/jurandir\.app\.br\/fotos\?t=/);
    expect(t).toContain("1 item(ns) sem foto");
    expect(t).toMatch(/24 h/);
    const tok = decodeURIComponent(t.match(/t=([^\s]+)/)![1]);
    const { verifyPhotoLinkToken } = await import("@/lib/mcp/photo-link");
    expect(await verifyPhotoLinkToken(tok)).toEqual({ establishmentId: "e1", connectionId: "conn1" });
  });
});
