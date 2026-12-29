/**
 * ES-049 cierre: PARIDAD humano/agente. Cada propiedad que Studio añadió en ES-035..048 se puede escribir con las herramientas de agente y
 * pasa por EXACTAMENTE el mismo validador que la interfaz (`normalizeBlocks`, cabecera y pie con `cleanThemeValues`, globales con su servicio).
 * Y los guardianes (permiso, licencia, límite, auditoría) cubren también las herramientas nuevas.
 */
import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";
import { AGENT_TOOLS, AgentHistory, AgentRateLimiter, executeTool, toolCatalog, type AgentAuditEvent, type AgentToolContext } from "./studioAgentTools";
import { MemStore } from "./studioAgentMemPort";
import { handleMcpMessage } from "./studioAgentMcp";
import { corporateAgentAllow, STUDIO_LEVEL_CAPABILITIES, type StudioLevel } from "./internalTenants/studioPermissions";
import type { CorporateCapability } from "./internalTenants/capabilities";
import { MAX_MEDIA_BYTES } from "./studioAgentTools";

const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" }, ...extra });

const RANK = { none: 0, edit: 1, publish: 2, admin: 3 } as const;
function mk(store: MemStore, o: { level?: keyof typeof RANK; audit?: AgentAuditEvent[]; limiter?: AgentRateLimiter } = {}): AgentToolContext {
  const level = o.level ?? "admin";
  return {
    tenantId: "t1", actor: { id: "7", name: "Ana" },
    allow: (l) => RANK[l] <= RANK[level] && RANK[level] > 0,
    port: store.port(), audit: (e) => o.audit?.push(e), now: () => 1_000_000, limiter: o.limiter ?? new AgentRateLimiter(), history: new AgentHistory(),
  };
}
const okR = async (ctx: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(ctx, name, args); if (!r.ok) throw new Error(`${r.error.codigo}: ${r.error.mensaje}`); return r.resultado as Record<string, any>; };
const err = async (ctx: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(ctx, name, args); if (r.ok) throw new Error("debía fallar"); return r.error; };
const seed = () => { const s = new MemStore(); s.add("inicio", [text("a"), text("b")]); return s; };

/** Valor de ejemplo de cada propiedad de bloque de ES-035..048 (los de la interfaz, con la forma que guarda el editor). */
const SAMPLES: Record<string, unknown> = {
  pos: { desktop: { mode: "absolute", anchor: "tr", x: { v: 5, u: "px" } } },
  box: { mobile: { w: { kind: "len", len: { v: 100, u: "%" } } } },
  look: { base: { opacity: 60, radius: { tl: 8, tr: 8, br: 8, bl: 8 } } },
  typo: { size: 28 },
  anim: { keyframes: [{ at: 0, opacity: 0, y: 40 }, { at: 100, opacity: 1, y: 0 }], timing: { duration: 800, delay: 100, easing: "ease-out" }, trigger: "scroll", scrollFrom: 10, scrollTo: 90 },
  vec: { layer: "behind", shapes: [{ id: "r1", kind: "rect", x: 10, y: 10, w: 30, h: 30 }] },
  comp: { inst: { variant: "grande", values: { titulo: "Hola" } } },
  interact: { on: [{ on: "click", do: [{ kind: "hide", target: "b" }] }] },
  locked: true,
  link: { url: "/tienda", newTab: true, label: "Ir a la tienda" },
};

