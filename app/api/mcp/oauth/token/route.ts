import { exchangeCode, refreshTokens } from "@/lib/mcp/token";
import { corsPreflight, MCP_CORS } from "@/lib/mcp/metadata";

export const dynamic = "force-dynamic";

export async function OPTIONS(): Promise<Response> {
  return corsPreflight();
}

async function readForm(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const j = (await req.json()) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(j).filter(([, v]) => typeof v === "string"),
      ) as Record<string, string>;
    }
    return Object.fromEntries(new URLSearchParams(await req.text()));
  } catch {
    return {};
  }
}

const NO_STORE = { ...MCP_CORS, "Cache-Control": "no-store" };

/** OAuth token endpoint (cliente público, PKCE). */
export async function POST(req: Request): Promise<Response> {
  const f = await readForm(req);
  const r =
    f.grant_type === "authorization_code"
      ? await exchangeCode(f)
      : f.grant_type === "refresh_token"
        ? await refreshTokens(f)
        : ({ ok: false, error: "unsupported_grant_type" } as const);
  if (!r.ok) return Response.json({ error: r.error }, { status: 400, headers: NO_STORE });
  return Response.json(r.body, { headers: NO_STORE });
}
