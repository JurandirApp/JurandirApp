import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcp } from "@/lib/mcp/context";
import { buildMcpServer } from "@/lib/mcp/server";
import { corsPreflight, MCP_CORS } from "@/lib/mcp/metadata";
import { mcpBaseUrl } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function OPTIONS(): Promise<Response> {
  return corsPreflight();
}

function unauthorized(): Response {
  return Response.json(
    { error: "unauthorized" },
    {
      status: 401,
      headers: {
        ...MCP_CORS,
        "WWW-Authenticate": `Bearer resource_metadata="${mcpBaseUrl()}/.well-known/oauth-protected-resource"`,
      },
    },
  );
}

/** Endpoint MCP (Streamable HTTP, stateless, respostas JSON). */
export async function POST(req: Request): Promise<Response> {
  const ctx = await authenticateMcp(req);
  if (!ctx) return unauthorized();

  const server = buildMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const res = await transport.handleRequest(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(MCP_CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/** Sem sessão/SSE no modo stateless. */
export async function GET(): Promise<Response> {
  return new Response("Method Not Allowed", { status: 405, headers: { ...MCP_CORS, Allow: "POST, OPTIONS" } });
}

export const DELETE = GET;
