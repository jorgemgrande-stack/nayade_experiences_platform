/** «Comprobar cookies» (Configuración): lanza el recorrido de la web pública propia y devuelve el último informe. */
import { permissionProcedure, router } from "../_core/trpc";
import { auditState, auditTarget, lastReport, startAudit } from "../cookieAudit/service";

const view = permissionProcedure("settings.view", ["admin"]);
const manage = permissionProcedure("settings.manage", ["admin"]);

export const cookieAuditRouter = router({
  last: view.query(async () => {
    const target = await auditTarget();
    return { host: target ? new URL(target.origin).hostname : null, report: await lastReport(), ...auditState() };
  }),
  /** Sin parámetros: los destinos salen siempre de los dominios de la empresa en curso */
  start: manage.mutation(async () => {
    await startAudit();
    return { ok: true };
  }),
});
