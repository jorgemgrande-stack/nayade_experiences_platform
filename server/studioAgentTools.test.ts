import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";
import {
  AGENT_TOOLS, AgentConflict, AgentHistory, AgentRateLimiter, executeTool, toolCatalog,
  type AgentAuditEvent, type AgentPagePort, type AgentToolContext, type AgentVersionInfo,
} from "./studioAgentTools";
import { handleMcpMessage } from "./studioAgentMcp";
import { studioLevelFor } from "./internalTenants/studioPermissions";
import { findBlock } from "../shared/studio/tree";

const text = (id: string, title = "Hola", extra: object = {}) => ({ id, type: "text", data: { title, html: "<p>x</p>", align: "left" }, ...extra });

/** Repositorio en memoria con la semántica del real: revisión del borrador, publicación con versiones y conflicto optimista. */
class MemStore {
  pages = new Map<string, { title: string; published: PageBlock[] | null; draft: PageBlock[] | null; rev: number; versions: Array<{ id: number; blocks: PageBlock[]; author: string }> }>();
  seq = 0;
  add(slug: string, published: unknown[]) { this.pages.set(slug, { title: slug, published: normalizeBlocks(published), draft: null, rev: 0, versions: [] }); }
  port(): AgentPagePort {
    const tok = (s: string) => { const p = this.pages.get(s)!; return `${s}:${p.rev}.${p.versions.length}`; };
    const fresh = (s: string, base: string) => { if (tok(s) !== base) throw new AgentConflict(tok(s)); };
    return {
      listPages: async () => Array.from(this.pages.entries()).map(([slug, p]) => ({ slug, title: p.title, isPublished: !!p.published, hasDraft: !!p.draft, isHome: slug === "inicio", updatedAt: null })),
      getEditor: async (s) => { const p = this.pages.get(s); if (!p) return null; return { slug: s, title: p.title, isPublished: !!p.published, blocks: p.draft ?? p.published ?? [], source: p.draft ? "draft" : p.published ? "published" : "empty", draftSavedAt: null, token: tok(s) }; },
      getPublished: async (s) => this.pages.get(s)?.published ?? null,
      saveDraft: async (s, blocks, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; p.draft = blocks; p.rev = Math.max(p.rev + 1, ++this.seq); return { token: tok(s) }; },
      publish: async (s, author, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; p.published = p.draft; p.draft = null; p.rev++; p.versions.unshift({ id: ++this.seq, blocks: p.published!, author }); return { token: tok(s) }; },
      listVersions: async (s): Promise<AgentVersionInfo[]> => this.pages.get(s)!.versions.map((v, i) => ({ id: v.id, number: v.id, publishedAt: null, author: v.author, note: "Publicada", blockCount: v.blocks.length, isCurrent: i === 0 })),
      restoreVersion: async (s, id, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; const v = p.versions.find((x) => x.id === id); if (!v) throw new Error("no"); p.draft = v.blocks; p.rev++; return { token: tok(s) }; },
      discardDraft: async (s) => { this.pages.get(s)!.draft = null; },
      listMedia: async () => [{ id: 1, url: "/local-storage/a.jpg", name: "a.jpg", mimeType: "image/jpeg", size: 10 }],
    };
  }
}

function mk(store: MemStore, o: { tenant?: string; actor?: string; level?: "none" | "edit" | "publish"; audit?: AgentAuditEvent[]; limiter?: AgentRateLimiter; history?: AgentHistory } = {}): AgentToolContext {
  const level = o.level ?? "publish";
  return {
    tenantId: o.tenant ?? "t1", actor: { id: o.actor ?? "u1", name: "Ana" },
    allow: (l) => level === "publish" || (level === "edit" && l === "edit"),
    port: store.port(), audit: (e) => o.audit?.push(e), now: () => 1_000_000, limiter: o.limiter ?? new AgentRateLimiter(), history: o.history ?? new AgentHistory(),
  };
}
const call = async (ctx: AgentToolContext, name: string, args: unknown) => executeTool(ctx, name, args);
const okR = async (ctx: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(ctx, name, args); if (!r.ok) throw new Error(`${r.error.codigo}: ${r.error.mensaje}`); return r.resultado as Record<string, any>; };
const err = async (ctx: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(ctx, name, args); if (r.ok) throw new Error("debía fallar"); return r.error; };

