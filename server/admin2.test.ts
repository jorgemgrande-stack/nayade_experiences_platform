/**
 * Big Elephant Admin 2.0 · infraestructura (fase 1).
 *  - Activación: prioridad dirección > navegador > empresa > apagada, reversible.
 *  - Aislamiento: la hoja nueva solo actúa bajo `html[data-be-admin]` (las webs públicas nunca lo llevan).
 *  - Paleta de comandos y migas: parten del menú ya filtrado; no añaden accesos.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ADMIN2_ON_VALUE, resolveAdmin2 } from "../shared/admin2";
import { breadcrumbFor, flattenNav } from "../shared/adminNavSearch";
import type { ResolvedSection } from "../shared/adminNav";

describe("resolveAdmin2", () => {
  it("apagada por defecto", () => {
    expect(resolveAdmin2({})).toEqual({ active: false, source: "off" });
    expect(resolveAdmin2({ company: "" })).toEqual({ active: false, source: "off" });
    expect(resolveAdmin2({ company: "1" }).active).toBe(false);
  });
  it("la empresa la enciende con el valor acordado", () => {
    expect(resolveAdmin2({ company: ADMIN2_ON_VALUE })).toEqual({ active: true, source: "company" });
  });
  it("la preferencia del navegador manda sobre la empresa, en los dos sentidos (reversible)", () => {
    expect(resolveAdmin2({ company: "2", local: "0" })).toEqual({ active: false, source: "local" });
    expect(resolveAdmin2({ company: "", local: "1" })).toEqual({ active: true, source: "local" });
  });
  it("la dirección manda sobre todo", () => {
    expect(resolveAdmin2({ query: "0", local: "1", company: "2" })).toEqual({ active: false, source: "query" });
    expect(resolveAdmin2({ query: "1" })).toEqual({ active: true, source: "query" });
  });
  it("valores desconocidos no encienden nada", () => {
    expect(resolveAdmin2({ query: "yes", local: "true", company: "on" }).active).toBe(false);
  });
});

const SECTIONS: ResolvedSection[] = [
  {
    id: "ventas",
    label: "Ventas",
    items: [
      { key: "a", href: "/admin/crm", label: "CRM", icon: "target", roles: ["admin"], readOnly: false, children: [{ href: "/admin/crm?tab=leads", label: "Oportunidades", readOnly: false }] },
      { key: "b", href: "/admin/presupuestos", label: "Presupuestos", icon: "file", roles: ["admin"], readOnly: false },
    ],
  },
  { id: "x", label: null, items: [{ key: "c", href: "/admin", label: "Inicio", icon: "dashboard", roles: ["admin"], readOnly: false }] },
] as unknown as ResolvedSection[];

describe("flattenNav", () => {
  it("lista solo lo que hay en el menú, sin duplicados y en orden", () => {
    const e = flattenNav(SECTIONS);
    expect(e.map((x) => x.href)).toEqual(["/admin/crm", "/admin/crm?tab=leads", "/admin/presupuestos", "/admin"]);
    expect(e[1]).toMatchObject({ parent: "CRM", section: "Ventas" });
    expect(flattenNav([...SECTIONS, ...SECTIONS])).toHaveLength(4);
  });
  it("sin menú, sin entradas (nunca inventa accesos)", () => {
    expect(flattenNav([])).toEqual([]);
  });
});

describe("breadcrumbFor", () => {
  it("sección › entrada › subentrada, con la coincidencia más específica", () => {
    expect(breadcrumbFor(SECTIONS, "/admin/crm/clientes/5").map((c) => c.label)).toEqual(["Ventas", "CRM"]);
    expect(breadcrumbFor(SECTIONS, "/admin/crm", "?tab=leads").map((c) => c.label)).toEqual(["Ventas", "CRM", "Oportunidades"]);
  });
  it("Inicio no se confunde con el resto de /admin/*", () => {
    expect(breadcrumbFor(SECTIONS, "/admin").map((c) => c.label)).toEqual(["Inicio"]);
    expect(breadcrumbFor(SECTIONS, "/admin/otra")).toEqual([]);
  });
});

describe("aislamiento de be-admin.css", () => {
  const dir = path.join(__dirname, "../client/src/components/be-ui");
  // be-admin.css + los ficheros por grupo de pantallas que importa (modulos/*.css): las mismas reglas de aislamiento para todos
  const css = [fs.readFileSync(path.join(dir, "be-admin.css"), "utf8"), ...fs.readdirSync(path.join(dir, "modulos")).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(dir, "modulos", f), "utf8"))]
    .join("\n").replace(/@import[^;]*;/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  // Selectores de cada regla: lo que precede a «{» y no es una regla @ (@media solo agrupa).
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.startsWith("@"));
  it("hay reglas que comprobar", () => expect(selectors.length).toBeGreaterThan(20));
  it("todo selector cuelga de html[data-be-admin]", () => {
    const loose = selectors.flatMap((s) => s.split(",").map((x) => x.trim())).filter((s) => !s.startsWith("html[data-be-admin]"));
    expect(loose).toEqual([]);
  });
  it("no redefine el color de marca de la empresa ni los tokens públicos", () => {
    for (const k of ["--primary:", "--primary-foreground:", "--ring:", "--sidebar-primary:", "--sidebar-primary-foreground:", "--sidebar-ring:", "--secondary:", "--destructive:"]) {
      expect(css.includes(k), k).toBe(false);
    }
  });
  it("sin tamaños de texto nuevos por debajo de 12 px", () => {
    const px = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    // Excepción: los dos tamaños que fija la referencia visual aprobada (rótulo de grupo del menú, 10,5 px)
    expect(px.filter((n) => n < 12 && n !== 10.5)).toEqual([]);
    const rem = [...css.matchAll(/--be-fs-[a-z]+:\s*(\d*\.?\d+)rem/g)].map((m) => Number(m[1]) * 16);
    expect(rem.filter((n) => n < 12)).toEqual([]);
  });
  it("los estilos nuevos solo se cargan desde el hook del administrador", () => {
    const users = fs.readdirSync(path.join(__dirname, "../client/src"), { recursive: true }).map(String).filter((f) => /\.(tsx?|css)$/.test(f))
      .filter((f) => fs.readFileSync(path.join(__dirname, "../client/src", f), "utf8").includes("be-admin.css"));
    expect(users.map((f) => f.replace(/\\/g, "/"))).toEqual(["components/be-ui/useAdmin2.ts"]);
  });
});

describe("Admin 2.0 predeterminada para todas las empresas", () => {
  it("se puede encender en cualquier empresa salvo con la desactivación global", async () => {
    const { admin2CanEnable } = await import("../shared/admin2");
    expect(admin2CanEnable(false)).toBe(true);
    expect(admin2CanEnable(true)).toBe(false);
  });
  it("el interruptor global se lee de ADMIN2_GLOBAL_OFF", async () => {
    const { isAdmin2GloballyOff } = await import("../shared/admin2");
    for (const v of ["1", "true", "TRUE", "si", " 1 "]) expect(isAdmin2GloballyOff({ ADMIN2_GLOBAL_OFF: v })).toBe(true);
    for (const v of ["", "0", "no", undefined]) expect(isAdmin2GloballyOff({ ADMIN2_GLOBAL_OFF: v })).toBe(false);
    expect(isAdmin2GloballyOff({})).toBe(false);
  });
  it("fuera del laboratorio, ?be=1 y el navegador no encienden; sí apagan", () => {
    expect(resolveAdmin2({ query: "1", allowForceOn: false }).active).toBe(false);
    expect(resolveAdmin2({ local: "1", allowForceOn: false }).active).toBe(false);
    expect(resolveAdmin2({ local: "1", company: ADMIN2_ON_VALUE, allowForceOn: false })).toEqual({ active: true, source: "company" });
    expect(resolveAdmin2({ local: "0", company: ADMIN2_ON_VALUE, allowForceOn: false })).toEqual({ active: false, source: "local" });
    expect(resolveAdmin2({ query: "0", company: ADMIN2_ON_VALUE, allowForceOn: false }).active).toBe(false);
  });
  it("el ajuste efectivo es 2 para toda empresa y solo un 0 explícito o la desactivación global lo apagan", async () => {
    const { admin2EffectiveSetting } = await import("../shared/admin2");
    for (const stored of [undefined, null, "", "2", "1", "cualquier-cosa"]) expect(admin2EffectiveSetting(stored)).toBe("2");
    expect(admin2EffectiveSetting("0")).toBe("0");
    expect(admin2EffectiveSetting(" 0 ")).toBe("0");
    for (const stored of [undefined, "", "2", "0"]) expect(admin2EffectiveSetting(stored, true)).toBe("0");
  });
  it("una empresa que llega por defecto, sin ?be=1 ni ajuste guardado, arranca con la interfaz nueva", async () => {
    const { admin2EffectiveSetting } = await import("../shared/admin2");
    expect(resolveAdmin2({ company: admin2EffectiveSetting(undefined), allowForceOn: false })).toEqual({ active: true, source: "company" });
    expect(resolveAdmin2({ company: admin2EffectiveSetting(undefined, true), allowForceOn: false }).active).toBe(false);
    expect(resolveAdmin2({ company: admin2EffectiveSetting("0"), allowForceOn: false }).active).toBe(false);
  });
  it("solo localhost cuenta como laboratorio", async () => {
    const { isAdmin2LabHost } = await import("../shared/admin2");
    expect(isAdmin2LabHost("localhost")).toBe(true);
    expect(isAdmin2LabHost("127.0.0.1")).toBe(true);
    expect(isAdmin2LabHost("a.localhost")).toBe(true);
    expect(isAdmin2LabHost("big-elephant.localhost")).toBe(true);
    for (const h of ["admin.bigelephant.es", "localhost.evil.com", "a.localhost.evil.com", "bigelephant.es"]) expect(isAdmin2LabHost(h)).toBe(false);
  });
});

describe("Admin 2.0 para todas las empresas: escenarios sintéticos y reversión", () => {
  const empresas = ["default", "quantum", "nayade", "big-elephant", "t99-sin-modulos", "empresa-nueva", ""];
  const ajustes = [undefined, null, "", "2", "0"];
  it("matriz empresa × ajuste × desactivación global: solo un 0 explícito o la desactivación global apagan", async () => {
    const { admin2EffectiveSetting } = await import("../shared/admin2");
    for (const _empresa of empresas) {
      for (const stored of ajustes) {
        for (const globalOff of [false, true]) {
          const efectivo = admin2EffectiveSetting(stored as string | null | undefined, globalOff);
          const activo = resolveAdmin2({ company: efectivo, allowForceOn: false }).active;
          expect(activo).toBe(!globalOff && stored !== "0");
        }
      }
    }
  });
  it("reversión: ?be=0 y la preferencia local apagan aunque la empresa la tenga encendida", () => {
    expect(resolveAdmin2({ company: "2", query: "0", allowForceOn: false }).active).toBe(false);
    expect(resolveAdmin2({ company: "2", local: "0", allowForceOn: false }).active).toBe(false);
  });
  it("el código de la política no nombra empresas concretas ni depende de tablas nuevas", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const politica = fs.readFileSync("shared/admin2.ts", "utf8");
    const router = fs.readFileSync("server/routers/configRouter.ts", "utf8");
    expect(politica).not.toMatch(/big-elephant|quantum|nayade/i);
    const tramo = router.slice(router.indexOf("setAdminUiVersion"), router.indexOf("setAdminUiVersion") + 1800);
    expect(tramo).not.toMatch(/big-elephant|getTenantIdOrDefault/);
  });
  it("un único acceso telefónico: el flotante en reposo se oculta, el de la cabecera no se muestra sin telefonía", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const css = fs.readFileSync("client/src/components/be-ui/be-admin.css", "utf8");
    expect(css).toMatch(/html\[data-be-admin\] \[data-testid="phone-dock-fab"\] \{\s*display: none;/);
    const cab = fs.readFileSync("client/src/components/be-ui/Admin2Header.tsx", "utf8");
    expect(cab).toMatch(/phone\.phase !== "ready"[\s\S]*return null/);
    // el aviso de llamada y el widget de Zadarma no se ocultan
    expect(css).not.toMatch(/phone-dock-call"\]\s*\{\s*display: none/);
    expect(css).not.toMatch(/#zdrmWPhI \{\s*display: none/);
  });
  it("no se cargan migraciones ni tablas nuevas para este cambio visual", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const sql = fs.readdirSync("db/migrations").filter((n) => /admin2|admin_ui/i.test(n));
    expect(sql).toEqual([]);
  });
});

describe("los datos del laboratorio no entran en la aplicación", () => {
  it("ni el cliente, ni el servidor, ni lo compartido importan fixtures de laboratorio", () => {
    const recorre = (dir: string, salida: string[] = []) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "node_modules") recorre(p, salida); }
        else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) salida.push(p);
      }
      return salida;
    };
    const culpables = ["client/src", "server", "shared"].flatMap((d) => recorre(d))
      .filter((f) => /e2e\/fixtures|admin2-lab|admin2-inicio-mocks|admin2-clientes-mocks/.test(fs.readFileSync(f, "utf8")));
    expect(culpables).toEqual([]);
  });
});

describe("menú lateral: nombres completos", () => {
  it("no parte palabras con guiones ni recorta los nombres", () => {
    const css = fs.readFileSync("client/src/components/be-ui/be-admin.css", "utf8");
    const menu = (css.match(/[^{}]*#panel-sidebar[^{}]*\{[^}]*\}/g) ?? []).join("\n");
    expect(menu).toContain("hyphens: manual");
    expect(menu).not.toMatch(/hyphens: auto|line-clamp|text-overflow: ellipsis/);
  });
});