describe("ES-049 paridad: propiedades de bloque ES-035..048", () => {
  it.each(Object.keys(SAMPLES))("`%s` se escribe con modificar_bloque y queda IGUAL que lo que guarda el editor", async (k) => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { propiedades: { [k]: SAMPLES[k] } } });
    const viaAgente = (store.pages.get("inicio")!.draft![0] as unknown as Record<string, unknown>)[k];
    const viaEditor = (normalizeBlocks([text("a", { [k]: SAMPLES[k] }), text("b")])[0] as unknown as Record<string, unknown>)[k];
    expect(viaAgente).toEqual(viaEditor);
    // y es legible de vuelta con todas sus propiedades
    const leido = await okR(ctx, "leer_bloque", { slug: "inicio", id: "a" });
    expect(leido.bloque[k]).toEqual(viaEditor);
  });

  it("las propiedades que el editor reconoce con estos ejemplos sobreviven (no se pierden en silencio)", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { propiedades: { pos: SAMPLES.pos, box: SAMPLES.box, anim: SAMPLES.anim, locked: true, interact: SAMPLES.interact } } });
    const b = store.pages.get("inicio")!.draft![0] as PageBlock & Record<string, unknown>;
    for (const k of ["pos", "box", "anim", "locked", "interact"]) expect(b[k], k).toBeDefined();
  });

  it("un valor hostil se sanea igual que en la interfaz y se avisa", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const r = await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { propiedades: { look: { base: { fill: { kind: "image", url: "javascript:alert(1)" } } }, pos: { desktop: { mode: "absolute", x: { v: 1e12, u: "px" } } } } } });
    expect(JSON.stringify(store.pages.get("inicio")!.draft)).not.toMatch(/javascript:/);
    expect(Array.isArray(r.avisos)).toBe(true);
  });

  it("botones (bx), carruseles y comparador viajan en `datos` con su validador", async () => {
    const store = new MemStore();
    store.add("inicio", [{ id: "g1", type: "button_group", data: { align: "center", items: [{ label: "A", url: "/a", variant: "primary" }] } }, { id: "c1", type: "carousel", data: { images: [{ url: "/files/a.jpg", alt: "a", caption: "" }] } }, { id: "k1", type: "comparison", data: {} }]);
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const bx = { devices: { desktop: { group: { gapX: { v: 4, u: "px" } } } } };
    const r1 = await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "g1", cambios: { datos: { bx } } });
    const r2 = await okR(ctx, "modificar_bloque", { slug: "inicio", rev: r1.rev, id: "c1", cambios: { datos: { pro: "on", viewDesktop: "3.5", gap: "12", loop: "on" } } });
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev: r2.rev, id: "k1", cambios: { datos: { cols: [{ name: "Básico", summary: "" }] } } });
    const direct = normalizeBlocks([{ id: "g1", type: "button_group", data: { align: "center", items: [{ label: "A", url: "/a", variant: "primary" }], bx } }, { id: "c1", type: "carousel", data: { images: [{ url: "/files/a.jpg", alt: "a", caption: "" }], pro: "on", viewDesktop: "3.5", gap: "12", loop: "on" } }, { id: "k1", type: "comparison", data: { cols: [{ name: "Básico", summary: "" }] } }]);
    expect(store.pages.get("inicio")!.draft).toEqual(direct);
  });

  it("capas y grupos (layers, group, label) y la visibilidad por dispositivo (responsive) se escriben con las propiedades universales", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const r = await okR(ctx, "aplicar_lote", { slug: "inicio", rev, operaciones: [{ op: "modificar", id: "a", cambios: { propiedades: { label: "Titular", layers: { z: 3 } } } }, { op: "visibilidad", ids: ["b"], dispositivo: "mobile", oculto: true }] });
    expect(r.rev).toBeTruthy();
    expect((store.pages.get("inicio")!.draft![0] as { label?: string }).label).toBe("Titular");
    expect(store.pages.get("inicio")!.draft![1].style?.hideOn).toContain("mobile");
  });
});