const seed = () => { const s = new MemStore(); s.add("inicio", [text("a", "Uno"), text("b", "Dos")]); return s; };

describe("ES-049 catálogo", () => {
  it("incluye las herramientas mínimas con esquema de entrada", () => {
    const names = AGENT_TOOLS.map((t) => t.name);
    for (const n of ["listar_paginas", "leer_pagina", "leer_bloque", "listar_versiones", "leer_publicada", "crear_bloque", "modificar_bloque", "mover_bloque", "duplicar_bloque", "eliminar_bloque", "aplicar_lote", "configurar_interacciones", "validar_pagina", "guardar_borrador", "publicar", "restaurar_version", "deshacer", "rehacer", "listar_medios", "previsualizar"]) expect(names).toContain(n);
    const cat = toolCatalog();
    expect(cat.every((t) => typeof (t.inputSchema as { type?: string }).type === "string")).toBe(true);
    expect(cat.find((t) => t.name === "comparar_con_referencia")?.available).toBe(false);
  });
  it("los procedimientos tRPC de agentes están clasificados como edición en los permisos de Studio", () => {
    for (const p of ["studioAgent.tools", "studioAgent.read", "studioAgent.write"]) expect(studioLevelFor(p)).toBe("edit");
  });
  it("las herramientas de publicación y las de escritura están marcadas", () => {
    expect(AGENT_TOOLS.find((t) => t.name === "publicar")?.level).toBe("publish");
    expect(AGENT_TOOLS.find((t) => t.name === "restaurar_version")?.level).toBe("publish");
    expect(AGENT_TOOLS.find((t) => t.name === "modificar_bloque")?.kind).toBe("write");
    expect(AGENT_TOOLS.find((t) => t.name === "leer_pagina")?.kind).toBe("read");
  });
});

describe("ES-049 flujo leer → modificar → validar → publicar", () => {
  it("modifica varias propiedades de una vez, queda como borrador editable y se publica", async () => {
    const store = seed();
    const ctx = mk(store);
    const page = await okR(ctx, "leer_pagina", { slug: "inicio" });
    expect(page.jerarquia).toHaveLength(2);
    const m = await okR(ctx, "modificar_bloque", { slug: "inicio", rev: page.rev, id: "a", cambios: { datos: { title: "Nuevo" }, estilo: { background: "soft" }, propiedades: { typo: { size: 28 } } } });
    expect(m.rev).not.toBe(page.rev);
    const b = await okR(ctx, "leer_bloque", { slug: "inicio", id: "a", dispositivo: "mobile" });
    expect(b.bloque.data.title).toBe("Nuevo");
    expect(b.bloque.style.background).toBe("soft");
    expect(b.efectivo.dispositivo).toBe("mobile");
    // lo guardado es exactamente lo que el editor reconoce: normalizar de nuevo no cambia nada
    const saved = store.pages.get("inicio")!.draft!;
    expect(normalizeBlocks(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    const v = await okR(ctx, "validar_pagina", { slug: "inicio" });
    expect(v.puedePublicarse).toBe(true);
    const pub = await okR(ctx, "publicar", { slug: "inicio", rev: m.rev });
    expect(pub.publicada).toBe(true);
    expect(store.pages.get("inicio")!.published![0].type).toBe("text");
    expect(store.pages.get("inicio")!.versions[0].author).toContain("agente IA");
    const pubRead = await okR(ctx, "leer_publicada", { slug: "inicio", detalle: "completo" });
    expect(pubRead.bloques[0].data.title).toBe("Nuevo");
    const ver = await okR(ctx, "listar_versiones", { slug: "inicio" });
    expect(ver.versiones).toHaveLength(1);
  });
  it("el saneado del editor limpia el contenido inseguro", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { html: "<p>hola</p><script>alert(1)</script><img src=x onerror=alert(1)>" } } });
    expect(JSON.stringify(store.pages.get("inicio")!.draft)).not.toMatch(/<script|onerror/);
  });
  it("crea contenedores anidados y reordena", async () => {
    const store = seed();
    const ctx = mk(store);
    let rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const sec = await okR(ctx, "crear_bloque", { slug: "inicio", rev, tipo: "section", datos: { layout: "1-1" }, lugar: { posicion: 0 } });
    rev = sec.rev;
    const idSec = sec.creados[0];
    const inner = await okR(ctx, "crear_bloque", { slug: "inicio", rev, tipo: "text", datos: { title: "Dentro" }, lugar: { padre: idSec, columna: 1 } });
    rev = inner.rev;
    const draft = store.pages.get("inicio")!.draft!;
    expect(findBlock(draft, inner.creados[0])?.parent).toBe(idSec);
    const mv = await okR(ctx, "mover_bloque", { slug: "inicio", rev, id: "b", lugar: { posicion: 0 } });
    expect(store.pages.get("inicio")!.draft![0].id).toBe("b");
    const dup = await okR(ctx, "duplicar_bloque", { slug: "inicio", rev: mv.rev, id: "a" });
    expect(dup.creados[0]).not.toBe("a");
    const del = await okR(ctx, "eliminar_bloque", { slug: "inicio", rev: dup.rev, id: dup.creados[0] });
    expect(del.totalBloques).toBe(dup.totalBloques - 1);
  });
  it("aplicar_lote es atómico: si una operación falla no se guarda ninguna", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const e = await err(ctx, "aplicar_lote", { slug: "inicio", rev, operaciones: [{ op: "modificar", id: "a", cambios: { datos: { title: "X" } } }, { op: "eliminar", id: "no-existe" }] });
    expect(e.codigo).toBe("VALIDACION");
    expect(e.mensaje).toContain("Operación 2");
    expect(store.pages.get("inicio")!.draft).toBeNull();
    const ok = await okR(ctx, "aplicar_lote", { slug: "inicio", rev, operaciones: [{ op: "modificar", id: "a", cambios: { datos: { title: "X" } } }, { op: "visibilidad", ids: ["b"], dispositivo: "mobile", oculto: true }] });
    expect(ok.rev).toBeTruthy();
    expect(store.pages.get("inicio")!.draft![1].style?.hideOn).toContain("mobile");
  });
});

