/**
 * Requisito de activación del aviso de llamadas: antes de registrar el webhook de una empresa en su cuenta del proveedor, su
 * numeración tiene que estar sincronizada. Un aviso cuyo número llamado (called_did) no consta en la numeración sincronizada de la
 * empresa se descarta («foreign», ver calls.ts) y Zadarma no documenta reintentos de avisos: los primeros avisos se perderían.
 *
 * Solo lee la base de la empresa. No llama a Zadarma ni registra nada. Las llamadas internas entre extensiones no llevan número
 * externo (called_did vacío) y calls.ts no las descarta: por eso «sin numeración» es un aviso y no un impedimento.
 */
import type { ZadarmaDeps } from "./deps";

/** Última sincronización de la numeración con el proveedor (marca guardada por NumbersService.syncNumbers). */
export interface NumberingMark { syncedAt: string; count: number }

/** Una sincronización más antigua que esto ya no acredita la numeración actual. */
export const NUMBERING_MAX_AGE_MS = 24 * 3600 * 1000;

export interface WebhookReadiness {
  ready: boolean;
  /** Lo que impide registrar el aviso, en español y concreto. */
  reasons: string[];
  /** No impiden registrarlo, pero la persona debe saberlo. */
  warnings: string[];
  numbering: { syncedAt: string | null; count: number | null };
}

export async function readyForWebhook(d: ZadarmaDeps): Promise<WebhookReadiness> {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const account = await d.store.account();
  if (account.state !== "active") reasons.push("La cuenta de telefonía no está conectada: conéctala antes de registrar el aviso de llamadas.");
  if (d.mode() === "live" && !d.realActionsOpen()) reasons.push("Esta empresa no está autorizada para el piloto de telefonía real: no se puede registrar el aviso en el proveedor.");
  if (!d.webhookUrl()) reasons.push("La empresa no tiene una dirección pública para recibir los avisos de llamadas.");
  const mark = await d.store.getSetting<NumberingMark>("numbering");
  const at = mark?.syncedAt ? Date.parse(mark.syncedAt) : NaN;
  if (!mark || Number.isNaN(at)) reasons.push("La numeración aún no se ha sincronizado con el proveedor: sincronízala antes de registrar el aviso, o los primeros avisos se perderían (Zadarma no documenta reintentos).");
  else if (d.now().getTime() - at > NUMBERING_MAX_AGE_MS) reasons.push("La última sincronización de la numeración tiene más de 24 horas: vuelve a sincronizarla antes de registrar el aviso.");
  else if (mark.count === 0) warnings.push("Sin numeración: los avisos de números no se asociarán a ninguna empresa. Las llamadas internas entre extensiones no se ven afectadas.");
  return { ready: reasons.length === 0, reasons, warnings, numbering: { syncedAt: mark?.syncedAt ?? null, count: mark?.count ?? null } };
}

/** Guarda la acción de registrar el aviso en el proveedor (si algún día existe): se rechaza si no se cumple el requisito. */
export async function assertReadyForWebhook(d: ZadarmaDeps): Promise<void> {
  const r = await readyForWebhook(d);
  if (!r.ready) {
    const { ZadarmaServiceError } = await import("./deps");
    throw new ZadarmaServiceError("precondition", `No se puede registrar el aviso de llamadas todavía. ${r.reasons.join(" ")}`);
  }
}
