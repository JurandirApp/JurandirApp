import { describe, it, expect } from "vitest";
import {
  DEFAULT_TAXONOMY,
  applyRenames,
  canonicalPair,
  customerMenu,
  effectiveTaxonomy,
  normalizeTaxonomy,
  sortByTaxonomy,
  taxonomyHas,
  taxonomyInUse,
} from "@/lib/domain/menu-taxonomy";

// Divisão proposta pelo Miami Beach (trecho).
const MIAMI = [
  { name: "Bebidas", subs: ["Águas", "Cervejas 600 ml", "Cervejas long neck"] },
  { name: "Comidas", subs: ["Camarões", "Peixes"] },
];

const it_ = (name: string, category: string, subcategory: string, active = true) => ({
  name,
  category,
  subcategory,
  active,
});

describe("normalizeTaxonomy", () => {
  it("limpa nomes, remove vazios e repetidos (ignora maiúsculas e acentos)", () => {
    expect(
      normalizeTaxonomy([
        { name: "  Bebidas ", subs: ["Águas", "aguas", " ", "Sucos"] },
        { name: "bebidas", subs: ["X"] },
        { name: "", subs: ["Y"] },
        "lixo",
      ]),
    ).toEqual([{ name: "Bebidas", subs: ["Águas", "Sucos"] }]);
  });
  it("formato inválido → null", () => {
    expect(normalizeTaxonomy({})).toBeNull();
  });
});

describe("effectiveTaxonomy", () => {
  it("sem lista salva usa a padrão da plataforma", () => {
    expect(effectiveTaxonomy(null)).toEqual(DEFAULT_TAXONOMY);
  });
  it("acrescenta no fim o que existe nos itens e não está na lista (nada some)", () => {
    const t = effectiveTaxonomy(MIAMI, [it_("Gin", "Bebidas", "Doses"), it_("Pudim", "Sobremesas", "Doces")]);
    expect(t.find((c) => c.name === "Bebidas")?.subs).toEqual(["Águas", "Cervejas 600 ml", "Cervejas long neck", "Doses"]);
    expect(t.at(-1)).toEqual({ name: "Sobremesas", subs: ["Doces"] });
  });
});

describe("ordem do cardápio", () => {
  it("categoria/sub na ordem do bar e A-Z dentro da subcategoria (exemplo do Miami)", () => {
    const items = [
      it_("Tijuca", "Bebidas", "Cervejas 600 ml"),
      it_("Peixe frito", "Comidas", "Peixes"),
      it_("Amstel", "Bebidas", "Cervejas 600 ml"),
      it_("Água com gás", "Bebidas", "Águas"),
      it_("Império", "Bebidas", "Cervejas 600 ml"),
      it_("heineken", "Bebidas", "Cervejas 600 ml"),
    ];
    expect(sortByTaxonomy(items, MIAMI).map((i) => i.name)).toEqual([
      "Água com gás",
      "Amstel",
      "heineken",
      "Império",
      "Tijuca",
      "Peixe frito",
    ]);
  });
  it("números pelo valor: Combo 2 antes de Combo 10", () => {
    const tax = [{ name: "C", subs: ["S"] }];
    const r = sortByTaxonomy([it_("Combo 10", "C", "S"), it_("Combo 2", "C", "S")], tax);
    expect(r.map((i) => i.name)).toEqual(["Combo 2", "Combo 10"]);
  });
});

describe("cliente", () => {
  it("só categorias/subcategorias com item ativo; itens na grafia da lista", () => {
    const { items, categories } = customerMenu(
      [it_("Skol", "bebidas", "cervejas 600 ML"), it_("Pausado", "Comidas", "Peixes", false)],
      MIAMI,
    );
    expect(items[0]).toMatchObject({ category: "Bebidas", subcategory: "Cervejas 600 ml" });
    expect(categories).toEqual([{ name: "Bebidas", subs: ["Cervejas 600 ml"] }]);
  });
  it("taxonomyInUse ignora categoria vazia", () => {
    expect(taxonomyInUse(MIAMI, [it_("Skol", "Bebidas", "Cervejas 600 ml")])).toEqual([
      { name: "Bebidas", subs: ["Cervejas 600 ml"] },
    ]);
  });
});

describe("validação e renomeação", () => {
  it("taxonomyHas / canonicalPair ignoram maiúsculas e acentos", () => {
    expect(taxonomyHas(MIAMI, "bebidas", "aguas")).toBe(true);
    expect(canonicalPair(MIAMI, "COMIDAS", "camaroes")).toEqual(["Comidas", "Camarões"]);
    expect(canonicalPair(MIAMI, "Comidas", "Doses")).toBeNull();
  });
  it("applyRenames: categoria primeiro, depois a subcategoria dentro do nome novo", () => {
    const r = {
      categories: [{ from: "Alimentos", to: "Comidas" }],
      subcategories: [{ category: "Comidas", from: "Pratos", to: "Pratos à la carte" }],
    };
    expect(applyRenames("Alimentos", "Pratos", r)).toEqual(["Comidas", "Pratos à la carte"]);
    expect(applyRenames("Bebidas", "Pratos", r)).toEqual(["Bebidas", "Pratos"]);
  });
});
