/**
 * Cabeçalhos das páginas do MCP abertas pelo dono do bar (tela de permissão e
 * link de fotos): proibido emoldurar em outro site (clickjacking).
 * Usado em next.config.ts → headers().
 */
export function mcpPageSecurityHeaders(): { source: string; headers: { key: string; value: string }[] }[] {
  const headers = [
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
    { key: "X-Frame-Options", value: "DENY" },
  ];
  return ["/mcp/autorizar", "/:locale(en|es)/mcp/autorizar", "/fotos", "/:locale(en|es)/fotos", "/convite-garcom", "/:locale(en|es)/convite-garcom"].map((source) => ({
    source,
    headers,
  }));
}
