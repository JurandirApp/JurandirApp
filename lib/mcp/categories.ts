import { getMenuTaxonomy } from "@/lib/db/menu-taxonomy";
import { taxKey } from "@/lib/domain/menu-taxonomy";
import { McpUserError } from "./context";

/** Confere nomes de categoria contra a lista DO BAR (ignora maiúsculas/acentos)
 *  e devolve a grafia oficial. Nome desconhecido → erro com as opções. */
export async function canonicalCategories(establishmentId: string, names: string[]): Promise<string[]> {
  const tax = await getMenuTaxonomy(establishmentId);
  const out: string[] = [];
  const bad: string[] = [];
  for (const n of names) {
    const c = tax.find((x) => taxKey(x.name) === taxKey(n));
    if (c) out.push(c.name);
    else bad.push(n);
  }
  if (bad.length) {
    throw new McpUserError(`Categoria inválida: ${bad.join(", ")}. Use: ${tax.map((c) => c.name).join(", ")}.`);
  }
  return [...new Set(out)];
}
