/**
 * Elephant Studio ES-049: WebMCP. Si el navegador ofrece `navigator.modelContext` (API experimental de la web para que un agente de IA
 * integrado en el navegador use herramientas de la página), se registran en él las herramientas del catálogo de Studio. Si no existe,
 * no se hace nada y nada se rompe.
 *
 * No hay atajos: cada herramienta llama a los MISMOS procedimientos tRPC `studioAgent.read` / `studioAgent.write` que el resto de agentes
 * (sesión de la persona, permisos de Studio, licencia, límites y auditoría los decide el servidor). Este módulo no valida ni decide permisos.
 */
export interface WebMcpToolDef { name: string; description: string; kind: "read" | "write"; available: boolean; inputSchema: unknown }
export interface WebMcpResult { content: Array<{ type: "text"; text: string }>; isError?: boolean }
export interface ModelContextLike {
  registerTool: (tool: { name: string; description: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean }; execute: (args: Record<string, unknown>) => Promise<WebMcpResult> }) => unknown;
  unregisterTool?: (name: string) => void;
}
export interface WebMcpDeps {
  catalog: () => Promise<WebMcpToolDef[]>;
  execute: (kind: "read" | "write", name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; [k: string]: unknown }>;
}

/** `navigator.modelContext` si existe y se puede usar; si no, `null`. */
export function detectModelContext(nav: unknown = typeof navigator === "undefined" ? undefined : navigator): ModelContextLike | null {
  const mc = (nav as { modelContext?: unknown } | undefined)?.modelContext as Partial<ModelContextLike> | undefined;
  return mc && typeof mc.registerTool === "function" ? (mc as ModelContextLike) : null;
}

/** Registra las herramientas disponibles; devuelve la función que las retira (o `null` si el navegador no es compatible). */
export async function registerStudioWebMcp(deps: WebMcpDeps, ctx: ModelContextLike | null = detectModelContext()): Promise<(() => void) | null> {
  if (!ctx) return null;
  let tools: WebMcpToolDef[];
  try { tools = (await deps.catalog()).filter((t) => t.available); } catch { return null; }
  const undo: Array<() => void> = [];
  for (const t of tools) {
    try {
      const handle = ctx.registerTool({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: { readOnlyHint: t.kind === "read" },
        execute: async (args) => {
          try {
            const r = await deps.execute(t.kind, t.name, args && typeof args === "object" ? args : {});
            return { content: [{ type: "text", text: JSON.stringify(r) }], isError: !r.ok };
          } catch (e) {
            // Un rechazo de permisos o de licencia llega como error de tRPC: se devuelve tal cual, sin detalles internos
            return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: { codigo: "ERROR", mensaje: e instanceof Error ? e.message.slice(0, 300) : "No se pudo ejecutar la herramienta." } }) }], isError: true };
          }
        },
      });
      const h = handle as { unregister?: () => void } | (() => void) | undefined;
      undo.push(typeof h === "function" ? h : h && typeof h.unregister === "function" ? () => h.unregister!() : () => ctx.unregisterTool?.(t.name));
    } catch { /* una herramienta ya registrada no impide registrar el resto */ }
  }
  return () => { for (const u of undo) { try { u(); } catch { /* ya retirada */ } } };
}
