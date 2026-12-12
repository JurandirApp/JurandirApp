"use client";

import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Dropdown } from "@/components/ui/Dropdown";
import { Icon } from "@/components/ui/Icon";
import { CAT_ICON, type MenuItem } from "@/lib/data/panel";
import { compareNames, sortByTaxonomy } from "@/lib/domain/menu-taxonomy";
import { money } from "@/lib/panel/helpers";
import { usePanel } from "../context";

const ALL = "Todos";

// Ordem da lista do painel ("default" = ordem do cardápio: categorias na ordem
// do bar e A-Z dentro de cada subcategoria). Fica salva no navegador; sem
// storage (aba anônima etc.) só não lembra.
type MenuSort = "default" | "az";
const SORT_KEY = "jur_panel_menu_sort";
const sortListeners = new Set<() => void>();

function readMenuSort(): MenuSort {
  try {
    return localStorage.getItem(SORT_KEY) === "az" ? "az" : "default";
  } catch {
    return "default";
  }
}

function setMenuSort(v: MenuSort) {
  try {
    localStorage.setItem(SORT_KEY, v);
  } catch {
    /* sem storage: vale só até recarregar */
  }
  sortListeners.forEach((l) => l());
}

function useMenuSort(): MenuSort {
  return useSyncExternalStore(
    (l) => {
      sortListeners.add(l);
      return () => sortListeners.delete(l);
    },
    readMenuSort,
    () => "default",
  );
}

const pillStyle = (active: boolean) =>
  active
    ? { background: "#141821", color: "#EDD8A3" }
    : { background: "#fff", color: "rgba(20,24,33,.6)" };

/** Rótulo: nome da lista padrão → traduzido; criado pelo bar → como cadastrado. */
function useCatLabels() {
  const tcat = useTranslations("panel.cat");
  const tsub = useTranslations("panel.sub");
  return {
    catLabel: (c: string) => (tcat.has(c) ? tcat(c) : c),
    subLabel: (s: string) => (tsub.has(s) ? tsub(s) : s),
  };
}

