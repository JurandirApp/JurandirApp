import { describe, it, expect } from "vitest";
import { normalizeCity, canonicalCityOrRaw, BR_STATES, citiesOf } from "@/lib/geo/br-city";

describe("normalizeCity", () => {
  it.each([
    ["Itajai", "Itajaí/SC"],
    ["Itajaí/SC", "Itajaí/SC"],
    ["Londrina / PR", "Londrina/PR"],
    ["Londrina / Pr", "Londrina/PR"],
    ["Salinopolis / Para", "Salinópolis/PA"],
    ["Salinópolis", "Salinópolis/PA"],
    ["Curitiba", "Curitiba/PR"],
    ["  itajaí - sc ", "Itajaí/SC"],
    ["Itajaí (SC)", "Itajaí/SC"],
    ["Balneario Camboriu, Santa Catarina", "Balneário Camboriú/SC"],
    ["Embu Guacu", "Embu-Guaçu/SP"],
    ["Ji-Paraná", "Ji-Paraná/RO"],
  ])("%j → %s", (input, out) => {
    expect(normalizeCity(input)).toEqual({ ok: true, city: out });
  });

  it("UF informada separadamente vale", () => {
    expect(normalizeCity("Bom Jesus", "PI")).toEqual({ ok: true, city: "Bom Jesus/PI" });
    expect(normalizeCity("itajai", "sc")).toEqual({ ok: true, city: "Itajaí/SC" });
  });
  it("nome em mais de um estado sem UF → pede o estado", () => {
    expect(normalizeCity("Bom Jesus")).toEqual({ ok: false, error: "cityNeedsState" });
  });
  it("cidade que não existe, ou não existe naquele estado → desconhecida", () => {
    expect(normalizeCity("Cidade Inventada")).toEqual({ ok: false, error: "cityUnknown" });
    expect(normalizeCity("Itajaí/PR")).toEqual({ ok: false, error: "cityUnknown" });
    expect(normalizeCity("Londrina", "SC")).toEqual({ ok: false, error: "cityUnknown" });
    expect(normalizeCity("")).toEqual({ ok: false, error: "cityUnknown" });
  });
  it("leitura tolerante: devolve o texto original se não reconhecer", () => {
    expect(canonicalCityOrRaw("Londrina / Pr")).toBe("Londrina/PR");
    expect(canonicalCityOrRaw("Xyz")).toBe("Xyz");
    expect(canonicalCityOrRaw(null)).toBeNull();
  });
  it("lista de estados e cidades por estado", () => {
    expect(BR_STATES).toHaveLength(27);
    expect(citiesOf("SC")).toContain("Itajaí");
    expect(citiesOf("XX")).toEqual([]);
  });
});

import { toSearchEventRows } from "@/lib/admin/adapters";
describe("buscas antigas agrupam pela cidade padronizada", () => {
  it("evento com 'Londrina / Pr' vira 'Londrina/PR'", () => {
    const rows = toSearchEventRows({ city: "Londrina / Pr", neighborhood: null, cuisine: null, type: null, createdAt: new Date() });
    expect(rows[0]).toMatchObject({ field: "city", value: "Londrina/PR" });
  });
});
