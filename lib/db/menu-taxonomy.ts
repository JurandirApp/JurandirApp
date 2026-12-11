import { prisma } from "./prisma";
import {
  canonicalPair,
  effectiveTaxonomy,
  normalizeTaxonomy,
  taxKey,
  taxonomyHas,
  type Taxonomy,
  type TaxonomyRenames,
} from "@/lib/domain/menu-taxonomy";

/** Categoria/subcategoria fora da lista do bar (ou remoção de uma que tem itens). */
export class MenuCategoryError extends Error {
  constructor(
    public code: "invalidCategory" | "categoryInUse",
    public pairs: string[] = [],
  ) {
    super(code);
    this.name = "MenuCategoryError";
  }
}

/** Lista em vigor do bar (salva ou padrão, + o que existir nos itens). */
export async function getMenuTaxonomy(establishmentId: string): Promise<Taxonomy> {
  const [est, items] = await Promise.all([
    prisma.establishment.findUnique({ where: { id: establishmentId }, select: { menuTaxonomy: true } }),
    prisma.menuItem.findMany({ where: { establishmentId }, select: { category: true, subcategory: true } }),
  ]);
  return effectiveTaxonomy(est?.menuTaxonomy ?? null, items);
}

/**
 * Grafia oficial da dupla categoria/subcategoria pra salvar um item. Bar que já
 * organizou as categorias (lista salva) → precisa estar na lista; bar com a
 * lista padrão → aceita como veio (comportamento antigo, ex.: app antigo).
 */
export async function resolveItemCategory(
  establishmentId: string,
  category: string,
  subcategory: string,
): Promise<[string, string]> {
  const est = await prisma.establishment.findUnique({
    where: { id: establishmentId },
    select: { menuTaxonomy: true },
  });
  const saved = est?.menuTaxonomy == null ? null : normalizeTaxonomy(est.menuTaxonomy);
  if (!saved) return [category.trim(), subcategory.trim()];
  const pair = canonicalPair(saved, category, subcategory);
  if (!pair) throw new MenuCategoryError("invalidCategory", [`${category} › ${subcategory}`]);
  return pair;
}

/**
 * Salva a lista do bar aplicando as renomeações nos itens, no horário da cozinha
 * e nas impressoras (tudo numa transação). Recusa se algum item ficar numa
 * categoria/subcategoria que saiu da lista (o painel pede pra mover antes).
 */
export async function saveMenuTaxonomy(
  establishmentId: string,
  raw: unknown,
  renames: TaxonomyRenames,
): Promise<Taxonomy> {
  const tax = normalizeTaxonomy(raw);
  if (!tax || tax.length === 0) throw new MenuCategoryError("invalidCategory");

  return prisma.$transaction(async (tx) => {
    const insensitive = (v: string) => ({ equals: v, mode: "insensitive" as const });
    for (const r of renames.categories) {
      if (!r.from.trim() || !r.to.trim() || taxKey(r.from) === taxKey(r.to)) continue;
      await tx.menuItem.updateMany({
        where: { establishmentId, category: insensitive(r.from) },
        data: { category: r.to.trim() },
      });
    }
    for (const r of renames.subcategories) {
      if (!r.from.trim() || !r.to.trim() || taxKey(r.from) === taxKey(r.to)) continue;
      await tx.menuItem.updateMany({
        where: { establishmentId, category: insensitive(r.category), subcategory: insensitive(r.from) },
        data: { subcategory: r.to.trim() },
      });
    }

    // Categorias referenciadas por nome fora dos itens: cozinha e impressoras.
    const renameCat = (name: string) => {
      const r = renames.categories.find((x) => taxKey(x.from) === taxKey(name));
      return r ? r.to.trim() : name;
    };
    const est = await tx.establishment.findUnique({
      where: { id: establishmentId },
      select: { kitchenCategories: true },
    });
    const printers = await tx.printer.findMany({
      where: { establishmentId },
      select: { id: true, categories: true },
    });

    // Nenhum item pode ficar fora da lista nova.
    const items = await tx.menuItem.findMany({
      where: { establishmentId },
      select: { category: true, subcategory: true },
    });
    const orphans = [
      ...new Set(
        items.filter((i) => !taxonomyHas(tax, i.category, i.subcategory)).map((i) => `${i.category} › ${i.subcategory}`),
      ),
    ];
    if (orphans.length) throw new MenuCategoryError("categoryInUse", orphans.slice(0, 10));

    // Grafia oficial nos itens (ex.: "cervejas" → "Cervejas").
    for (const c of tax) {
      await tx.menuItem.updateMany({
        where: { establishmentId, category: insensitive(c.name), NOT: { category: c.name } },
        data: { category: c.name },
      });
    }

    await tx.establishment.update({
      where: { id: establishmentId },
      data: {
        menuTaxonomy: tax,
        kitchenCategories: [...new Set((est?.kitchenCategories ?? []).map(renameCat))],
      },
    });
    for (const p of printers) {
      const next = [...new Set(p.categories.map(renameCat))];
      if (next.join("\u0000") !== p.categories.join("\u0000")) {
        await tx.printer.update({ where: { id: p.id }, data: { categories: next } });
      }
    }
    return tax;
  });
}

/** Move vários itens do bar pra uma categoria/subcategoria da lista em vigor. */
export async function moveMenuItems(
  establishmentId: string,
  itemIds: string[],
  category: string,
  subcategory: string,
): Promise<number> {
  if (itemIds.length === 0) return 0;
  const tax = await getMenuTaxonomy(establishmentId);
  const pair = canonicalPair(tax, category, subcategory);
  if (!pair) throw new MenuCategoryError("invalidCategory", [`${category} › ${subcategory}`]);
  const r = await prisma.menuItem.updateMany({
    where: { establishmentId, id: { in: itemIds } },
    data: { category: pair[0], subcategory: pair[1] },
  });
  return r.count;
}
