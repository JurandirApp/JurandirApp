import { describe, it, expect } from "vitest";
import { menuKinds } from "@/lib/domain/menu-kinds";

const item = (name: string, category = "Outros", subcategory = "Outros") => ({ name, category, subcategory });

describe("menuKinds — categorias da Home que o bar tem no cardápio", () => {
  it("usa a subcategoria padrão do painel", () => {
    expect(
      menuKinds([
        item("Heineken Long Neck", "Bebidas", "Cervejas"),
        item("Batata Frita", "Alimentos", "Porções"),
        item("Mix de Castanhas", "Snacks", "Petiscos"),
        item("Aperol Spritz", "Bebidas", "Drinks"),
        item("Churros", "Sobremesas", "Doces"),
      ]),
    ).toEqual(["beers", "snacks", "portions", "drinks", "desserts"]);
  });

  it("chopp conta como cerveja", () => {
    expect(menuKinds([item("Chopp Brahma 300ml", "Bebidas", "Chopp")])).toEqual(["beers"]);
  });

  it("caipirinha é achada pelo nome (fica dentro de Drinks)", () => {
    expect(menuKinds([item("Caipirinha de Limão", "Bebidas", "Drinks")])).toEqual(["caipirinhas", "drinks"]);
    expect(menuKinds([item("Caipiroska de morango")])).toEqual(["caipirinhas"]);
  });

  it("acha pelo nome mesmo com categoria fora do padrão, sem ligar pra acento/maiúscula", () => {
    expect(menuKinds([item("CERVEJA Original 600")])).toEqual(["beers"]);
    expect(menuKinds([item("Porcao de calabresa")])).toEqual(["portions"]);
    expect(menuKinds([item("Açaí 500ml")])).toEqual(["desserts"]);
  });

  it("não inventa categoria: refrigerante/água não viram nada", () => {
    expect(menuKinds([item("Coca-Cola lata", "Bebidas", "Refrigerantes"), item("Água sem gás", "Bebidas", "Águas")])).toEqual([]);
  });

  it("palavra dentro de outra não conta (\"gin\" em \"original\")", () => {
    expect(menuKinds([item("Hambúrguer original")])).toEqual([]);
  });
});
