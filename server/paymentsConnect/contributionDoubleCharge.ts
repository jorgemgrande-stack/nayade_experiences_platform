/**
 * Segundo cobro REAL de una misma aportación: otra sesión de pago (u otra suscripción) de Stripe cobrada para una referencia
 * que ya constaba cobrada. No es un reintento del mismo evento (se corta antes, por evento y por sesión), ni la renovación
 * de una mensual (misma suscripción, otra factura), ni una aportación nueva (otra referencia). Los dos registros económicos
 * se conservan (`payment_checkouts`, `contribution_payments`); aquí solo se deja la incidencia para que decida una persona.
 * Nada de aquí devuelve ni cobra. Nunca lanza.
 */
import { notifyOwner } from "../_core/notification";
import { opsLog } from "../_core/ops/log";
import { ledgerOn, recordIncident } from "../paymentRecovery/ledger";

export async function flagSecondContributionCharge(o: { reference: string; second: string; monthly?: boolean }): Promise<void> {
  try {
    opsLog("warn", "Contributions", "second_charge", { reference: o.reference, monthly: !!o.monthly });
    const what = o.monthly
      ? `segunda suscripción mensual (${o.second}) de una aportación que ya tenía otra: seguirá cobrando cada mes hasta que se cancele en Stripe`
      : `la aportación ya estaba cobrada con otra sesión; segunda sesión ${o.second}`;
    // Con la recuperación encendida queda en el libro (vista de incidencias, un solo aviso por clave)
    if (await ledgerOn()) {
      await recordIncident({ key: `dbl:contrib:${o.reference}:${o.second}`, kind: "double_charge", subjectType: "contribution", subjectId: o.reference, reason: `segundo cobro: ${what}. No se ha devuelto nada` });
      return;
    }
    await notifyOwner({
      title: `Stripe: posible doble cargo en la aportación ${o.reference}`,
      content: `Se ha recibido un segundo cobro real: ${what}. No se ha devuelto ni repetido nada. Comprueba los dos cargos en tu panel de Stripe y decide; también aparece en Cobros con incidencia (/admin/pagos/incidencias).`,
    });
  } catch (e) {
    console.error("[Aportaciones] No se pudo dejar la incidencia de doble cargo:", o.reference, (e as Error).message);
  }
}