describe("ES-049 paridad: páginas, globales y cabecera/pie", () => {
  it("crea una página en borrador, la rellena, la configura y la publica con menú y portada", async () => {
    const store = seed();
    const ctx = mk(store);
    const c = await okR(ctx, "crear_pagina", { slug: "servicios", titulo: "Servicios", plantilla: "services", metaDescripcion: "Lo que hacemos" });
    expect(c.publicada).toBe(false);
    expect(store.pages.get("servicios")!.published).toBeNull();
    const m = await okR(ctx, "crear_bloque", { slug: "servicios", rev: c.rev, tipo: "text", datos: { title: "Hola" } });
    const cfg = await okR(ctx, "configurar_pagina", { slug: "servicios", metaTitulo: "Servicios | Mi web" });
    expect(store.meta.get("servicios")).toEqual({ metaTitle: "Servicios | Mi web", metaDescription: "Lo que hacemos" });
    const pub = await okR(ctx, "publicar", { slug: "servicios", rev: cfg.rev ?? m.rev }).catch(async () => okR(ctx, "publicar", { slug: "servicios", rev: (await okR(ctx, "leer_pagina", { slug: "servicios" })).rev }));
    expect(pub.publicada).toBe(true);
    await okR(ctx, "establecer_menu", { slug: "servicios", zona: "header", enMenu: true });
    expect(store.menu.has("header:servicios")).toBe(true);
    await okR(ctx, "establecer_portada", { slug: "servicios" });
    expect(store.home).toBe("servicios");
    const d = await okR(ctx, "duplicar_pagina", { slug: "servicios" });
    expect(d.slug).toBe("servicios-copia");
  });

  it("una dirección repetida o inexistente devuelve un error estable", async () => {
    const ctx = mk(seed());
    expect((await err(ctx, "crear_pagina", { slug: "inicio", titulo: "X" })).codigo).toBe("VALIDACION");
    expect((await err(ctx, "configurar_pagina", { slug: "nada", titulo: "X" })).codigo).toBe("NO_ENCONTRADO");
    expect((await err(ctx, "establecer_portada", { slug: "nada" })).codigo).toBe("NO_ENCONTRADO");
  });

  it("globales: crear y guardar son borrador; publicar exige confirmar el alcance y el permiso de publicar", async () => {
    const store = seed();
    const edit = mk(store, { level: "edit" });
    const pub = mk(store);
    const g = await okR(edit, "crear_global", { nombre: "Llamada final", categoria: "cta", bloques: [text("x")] });
    expect(g.publicado).toBe(false);
    const leido = await okR(edit, "leer_global", { id: g.id });
    expect(leido.global.status).toBe("draft");
    await okR(edit, "guardar_global", { id: g.id, versionEsperada: leido.global.version, nombre: "Llamada final 2" });
    expect((await err(edit, "guardar_global", { id: g.id, versionEsperada: 1, nombre: "Otro" })).codigo).toBe("CONFLICTO");
    expect((await err(edit, "publicar_global", { id: g.id })).codigo).toBe("PERMISO_DENEGADO");
    store.globalsRows[0].liveUses = 3;
    expect((await err(pub, "publicar_global", { id: g.id })).codigo).toBe("VALIDACION");
    expect((await okR(pub, "publicar_global", { id: g.id, confirmarPaginasEnVivo: 3 })).publishedVersion).toBe(1);
    expect((await okR(pub, "listar_globales", {})).globales).toHaveLength(1);
    await okR(pub, "retirar_global", { id: g.id, confirmarPaginasEnVivo: 3 });
    expect((await err(edit, "leer_global", { id: 99 })).codigo).toBe("NO_ENCONTRADO");
  });

  it("cabecera y pie: mismas reglas de validación que Studio, solo claves admitidas", async () => {
    const store = seed();
    const ctx = mk(store);
    await okR(ctx, "guardar_cabecera_pie", { valores: { site_footer_style: "dark", site_header_tone: "light" } });
    const l = await okR(ctx, "leer_cabecera_pie", {});
    expect(l.valores.site_footer_style).toBe("dark");
    expect(l.clavesAdmitidas).toContain("site_chrome_parts");
    expect((await err(ctx, "guardar_cabecera_pie", { valores: { site_footer_style: "neon" } })).codigo).toBe("VALIDACION");
    expect((await err(ctx, "guardar_cabecera_pie", { valores: { site_header_cta_url: "javascript:alert(1)" } })).codigo).toBe("VALIDACION");
    // claves que NO son de cabecera/pie (marca, analítica, acceso…) no se tocan desde aquí
    expect((await err(ctx, "guardar_cabecera_pie", { valores: { brand_name: "Otra", analytics_ga4_id: "G-ABCD1234" } })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect(store.chrome.has("brand_name")).toBe(false);
    await okR(ctx, "guardar_cabecera_pie", { valores: { site_chrome_parts: JSON.stringify({ headerCta: { look: { base: { opacity: 80 } } } }) } });
  });
});

describe("ES-049 guardianes en las herramientas nuevas", () => {
  const NUEVAS_ESCRITURA = ["crear_pagina", "configurar_pagina", "duplicar_pagina", "crear_global", "guardar_global", "publicar_global", "retirar_global", "guardar_cabecera_pie", "establecer_menu", "establecer_portada"];
  const NUEVAS_LECTURA = ["listar_globales", "leer_global", "leer_cabecera_pie"];
  const PUBLICAR = ["publicar_global", "retirar_global", "establecer_menu", "establecer_portada"];

  it("el catálogo las clasifica: lo que cambia la web en vivo exige publicar; las lecturas no escriben", () => {
    const by = (n: string) => AGENT_TOOLS.find((t) => t.name === n)!;
    for (const n of NUEVAS_ESCRITURA) expect(by(n).kind, n).toBe("write");
    for (const n of NUEVAS_LECTURA) expect(by(n).kind, n).toBe("read");
    for (const n of PUBLICAR) expect(by(n).level, n).toBe("publish");
    for (const n of ["crear_pagina", "configurar_pagina", "duplicar_pagina", "crear_global", "guardar_global", "subir_medio"]) expect(by(n).level, n).toBe("edit");
    for (const n of ["guardar_cabecera_pie", "leer_cabecera_pie"]) expect(by(n).level, n).toBe("admin");
    expect(toolCatalog().every((t) => typeof (t.inputSchema as { type?: string }).type === "string")).toBe(true);
  });

  it("sin acceso a Studio nada se ejecuta; con edición no se llega a las de publicación", async () => {
    const store = seed();
    const none = mk(store, { level: "none" });
    for (const n of [...NUEVAS_LECTURA, ...NUEVAS_ESCRITURA, "subir_medio", "capturar_pagina", "comparar_con_referencia"]) expect((await err(none, n, {})).codigo, n).toBe("PERMISO_DENEGADO");
    const edit = mk(store, { level: "edit" });
    for (const n of PUBLICAR) expect((await err(edit, n, { slug: "inicio", id: 1, valores: { site_footer_style: "dark" }, zona: "header", enMenu: true })).codigo, n).toBe("PERMISO_DENEGADO");
    expect(store.chrome.size).toBe(0);
    expect(store.home).toBe("inicio");
  });

  it("rechazan parámetros de empresa o desconocidos", async () => {
    const ctx = mk(seed());
    expect((await err(ctx, "crear_pagina", { slug: "x", titulo: "X", tenantId: "otra" })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "guardar_cabecera_pie", { valores: { site_footer_style: "dark" }, empresa: "otra" })).codigo).toBe("ENTRADA_NO_VALIDA");
  });

  it("el límite de frecuencia las alcanza y la auditoría registra también las rechazadas, sin contenido", async () => {
    const audit: AgentAuditEvent[] = [];
    const ctx = mk(seed(), { audit, limiter: new AgentRateLimiter({ read: 2, write: 1 }) });
    await okR(ctx, "crear_pagina", { slug: "a", titulo: "A" });
    expect((await err(ctx, "crear_pagina", { slug: "b", titulo: "B" })).codigo).toBe("LIMITE");
    const none = mk(seed(), { level: "none", audit });
    await err(none, "guardar_cabecera_pie", { valores: { site_footer_style: "dark" } });
    expect(audit.map((e) => `${e.tool}:${e.ok}:${e.code ?? ""}`)).toEqual(["crear_pagina:true:", "crear_pagina:false:LIMITE", "guardar_cabecera_pie:false:PERMISO_DENEGADO"]);
    expect(JSON.stringify(audit)).not.toContain("dark");
  });

  it("vía MCP: las herramientas nuevas se listan y las de efecto en vivo se marcan como destructivas", async () => {
    const store = seed();
    const ctx = mk(store);
    const r = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {
      catalog: async () => toolCatalog(),
      execute: (name, args) => executeTool(ctx, name, args),
    }) as { result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }> } };
    const t = (n: string) => r.result.tools.find((x) => x.name === n)!;
    expect(t("guardar_cabecera_pie").annotations.destructiveHint).toBe(true);
    expect(t("publicar_global").annotations.destructiveHint).toBe(true);
    expect(t("leer_cabecera_pie").annotations.readOnlyHint).toBe(true);
    expect(t("crear_pagina").annotations.readOnlyHint).toBe(false);
  });
});

