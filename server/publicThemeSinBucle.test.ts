/**
 * Con la API en 503, `public.getTheme` no debe relanzarse en cada montaje (bucle de cientos de peticiones y spinner
 * eterno en «/» y «/tienda»). Contrato sobre los fuentes: todo observador de la web pública usa PUBLIC_THEME_QUERY.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

/** Observadores del panel de administración (no forman parte del arranque público). */
const ADMIN = new Set([
  "client/src/components/admin/studio/SiteChromeEditor.tsx",
  "client/src/components/admin/studio/WhatsAppButtonEditor.tsx",
  "client/src/components/brand/BrandIdentityEditor.tsx",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

describe("public.getTheme sin bucle de remontaje", () => {
  it("PUBLIC_THEME_QUERY fija retryOnMount:false, retry:false y sin refetch al enfocar", () => {
    const src = read("client/src/lib/publicThemeQuery.ts");
    expect(src).toMatch(/retryOnMount:\s*false/);
    expect(src).toMatch(/retry:\s*false/);
    expect(src).toMatch(/refetchOnWindowFocus:\s*false/);
  });

  it("todo getTheme.useQuery de la web pública usa PUBLIC_THEME_QUERY", () => {
    const offenders: string[] = [];
    let found = 0;
    for (const rel of walk("client/src")) {
      if (ADMIN.has(rel)) continue;
      const src = read(rel).replace(/\r\n/g, "\n");
      for (const m of src.matchAll(/getTheme\.use\w*Query\(([\s\S]*?)\)(?:\.|;|\s*\n)/g)) {
        found++;
        if (!m[1].includes("PUBLIC_THEME_QUERY")) offenders.push(rel);
      }
    }
    expect(found).toBeGreaterThanOrEqual(9);
    expect(offenders).toEqual([]);
  });

  it("MaintenanceGate no relanza getPublicSettings al montar", () => {
    const src = read("client/src/components/MaintenanceGate.tsx");
    expect(src).toMatch(/getPublicSettings\.useQuery\([^)]*retryOnMount:\s*false/);
  });
});
