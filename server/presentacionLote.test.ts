/**
 * Presentación, lote único (barrido del 29-30/11): pruebas estáticas sobre el código fuente de la ficha de Presupuesto, la
 * lista de Presupuestos, la barra de secciones de Formación y el título de la vista previa del curso.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import es from "../shared/i18n/locales/es/crmQuotes";
import de from "../shared/i18n/locales/de/crmQuotes";

const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "..", p), "utf8");
const modal = read("client/src/pages/admin/crm/modals/QuoteDetailModal.tsx");
const quotes = read("client/src/pages/admin/crm/tabs/QuotesTab.tsx");
const learning = read("client/src/pages/admin/learning/LearningAdmin.tsx");
const aula = read("client/src/pages/learning/Aula.tsx");

describe("ficha de Presupuesto (QuoteDetailModal)", () => {
  it("la tabla de conceptos tiene su propio scroll horizontal y celdas compactas en móvil", () => {
    expect(modal).toMatch(/<div className="overflow-x-auto"><table className="w-full">/);
    expect(modal).toMatch(/<\/table><\/div>/);
    expect(modal).toContain("px-2 py-2.5 sm:px-4");
  });
  it("el estado de carga lleva un DialogTitle accesible (aviso de Radix)", () => {
    expect(modal).toMatch(/<DialogTitle className="sr-only">\{t\("crmQuotes\.detallePresupuesto"\)\}<\/DialogTitle>/);
    expect(typeof es.detallePresupuesto).toBe("string");
    expect(typeof de.detallePresupuesto).toBe("string");
  });
  it("el cierre propio tiene el anillo de foco hacia dentro, para que el overflow-hidden no lo recorte", () => {
    expect(modal).toContain("showCloseButton={false}");
    expect(modal).toMatch(/<DialogClose [^>]*focus-visible:ring-inset/);
  });
});

describe("lista de Presupuestos", () => {
  it("la columna Fecha se oculta antes que las acciones y el cliente es más estrecho", () => {
    expect(quotes).toMatch(/key: "fecha", header: t\("crmQuotes\.fecha"\), priority: "lg"/);
    expect(quotes).not.toContain("max-w-[16rem]");
  });
});

describe("Formación: barra de secciones", () => {
  it("no pasa a dos líneas: sin wrap, con scroll horizontal y etiquetas sin salto", () => {
    expect(learning).not.toMatch(/<nav [^>]*flex-wrap/);
    expect(learning).toMatch(/<nav ref=\{groupsNavRef\}[^>]*flex gap-1 overflow-x-auto/);
    expect(learning).toContain("shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg");
  });
});

describe("vista previa del curso del alumno", () => {
  it("los títulos h1 llevan color propio (text-slate-900!, importante: gana a un h1 sin capa de la web) y no heredan el de la web de la empresa", () => {
    const h1s = [...aula.matchAll(/<h1 className="([^"]*)"/g)].map((m) => m[1]);
    const titles = h1s.filter((c) => c.includes("text-2xl"));
    expect(titles.length).toBeGreaterThanOrEqual(3);
    for (const c of titles) expect(c).toContain("text-slate-900!");
  });
});

const menus = read("client/src/pages/admin/cms/MenusManager.tsx");
const homeModules = read("client/src/pages/admin/cms/HomeModulesManager.tsx");
const media = read("client/src/pages/admin/cms/MultimediaManager.tsx");
const modulesPage = read("client/src/pages/admin/subscription/ModulesPage.tsx");
const economyShell = read("client/src/components/admin/EconomyShell.tsx");
const salesShell = read("client/src/components/admin/SalesFamilyShell.tsx");

describe("Menús: la fila del menú no solapa controles y texto", () => {
  it("la fila raíz admite salto de línea y el nombre y la URL se apilan en móvil", () => {
    expect(menus).toContain("flex flex-wrap items-center gap-x-3 gap-y-2 bg-muted/20 border-b");
    expect(menus).toContain("flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3");
    expect(menus).toContain("ml-auto flex shrink-0 items-center gap-2");
  });
  it("conserva las etiquetas accesibles ya publicadas", () => {
    expect(menus).toContain("aria-label={`${tx(\"Activo\")}: ${root.label}`}");
    expect(menus).toContain("aria-label={tx(\"Eliminar\")}");
  });
});

describe("Módulos de portada: columnas apiladas en móvil", () => {
  it("la rejilla de dos columnas solo desde md", () => {
    expect(homeModules).toContain("grid grid-cols-1 gap-5 md:grid-cols-2");
    expect(homeModules).not.toMatch(/className="grid grid-cols-2 gap-5"/);
  });
});

describe("Multimedia: pie de miniatura legible sobre miniaturas claras", () => {
  it("el nombre y el tamaño van en blanco sobre degradado oscuro (no con colores del tema)", () => {
    expect(media).toContain("from-black/85 via-black/65");
    expect(media).toContain("text-white\">{file.originalName");
    expect(media).toContain("text-white/80");
    expect(media).not.toMatch(/truncate text-foreground">\{file\.originalName/);
  });
});

describe("Suscripción › Módulos: el distintivo no pisa el nombre", () => {
  it("la cabecera de la tarjeta admite salto de línea y el nombre rompe palabras largas", () => {
    expect(modulesPage).toContain("flex flex-wrap items-start gap-x-3 gap-y-2");
    expect(modulesPage).toContain("min-w-[10rem] flex-1");
    expect(modulesPage).toContain("break-words font-semibold text-foreground");
  });
});

describe("Gastos: franja de indicadores con más de cuatro cifras", () => {
  it("se reparte en rejilla de tres columnas hasta xl en lugar de truncar", () => {
    expect(salesShell).toContain("const many = items.length > 4;");
    expect(salesShell).toContain("sm:grid-cols-3 xl:flex");
    expect(salesShell).toContain("xl:flex-1 xl:border-b-0");
    // el caso de 3-4 cifras no cambia
    expect(salesShell).toContain("sm:flex-1 sm:border-b-0");
  });
});

describe("Economía: el h1 lleva el nombre una sola vez", () => {
  it("el selector móvil ya no vive dentro del h1 y el h1 contiene solo {name}", () => {
    const h1 = economyShell.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    expect(h1).not.toBeNull();
    expect(h1![1].trim()).toBe("{name}");
    expect(economyShell).toMatch(/<h1 [^>]*max-sm:sr-only/);
    expect(economyShell).toMatch(/sm:hidden"><EconomySectionMenu /);
  });
});