/**
 * TABLA tool → procedimiento de la interfaz → permiso exigido (sesión corporativa), comprobada contra `studioPermissions`:
 *
 *  crear_pagina / configurar_pagina / duplicar_pagina  → cms.createSitePage / updatePageSettings / duplicateSitePage → edit
 *  establecer_menu / establecer_portada                 → cms.setPageInMenu / setHomePage                            → publish
 *  listar_globales, leer_global, crear_global, guardar_global → studioGlobalBlocks.list/get/create/saveDraft         → edit
 *  publicar_global / retirar_global                     → studioGlobalBlocks.publish / unpublish                     → publish
 *  leer_cabecera_pie / guardar_cabecera_pie             → integrations.themeGet / themeSave (adminProcedure)         → admin (studio.admin)
 *  subir_medio                                          → POST /api/upload/image (requireAdmin + edición vigente)    → edit
 *  capturar_pagina / comparar_con_referencia            → sin equivalente de interfaz (lectura de lo publicado)      → edit
 */
describe("ES-049 permisos de sesión corporativa: tool → procedimiento de la interfaz → nivel", () => {
  const caps = (...c: CorporateCapability[]) => ({ caps: new Set<CorporateCapability>(c), verified: true });
  const levelOf = (n: string) => AGENT_TOOLS.find((t) => t.name === n)!.level;

  it("cada tool nueva exige el mismo nivel que su procedimiento de interfaz", async () => {
    const { studioLevelFor, GLOBAL_BLOCKS_LEVELS } = await import("./internalTenants/studioPermissions");
    const ui: Record<string, StudioLevel> = {
      crear_pagina: studioLevelFor("cms.createSitePage")!, configurar_pagina: studioLevelFor("cms.updatePageSettings")!, duplicar_pagina: studioLevelFor("cms.duplicateSitePage")!,
      establecer_menu: studioLevelFor("cms.setPageInMenu")!, establecer_portada: studioLevelFor("cms.setHomePage")!,
      crear_global: GLOBAL_BLOCKS_LEVELS.create, guardar_global: GLOBAL_BLOCKS_LEVELS.saveDraft, publicar_global: GLOBAL_BLOCKS_LEVELS.publish, retirar_global: GLOBAL_BLOCKS_LEVELS.unpublish,
      listar_globales: GLOBAL_BLOCKS_LEVELS.list, leer_global: GLOBAL_BLOCKS_LEVELS.get,
      // la configuración del sitio no tiene nivel de Studio propio (themeSave es adminProcedure): se pide administración de Studio
      guardar_cabecera_pie: "admin", leer_cabecera_pie: "admin", subir_medio: "edit", capturar_pagina: "edit", comparar_con_referencia: "edit",
    };
    for (const [tool, nivel] of Object.entries(ui)) {
      const lvl = levelOf(tool);
      // las lecturas llevan nivel «read», que el ejecutor resuelve como acceso a Studio (edición)
      expect(lvl === "read" ? "edit" : lvl, tool).toBe(nivel);
    }
  });

  it("content.edit y content.publish NO bastan para guardar la cabecera y el pie; studio.admin sí", () => {
    expect(corporateAgentAllow(caps("content.edit"), "admin")).toBe(false);
    expect(corporateAgentAllow(caps("content.publish"), "admin")).toBe(false);
    expect(corporateAgentAllow(caps("studio.admin"), "admin")).toBe(true);
    expect(corporateAgentAllow(caps("content.edit"), "publish")).toBe(false);
    expect(corporateAgentAllow(caps("content.publish"), "publish")).toBe(true);
    expect(corporateAgentAllow(caps("content.edit"), "edit")).toBe(true);
    expect(corporateAgentAllow(caps(), "edit")).toBe(false);
    for (const lvl of ["edit", "publish", "admin"] as const) expect(STUDIO_LEVEL_CAPABILITIES[lvl].length).toBeGreaterThan(0);
  });
  it("con el estado de permisos sin verificar solo se edita: ni publicar ni administrar", () => {
    const sin = { caps: new Set<CorporateCapability>(["studio.admin"]), verified: false };
    expect(corporateAgentAllow(sin, "edit")).toBe(true);
    expect(corporateAgentAllow(sin, "publish")).toBe(false);
    expect(corporateAgentAllow(sin, "admin")).toBe(false);
    expect(corporateAgentAllow(undefined, "admin")).toBe(true); // sin sesión corporativa decide adminProcedure
  });
  it("con permiso de publicar (sin administrar) las tools de cabecera/pie se deniegan y no escriben", async () => {
    const store = seed();
    const audit: AgentAuditEvent[] = [];
    const ctx = mk(store, { level: "publish", audit });
    const d1 = await err(ctx, "guardar_cabecera_pie", { valores: { site_footer_style: "dark" } });
    const d2 = await err(ctx, "leer_cabecera_pie", {});
    expect([d1.codigo, d2.codigo]).toEqual(["PERMISO_DENEGADO", "PERMISO_DENEGADO"]);
    expect(d1.mensaje).toMatch(/administración/);
    expect(store.chrome.size).toBe(0);
    expect(audit.filter((e) => !e.ok).map((e) => e.code)).toEqual(["PERMISO_DENEGADO", "PERMISO_DENEGADO"]);
    // y con edición, también
    expect((await err(mk(store, { level: "edit" }), "guardar_cabecera_pie", { valores: { site_footer_style: "dark" } })).codigo).toBe("PERMISO_DENEGADO");
  });
});

