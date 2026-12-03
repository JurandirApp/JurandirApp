import CITIES from "./br-cities.json";

// Cidade do estabelecimento padronizada pela lista oficial de municípios do IBGE,
// gravada sempre como "Cidade/UF" (ex.: "Itajaí/SC") — assim o filtro do ranking,
// as buscas e o admin agrupam a mesma cidade num item só.

const BY_UF = CITIES as Record<string, string[]>;

export const BR_STATES: { uf: string; name: string }[] = [
  ["AC", "Acre"], ["AL", "Alagoas"], ["AP", "Amapá"], ["AM", "Amazonas"], ["BA", "Bahia"],
  ["CE", "Ceará"], ["DF", "Distrito Federal"], ["ES", "Espírito Santo"], ["GO", "Goiás"],
  ["MA", "Maranhão"], ["MT", "Mato Grosso"], ["MS", "Mato Grosso do Sul"], ["MG", "Minas Gerais"],
  ["PA", "Pará"], ["PB", "Paraíba"], ["PR", "Paraná"], ["PE", "Pernambuco"], ["PI", "Piauí"],
  ["RJ", "Rio de Janeiro"], ["RN", "Rio Grande do Norte"], ["RS", "Rio Grande do Sul"],
  ["RO", "Rondônia"], ["RR", "Roraima"], ["SC", "Santa Catarina"], ["SP", "São Paulo"],
  ["SE", "Sergipe"], ["TO", "Tocantins"],
].map(([uf, name]) => ({ uf, name }));

/** "Embu-Guaçu" → "embu guacu"; "Pau D'Arco" → "pau d arco". */
const key = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[-'’`.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const STATE_BY_KEY = new Map<string, string>();
for (const s of BR_STATES) {
  STATE_BY_KEY.set(key(s.uf), s.uf);
  STATE_BY_KEY.set(key(s.name), s.uf);
}

let index: Map<string, { name: string; uf: string }[]> | null = null;
function cityIndex() {
  if (index) return index;
  index = new Map();
  for (const [uf, names] of Object.entries(BY_UF)) {
    for (const name of names) {
      const k = key(name);
      const list = index.get(k) ?? [];
      list.push({ name, uf });
      index.set(k, list);
    }
  }
  return index;
}

export function citiesOf(uf: string): string[] {
  return BY_UF[uf.toUpperCase()] ?? [];
}

export type CityResult = { ok: true; city: string } | { ok: false; error: "cityUnknown" | "cityNeedsState" };

/** Separa "Cidade<sep>Estado" (/, vírgula, parênteses, " - ") quando a parte final é um estado. */
function splitState(raw: string): { name: string; uf: string | null } {
  const m = raw.match(/^(.*?)\s*(?:\/|,|\(|\s[-–]\s)\s*([^/,()]+?)\s*\)?\s*$/);
  if (m) {
    const uf = STATE_BY_KEY.get(key(m[2]));
    if (uf) return { name: m[1], uf };
  }
  return { name: raw, uf: null };
}

export function normalizeCity(input: string, ufArg?: string | null): CityResult {
  const raw = (input ?? "").trim();
  if (!raw) return { ok: false, error: "cityUnknown" };
  const parsed = splitState(raw);
  const argUf = ufArg ? (STATE_BY_KEY.get(key(ufArg)) ?? null) : null;
  if (ufArg && !argUf) return { ok: false, error: "cityUnknown" };
  if (argUf && parsed.uf && argUf !== parsed.uf) return { ok: false, error: "cityUnknown" };
  const uf = argUf ?? parsed.uf;
  const hits = cityIndex().get(key(parsed.name)) ?? [];
  const pool = uf ? hits.filter((h) => h.uf === uf) : hits;
  if (pool.length === 0) return { ok: false, error: "cityUnknown" };
  if (pool.length > 1) return { ok: false, error: "cityNeedsState" };
  return { ok: true, city: `${pool[0].name}/${pool[0].uf}` };
}

/** Para leitura de dados antigos: forma padronizada se reconhecer, senão o texto como veio. */
export function canonicalCityOrRaw<T extends string | null | undefined>(s: T): T | string {
  if (!s) return s;
  const r = normalizeCity(s);
  return r.ok ? r.city : s;
}

/** Cidade do cadastro do bar ao salvar: vazia → "—" (como antes); senão padronizada. */
export function cityForSave(city?: string | null, state?: string | null): CityResult {
  if (!city || !city.trim()) return { ok: true, city: "—" };
  return normalizeCity(city, state);
}
