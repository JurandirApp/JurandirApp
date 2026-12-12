import { describe, it, expect } from "vitest";
import {
  DEFAULT_MIN_ORDER_MESSAGE,
  belowMinOrder,
  minOrderBlocks,
  minOrderOf,
  minOrderSettingsOf,
  minOrderText,
  parseMinOrderSettings,
} from "@/lib/domain/min-order";

const row = (over: Partial<Parameters<typeof minOrderOf>[0]> = {}) => ({
  minOrderEnabled: true,
  minOrderAmount: 250,
  minOrderMode: "block",
  minOrderMessage: null,
  ...over,
});

describe("minOrderOf", () => {
  it("desligado → null (o cardápio não mostra nada)", () => {
    expect(minOrderOf(row({ minOrderEnabled: false }))).toBeNull();
  });
  it("ligado → valor, modo e texto padrão", () => {
    expect(minOrderOf(row())).toEqual({ amount: 250, mode: "block", message: DEFAULT_MIN_ORDER_MESSAGE });
  });
  it("modo desconhecido vira 'warn'; Decimal (string) vira número", () => {
    expect(minOrderOf(row({ minOrderMode: "x", minOrderAmount: "99.90" }))).toMatchObject({
      amount: 99.9,
      mode: "warn",
    });
  });
});

describe("bloqueio por pedido (base = itens)", () => {
  const block = minOrderOf(row())!;
  const warn = minOrderOf(row({ minOrderMode: "warn" }))!;
  it("bloqueia abaixo do mínimo só no modo block", () => {
    expect(minOrderBlocks(block, 249.99)).toBe(true);
    expect(minOrderBlocks(warn, 10)).toBe(false);
  });
  it("exatamente o mínimo passa (comparação em centavos)", () => {
    expect(minOrderBlocks(block, 250)).toBe(false);
    expect(minOrderBlocks(block, 0.1 + 249.9)).toBe(false);
    expect(belowMinOrder(block, 250)).toBe(false);
  });
  it("sem configuração nunca bloqueia", () => {
    expect(minOrderBlocks(null, 1)).toBe(false);
    expect(belowMinOrder(null, 1)).toBe(false);
  });
});

describe("texto e formulário", () => {
  it("{valor} vira o valor formatado", () => {
    const cfg = minOrderOf(row({ minOrderMessage: "Mínimo de {valor} por mesa ({valor})" }))!;
    expect(minOrderText(cfg, (v) => `R$ ${v.toFixed(2)}`)).toBe("Mínimo de R$ 250.00 por mesa (R$ 250.00)");
  });
  it("parse: aceita vírgula, arredonda centavos, recusa valor inválido", () => {
    expect(parseMinOrderSettings({ enabled: true, amount: "250,5", mode: "block", message: " Oi " })).toEqual({
      enabled: true,
      amount: 250.5,
      mode: "block",
      message: "Oi",
    });
    expect(parseMinOrderSettings({ enabled: true, amount: 0 })).toBeNull();
    expect(parseMinOrderSettings({ enabled: true, amount: "abc" })).toBeNull();
    expect(parseMinOrderSettings(null)).toBeNull();
  });
  it("parse: mensagem vazia volta ao texto padrão", () => {
    expect(parseMinOrderSettings({ amount: 100, message: "  " })?.message).toBe(DEFAULT_MIN_ORDER_MESSAGE);
  });
  it("settings: desligado mantém o valor salvo pra quando religar", () => {
    expect(minOrderSettingsOf(row({ minOrderEnabled: false, minOrderAmount: 300 }))).toMatchObject({
      enabled: false,
      amount: 300,
    });
  });
});
