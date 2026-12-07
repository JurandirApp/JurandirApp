/** Categorias do "O que vai ser hoje?" da Home do app: quais delas o bar tem no
 *  cardápio. Usa a subcategoria padrão do painel e, como reforço, o nome do item
 *  (caipirinha fica dentro de "Drinks"; bar que inventou categoria própria).
 *  Puro pra ser testável; a rota pública junta os itens ativos de cada bar. */

export const HOME_KINDS = ["beers", "caipirinhas", "snacks", "portions", "drinks", "desserts"] as const;
export type HomeKind = (typeof HOME_KINDS)[number];

export type KindMenuItem = { name: string; category: string; subcategory: string };

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

// Categoria/subcategoria do painel (normalizadas) → tipo.
const BY_SECTION: Record<string, HomeKind> = {
  cervejas: "beers",
  cerveja: "beers",
  chopp: "beers",
  chopes: "beers",
  drinks: "drinks",
  porcoes: "portions",
  petiscos: "snacks",
  salgados: "snacks",
  snacks: "snacks",
  sobremesas: "desserts",
  sorvetes: "desserts",
  doces: "desserts",
};

// Palavras do NOME do item. "x*" = começa com x; sem * = palavra exata
// (evita "gin" casar com "original").
const BY_NAME: Record<HomeKind, string[]> = {
  beers: ["cervej*", "chop*", "beer*", "heineken", "brahma", "skol", "budweiser", "stella", "corona", "amstel", "spaten", "eisenbahn", "ipa", "pilsen", "lager"],
  caipirinhas: ["caipi*"],
  snacks: ["petisco*", "pastel*", "pasteis", "coxinha*", "bolinho*", "salgado*", "espetinho*", "isca*", "torresmo*", "amendoim*", "croquete*"],
  portions: ["porcao", "porcoes"],
  drinks: ["drink*", "drinque*", "gin", "mojito*", "aperol*", "spritz", "negroni*", "margarita*", "coquetel*", "cocktail*"],
  desserts: ["sobremesa*", "sorvete*", "acai", "pudim*", "brownie*", "gateau", "mousse*", "sundae*"],
};

function nameMatches(words: string[], patterns: string[]): boolean {
  return patterns.some((p) =>
    p.endsWith("*") ? words.some((w) => w.startsWith(p.slice(0, -1))) : words.includes(p),
  );
}

/** Tipos da Home presentes nos itens (na ordem de HOME_KINDS, sem repetir). */
export function menuKinds(items: KindMenuItem[]): HomeKind[] {
  const found = new Set<HomeKind>();
  for (const it of items) {
    for (const section of [it.category, it.subcategory]) {
      const k = BY_SECTION[norm(section)];
      if (k) found.add(k);
    }
    const words = norm(it.name).split(/[^a-z0-9]+/).filter(Boolean);
    for (const k of HOME_KINDS) if (nameMatches(words, BY_NAME[k])) found.add(k);
  }
  return HOME_KINDS.filter((k) => found.has(k));
}
