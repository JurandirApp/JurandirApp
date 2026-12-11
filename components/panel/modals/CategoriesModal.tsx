"use client";

import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/Icon";
import { saveMenuTaxonomyAction } from "@/lib/actions/panel";
import type { MenuItem } from "@/lib/data/panel";
import {
  TAXONOMY_LIMITS,
  subKey,
  taxKey,
  usageCounts,
  type Taxonomy,
  type TaxonomyRenames,
} from "@/lib/domain/menu-taxonomy";

// Linha editável: `orig` = nome salvo (null = criada agora) — é o que permite
// mandar as renomeações pro servidor aplicar nos itens.
type SubRow = { key: number; name: string; orig: string | null };
type CatRow = { key: number; name: string; orig: string | null; subs: SubRow[] };

let seq = 0;
const nextKey = () => ++seq;

function move<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Organizar categorias (painel → Cardápio): criar, renomear, remover e mudar a
 *  ordem das categorias e subcategorias do bar. Remover só o que não tem item. */
export function CategoriesModal({
  taxonomy,
  menu,
  onClose,
  onSaved,
  onToast,
}: {
  taxonomy: Taxonomy;
  menu: MenuItem[];
  onClose: () => void;
  onSaved: (tax: Taxonomy, renames: TaxonomyRenames) => void;
  onToast: (msg: string) => void;
}) {
  const t = useTranslations("panel.categories");
  const [rows, setRows] = useState<CatRow[]>(() =>
    taxonomy.map((c) => ({
      key: nextKey(),
      name: c.name,
      orig: c.name,
      subs: c.subs.map((s) => ({ key: nextKey(), name: s, orig: s })),
    })),
  );
  const [open, setOpen] = useState<number | null>(rows[0]?.key ?? null);
  const [saving, startSaving] = useTransition();
  const usage = useMemo(() => usageCounts(menu.map((m) => ({ category: m.cat, subcategory: m.sub }))), [menu]);

  const catCount = (c: CatRow) => (c.orig ? (usage.cats.get(taxKey(c.orig)) ?? 0) : 0);
  const subCount = (c: CatRow, s: SubRow) =>
    c.orig && s.orig ? (usage.subs.get(subKey(c.orig, s.orig)) ?? 0) : 0;

  const updCat = (key: number, f: (c: CatRow) => CatRow) => setRows((rs) => rs.map((c) => (c.key === key ? f(c) : c)));

  const addCat = () => {
    if (rows.length >= TAXONOMY_LIMITS.categories) return;
    const key = nextKey();
    setRows((rs) => [...rs, { key, name: "", orig: null, subs: [{ key: nextKey(), name: "", orig: null }] }]);
    setOpen(key);
  };

  // Validação: nomes preenchidos e sem repetição; toda categoria com subcategoria.
  const problem = (() => {
    const seen = new Set<string>();
    for (const c of rows) {
      if (!c.name.trim()) return t("errEmpty");
      if (seen.has(taxKey(c.name))) return t("errDuplicate", { name: c.name.trim() });
      seen.add(taxKey(c.name));
      if (c.subs.length === 0) return t("errNoSubs", { name: c.name.trim() });
      const ss = new Set<string>();
      for (const s of c.subs) {
        if (!s.name.trim()) return t("errEmpty");
        if (ss.has(taxKey(s.name))) return t("errDuplicate", { name: s.name.trim() });
        ss.add(taxKey(s.name));
      }
    }
    return rows.length === 0 ? t("errNoCategories") : null;
  })();

  const save = () => {
    if (problem) return onToast(problem);
    const tax: Taxonomy = rows.map((c) => ({ name: c.name.trim(), subs: c.subs.map((s) => s.name.trim()) }));
    const renames: TaxonomyRenames = {
      categories: rows
        .filter((c) => c.orig && taxKey(c.orig) !== taxKey(c.name) && c.name.trim())
        .map((c) => ({ from: c.orig!, to: c.name.trim() })),
      subcategories: rows.flatMap((c) =>
        c.subs
          .filter((s) => s.orig && taxKey(s.orig) !== taxKey(s.name) && s.name.trim())
          .map((s) => ({ category: c.name.trim(), from: s.orig!, to: s.name.trim() })),
      ),
    };
    startSaving(async () => {
      try {
        const r = await saveMenuTaxonomyAction(tax, renames);
        if (r.ok && r.taxonomy) {
          onSaved(r.taxonomy, renames);
          onToast(t("saved"));
        } else if (r.error === "categoryInUse") {
          onToast(t("errInUse", { pairs: (r.pairs ?? []).join(", ") }));
        } else onToast(t("saveError"));
      } catch {
        onToast(t("saveError"));
      }
    });
  };

  const iconBtn = "flex h-9 w-9 flex-none items-center justify-center rounded-lg bg-transparent text-ink/50 disabled:opacity-25";
  const input =
    "h-10 min-w-0 flex-1 rounded-lg border-2 border-ink/10 bg-white px-3 text-[16px] font-medium outline-none focus:border-ink sm:text-sm";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4">
      <div className="box-border flex max-h-[90vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl bg-white">
        <div className="flex items-center justify-between border-b border-ink/10 p-5 pb-3">
          <div>
            <h2 className="m-0 font-display text-lg font-bold">{t("title")}</h2>
            <p className="m-0 mt-0.5 text-xs text-ink/50">{t("subtitle")}</p>
          </div>
          <button type="button" aria-label={t("close")} onClick={onClose} className="bg-transparent p-0 text-ink/40">
            <Icon name="close" size={22} />
          </button>
        </div>

        <div className="flex flex-col gap-2 overflow-y-auto p-5">
          {rows.map((c, ci) => {
            const count = catCount(c);
            const expanded = open === c.key;
            return (
              <div key={c.key} className="rounded-xl border-2 border-ink/10">
                <div className="flex items-center gap-1 p-2">
                  <button
                    type="button"
                    aria-label={expanded ? t("collapse") : t("expand")}
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : c.key)}
                    className={iconBtn}
                  >
                    <Icon name={expanded ? "expand_less" : "expand_more"} size={20} />
                  </button>
                  <input
                    value={c.name}
                    maxLength={TAXONOMY_LIMITS.nameLength}
                    placeholder={t("categoryPh")}
                    aria-label={t("categoryName")}
                    onChange={(e) => updCat(c.key, (x) => ({ ...x, name: e.target.value }))}
                    className={input}
                  />
                  <span className="w-14 flex-none text-right text-[11px] text-ink/45">{t("items", { count })}</span>
                  <button type="button" aria-label={t("up")} disabled={ci === 0} onClick={() => setRows((rs) => move(rs, ci, -1))} className={iconBtn}>
                    <Icon name="arrow_upward" size={18} />
                  </button>
                  <button type="button" aria-label={t("down")} disabled={ci === rows.length - 1} onClick={() => setRows((rs) => move(rs, ci, 1))} className={iconBtn}>
                    <Icon name="arrow_downward" size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label={t("remove")}
                    title={count > 0 ? t("removeBlocked") : t("remove")}
                    disabled={count > 0}
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== c.key))}
                    className={iconBtn}
                  >
                    <Icon name="delete" size={18} />
                  </button>
                </div>

                {expanded && (
                  <div className="flex flex-col gap-1 border-t border-ink/10 bg-ink/[0.02] p-2 pl-11">
                    {c.subs.map((s, si) => {
                      const sc = subCount(c, s);
                      return (
                        <div key={s.key} className="flex items-center gap-1">
                          <input
                            value={s.name}
                            maxLength={TAXONOMY_LIMITS.nameLength}
                            placeholder={t("subPh")}
                            aria-label={t("subName")}
                            onChange={(e) =>
                              updCat(c.key, (x) => ({
                                ...x,
                                subs: x.subs.map((y) => (y.key === s.key ? { ...y, name: e.target.value } : y)),
                              }))
                            }
                            className={input}
                          />
                          <span className="w-14 flex-none text-right text-[11px] text-ink/45">{t("items", { count: sc })}</span>
                          <button type="button" aria-label={t("up")} disabled={si === 0} onClick={() => updCat(c.key, (x) => ({ ...x, subs: move(x.subs, si, -1) }))} className={iconBtn}>
                            <Icon name="arrow_upward" size={18} />
                          </button>
                          <button type="button" aria-label={t("down")} disabled={si === c.subs.length - 1} onClick={() => updCat(c.key, (x) => ({ ...x, subs: move(x.subs, si, 1) }))} className={iconBtn}>
                            <Icon name="arrow_downward" size={18} />
                          </button>
                          <button
                            type="button"
                            aria-label={t("remove")}
                            title={sc > 0 ? t("removeBlocked") : t("remove")}
                            disabled={sc > 0}
                            onClick={() => updCat(c.key, (x) => ({ ...x, subs: x.subs.filter((y) => y.key !== s.key) }))}
                            className={iconBtn}
                          >
                            <Icon name="delete" size={18} />
                          </button>
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      disabled={c.subs.length >= TAXONOMY_LIMITS.subsPerCategory}
                      onClick={() => updCat(c.key, (x) => ({ ...x, subs: [...x.subs, { key: nextKey(), name: "", orig: null }] }))}
                      className="mt-1 flex items-center gap-1 self-start rounded-lg bg-transparent px-2 py-1.5 text-xs font-bold text-ocean-700 disabled:opacity-40"
                    >
                      <Icon name="add" size={15} />
                      {t("addSub")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={addCat}
            disabled={rows.length >= TAXONOMY_LIMITS.categories}
            className="flex items-center justify-center gap-1 rounded-xl border-2 border-dashed border-ink/20 bg-transparent p-3 text-sm font-semibold text-ink/60 disabled:opacity-40"
          >
            <Icon name="add" size={16} />
            {t("addCategory")}
          </button>
          <p className="m-0 text-[11px] leading-relaxed text-ink/45">{t("hint")}</p>
        </div>

        <div className="flex gap-2 border-t border-ink/10 p-4">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl bg-ink/[0.06] p-3 text-sm font-semibold text-ink/70">
            {t("cancel")}
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="flex-1 rounded-xl bg-ink p-3 text-sm font-semibold text-sand disabled:opacity-60"
          >
            {saving ? t("saving") : t("save")}
          </button>
        </div>
      </div>
    </div>
  );
}
