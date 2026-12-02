import { corsPreflight, MCP_CORS, protectedResourceMetadata } from "@/lib/mcp/metadata";

export const dynamic = "force-dynamic";

export async function OPTIONS(): Promise<Response> {
  return corsPreflight();
}

/** RFC 9728 — metadados do recurso protegido (o endpoint MCP). */
export async function GET(): Promise<Response> {
  return Response.json(protectedResourceMetadata(), { headers: MCP_CORS });
}
