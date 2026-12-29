/**
 * Admin 3.0: identidad de producto en el menú. Cada combinación de contratación muestra exactamente sus productos, sin
 * ampliar accesos: lo que se agrupa es el menú ya filtrado por licencias, roles y módulos.
 */
import { describe, expect, it } from "vitest";
import { TASK_NAV, resolveNav, routeCapabilities, type NavContext } from "../shared/adminNav";
import { groupNavForReference, productDoors, refNavHrefs, type RefEntry, type RefNav } from "../shared/adminNavGroups";
import { breadcrumbFor, flattenNav, refSections, searchKeywords } from "../shared/adminNavSearch";

const BASE = ["admin-panel", "admin-users"];
function resolve(caps: string[], o: { role?: string; modules?: string[]; telephony?: boolean; readOnly?: string[]; setup?: string[] } = {}) {
  const have = new Set([...BASE, ...caps]);
  const ctx: NavContext = {
    role: o.role ?? "admin",
    isFlagVisible: (f) => (f === "zadarma_enabled" ? o.telephony !== false : f !== "ghl_inbox_legacy" && f !== "newsletter_enabled" && f !== "recurring_sessions_enabled"),
    isModuleVisible: (m) => !m || (o.modules ?? []).includes(m),
    capabilityState: (c) => (o.readOnly?.includes(c) ? "read_only" : have.has(c) ? "active" : null),
    setupPending: (c) => !!o.setup?.includes(c),
  };
  return resolveNav(TASK_NAV, ctx);
}
const nav = (caps: string[], o?: Parameters<typeof resolve>[1]) => groupNavForReference(resolve(caps, o));
const names = (n: RefNav) => productDoors(n).map((p) => p.name);
const all = (n: RefNav) => [...n.groups.flatMap((g) => g.entries), ...n.bottom];
const hrefsOf = (e: RefEntry): string[] => (e.entries ? e.entries.flatMap(hrefsOf) : e.item ? [e.item.href, ...(e.item.children ?? []).map((c) => c.href)] : []);
const product = (n: RefNav, id: string) => all(n).find((e) => e.product === id);
const pathsOf = (n: RefNav, id: string) => Array.from(new Set(hrefsOf(product(n, id)!).map((h) => h.split("?")[0])));

const STUDIO = ["cms-pages-forms", "cms-editor"];
/** Productos contratados además del que se prueba. Elephant Knowledge va incluido con las funciones de IA: nunca cuenta como producto. */
const ALWAYS: string[] = [];

describe("identidad de producto según lo contratado", () => {
  it("Academy: grupo propio con sus pantallas; fuera del Catálogo", () => {
    const n = nav(["shop-catalog"], { modules: ["learning"] });
    expect(names(n)).toEqual(["Elephant Academy", ...ALWAYS]);
    const hrefs = hrefsOf(product(n, "academy")!);
    for (const tab of ["resumen", "cursos", "editor", "materiales", "matriculas", "progreso", "reglas", "demo", "tecnica"]) expect(hrefs).toContain(`/admin/formacion?tab=${tab}`);
    const catalog = all(n).find((e) => e.id === "g-catalogo")!;
    expect(hrefsOf(catalog).some((h) => h.startsWith("/admin/formacion"))).toBe(false);
  });
  it("sin licencia de módulo o sin rol de administración no hay Academy", () => {
    expect(names(nav([]))).not.toContain("Elephant Academy");
    expect(names(nav([], { modules: ["learning"], role: "agente" }))).not.toContain("Elephant Academy");
  });
  it("Studio: solo con sus capacidades; el dominio solo se queda en «Web»", () => {
    const n = nav(STUDIO);
    expect(names(n)).toContain("Elephant Studio");
    expect(hrefsOf(product(n, "studio")!)).toContain("/admin/cms/paginas");
    const sin = nav([]);
    expect(names(sin)).not.toContain("Elephant Studio");
    expect(refNavHrefs(sin)).toContain("/admin/configuracion/dominios");
  });
  it("solo WhatsApp AI: se ve WhatsApp AI, sin Voice ni Reception; sus números cuelgan de él", () => {
    const n = nav(["whatsapp-ai"]);
    expect(names(n)).toEqual(["Elephant WhatsApp AI", ...ALWAYS]);
    expect(pathsOf(n, "whatsapp")).toContain("/admin/atencion-comercial/mis-numeros");
  });
  it("solo Reception AI: se ve Reception AI con sus llamadas y ninguna pantalla de centralita", () => {
    const n = nav(["reception-ai"]);
    expect(names(n)).toEqual(["Elephant Reception AI", ...ALWAYS]);
    expect(pathsOf(n, "reception")).toEqual(expect.arrayContaining(["/admin/atencion-comercial/recepcionista", "/admin/atencion-comercial/agente-ia"]));
    expect(refNavHrefs(n).some((h) => /centralita|telefonia|sms/.test(h))).toBe(false);
  });
  it("Elephant Voice (phone): centralita, números y configuración, sin Reception", () => {
    const n = nav(["phone"]);
    expect(names(n)).toEqual(["Elephant Voice", ...ALWAYS]);
    expect(pathsOf(n, "voice")).toEqual(expect.arrayContaining(["/admin/atencion-comercial/centralita", "/admin/atencion-comercial/telefonia", "/admin/atencion-comercial/mis-numeros"]));
  });
  it("derecho histórico voice-ai: centralita y llamadas IA dentro de Elephant Voice", () => {
    const n = nav(["voice-ai"]);
    expect(names(n)).toEqual(["Elephant Voice", ...ALWAYS]);
    expect(pathsOf(n, "voice")).toEqual(expect.arrayContaining(["/admin/atencion-comercial/agente-ia", "/admin/atencion-comercial/centralita"]));
    expect(names(nav(["voice-ai"], { telephony: false }))).toEqual(["Elephant Voice", ...ALWAYS]);
  });
  it("pack Elephant Connect: los tres productos, sin pantallas repetidas", () => {
    const n = nav(["phone", "reception-ai", "whatsapp-ai"]);
    expect(names(n)).toEqual(["Elephant Voice", "Elephant Reception AI", "Elephant WhatsApp AI", ...ALWAYS]);
    // Ninguna pantalla aparece en dos productos
    const comms = n.groups.find((g) => g.id === "comunicaciones")!.entries.flatMap((e) => Array.from(new Set(hrefsOf(e))));
    expect(comms.filter((h, i) => comms.indexOf(h) !== i)).toEqual([]);
  });
  it("producto pendiente de configurar: su nombre y una sola entrada a la puesta en marcha", () => {
    const n = nav([], { setup: ["whatsapp-ai"] });
    expect(names(n)).toContain("Elephant WhatsApp AI");
    expect(product(n, "whatsapp")!.item?.pendingSetup).toBe(true);
  });
  it("suspendido o cancelado desaparece; reactivado vuelve; solo lectura se marca", () => {
    expect(names(nav([]))).not.toContain("Elephant WhatsApp AI");
    expect(names(nav(["whatsapp-ai"]))).toContain("Elephant WhatsApp AI");
    const ro = product(nav([], { readOnly: ["whatsapp-ai"] }), "whatsapp")!;
    expect((ro.entries ?? [ro]).every((e) => e.item?.readOnly)).toBe(true);
  });
  it("permisos limitados: un empleado no ve productos de administración", () => {
    const n = nav([...STUDIO, "phone", "whatsapp-ai"], { role: "agente", modules: ["learning"] });
    expect(names(n)).toEqual(["Elephant Voice", "Elephant WhatsApp AI"]);
    expect(refNavHrefs(n)).not.toContain("/admin/atencion-comercial/telefonia");
  });
  it("las ampliaciones llevan su nombre comercial dentro de Marketing y Gestión", () => {
    const n = nav(["email-campaigns", "tax-filings"]);
    const labels = all(n).flatMap((e) => e.entries ?? []).map((e) => e.label);
    expect(labels).toEqual(expect.arrayContaining(["Elephant Campaigns", "Elephant Tax"]));
  });
});

