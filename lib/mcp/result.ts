import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { McpUserError } from "./context";

/** Resultado de texto simples. */
export function text(s: string): CallToolResult {
  return { content: [{ type: "text", text: s }] };
}

/** Converte McpUserError em resultado de erro legível (não 500). */
export async function guard(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof McpUserError) return { isError: true, content: [{ type: "text", text: e.message }] };
    console.error("[mcp] tool error", e);
    return { isError: true, content: [{ type: "text", text: "Erro inesperado. Tente de novo em instantes." }] };
  }
}