describe("ES-049 subir_medio", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  it("sube con la misma validación (tipo y tamaño de la empresa) y registra en medios", async () => {
    const store = seed();
    const ctx = mk(store, { level: "edit" });
    const r = await okR(ctx, "subir_medio", { nombre: "logo.png", tipo: "image/png", datosBase64: png.toString("base64") });
    expect(r.url).toMatch(/^\/files\//);
    expect(store.media).toEqual([{ name: "logo.png", mimeType: "image/png", size: png.length }]);
  });
  it("rechaza tipo no permitido, base64 no válido, tamaño excesivo, SVG con script y nombres con ruta", async () => {
    const store = seed();
    const ctx = mk(store, { level: "edit" });
    const b64 = png.toString("base64");
    expect((await err(ctx, "subir_medio", { nombre: "a.exe", tipo: "application/x-msdownload", datosBase64: b64 })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "subir_medio", { nombre: "a.png", tipo: "image/png", datosBase64: "no es base64!!" })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "subir_medio", { nombre: "../a.png", tipo: "image/png", datosBase64: b64 })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "subir_medio", { nombre: "a.png", tipo: "image/png", datosBase64: Buffer.alloc(MAX_MEDIA_BYTES + 10).toString("base64") })).codigo).toBe("ENTRADA_NO_VALIDA");
    store.mediaMax = 10; // máximo de la empresa
    expect((await err(ctx, "subir_medio", { nombre: "a.png", tipo: "image/png", datosBase64: b64 })).codigo).toBe("VALIDACION");
    store.mediaMax = 150_000;
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").toString("base64");
    expect((await err(ctx, "subir_medio", { nombre: "a.svg", tipo: "image/svg+xml", datosBase64: svg })).codigo).toBe("VALIDACION");
    expect(store.media).toHaveLength(0);
  });
  it("sin permiso de edición no sube y la auditoría no guarda el contenido", async () => {
    const store = seed();
    const audit: AgentAuditEvent[] = [];
    expect((await err(mk(store, { level: "none", audit }), "subir_medio", { nombre: "a.png", tipo: "image/png", datosBase64: png.toString("base64") })).codigo).toBe("PERMISO_DENEGADO");
    await okR(mk(store, { level: "edit", audit }), "subir_medio", { nombre: "a.png", tipo: "image/png", datosBase64: png.toString("base64") });
    expect(JSON.stringify(audit)).not.toContain(png.toString("base64"));
    expect(store.media).toHaveLength(1);
  });
});

