import { prisma } from "@/lib/db/prisma";
import { isAllowedRedirectUri } from "@/lib/mcp/oauth";
import { corsPreflight, MCP_CORS } from "@/lib/mcp/metadata";

export const dynamic = "force-dynamic";

export async function OPTIONS(): Promise<Response> {
  return corsPreflight();
}

const bad = (error: string) => Response.json({ error }, { status: 400, headers: MCP_CORS });

/** RFC 7591 — registro dinâmico de cliente público (sem segredo). */
export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return bad("invalid_client_metadata");
  }
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 10 || !uris.every((u) => typeof u === "string")) {
    return bad("invalid_client_metadata");
  }
  if (!uris.every((u) => isAllowedRedirectUri(u as string))) return bad("invalid_redirect_uri");
  const rawName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const name = (rawName || "Assistente de IA").slice(0, 80);

  const client = await prisma.mcpClient.create({ data: { name, redirectUris: uris as string[] } });
  return Response.json(
    {
      client_id: client.id,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    { status: 201, headers: MCP_CORS },
  );
}
