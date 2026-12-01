// Token de quem abriu a conta dividida (permite editar os valores). Fica só no
// navegador dele: `localStorage["jur_split_owner"]` = { [orderId]: token }, no
// máximo 20 pedidos. Toda leitura/escrita protegida (aba privada, bloqueio).

const KEY = "jur_split_owner";
const MAX = 20;

type Entry = [orderId: string, token: string];

function read(): Entry[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((e): e is Entry => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveOwnerToken(orderId: string, token: string): void {
  try {
    const list = read().filter(([id]) => id !== orderId);
    list.push([orderId, token]);
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    /* sem armazenamento: só não dá pra editar depois */
  }
}

export function ownerTokenFor(orderId: string): string | null {
  return read().find(([id]) => id === orderId)?.[1] ?? null;
}
