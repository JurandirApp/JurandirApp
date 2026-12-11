/**
 * Chave canônica de mesa — pra NÃO dividir a mesma mesa por variação de
 * digitação: minúsculas + espaços colapsados + zero à esquerda removido nos
 * números. "Mesa 02" = "Mesa 2" = "mesa  2" → "mesa 2". ("T", "Fumodromo"
 * continuam distintos; "Mesa 10" ≠ "Mesa 1".)
 */
export function normTableLabel(s: string): string {
  return (s || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\d+/g, (n) => String(parseInt(n, 10)));
}
