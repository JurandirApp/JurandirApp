// Categorias e subcategorias do cardápio, PRÓPRIAS de cada bar e ordenadas
// (Establishment.menuTaxonomy). Os itens continuam guardando os NOMES
// (MenuItem.category/subcategory) — o horário da cozinha, as impressoras, o
// filtro da Home e os apps antigos seguem funcionando sem migração.
// Bar sem lista salva → a lista padrão da plataforma (o comportamento antigo).
// Módulo puro (sem Prisma): servidor, painel e site usam.

export type TaxonomyCategory = { name: string; subs: string[] };
export type Taxonomy = TaxonomyCategory[];

/** Lista padrão da plataforma (antes era fixa no código). */
export const DEFAULT_TAXONOMY: Taxonomy = [
  { name: "Combos & Combinações", subs: ["Combos", "Combinações"] },
  { name: "Bebidas", subs: ["Drinks", "Cervejas", "Chopp", "Doses", "Refrigerantes", "Naturais", "Águas"] },
  { name: "Alimentos", subs: ["Porções", "Acompanhamentos", "Pratos", "Saudáveis"] },
  { name: "Snacks", subs: ["Salgados", "Petiscos"] },
  { name: "Sobremesas", subs: ["Sorvetes", "Doces"] },
];

export const TAXONOMY_LIMITS = { categories: 30, subsPerCategory: 40, nameLength: 40 } as const;

const FROM = "áàâãäéèêëíìîïóòôõöúùûüçñ";
const TO = "aaaaaeeeeiiiiooooouuuucn";

/** Chave de comparação: minúsculas, sem acento, espaços colapsados. */
export function taxKey(s: string): string {
  return [...String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ")]
    .map((c) => {
      const i = FROM.indexOf(c);
      return i >= 0 ? TO[i] : c;
    })
    .join("");
}

const cleanName = (s: unknown) =>
  typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, TAXONOMY_LIMITS.nameLength) : "";

/** Normaliza o que veio do painel (ou do banco): nomes limpos, sem repetição
 *  (ignora maiúsculas/acentos), dentro dos limites. Null = formato inválido. */
export function normalizeTaxonomy(raw: unknown): Taxonomy | null {
  if (!Array.isArray(raw)) return null;
  const out: Taxonomy = [];
  const seenCat = new Set<string>();
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const name = cleanName((c as { name?: unknown }).name);
    if (!name || seenCat.has(taxKey(name))) continue;
    seenCat.add(taxKey(name));
    const subsRaw = (c as { subs?: unknown }).subs;
    const subs: string[] = [];
    const seenSub = new Set<string>();
    for (const s of Array.isArray(subsRaw) ? subsRaw : []) {
      const sn = cleanName(s);
      if (!sn || seenSub.has(taxKey(sn))) continue;
      seenSub.add(taxKey(sn));
      subs.push(sn);
      if (subs.length >= TAXONOMY_LIMITS.subsPerCategory) break;
    }
    out.push({ name, subs });
    if (out.length >= TAXONOMY_LIMITS.categories) break;
  }
  return out;
}

type CatItem = { category: string; subcategory: string };

/** Lista em vigor: a salva pelo bar (ou a padrão) + qualquer categoria ou
 *  subcategoria que exista nos itens e ainda não esteja nela (no fim) — assim
 *  nenhum item some do cardápio por estar fora da lista. */
export function effectiveTaxonomy(saved: unknown, items: CatItem[] = []): Taxonomy {
  const base = (saved == null ? null : normalizeTaxonomy(saved)) ?? DEFAULT_TAXONOMY;
  const out: Taxonomy = base.map((c) => ({ name: c.name, subs: [...c.subs] }));
  for (const it of items) {
    const cat = cleanName(it.category);
    if (!cat) continue;
    let c = out.find((x) => taxKey(x.name) === taxKey(cat));
    if (!c) {
      c = { name: cat, subs: [] };
      out.push(c);
    }
    const sub = cleanName(it.subcategory);
    if (sub && !c.subs.some((s) => taxKey(s) === taxKey(sub))) c.subs.push(sub);
  }
  return out;
}

/** Só as categorias/subcategorias que têm itens (pra mostrar ao cliente). */
export function taxonomyInUse(tax: Taxonomy, items: CatItem[]): Taxonomy {
  const used = new Set(items.map((i) => `${taxKey(i.category)}\u0000${taxKey(i.subcategory)}`));
  const usedCat = new Set(items.map((i) => taxKey(i.category)));
  return tax
    .filter((c) => usedCat.has(taxKey(c.name)))
    .map((c) => ({ name: c.name, subs: c.subs.filter((s) => used.has(`${taxKey(c.name)}\u0000${taxKey(s)}`)) }));
}