describe("ES-049 interacciones y validación", () => {
  it("configurar_interacciones rechaza destinos rotos y acepta reglas válidas", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const bad = await err(ctx, "configurar_interacciones", { slug: "inicio", rev, id: "a", interact: { on: [{ on: "click", do: [{ kind: "hide", target: "fantasma" }] }] } });
    expect(bad.codigo).toBe("VALIDACION");
    const good = await okR(ctx, "configurar_interacciones", { slug: "inicio", rev, id: "a", interact: { on: [{ on: "click", do: [{ kind: "hide", target: "b" }] }] } });
    expect(store.pages.get("inicio")!.draft![0].interact?.on).toHaveLength(1);
    const off = await okR(ctx, "configurar_interacciones", { slug: "inicio", rev: good.rev, id: "a", interact: null });
    expect(off.rev).toBeTruthy();
    expect(store.pages.get("inicio")!.draft![0].interact).toBeUndefined();
  });
  it("validar_pagina informa de los problemas de interacciones ya existentes", async () => {
    const store = new MemStore();
    store.add("rota", [text("a", "A", { interact: { on: [{ on: "click", do: [{ kind: "hide", target: "x" }] }] } })]);
    const v = await okR(mk(store), "validar_pagina", { slug: "rota" });
    expect(v.valida).toBe(false);
    expect(v.interacciones.errores.length).toBeGreaterThan(0);
  });
});

