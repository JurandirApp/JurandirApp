import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Arquivo "use server" só pode exportar funções async: o Next 16 checa em
// RUNTIME (ensureServerEntryExports) e recusa toda chamada de action do arquivo
// se houver um `export const` de valor — o build passa e o bug só aparece em
// produção (ex.: login do MCP quebrado por exportar MCP_LOGIN_WINDOW_MS).

const ROOTS = ["app", "lib", "components"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "node_modules" ? [] : files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const USE_SERVER = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*\s*["']use server["']/;
// export de VALOR (const/let/var/class/enum/re-export); `export type`/`interface` e
// `export async function` são permitidos.
const VALUE_EXPORT = /^export\s+(?:const|let|var|class|enum)\b|^export\s*\{(?!\s*type\b)/m;

describe('arquivos "use server"', () => {
  const serverFiles = ROOTS.flatMap(files).filter((f) => USE_SERVER.test(readFileSync(f, "utf8")));

  it("existem (a varredura está olhando os lugares certos)", () => {
    expect(serverFiles.length).toBeGreaterThan(0);
  });

  it.each(serverFiles)("%s só exporta funções", (f) => {
    const m = readFileSync(f, "utf8").match(VALUE_EXPORT);
    expect(m?.[0] ?? null).toBeNull();
  });
});
