/** Hosts dos assistentes conhecidos; qualquer outro aparece como "não verificado". */
const KNOWN_REDIRECT_HOSTS = new Set([
  "claude.ai",
  "claude.com",
  "chatgpt.com",
  "chat.openai.com",
  "gemini.google.com",
  "localhost",
  "127.0.0.1",
]);

/**
 * Para onde o código vai: o nome do cliente é escolhido por quem registrou
 * (registro aberto), então a tela mostra o host real e marca os desconhecidos.
 */
export function redirectTarget(uri: string): { host: string; known: boolean } {
  const host = new URL(uri).hostname;
  return { host, known: KNOWN_REDIRECT_HOSTS.has(host) };
}