export function CardapioSection() {
  const { menu, menuCat, setMenuCat, openEditor, csvModel, csvImport, openBulkAdjust, taxonomy, openCategories, moveItems } =
    usePanel();
  const t = useTranslations("panel.cardapio");
  const { catLabel, subLabel } = useCatLabels();
  const [sub, setSub] = useState(ALL);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveCat, setMoveCat] = useState(taxonomy[0]?.name ?? "");
  const [moveSub, setMoveSub] = useState(taxonomy[0]?.subs[0] ?? "");
  const [moving, setMoving] = useState(false);

  const sort = useMenuSort();
  const cat = menuCat === ALL || taxonomy.some((c) => c.name === menuCat) ? menuCat : ALL;
  const subs = cat === ALL ? [] : (taxonomy.find((c) => c.name === cat)?.subs ?? []);
  const curSub = subs.includes(sub) ? sub : ALL;
  const filtered = menu.filter((i) => (cat === ALL || i.cat === cat) && (curSub === ALL || i.sub === curSub));
  // Só a visualização do painel — o cardápio do cliente segue a ordem do cardápio.
  const list =
    sort === "az"
      ? [...filtered].sort((a, b) => compareNames(a.name, b.name))
      : sortByTaxonomy(
          filtered.map((i) => ({ ...i, category: i.cat, subcategory: i.sub })),
          taxonomy,
        );
  const countLabel =
    t("countItems", { count: list.length }) +
    (cat === ALL ? t("inMenu") : t("inCategory", { cat: catLabel(cat) }));

  const pickCat = (c: string) => {
    setMenuCat(c);
    setSub(ALL);
  };
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const listIds = list.map((i) => i.dbId).filter((x): x is string => Boolean(x));
  const allSelected = listIds.length > 0 && listIds.every((id) => selected.has(id));
  const moveSubs = taxonomy.find((c) => c.name === moveCat)?.subs ?? [];

  const doMove = async () => {
    if (selected.size === 0 || !moveCat || !moveSub) return;
    setMoving(true);
    const ok = await moveItems([...selected], moveCat, moveSub);
    setMoving(false);
    if (ok) {
      setSelected(new Set());
      setSelecting(false);
    }
  };

  const toolBtn = "flex items-center gap-1 rounded-xl bg-dune-50 px-3 py-2 text-sm font-medium text-ink/70";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-display text-base font-semibold text-ink/70">{countLabel}</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={csvModel} className={toolBtn}>
            <Icon name="download" size={15} />
            {t("model")}
          </button>
          <button type="button" onClick={csvImport} className={toolBtn}>
            <Icon name="upload" size={15} />
            {t("import")}
          </button>
          <button type="button" onClick={openCategories} className={toolBtn}>
            <Icon name="category" size={15} />
            {t("organizeCategories")}
          </button>
          <button
            type="button"
            onClick={() => {
              setSelecting(!selecting);
              setSelected(new Set());
            }}
            aria-pressed={selecting}
            className={toolBtn}
            style={selecting ? { background: "#141821", color: "#EDD8A3" } : undefined}
          >
            <Icon name="checklist" size={15} />
            {selecting ? t("cancelSelect") : t("moveItems")}
          </button>
          <button type="button" onClick={openBulkAdjust} className={toolBtn}>
            <Icon name="percent" size={15} />
            {t("adjustPrices")}
          </button>
          <button
            type="button"
            onClick={() => openEditor(null)}
            className="flex items-center gap-1 rounded-xl bg-coral px-3 py-2 text-sm font-medium text-white"
          >
            <Icon name="add" size={16} />
            {t("newItem")}
          </button>
        </div>
      </div>

      {selecting && (
        <div className="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-ink bg-white p-3 shadow-hard">
          <span className="text-sm font-semibold text-ink/80">{t("selectedCount", { count: selected.size })}</span>
          <button
            type="button"
            onClick={() => setSelected(allSelected ? new Set() : new Set([...selected, ...listIds]))}
            className="rounded-lg bg-ink/[0.06] px-2.5 py-1.5 text-xs font-semibold text-ink/70"
          >
            {allSelected ? t("unselectAll") : t("selectAll")}
          </button>
          <span className="ml-auto text-xs text-ink/50">{t("moveTo")}</span>
          <PickDd
            value={moveCat}
            options={taxonomy.map((c) => c.name)}
            label={catLabel}
            onChange={(c) => {
              setMoveCat(c);
              setMoveSub(taxonomy.find((x) => x.name === c)?.subs[0] ?? "");
            }}
          />
          <PickDd value={moveSub} options={moveSubs} label={subLabel} onChange={setMoveSub} />
          <button
            type="button"
            onClick={doMove}
            disabled={moving || selected.size === 0 || !moveSub}
            className="rounded-lg bg-ink px-3 py-1.5 text-xs font-bold text-sand disabled:opacity-40"
          >
            {moving ? t("moving") : t("move")}
          </button>
        </div>
      )}

      <div className="mb-3 flex justify-end">
        <div className="flex items-center gap-1 rounded-full bg-white p-1" role="group" aria-label={t("sortLabel")}>
          <Icon name="sort" size={15} className="ml-1.5 text-ink/40" />
          {(
            [
              ["default", "sortDefault"],
              ["az", "sortAz"],
            ] as const
          ).map(([id, key]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMenuSort(id)}
              aria-pressed={sort === id}
              className="whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold"
              style={sort === id ? { background: "#141821", color: "#EDD8A3" } : { color: "rgba(20,24,33,.6)" }}
            >
              {t(key)}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-3 flex gap-2 overflow-x-auto">
        {[ALL, ...taxonomy.map((c) => c.name)].map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => pickCat(c)}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium"
            style={pillStyle(cat === c)}
          >
            {c !== ALL && <Icon name={CAT_ICON[c] ?? "restaurant_menu"} size={14} />}
            {c === ALL ? t("all") : catLabel(c)}
          </button>
        ))}
      </div>

      {subs.length > 0 && (
        <div className="mb-3 flex gap-2 overflow-x-auto">
          {[ALL, ...subs].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSub(s)}
              className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium"
              style={curSub === s ? { background: "#FF6B4A", color: "#fff" } : { background: "#fff", color: "rgba(20,24,33,.6)" }}
            >
              {s === ALL ? t("allSubs") : subLabel(s)}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(330px,1fr))" }}>
        {list.map((i) => (
          <ItemRow
            key={i.dbId ?? i.id}
            item={i}
            selecting={selecting}
            checked={!!i.dbId && selected.has(i.dbId)}
            onToggle={() => i.dbId && toggle(i.dbId)}
          />
        ))}
      </div>
    </div>
  );
}

