/**
 * Elephant Academy · fachada de eventos del Core hacia Academy (capa A, paso R3: elephant_academy/11-frontera-interna-academy.md
 * §2.1 H1-H4 y §5). Sustituye las llamadas directas a `learningFlow` / `learningExtensions` desde el cierre del pedido, la
 * confirmación de convocatoria y las incidencias de la pasarela. CERO cambio de comportamiento: mismas funciones, mismos
 * argumentos, mismo orden, mismos imports tardíos y la misma condición de licencia que había en cada punto.
 *
 * Reglas (del diseño):
 *  - `orderPaid` y `editionConfirmed` nunca lanzan (lo garantizan las funciones a las que delegan) y respetan la licencia
 *    exigida (`LEARNING_LICENSE_ENFORCED`): sin licencia no se concede y el barrido lo recupera al volver.
 *  - `orderIncident` (reembolso/disputa) NO se condiciona a la licencia y PROPAGA el error: si falla, el evento de la
 *    pasarela se reintenta y el acceso no queda abierto en silencio.
 *  - El orden real matrícula → factura (C7) se conserva: lo fija quien llama (`finalizePaidShopOrder`), no esta fachada.
 */
import { changeLearningAccessForOrder } from "../learningFlow";

export type AccessAction = "revoke" | "suspend" | "reactivate";
export type Actor = { id: number | null; name: string | null };

export const academyEvents = {
  /** H1 + H2 · pedido de la tienda pagado: matrícula por reglas de catálogo (con licencia) y después ampliaciones pagadas desde el aula. */
  async orderPaid(merchantOrder: string): Promise<void> {
    if (await (await import("../learningLicense")).learningLicensed()) await (await import("../learningFlow")).grantLearningFromOrder(merchantOrder);
    await (await import("../learningExtensions")).applyExtensionsForOrder(merchantOrder);
  },

  /** H3 · inscripción a convocatoria confirmada con cobro verificado: abre la matrícula si hay regla (con licencia). */
  async editionConfirmed(enrollmentId: number, actor: Actor): Promise<void> {
    const { safeGrantAfterConfirm } = await import("../learningFlow");
    if (await (await import("../learningLicense")).learningLicensed()) await safeGrantAfterConfirm(enrollmentId, actor);
  },

  /** H4 · reembolso total, disputa abierta/ganada/perdida sobre un pedido: cambia el acceso. Sin licencia por medio; lanza si falla. */
  orderIncident(merchantOrder: string, action: AccessAction, reason: string): Promise<{ changed: number; extensionsFlagged?: number }> {
    return changeLearningAccessForOrder(merchantOrder, action, reason);
  },
};

export type AcademyEvents = typeof academyEvents;
