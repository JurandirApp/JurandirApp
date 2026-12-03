import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/auth/bearer", () => ({ authAdmin: vi.fn(async () => ({ role: "ADMIN" })) }));
vi.mock("@/lib/db/admin", () => ({
  listSearchEvents: vi.fn(async () => [
    { city: "Londrina / Pr", neighborhood: null, cuisine: null, type: null },
    { city: "Londrina/PR", neighborhood: null, cuisine: null, type: null },
    { city: "Itajai", neighborhood: null, cuisine: null, type: null },
  ]),
}));
import { GET } from "@/app/api/public/admin/searches/route";

describe("API de buscas (app) agrupa cidades antigas", () => {
  it("mesma cidade escrita de jeitos diferentes conta junto", async () => {
    const j = await (await GET(new Request("https://x/api/public/admin/searches"))).json();
    expect(JSON.stringify(j.dims.city)).toContain("Londrina/PR");
    expect(JSON.stringify(j.dims.city)).not.toContain("Londrina / Pr");
    expect(JSON.stringify(j.dims.city)).toContain("Itajaí/SC");
  });
});