describe("Elephant Knowledge", () => {
  it("sin IA no está; con IA es una entrada general, no un producto", () => {
    expect(refNavHrefs(nav(["shop-catalog"])).some((h) => h.startsWith("/admin/conocimiento"))).toBe(false);
    const n = nav(["whatsapp-ai"]);
    expect(n.groups.find((g) => g.id === "ia")!.entries.map((e) => e.item?.href)).toContain("/admin/conocimiento");
    expect(names(n)).not.toContain("Elephant Knowledge");
  });
});

describe("agrupar no pierde ni añade accesos", () => {
  const combos = [[], ["shop-catalog"], STUDIO, ["phone"], ["voice-ai"], ["reception-ai"], ["whatsapp-ai"], ["phone", "reception-ai", "whatsapp-ai"],
    [...STUDIO, "shop-catalog", "bill-invoices", "crm-quotes", "phone", "reception-ai", "whatsapp-ai", "voice-ai", "copilot-advanced", "ads-manager"]];
  it.each(combos.map((c) => [c.join("+") || "base", c] as const))("%s", (_name, caps) => {
    for (const telephony of [true, false]) {
      const sections = resolve(caps, { modules: ["learning"], telephony });
      const before = new Set(flattenNav(sections).map((e) => e.href));
      const grouped = groupNavForReference(sections);
      const after = new Set(refNavHrefs(grouped));
      // Nada nuevo
      // (el acceso contextual `?canal=` es la misma pantalla de Conocimiento, y solo si ya estaba en el menú)
      expect(Array.from(after).filter((h) => !before.has(h) && !(h.startsWith("/admin/conocimiento?canal=") && before.has("/admin/conocimiento")))).toEqual([]);
      // Nada perdido: cada pantalla del menú resuelto sigue (la entrada padre de una carpeta aplanada la cubre una subentrada)
      const paths = new Set(Array.from(after));
      expect(Array.from(before).filter((h) => !paths.has(h))).toEqual([]);
    }
  });
});

describe("buscador y migas coherentes con el menú", () => {
  const sections = refSections(nav(["shop-catalog"], { modules: ["learning"] }), (k) => k, "Pendientes");
  it("migas: Elephant Academy › Cursos", () => {
    const crumbs = breadcrumbFor(sections, "/admin/formacion", "tab=cursos").map((c) => c.label);
    expect(crumbs).toEqual(["Elephant Academy", "Cursos"]);
  });
  it("Academy se encuentra por nombre comercial, anterior, sinónimos y alemán", () => {
    const k = searchKeywords("/admin/formacion?tab=matriculas");
    for (const w of ["Elephant Academy", "Academia", "Formación", "Cursos", "Alumnos", "Matrículas", "Weiterbildung"]) expect(k).toContain(w);
  });
  it("buscar no muestra lo que no está contratado", () => {
    const sin = refSections(nav([]), (k) => k, "Pendientes");
    expect(flattenNav(sin).some((e) => e.href.startsWith("/admin/formacion"))).toBe(false);
  });
  it("las rutas de Academy siguen exigiendo lo mismo", () => {
    expect(routeCapabilities("/admin/formacion")).toEqual(["admin-panel"]);
  });
});
