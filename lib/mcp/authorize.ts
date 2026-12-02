import { mcpResource } from "./oauth";

export type AuthorizeParams = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
};

/**
 * Valida a query do /authorize contra o cliente registrado. Nunca redirecionar
 * para um redirect_uri que não passou daqui.
 */
export function validateAuthorizeParams(
  p: URLSearchParams,
  client: { redirectUris: string[] } | null,
): { ok: true; params: AuthorizeParams } | { ok: false; error: string } {
  if (!client) return { ok: false, error: "invalid_client" };
  if (p.get("response_type") !== "code") return { ok: false, error: "unsupported_response_type" };
  const clientId = p.get("client_id") ?? "";
  const redirectUri = p.get("redirect_uri") ?? "";
  if (!clientId || !client.redirectUris.includes(redirectUri)) return { ok: false, error: "invalid_redirect_uri" };
  const codeChallenge = p.get("code_challenge") ?? "";
  if (codeChallenge.length < 43 || codeChallenge.length > 128) return { ok: false, error: "invalid_request" };
  if (p.get("code_challenge_method") !== "S256") return { ok: false, error: "invalid_request" };
  const resource = p.get("resource");
  if (resource && resource.replace(/\/$/, "") !== mcpResource()) return { ok: false, error: "invalid_target" };
  const state = p.get("state") ?? undefined;
  return { ok: true, params: { clientId, redirectUri, codeChallenge, ...(state ? { state } : {}) } };
}

export { redirectTarget } from "./redirect-target";
