import { describe, it, expect } from "vitest";
import { buildTunaBankChangeBody, maskTunaBank } from "@/lib/payments/tuna";
import { tunaBankChangeSchema } from "@/lib/validation";

// Formato do Merchant/GetMerchant (homologação, 2026-12-03).
const merchant = {
  id: 39,
  externalId: "jur_e1",
  document: "12345678000190",
  documentType: "CNPJ",
  name: "Bar LTDA",
  fantasyName: "Bar",
  countryId: 1,
  statusId: "1",
  paymentBlocked: false,
  mccCode: "5812",
  registrationDate: "2026-11-01",
  condition: "cond-original",
  conditionDescription: "x",
  stateFiscalDocument: "ISENTO",
  acceptedContract: true,
  multiStore: false,
  paymentByMain: false,
  pixKeyType: "2",
  pixKey: "12345678000190",
  configuration: { frontEnd: { color: "#000" }, registration: {} },
  services: [],
  serviceRegistrations: [{ serviceId: "1", serviceStatus: "A" }],
  contact: { name: "Ze", email: "ze@bar.com", phone: "11999990000", cellPhone: "11999990000" },
  legalRepresentative: { name: "Ze", document: "12345678909", birthday: "1980-01-02" },
  bankAccounts: [
    { externalId: "jur_e1_b1", document: "12345678000190", documentType: "CNPJ", accountType: "C", bankCode: "260", agency: "0001", number: "1234567-8", services: [] },
  ],
  address: { street: "Rua A", number: "10", complement: "", neighborhood: "Centro", city: "Itajaí", state: "SC", postalCode: "88301000" },
  payoutStatus: "x",
  originalConditionId: "y",
  lastChange: "z",
  kycLevel: "1",
  hasPayoutFee: false,
  riskStatusId: "1",
};
const bank = { bankCode: "341", agency: "0733", account: "12345-6", accountType: "S" as const };

describe("buildTunaBankChangeBody", () => {
  it("troca só a conta: mesmo externalId, mesma condição, conta nova com o documento do bar", () => {
    const b = buildTunaBankChangeBody(merchant, { bank }, "jur_e1_bx");
    expect(b.externalId).toBe("jur_e1");
    expect(b.condition).toBe("cond-original");
    expect(b.mccCode).toBe("5812");
    expect(b.acceptedContract).toBe(true);
    expect(b.bankAccounts).toEqual([
      { externalId: "jur_e1_bx", document: "12345678000190", documentType: "CNPJ", accountType: "S", bankCode: "341", agency: "0733", number: "12345-6" },
    ]);
    expect(b.pixKeyType).toBe("2");
    expect(b.pixKey).toBe("12345678000190");
    expect(b.address).toEqual({ ...merchant.address, phone: "11999990000" });
  });
  it("não reenvia campos só de leitura da Tuna", () => {
    const b = buildTunaBankChangeBody(merchant, { bank }, "x") as Record<string, unknown>;
    for (const k of ["id", "statusId", "paymentBlocked", "registrationDate", "serviceRegistrations", "configuration", "services", "riskStatusId", "kycLevel", "lastChange"]) {
      expect(b).not.toHaveProperty(k);
    }
  });
  it("chave Pix nova substitui a atual quando informada", () => {
    const b = buildTunaBankChangeBody(merchant, { bank, pix: { pixKeyType: "4", pixKey: "ze@bar.com" } }, "x");
    expect(b.pixKeyType).toBe("4");
    expect(b.pixKey).toBe("ze@bar.com");
  });
  it("CPF: mantém aniversário, nome da mãe e profissão que a Tuna devolveu", () => {
    const cpf = { ...merchant, documentType: "CPF", document: "12345678909", birthday: "1980-01-02", motherName: "Maria", occupation: "Comerciante" };
    const b = buildTunaBankChangeBody(cpf, { bank }, "x") as Record<string, unknown>;
    expect(b).toMatchObject({ birthday: "1980-01-02", motherName: "Maria", occupation: "Comerciante" });
    expect((b.bankAccounts as { documentType: string }[])[0].documentType).toBe("CPF");
  });
});

describe("maskTunaBank", () => {
  it("mostra banco, agência e só o final da conta", () => {
    expect(maskTunaBank(merchant)).toEqual({
      bankCode: "260",
      agency: "0001",
      account: "•••567-8",
      accountType: "C",
      pixKeyType: "2",
      pixKey: "•••0190",
    });
  });
  it("sem conta → null", () => {
    expect(maskTunaBank({ ...merchant, bankAccounts: [] })).toBeNull();
  });
});

describe("tunaBankChangeSchema", () => {
  it("aceita conta + senha, Pix opcional", () => {
    expect(tunaBankChangeSchema.safeParse({ bank, password: "x" }).success).toBe(true);
    expect(tunaBankChangeSchema.safeParse({ bank, password: "x", pix: { pixKeyType: "4", pixKey: "a@b.co" } }).success).toBe(true);
  });
  it("recusa sem senha ou com conta sem dígito", () => {
    expect(tunaBankChangeSchema.safeParse({ bank }).success).toBe(false);
    expect(tunaBankChangeSchema.safeParse({ bank: { ...bank, account: "123456" }, password: "x" }).success).toBe(false);
  });
});
