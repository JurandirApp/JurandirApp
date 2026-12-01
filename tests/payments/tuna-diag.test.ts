import { describe, it, expect } from "vitest";
import { TunaError, tunaErrorDiagnostics } from "@/lib/payments/tuna";

describe("diagnóstico seguro da recusa da Tuna", () => {
  it("400 de validação: título e campos reclamados, sem números longos", () => {
    const body = JSON.stringify({
      title: "One or more validation errors occurred.",
      status: 400,
      errors: { "PaymentData.Customer.Document": ["Invalid document 12345678901"], FrontData: ["required"] },
    });
    const d = tunaErrorDiagnostics(new TunaError(400, null, body));
    expect(d.status).toBe(400);
    expect(d.body_title).toBe("One or more validation errors occurred.");
    expect(d.errors).toEqual({ "PaymentData.Customer.Document": ["Invalid document ****"], FrontData: ["required"] });
    expect(JSON.stringify(d)).not.toContain("12345678901");
  });

  it("corpo vazio ou não-JSON não quebra", () => {
    expect(tunaErrorDiagnostics(new TunaError(400, null, "")).raw).toBe("vazio");
    expect(tunaErrorDiagnostics(new TunaError(400, null, "<html>")).raw).toBe("nao-json (6 bytes)");
  });

  it("guarda o code e a mensagem curta da Tuna", () => {
    const d = tunaErrorDiagnostics(new TunaError(422, -191, JSON.stringify({ code: -191, message: "SRVMerchantNoPlan" })));
    expect(d.code).toBe(-191);
    expect(d.message).toBe("SRVMerchantNoPlan");
  });
});
