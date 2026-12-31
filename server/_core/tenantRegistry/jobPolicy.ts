/**
 * Qué hace cada tarea programada heredada en modo multiempresa.
 *
 *  - `per-tenant`: se ejecuta una vez por empresa, dentro de su contexto y con su base arrendada
 *    (programador de `scheduler.ts`). Solo para tareas que trabajan con datos y credenciales de la
 *    propia empresa.
 *  - `disabled-in-multi`: no se arranca en multiempresa; se deja UNA línea informativa al arrancar.
 *    Para tareas que dependen de recursos globales de la instalación (buzones IMAP del entorno,
 *    integraciones propias de Náyade): ejecutarlas por empresa volcaría datos de una instalación en
 *    la base de otra.
 *
 * Una tarea sin política declarada no se arranca en multiempresa (falla cerrado).
 * En single/shadow no cambia nada: se arrancan todas como siempre (ver `bootSingleTenant`).
 */
import { setJobFlag } from "./scheduler";

export type JobMultiPolicy =
  | { mode: "per-tenant"; reason: string }
  | { mode: "disabled-in-multi"; reason: string };

export const JOB_MULTI_POLICIES: Readonly<Record<string, JobMultiPolicy>> = {
  "abandoned-checkout": { mode: "per-tenant", reason: "Reservas y presupuestos de la propia empresa" },
  "installment-overdue": { mode: "per-tenant", reason: "Cuotas de la propia empresa; correo con el remitente de la empresa" },
  "cancellation-stale": { mode: "per-tenant", reason: "Anulaciones de la propia empresa; aviso al correo de la empresa" },
  "email-tpv-ingestion": { mode: "per-tenant", reason: "Buzón de tickets de la propia empresa (bóveda imap_tpv); sin configurar, no lee nada" },
  "expense-email-ingestion": { mode: "per-tenant", reason: "Buzón de gastos de la propia empresa (bóveda imap_expenses); sin configurar, no lee nada" },
  "commercial-email-sync": { mode: "per-tenant", reason: "Cuentas de correo guardadas en la base de cada empresa" },
  "card-terminal-matching": { mode: "per-tenant", reason: "Conciliación con datos de la propia empresa" },
  "card-terminal-relink": { mode: "per-tenant", reason: "Revinculación con datos de la propia empresa" },
  "email-automation": { mode: "per-tenant", reason: "Cola de correos programados de la propia empresa" },
  "tax-reminder": { mode: "per-tenant", reason: "Obligaciones fiscales de la propia empresa" },
  "payment-recovery": { mode: "per-tenant", reason: "Avisos de cobro y efectos pendientes de la propia empresa (apagado salvo PAYMENT_RECOVERY_TENANTS; sin la migración 0119 no hace nada)" },
  "data-export": { mode: "per-tenant", reason: "Exportación de los datos de la propia empresa (también suspendida o en solo lectura)" },
  "learning-sweep": { mode: "per-tenant", reason: "Derechos de acceso del LMS de la propia empresa: presupuestos y pedidos pagados con regla activa (sin LMS o sin reglas activas no hace nada)" },
  "hotel-guest-retention": { mode: "per-tenant", reason: "Conservación de las fichas de huésped de la propia empresa (sin plazo configurado no toca nada)" },
  "hotel-night-audit": { mode: "per-tenant", reason: "Cierre del día del hotel con las reservas de la propia empresa" },
  "onboarding-reminder": { mode: "per-tenant", reason: "Recordatorios de Primeros pasos de la propia empresa, a quien abrió su asistente" },
  "veturis-inventory": { mode: "per-tenant", reason: "Cuenta de agencia de Veturis propia de la empresa (bóveda veturis); sin credenciales o con el inventario apagado, no hace nada" },
  "life-net-reminders": { mode: "per-tenant", reason: "Recordatorios de tareas y actividades del propio hogar a sus miembros con acceso (solo con la capacidad life-net)" },
  "hotel-ical-sync": { mode: "per-tenant", reason: "Calendarios iCal de los canales configurados por la propia empresa (solo con hotel-net y su sincronización automática encendida)" },
  "connect-automations": { mode: "per-tenant", reason: "Reglas de automatización de la propia empresa sobre sus datos, con su correo (solo con la capacidad automations-advanced y reglas encendidas)" },
  "care-net-reminders": { mode: "per-tenant", reason: "Recordatorios de cita del propio centro a sus clientes (solo con la capacidad care-net y los recordatorios activados en sus ajustes)" },
  "ads-manager-sync": { mode: "per-tenant", reason: "Cuentas de Meta Ads y Google Ads propias de la empresa (bóveda meta y google_ads), solo lectura; sin la capacidad ads-manager, sin credenciales o con la importación automática apagada, no hace nada" },
  "whatsapp-licence": { mode: "per-tenant", reason: "Licencia whatsapp-ai de cada empresa; solo actúa sobre su propia conexión con Meta y sin licencia leída no cambia nada" },
  "whatsapp-retention": { mode: "per-tenant", reason: "Plazo de retención de cada empresa (bóveda whatsapp_cloud, retentionDays); desactivada por defecto en la plataforma y sin plazo no borra nada" },
  "central-leads-sync": { mode: "per-tenant", reason: "Solo la empresa operadora: envía sus propias solicitudes de la recepcionista al CRM central; en las demás no lee nada" },
  "brevo-marketing-sync": { mode: "per-tenant", reason: "Cuenta de Brevo propia de la empresa (bóveda brevo_marketing); sin clave, lista o sincronización automática, no hace nada" },
};

export function jobMultiPolicy(name: string): JobMultiPolicy {
  return JOB_MULTI_POLICIES[name] ?? { mode: "disabled-in-multi", reason: "Sin política multiempresa declarada" };
}

export interface ScheduledJobSpec {
  name: string;
  flag: string;
  start: () => void;
  label: string;
  def: boolean;
}

/**
 * Arranque de las tareas en modo multi: las de empresa se registran una vez y evalúan su flag
 * dentro del contexto de cada empresa; las desactivadas dejan una única línea informativa.
 * Devuelve los nombres de las tareas arrancadas.
 */
export function startScheduledJobsMulti(jobs: ScheduledJobSpec[], log: (line: string) => void = console.log): string[] {
  const started: string[] = [];
  for (const j of jobs) {
    const policy = jobMultiPolicy(j.name);
    if (policy.mode === "disabled-in-multi") {
      log(`[Jobs] '${j.label}' no se arranca en multiempresa: ${policy.reason}`);
      continue;
    }
    setJobFlag(j.name, j.flag, j.def);
    j.start();
    started.push(j.name);
  }
  return started;
}