describe("ES-049 concurrencia, permisos, aislamiento y auditoría", () => {
  it("una revisión antigua da CONFLICTO y no guarda nada", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "Primero" } } });
    const e = await err(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "Segundo" } } });
    expect(e.codigo).toBe("CONFLICTO");
    expect(e.detalle?.revActual).toBeTruthy();
    expect(store.pages.get("inicio")!.draft![0].data).toMatchObject({ title: "Primero" });
  });
  it("conflicto detectado también por el puerto (carrera entre la lectura y el guardado)", async () => {
    const store = seed();
    const ctx = mk(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const real = ctx.port.saveDraft;
    ctx.port.saveDraft = async (...a) => { store.pages.get("inicio")!.rev += 5; return real(...a); };
    expect((await err(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "Z" } } })).codigo).toBe("CONFLICTO");
  });
  it("sin permiso de publicar no se publica ni se restaura; sin acceso no se lee", async () => {
    const store = seed();
    const ed = mk(store, { level: "edit" });
    const rev = (await okR(ed, "leer_pagina", { slug: "inicio" })).rev;
    expect((await err(ed, "publicar", { slug: "inicio", rev })).codigo).toBe("PERMISO_DENEGADO");
    expect((await err(ed, "restaurar_version", { slug: "inicio", rev, versionId: 1 })).codigo).toBe("PERMISO_DENEGADO");
    expect(store.pages.get("inicio")!.versions).toHaveLength(0);
    const none = mk(store, { level: "none" });
    expect((await err(none, "leer_pagina", { slug: "inicio" })).codigo).toBe("PERMISO_DENEGADO");
    expect((await err(none, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: {} })).codigo).toBe("PERMISO_DENEGADO");
  });
  it("otra empresa no ve ni edita las páginas de esta (el puerto es el de su empresa)", async () => {
    const a = seed();
    const b = new MemStore();
    b.add("ajena", [text("z")]);
    const history = new AgentHistory();
    const ctxB = mk(b, { tenant: "t2", history });
    expect((await err(ctxB, "leer_pagina", { slug: "inicio" })).codigo).toBe("NO_ENCONTRADO");
    expect((await okR(ctxB, "listar_paginas", {})).paginas.map((p: any) => p.slug)).toEqual(["ajena"]);
    expect((await err(ctxB, "modificar_bloque", { slug: "inicio", rev: "x", id: "a", cambios: {} })).codigo).toBe("NO_ENCONTRADO");
    // la empresa no se puede elegir por parámetro
    const ctxA = mk(a, { history });
    expect((await err(ctxA, "listar_paginas", { tenantId: "t2" })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctxA, "leer_pagina", { slug: "inicio", empresa: "t2" })).codigo).toBe("ENTRADA_NO_VALIDA");
    // el historial de deshacer tampoco se cruza: misma persona y misma dirección en otra empresa
    b.add("inicio", [text("q")]);
    const revA = (await okR(ctxA, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctxA, "modificar_bloque", { slug: "inicio", rev: revA, id: "a", cambios: { datos: { title: "A2" } } });
    const revB = (await okR(ctxB, "leer_pagina", { slug: "inicio" })).rev;
    expect((await err(ctxB, "deshacer", { slug: "inicio", rev: revB })).codigo).toBe("NO_ENCONTRADO");
  });
  it("audita cada llamada, también las rechazadas, sin contenido de la página", async () => {
    const store = seed();
    const audit: AgentAuditEvent[] = [];
    const ctx = mk(store, { audit });
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "SECRETO-123" } } });
    await err(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: {} });
    await err(ctx, "no_existe", {});
    expect(audit.map((e) => [e.tool, e.ok, e.code])).toEqual([["leer_pagina", true, undefined], ["modificar_bloque", true, undefined], ["modificar_bloque", false, "CONFLICTO"], ["no_existe", false, "HERRAMIENTA_DESCONOCIDA"]]);
    expect(audit[1]).toMatchObject({ tenantId: "t1", actorId: "u1", slug: "inicio", revBefore: rev });
    expect(audit[1].revAfter).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain("SECRETO-123");
  });
  it("limita la frecuencia por persona y empresa", async () => {
    const store = seed();
    const limiter = new AgentRateLimiter({ read: 3, write: 1 }, 60_000);
    const ctx = mk(store, { limiter });
    for (let i = 0; i < 3; i++) await okR(ctx, "listar_paginas", {});
    expect((await err(ctx, "listar_paginas", {})).codigo).toBe("LIMITE");
    expect((await err(mk(store, { limiter, actor: "u2" }), "listar_paginas", {}).catch(() => ({ codigo: "x" }))).codigo).not.toBe("LIMITE");
  });
  it("rechaza parámetros no válidos y llamadas gigantes", async () => {
    const ctx = mk(seed());
    expect((await err(ctx, "leer_pagina", { slug: "../etc/passwd" })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "modificar_bloque", { slug: "inicio", rev: "r", id: "a", cambios: { datos: { t: "x".repeat(400_000) } } })).codigo).toBe("ENTRADA_NO_VALIDA");
    expect((await err(ctx, "modificar_bloque", { slug: "inicio", rev: "r", id: "a", cambios: { propiedades: { evil: 1 } } })).codigo).not.toBe("ok");
  });
});

