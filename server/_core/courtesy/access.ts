/** Concesiones sin cargo de la empresa en curso, SOLO para presentarlas en su panel (el acceso lo deciden las licencias). */
import { getTenantId, getTenantMode } from "../tenant";
import { courtesyState } from "./model";
import type { CourtesyReader } from "./store";

let reader: CourtesyReader | null = null;
export function configureCourtesyAccess(r: CourtesyReader | null): void {
  reader = r;
}

export interface PanelCourtesy {
  productName: string;
  /** ms; null = sin fecha de fin. */
  endsAt: number | null;
  setupPending: boolean;
}

/** Concesiones vigentes. Fuera de multiempresa, sin configurar o si el registro falla: ninguna. */
export async function currentCourtesy(now = Date.now()): Promise<PanelCourtesy[]> {
  if (!reader || getTenantMode() !== "multi") return [];
  try {
    const list = await reader.list(getTenantId());
    return list.filter((g) => courtesyState(g, now) === "active").map((g) => ({ productName: g.productName, endsAt: g.endsAt, setupPending: g.setupPending }));
  } catch {
    return [];
  }
}
