/**
 * Elephant Academy · punto de composición tipado (B14a, parte sin decisión: auditoria_ux_panel/ACADEMY-B14-DECISION-01-12.md §2.4;
 * elephant_academy/11-frontera-interna-academy.md §2.1 H7-H9 y §3 «fachada»).
 *
 * Es el ÚNICO fichero que el Core importa para montar Academy: el router tRPC (`appRouter.learning`), las rutas HTTP de
 * entrega y subida (`/api/learning/*`) y la guarda de licencia que las protege. Solo re-exporta lo que ya existe: mismo
 * objeto, mismo tipo `AppRouter`, mismo orden de montaje; no cambia ningún comportamiento.
 *
 * Con la opción 1 de B14 (paquete `@elephant/academy` compuesto en build) este fichero pasa a importar del paquete y el
 * Core no cambia. Con la opción 2 (plugin en ejecución) sería el punto donde el cargador registra el router dinámico.
 */
import { learningRouter as trpcRouter } from "../routers/learning";
import httpRouter from "../learningRoutes";
import { learningLicenseGuard } from "../_core/modules/routeGuard";

export const academy = {
  /** Namespace `learning` del `appRouter` (identificador técnico intacto). */
  trpcRouter,
  http: {
    /** Prefijo de las rutas Express de Academy; la guarda de licencia se monta sobre él. */
    prefix: "/api/learning" as const,
    /** Guarda de licencia (`LEARNING_LICENSE_ENFORCED`); el Core le pasa su `getModuleAccess`. */
    guard: learningLicenseGuard,
    /** Rutas Express: entrega de recursos, vista previa, subida y fase previa de materiales. */
    router: httpRouter,
  },
} as const;

export type AcademyComposition = typeof academy;