/** Dropdown compacto da barra de mover em lote. */
function PickDd({
  value,
  options,
  label,
  onChange,
}: {
  value: string;
  options: string[];
  label: (v: string) => string;
  onChange: (v: string) => void;
}) {
  return (
    <Dropdown
      options={options.map((o) => ({ value: o, label: label(o) }))}
      value={value}
      onChange={onChange}
      renderTrigger={({ open, toggle, id }) => (
        <button
          type="button"
          id={id}
          onClick={toggle}
          className="flex max-w-[180px] items-center gap-1 rounded-lg border-2 border-ink/10 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink/80"
        >
          <span className="truncate">{value ? label(value) : "—"}</span>
          <Icon name={open ? "expand_less" : "expand_more"} size={14} className="flex-none text-ink/40" />
        </button>
      )}
    />
  );
}

function ItemRow({
  item: i,
  selecting,
  checked,
  onToggle,
}: {
  item: MenuItem;
  selecting: boolean;
  checked: boolean;
  onToggle: () => void;
}) {
  const { openEditor, askDeleteItem } = usePanel();
  const t = useTranslations("panel.cardapio");
  const { catLabel, subLabel } = useCatLabels();
  const promo = i.old != null && i.old > i.price;
  const pctOff = promo ? `-${Math.round((1 - i.price / i.old!) * 100)}%` : "";
  const meas = i.measure
    ? ` · ${String(i.measure).replace(".", ",")} ${i.unit}`
    : "";

  return (
    <div
      className="flex items-center gap-3 rounded-xl border-2 bg-white p-2.5 shadow-hard"
      style={{ borderColor: checked ? "#FF6B4A" : "#141821" }}
      onClick={selecting ? onToggle : undefined}
      role={selecting ? "checkbox" : undefined}
      aria-checked={selecting ? checked : undefined}
      tabIndex={selecting ? 0 : undefined}
      onKeyDown={selecting ? (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), onToggle()) : undefined}
    >
      {selecting && (
        <Icon name={checked ? "check_box" : "check_box_outline_blank"} size={22} className="flex-none text-ink/70" />
      )}
      {i.photo ? (
        <div
          role="img"
          aria-label={i.name}
          className="h-12 w-12 flex-shrink-0 rounded-lg bg-[#e2e8f0] bg-cover bg-center"
          style={{ backgroundImage: `url("${i.photo}")` }}
        />
      ) : (
        <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#e2e8f0] to-[#cbd5e1] text-ink/50">
          <Icon name={CAT_ICON[i.cat] ?? "restaurant"} size={22} />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <p className="m-0 truncate text-sm font-medium">
          {i.name}
          {promo && (
            <span className="ml-1 rounded-full bg-[#fee2e2] px-1.5 py-0.5 text-[10px] font-bold text-[#dc2626]">
              {pctOff}
            </span>
          )}
        </p>
        <p className="m-0 mt-0.5 truncate text-xs text-ink/50">
          {catLabel(i.cat)} › {subLabel(i.sub)} · {money(i.price)}
          {promo && <span className="ml-1 text-ink/30 line-through">{money(i.old!)}</span>}
          {meas}
        </p>
      </div>

      {!selecting && (
        <>
          <button
            type="button"
            onClick={() => openEditor(i)}
            aria-label={t("edit")}
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-dune-50 text-ink/60"
          >
            <Icon name="edit" size={15} />
          </button>
          <button
            type="button"
            onClick={() => askDeleteItem(i)}
            aria-label={t("delete")}
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[#fef2f2] text-[#ef4444]"
          >
            <Icon name="delete" size={15} />
          </button>
        </>
      )}
    </div>
  );
}
