import { mcpBaseUrl, mcpResource } from "./oauth";

/** CORS aberto: os clientes de IA chamam de vários domínios. */
export const MCP_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
};

export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: MCP_CORS });
}

export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [mcpBaseUrl()],
    bearer_methods_supported: ["header"],
    scopes_supported: ["estabelecimento"],
  };
}

export function authorizationServerMetadata() {
  const base = mcpBaseUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/api/mcp/oauth/authorize`,
    token_endpoint: `${base}/api/mcp/oauth/token`,
    registration_endpoint: `${base}/api/mcp/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["estabelecimento"],
  };
}