const hasSharp = await import("sharp").then(() => true, () => false);
describe("ES-049 capturar_pagina y comparar_con_referencia", () => {
  it("solo capturan páginas publicadas y existentes, con la ruta pública correcta", async () => {
    const store = seed(); // «inicio» publicada y portada
    store.add("servicios", [text("s")]);
    store.pages.get("servicios")!.published = null; // sin publicar
    const ctx = mk(store, { level: "edit" });
    expect((await err(ctx, "capturar_pagina", { slug: "servicios" })).codigo).toBe("VALIDACION");
    expect((await err(ctx, "capturar_pagina", { slug: "nada" })).codigo).toBe("NO_ENCONTRADO");
    const r = await okR(ctx, "capturar_pagina", { slug: "inicio", dispositivo: "mobile" });
    expect(r.tipo).toBe("image/jpeg");
    expect(store.captures).toEqual([{ path: "/", device: "mobile" }]);
  });
  it.skipIf(!hasSharp)("comparan con el comparador de ES-048 y rechazan una referencia que no es imagen", async () => {
    const sharp = (await import("sharp")).default;
    const img = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    const store = seed();
    store.captureJpeg = img;
    const ctx = mk(store, { level: "edit" });
    const ref = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#336699" } }).png().toBuffer();
    const ok = await okR(ctx, "comparar_con_referencia", { slug: "inicio", referenciaBase64: ref.toString("base64") });
    expect(ok.coincidenciaPorcentaje).toBeGreaterThan(95);
    const otra = await sharp({ create: { width: 64, height: 32, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const mal = await okR(ctx, "comparar_con_referencia", { slug: "inicio", referenciaBase64: otra.toString("base64") });
    expect(mal.coincidenciaPorcentaje).toBeLessThan(10);
    expect((await err(ctx, "comparar_con_referencia", { slug: "inicio", referenciaBase64: Buffer.from("esto no es una imagen en absoluto").toString("base64") })).codigo).toBe("VALIDACION");
  });
});