describe("ES-049 deshacer, rehacer y versiones", () => {
  it("deshace y rehace solo si la página sigue como la dejó el último cambio", async () => {
    const store = seed();
    const ctx = mk(store);
    let rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const m = await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "Cambiado" } } });
    const u = await okR(ctx, "deshacer", { slug: "inicio", rev: m.rev });
    expect((store.pages.get("inicio")!.draft![0].data as any).title).toBe("Uno");
    expect(u.puedeRehacer).toBe(1);
    const r = await okR(ctx, "rehacer", { slug: "inicio", rev: u.rev });
    expect((store.pages.get("inicio")!.draft![0].data as any).title).toBe("Cambiado");
    // otra persona toca la página: deshacer ya no vale
    store.pages.get("inicio")!.rev += 3;
    rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    expect((await err(ctx, "deshacer", { slug: "inicio", rev })).codigo).toBe("CONFLICTO");
    expect(r.rev).toBeTruthy();
  });
  it("recupera una versión anterior como borrador", async () => {
    const store = seed();
    const ctx = mk(store);
    let rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const m = await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "V1" } } });
    const p = await okR(ctx, "publicar", { slug: "inicio", rev: m.rev });
    const vid = (await okR(ctx, "listar_versiones", { slug: "inicio" })).versiones[0].id;
    rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const m2 = await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { datos: { title: "V2" } } });
    const rs = await okR(ctx, "restaurar_version", { slug: "inicio", rev: m2.rev, versionId: vid });
    expect((store.pages.get("inicio")!.draft![0].data as any).title).toBe("V1");
    expect(rs.restaurada).toBe(true);
    expect(p.publicada).toBe(true);
  });
});

describe("ES-049 herramientas no disponibles y medios", () => {
  it("capturas y comparación visual dicen con claridad que no existen todavía", async () => {
    const ctx = mk(seed());
    for (const n of ["capturar_pagina", "comparar_con_referencia", "subir_medio"]) expect((await err(ctx, n, {})).codigo).toBe("NO_DISPONIBLE");
  });
  it("lista los medios autorizados y la vista previa por dispositivo oculta lo oculto", async () => {
    const store = seed();
    const ctx = mk(store);
    expect((await okR(ctx, "listar_medios", {})).medios[0].url).toContain("a.jpg");
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "aplicar_lote", { slug: "inicio", rev, operaciones: [{ op: "visibilidad", ids: ["b"], dispositivo: "mobile", oculto: true }] });
    const pv = await okR(ctx, "previsualizar", { slug: "inicio", dispositivo: "mobile" });
    expect(pv.ocultos).toEqual(["b"]);
    expect(pv.visibles).toBe(1);
  });
});

describe("ES-049 protocolo MCP", () => {
  it("tools/list, tools/call, ping y notificaciones", async () => {
    const store = seed();
    const ctx = mk(store);
    const deps = { catalog: async () => toolCatalog(), execute: (n: string, a: Record<string, unknown>) => executeTool(ctx, n, a) };
    const init: any = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, deps);
    expect(init.result.capabilities.tools).toBeTruthy();
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, deps)).toBeNull();
    const list: any = await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, deps);
    expect(list.result.tools.find((t: any) => t.name === "leer_pagina").annotations.readOnlyHint).toBe(true);
    const c: any = await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "listar_paginas", arguments: {} } }, deps);
    expect(c.result.isError).toBe(false);
    expect(JSON.parse(c.result.content[0].text).resultado.paginas[0].slug).toBe("inicio");
    const bad: any = await handleMcpMessage({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "leer_pagina", arguments: { slug: "no" } } }, deps);
    expect(bad.result.isError).toBe(true);
    expect(JSON.parse(bad.result.content[0].text).error.codigo).toBe("NO_ENCONTRADO");
    expect(((await handleMcpMessage({ jsonrpc: "2.0", id: 5, method: "nope" }, deps)) as any).error.code).toBe(-32601);
    expect(((await handleMcpMessage("x", deps)) as any).error.code).toBe(-32600);
  });
});
