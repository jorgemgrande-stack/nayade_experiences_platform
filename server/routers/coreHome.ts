/**
 * Inicio del panel (Elephant Core): datos para la portada que no tienen ya un procedimiento propio.
 * Equipo (admin, agente y solo lectura). La licencia del namespace la aplica el guardián de rutas
 * (`coreHome` → admin-panel) y cada fuente comprueba además su propia capacidad (coreHomeDb.ts).
 */
import { z } from "zod";
import { adminProcedure, router, staffProcedure } from "../_core/trpc";
import { opsLog } from "../_core/ops/log";
import { homeIndicators, recentActivity } from "../coreHomeDb";
import { operationalPanel } from "../operationalPanelDb";
import { homePending, homeSummary } from "../coreHomeSummaryDb";
import { homeAgenda } from "../coreHomeAgendaDb";
import { homeAcademy } from "../coreHomeAcademyDb";
import { HOME_PERIODS } from "../../shared/coreHomeSummary";

const period = z.object({ days: z.union([z.literal(HOME_PERIODS[0]), z.literal(HOME_PERIODS[1]), z.literal(HOME_PERIODS[2])]) });
const logRead = (block: string) => (e: unknown) => opsLog("warn", "Home", "read_failed", { block, error: String((e as Error)?.message ?? e) });

export const coreHomeRouter = router({
  /** Últimos movimientos reales de la empresa: clientes, oportunidades, presupuestos, pedidos, facturas y caja. */
  recentActivity: staffProcedure.query(async ({ ctx }) => ({ items: await recentActivity(8, { id: ctx.user.id, role: String(ctx.user.role) }) })),
  /** Cifras reales del Inicio (ventas de hoy y del mes, cobros, presupuestos, clientes y pedidos online). */
  indicators: staffProcedure.query(async ({ ctx }) => homeIndicators(Date.now(), { id: ctx.user.id, role: String(ctx.user.role) })),
  /**
   * Panel operativo de solicitudes y convocatorias (solo lectura, server/operationalPanelDb.ts). Solo administración,
   * como las convocatorias e inscripciones que resume; cada parte comprueba además su capacidad.
   */
  operations: adminProcedure.query(async () => operationalPanel()),
  /** Resumen del negocio por periodo (7/30/90 días de Madrid): cobros con serie, saldo por cobrar, solicitudes… */
  summary: staffProcedure.input(period).query(async ({ ctx, input }) => homeSummary(input.days, Date.now(), logRead("summary"), { id: ctx.user.id, role: String(ctx.user.role) })),
  /** Pendientes propios del Inicio (cada uno abre su listado con el mismo filtro). */
  pending: staffProcedure.query(async () => homePending(Date.now(), logRead("pending"))),
  /** Agenda de los próximos 7 días, agrupada por producto (solo con catálogo). */
  agenda: staffProcedure.query(async () => homeAgenda()),
  /** Elephant Academy: solo con el módulo disponible y rol de administración; si no, null. */
  academy: staffProcedure.input(period).query(async ({ ctx, input }) => homeAcademy({ role: String(ctx.user.role) }, input.days, Date.now(), logRead("academy"))),
});
