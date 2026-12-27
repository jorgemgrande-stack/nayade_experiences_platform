import { createContext, useContext, type ReactNode } from "react";

/**
 * Estado de un bloque dinámico de la página publicada, calculado por el SERVIDOR (contrato de Studio #1429, cálculo de Web #1421).
 * Solo `blockId`, `state` y `count`: ningún dato del catálogo. El campo `blockStates` de `public.getTenantPage` es aditivo; si el
 * servidor aún no lo manda, el cliente se comporta como siempre (pista local de «vacío la última vez»).
 */
export type ServerBlockStateName = "ready" | "empty" | "unavailable";
export interface ServerBlockState { blockId: string; state: ServerBlockStateName; count?: number }

const Ctx = createContext<ReadonlyMap<string, ServerBlockState> | null>(null);

/** Acepta la respuesta tal cual llega y descarta lo que no cumple el contrato (sin lanzar). */
export function parseBlockStates(raw: unknown): ReadonlyMap<string, ServerBlockState> | null {
  if (!Array.isArray(raw)) return null;
  const m = new Map<string, ServerBlockState>();
  for (const r of raw) {
    const o = r as Partial<ServerBlockState> | null;
    if (!o || typeof o.blockId !== "string" || !o.blockId) continue;
    if (o.state !== "ready" && o.state !== "empty" && o.state !== "unavailable") continue;
    m.set(o.blockId, { blockId: o.blockId, state: o.state, ...(typeof o.count === "number" && o.count >= 0 ? { count: Math.floor(o.count) } : {}) });
  }
  return m.size ? m : null;
}

export function BlockStatesProvider({ value, children }: { value: unknown; children: ReactNode }) {
  return <Ctx.Provider value={parseBlockStates(value)}>{children}</Ctx.Provider>;
}

export function useServerBlockState(blockId: string): ServerBlockState | null {
  return useContext(Ctx)?.get(blockId) ?? null;
}

/**
 * ¿Se sabe de antemano que el bloque no mostrará nada? El servidor manda: «empty» → sí, «ready» → no. Con «unavailable» o sin
 * estado (servidor antiguo, bloque sin cargador) no hay certeza y vale la pista local. Nunca afirma «hay productos»: lo que se
 * pinta lo decide siempre la consulta del propio bloque.
 */
export function knownEmptyFrom(server: ServerBlockState | null, localHint: boolean): boolean {
  if (server?.state === "empty") return true;
  if (server?.state === "ready") return false;
  return localHint;
}
