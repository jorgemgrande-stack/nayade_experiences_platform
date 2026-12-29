/**
 * Elephant Studio ES-049: protocolo MCP (Model Context Protocol, JSON-RPC 2.0) mínimo sobre HTTP: `initialize`, `ping`, `tools/list` y `tools/call`.
 * Es una función pura: recibe el mensaje y dos funciones (catálogo y ejecución) que ya llevan la autenticación y los permisos del servidor.
 */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

export interface McpDeps {
  catalog: () => Promise<Array<{ name: string; description: string; kind: "read" | "write"; available: boolean; inputSchema: unknown }>>;
  execute: (name: string, args: Record<string, unknown>) => Promise<{ ok: true; resultado: unknown } | { ok: false; error: { codigo: string; mensaje: string; detalle?: Record<string, unknown> } }>;
}

/** Herramientas que cambian la web en vivo o borran contenido: el cliente MCP puede pedir confirmación antes de llamarlas. */
const DESTRUCTIVE = new Set(["eliminar_bloque", "publicar", "publicar_global", "retirar_global", "guardar_cabecera_pie", "establecer_menu", "establecer_portada", "restaurar_version"]);

type Id = string | number | null;
export type McpResponse = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string } };

const err = (id: Id, code: number, message: string): McpResponse => ({ jsonrpc: "2.0", id, error: { code, message } });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Devuelve la respuesta, o `null` si el mensaje es una notificación (no se responde: HTTP 202). */
export async function handleMcpMessage(msg: unknown, deps: McpDeps): Promise<McpResponse | null> {
  if (!isObj(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return err(null, -32600, "Petición JSON-RPC no válida.");
  const hasId = "id" in msg && (typeof msg.id === "string" || typeof msg.id === "number");
  const id: Id = hasId ? (msg.id as string | number) : null;
  if (!hasId) return null;
  switch (msg.method) {
    case "initialize":
      return { jsonrpc: "2.0", id, result: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "elephant-studio", version: "1.0.0" }, instructions: "Herramientas de Elephant Studio. Flujo: leer_pagina → modificar (con la `rev` leída) → validar_pagina → previsualizar → publicar. Consulta docs/studio/AGENTES_IA_STUDIO.md." } };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: (await deps.catalog()).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.kind === "read", destructiveHint: DESTRUCTIVE.has(t.name) } })) } };
    case "tools/call": {
      const p = msg.params;
      if (!isObj(p) || typeof p.name !== "string") return err(id, -32602, "Faltan los parámetros `name` y `arguments`.");
      const args = isObj(p.arguments) ? p.arguments : {};
      const r = await deps.execute(p.name, args);
      const body = r.ok ? { ok: true, resultado: r.resultado } : { ok: false, error: r.error };
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(body) }], isError: !r.ok } };
    }
    default:
      return err(id, -32601, `Método no admitido: ${msg.method}`);
  }
}
