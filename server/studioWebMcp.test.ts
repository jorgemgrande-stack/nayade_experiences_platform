import { describe, expect, it, vi } from "vitest";
import { detectModelContext, registerStudioWebMcp, type ModelContextLike, type WebMcpToolDef } from "../client/src/components/admin/studio/webMcp";

const catalog: WebMcpToolDef[] = [
  { name: "leer_pagina", description: "Lee", kind: "read", available: true, inputSchema: { type: "object" } },
  { name: "modificar_bloque", description: "Modifica", kind: "write", available: true, inputSchema: { type: "object" } },
  { name: "capturar_x", description: "No disponible", kind: "read", available: false, inputSchema: { type: "object" } },
];

function fakeContext() {
  const tools = new Map<string, Parameters<ModelContextLike["registerTool"]>[0]>();
  const ctx: ModelContextLike = { registerTool: (t) => { tools.set(t.name, t); return undefined; }, unregisterTool: (n) => { tools.delete(n); } };
  return { ctx, tools };
}

describe("ES-049 WebMCP", () => {
  it("sin navigator.modelContext no hace nada y no rompe", async () => {
    expect(detectModelContext({})).toBeNull();
    expect(detectModelContext({ modelContext: {} })).toBeNull();
    expect(detectModelContext(undefined)).toBeNull();
    const catalogFn = vi.fn();
    expect(await registerStudioWebMcp({ catalog: catalogFn, execute: vi.fn() }, null)).toBeNull();
    expect(catalogFn).not.toHaveBeenCalled();
  });
  it("registra solo las herramientas disponibles y cada una llama al procedimiento de lectura o escritura de tRPC", async () => {
    const { ctx, tools } = fakeContext();
    const execute = vi.fn(async (_k: string, _n: string, _a: Record<string, unknown>) => ({ ok: true, resultado: { rev: "x" } }));
    const off = await registerStudioWebMcp({ catalog: async () => catalog, execute }, ctx);
    expect(Array.from(tools.keys())).toEqual(["leer_pagina", "modificar_bloque"]);
    expect(tools.get("leer_pagina")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.get("modificar_bloque")!.annotations?.readOnlyHint).toBe(false);
    const r = await tools.get("modificar_bloque")!.execute({ slug: "inicio" });
    expect(execute).toHaveBeenCalledWith("write", "modificar_bloque", { slug: "inicio" });
    expect(r.isError).toBe(false);
    await tools.get("leer_pagina")!.execute({});
    expect(execute).toHaveBeenLastCalledWith("read", "leer_pagina", {});
    off!();
    expect(tools.size).toBe(0);
  });
  it("el rechazo del servidor (permiso, licencia, límite) llega al agente como error, sin atajos", async () => {
    const { ctx, tools } = fakeContext();
    await registerStudioWebMcp({ catalog: async () => catalog, execute: async () => ({ ok: false, error: { codigo: "PERMISO_DENEGADO" } }) }, ctx);
    const denied = await tools.get("modificar_bloque")!.execute({});
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toContain("PERMISO_DENEGADO");
    const { ctx: c2, tools: t2 } = fakeContext();
    await registerStudioWebMcp({ catalog: async () => catalog, execute: async () => { throw new Error("FORBIDDEN"); } }, c2);
    const thrown = await t2.get("leer_pagina")!.execute({});
    expect(thrown.isError).toBe(true);
    expect(thrown.content[0].text).toContain("FORBIDDEN");
  });
  it("si el catálogo falla (sin sesión) no registra nada y si una herramienta ya existe registra el resto", async () => {
    const { ctx, tools } = fakeContext();
    expect(await registerStudioWebMcp({ catalog: async () => { throw new Error("401"); }, execute: vi.fn() }, ctx)).toBeNull();
    expect(tools.size).toBe(0);
    let n = 0;
    const picky: ModelContextLike = { registerTool: (t) => { if (n++ === 0) throw new Error("duplicada"); tools.set(t.name, t); return undefined; } };
    await registerStudioWebMcp({ catalog: async () => catalog, execute: vi.fn() }, picky);
    expect(Array.from(tools.keys())).toEqual(["modificar_bloque"]);
  });
});
