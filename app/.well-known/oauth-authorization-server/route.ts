import { authorizationServerMetadata, corsPreflight, MCP_CORS } from "@/lib/mcp/metadata";

export const dynamic = "force-dynamic";

export async function OPTIONS(): Promise<Response> {
  return corsPreflight();
}

/** RFC 8414 — metadados do servidor de autorização. */
export async function GET(): Promise<Response> {
  return Response.json(authorizationServerMetadata(), { headers: MCP_CORS });
}