/** A dupla categoria/subcategoria existe na lista? (ignora maiúsculas/acentos) */
export function taxonomyHas(tax: Taxonomy, category: string, subcategory: string): boolean {
  const c = tax.find((x) => taxKey(x.name) === taxKey(category));
  return !!c && c.subs.some((s) => taxKey(s) === taxKey(subcategory));
}

/** Grafia oficial (a da lista) de uma categoria/subcategoria digitada. */
export function canonicalPair(tax: Taxonomy, category: string, subcategory: string): [string, string] | null {
  const c = tax.find((x) => taxKey(x.name) === taxKey(category));
  const s = c?.subs.find((x) => taxKey(x) === taxKey(subcategory));
  return c && s ? [c.name, s] : null;
}

/** Ordem "humana" de nomes em pt-BR: sem acento/maiúscula e números pelo valor. */
export function compareNames(a: string, b: string): number {
  return taxKey(a).localeCompare(taxKey(b), "pt-BR", { numeric: true });
}

/** Itens na ordem do cardápio: categoria e subcategoria na ordem da lista do
 *  bar; dentro de cada subcategoria, ordem alfabética pelo nome. */
export function sortByTaxonomy<T extends CatItem & { name: string }>(items: T[], tax: Taxonomy): T[] {
  const catIdx = new Map(tax.map((c, i) => [taxKey(c.name), i]));
  const subIdx = new Map<string, number>();
  for (const c of tax) c.subs.forEach((s, i) => subIdx.set(`${taxKey(c.name)}\u0000${taxKey(s)}`, i));
  const big = Number.MAX_SAFE_INTEGER;
  return [...items].sort(
    (a, b) =>
      (catIdx.get(taxKey(a.category)) ?? big) - (catIdx.get(taxKey(b.category)) ?? big) ||
      (subIdx.get(`${taxKey(a.category)}\u0000${taxKey(a.subcategory)}`) ?? big) -
        (subIdx.get(`${taxKey(b.category)}\u0000${taxKey(b.subcategory)}`) ?? big) ||
      compareNames(a.name, b.name),
  );
}

/** Cardápio pro cliente: itens na grafia da lista e na ordem do cardápio, mais
 *  as categorias/subcategorias que têm item ATIVO (nada de aba vazia). */
export function customerMenu<T extends CatItem & { name: string; active?: boolean }>(
  rows: T[],
  saved: unknown,
): { items: T[]; categories: Taxonomy } {
  const tax = effectiveTaxonomy(saved, rows);
  const canon = rows.map((r) => {
    const p = canonicalPair(tax, r.category, r.subcategory);
    return p ? { ...r, category: p[0], subcategory: p[1] } : r;
  });
  const items = sortByTaxonomy(canon, tax);
  return { items, categories: taxonomyInUse(tax, items.filter((i) => i.active !== false)) };
}

export type TaxonomyRenames = {
  categories: { from: string; to: string }[];
  subcategories: { category: string; from: string; to: string }[]; // category = nome NOVO
};

/** Categoria/subcategoria de um item depois das renomeações (mesma regra do
 *  servidor: primeiro a categoria, depois a subcategoria dentro do nome novo). */
export function applyRenames(category: string, subcategory: string, r: TaxonomyRenames): [string, string] {
  const cr = r.categories.find((x) => taxKey(x.from) === taxKey(category));
  const cat = cr ? cr.to.trim() : category;
  const sr = r.subcategories.find((x) => taxKey(x.category) === taxKey(cat) && taxKey(x.from) === taxKey(subcategory));
  return [cat, sr ? sr.to.trim() : subcategory];
}

/** Quantos itens usam cada categoria / subcategoria (pra o painel bloquear a
 *  remoção de quem ainda tem item). Chaves normalizadas. */
export function usageCounts(items: CatItem[]): { cats: Map<string, number>; subs: Map<string, number> } {
  const cats = new Map<string, number>();
  const subs = new Map<string, number>();
  for (const i of items) {
    const ck = taxKey(i.category);
    cats.set(ck, (cats.get(ck) ?? 0) + 1);
    const sk = `${ck}\u0000${taxKey(i.subcategory)}`;
    subs.set(sk, (subs.get(sk) ?? 0) + 1);
  }
  return { cats, subs };
}

export const subKey = (category: string, sub: string) => `${taxKey(category)}\u0000${taxKey(sub)}`;
