/** Sesiones recurrentes compradas en un pedido: derecho (idempotente) y aviso (con clave de idempotencia por derecho). */
import { sql } from "drizzle-orm";
import { deliverNotice, grantRecurringFromOrder, retryNotice } from "../../recurringSessionsDb";
import { getAllReservationsByMerchantOrder } from "../../db";
import { defaultDb, isMissingTable, rowsOf } from "../common";
import type { EffectHandler } from "../effects";
import { BLOCKED, mailEffect, serviceBlock } from "../mailPolicy";

export function recurringHandlers(): Record<string, EffectHandler> {
  return {
    shop_recurring: mailEffect(async (e) => {
      const blocked = serviceBlock(await getAllReservationsByMerchantOrder(e.subjectId));
      if (blocked) return { skip: blocked };
      const granted = await grantRecurringFromOrder(e.subjectId);
      if (granted.status === "skipped") {
        if (granted.reason === "error") throw new Error("no se pudieron conceder las sesiones");
        return;
      }
      const pending = async () => {
        try {
          return await rowsOf<{ id: number; notice_status: string; last_session_at: number }>(await defaultDb(), sql`SELECT id, notice_status, last_session_at
            FROM recurring_session_entitlements WHERE merchant_order = ${e.subjectId} AND status = 'active' AND notice_status <> 'sent'`);
        } catch (err) {
          if (isMissingTable(err)) return [];
          throw err;
        }
      };
      let expired = false;
      for (const row of await pending()) {
        if (Number(row.last_session_at) < Date.now()) expired = true;
        else if (row.notice_status === "failed") await retryNotice(Number(row.id));
        else await deliverNotice(Number(row.id));
      }
      if (expired) return { skip: `${BLOCKED}las sesiones ya han pasado` };
      if ((await pending()).length) throw new Error("aviso de sesiones sin enviar");
    }),
  };
}
