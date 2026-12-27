/**
 * Resource Manager — MÉTRICAS por empresa con su procedencia. Cada métrica dice si es:
 *  - `measured`: medida directamente (base de medición `es_erm`, cubos horarios);
 *  - `calculated`: calculada en el momento a partir de datos reales (tamaño de la BD, usuarios activos y contratados);
 *  - `estimated`: estimada (ninguna por ahora: el coste estimado está en /resources/costs);
 *  - `unavailable`: el sistema no la mide; nunca se muestra una cifra.
 * Solo cantidades agregadas: ni datos personales ni contenido de negocio.
 */
import type { UsageStore } from "./types";

const ACADEMY_DELIVERY = "academy.delivery.bytes";

export type MetricKind = "measured" | "calculated" | "estimated" | "unavailable";

export interface MetricDef {
  id: string;
  label: string;
  unit: "count" | "bytes" | "ms";
  kind: MetricKind;
  /** De dónde sale el dato (o por qué no hay). */
  source: string;
  group: "peticiones" | "trafico" | "almacenamiento" | "usuarios" | "procesamiento" | "comunicaciones" | "exportaciones" | "integraciones" | "infraestructura";
  /** Texto en alemán (trato de «du») de las métricas de almacenamiento rotuladas; el resto lo traduce el cliente. */
  labelDe?: string;
  sourceDe?: string;
}

export const METRIC_CATALOG: MetricDef[] = [
  { id: "http.request", label: "Peticiones", unit: "count", kind: "measured", source: "Core: cada petición atribuida a la empresa", group: "peticiones" },
  { id: "http.request.ms", label: "Tiempo de servidor (peticiones)", unit: "ms", kind: "measured", source: "Core: duración de cada petición (tiempo de reloj)", group: "procesamiento" },
  { id: "http.response.bytes", label: "Tráfico saliente", unit: "bytes", kind: "measured", source: "Core: bytes de cada respuesta", group: "trafico" },
  { id: "job.run.ms", label: "Tiempo de tareas programadas", unit: "ms", kind: "measured", source: "Core: duración de cada tarea de la empresa", group: "procesamiento" },
  { id: "email.sent", label: "Correos enviados", unit: "count", kind: "measured", source: "Core: cada envío por el servicio de correo de la plataforma (también el envío alternativo cuando falla la cuenta propia)", group: "comunicaciones" },
  { id: "email.own.sent", label: "Correos con cuenta propia", unit: "count", kind: "measured", source: "Core: cada envío por el Postmark o el SMTP propio de la empresa (los paga ella; sin coste ni cuota de la plataforma)", group: "comunicaciones" },
  { id: "llm.tokens.input", label: "IA: tokens de entrada", unit: "count", kind: "measured", source: "Core: tokens que informa el proveedor de IA en cada llamada (cuenta de la plataforma)", group: "procesamiento" },
  { id: "llm.tokens.output", label: "IA: tokens de salida", unit: "count", kind: "measured", source: "Core: tokens generados que informa el proveedor de IA (cuenta de la plataforma)", group: "procesamiento" },
  { id: "llm.own.tokens", label: "IA con cuenta propia: tokens", unit: "count", kind: "measured", source: "Core: tokens con la cuenta de IA de la empresa (los paga ella; sin coste para la plataforma)", group: "procesamiento" },
  { id: "data_export.runs", label: "Exportaciones", unit: "count", kind: "measured", source: "Core: exportaciones de datos generadas", group: "exportaciones" },
  { id: "data_export.bytes", label: "Volumen exportado", unit: "bytes", kind: "measured", source: "Core: tamaño de las exportaciones", group: "exportaciones" },
  { id: "storage.write.bytes", label: "Ficheros subidos (en el periodo)", unit: "bytes", kind: "measured", source: "Core: bytes escritos por storagePut en el periodo (no descuenta borrados; NO es lo ocupado ahora ni incluye las subidas del aula de Academy)", group: "almacenamiento", labelDe: "Hochgeladene Dateien (im Zeitraum)", sourceDe: "Core: im Zeitraum über storagePut geschriebene Bytes (Löschungen werden nicht abgezogen; NICHT der aktuell belegte Speicher und ohne die Uploads des Academy-Klassenzimmers)" },
  { id: "db.size.bytes", label: "Tamaño de la base de datos", unit: "bytes", kind: "calculated", source: "information_schema de la base de la empresa (datos + índices), en el momento", group: "almacenamiento" },
  { id: "users.active", label: "Usuarios activos (30 días)", unit: "count", kind: "calculated", source: "Base de la empresa: usuarios activos con inicio de sesión en los últimos 30 días", group: "usuarios" },
  { id: "users.enabled", label: "Usuarios habilitados", unit: "count", kind: "calculated", source: "Base de la empresa: usuarios no desactivados", group: "usuarios" },
  { id: "users.contracted", label: "Usuarios contratados", unit: "count", kind: "calculated", source: "Límite de usuarios del plan de la suscripción", group: "usuarios" },
  { id: "storage.total.bytes", label: "Almacenamiento ocupado (ahora)", unit: "bytes", kind: "calculated", source: "Base de la empresa: suma de los ficheros vigentes (stored_objects; sin exportaciones de datos), en el momento", group: "almacenamiento", labelDe: "Belegter Speicher (jetzt)", sourceDe: "Datenbank des Unternehmens: Summe der gültigen Dateien (stored_objects; ohne Datenexporte), zum aktuellen Zeitpunkt" },
  { id: "email.delivered.30d", label: "Correos entregados (30 días)", unit: "count", kind: "calculated", source: "Bandeja de salida de la empresa (mail_outbox): aceptados o entregados por el proveedor", group: "comunicaciones" },
  { id: "email.problems.30d", label: "Correos con problemas (30 días)", unit: "count", kind: "calculated", source: "Bandeja de salida de la empresa: rebotados, bloqueados, con queja o fallidos", group: "comunicaciones" },
  // Elephant Academy: solo medición. Sin cuota por defecto, sin vigilancia de anomalías y sin efecto en cobro ni en cortes.
  // Una empresa sin Academy (sin sus tablas) no las muestra.
  { id: "academy.storage.bytes", label: "Academy: almacenamiento del aula (ocupado ahora)", unit: "bytes", kind: "calculated", source: "Base de la empresa: ficheros vigentes del aula (stored_objects, categoría learning-content; activos y pendientes, sin sustituidos ni borrados), en el momento; ya incluidos en «Almacenamiento ocupado». Es un acumulado, no lo subido este mes", group: "almacenamiento", labelDe: "Academy: Speicher des Klassenzimmers (jetzt belegt)", sourceDe: "Datenbank des Unternehmens: gültige Dateien des Klassenzimmers (stored_objects, Kategorie learning-content; aktiv und ausstehend, ohne ersetzte und gelöschte), zum aktuellen Zeitpunkt; bereits im «Belegten Speicher» enthalten. Es ist ein Gesamtbestand, nicht das in diesem Monat Hochgeladene" },
  { id: "academy.storage.files", label: "Academy: ficheros del aula (ahora)", unit: "count", kind: "calculated", source: "Base de la empresa: número de ficheros vigentes del aula (activos y pendientes)", group: "almacenamiento", labelDe: "Academy: Dateien des Klassenzimmers (jetzt)", sourceDe: "Datenbank des Unternehmens: Anzahl der gültigen Dateien des Klassenzimmers (aktiv und ausstehend)" },
  { id: "academy.storage.pending.bytes", label: "Academy: de ello, subidas sin confirmar", unit: "bytes", kind: "calculated", source: "Base de la empresa: parte del almacenamiento del aula en estado pendiente (subida en curso o interrumpida; la limpieza las retira pasada la gracia). Ya incluido en «ocupado ahora»", group: "almacenamiento", labelDe: "Academy: davon unbestätigte Uploads", sourceDe: "Datenbank des Unternehmens: Teil des Klassenzimmer-Speichers im Status ausstehend (laufender oder abgebrochener Upload; die Bereinigung entfernt sie nach der Karenzzeit). Bereits in «jetzt belegt» enthalten" },
  { id: "academy.storage.retained.bytes", label: "Academy: retenido pendiente de retirar", unit: "bytes", kind: "calculated", source: "Base de la empresa: ficheros del aula sustituidos o borrados cuyo contenido sigue en el bucket hasta la limpieza (NO cuentan en «ocupado ahora» pero sí ocupan bucket)", group: "almacenamiento", labelDe: "Academy: zurückgehalten, noch zu entfernen", sourceDe: "Datenbank des Unternehmens: ersetzte oder gelöschte Dateien des Klassenzimmers, deren Inhalt bis zur Bereinigung im Bucket bleibt (zählen NICHT zu «jetzt belegt», belegen aber Bucket-Platz)" },
  { id: "academy.delivery.bytes", label: "Academy: tráfico de contenido", unit: "bytes", kind: "measured", source: "Core: bytes de contenido del aula entregados (tamaño del recurso servido; con URL prefirmada, el tamaño del recurso al emitirla); ya incluidos en «Tráfico saliente» cuando lo envía el Core", group: "trafico" },
  { id: "academy.students.active", label: "Academy: alumnos con matrícula activa", unit: "count", kind: "calculated", source: "Base de la empresa: alumnos distintos con matrícula activa y en ventana de fechas (learning_enrollments), en el momento", group: "usuarios" },
  { id: "jobs.queued", label: "Trabajos en cola", unit: "count", kind: "unavailable", source: "No hay cola por empresa medida (solo la duración de las tareas)", group: "procesamiento" },
  { id: "messaging.sms_whatsapp", label: "SMS y WhatsApp", unit: "count", kind: "unavailable", source: "Sin medición de mensajería", group: "comunicaciones" },
  { id: "integrations.outbound", label: "Llamadas a integraciones", unit: "count", kind: "unavailable", source: "Sin medición de llamadas salientes (GHL, webhooks)", group: "integraciones" },
  { id: "cpu", label: "CPU", unit: "ms", kind: "unavailable", source: "Despliegue compartido: no hay atribución fiable de CPU por empresa", group: "infraestructura" },
  { id: "memory", label: "Memoria", unit: "bytes", kind: "unavailable", source: "Despliegue compartido: no hay atribución fiable de memoria por empresa", group: "infraestructura" },
];

const PAID_TO_ZADARMA = "La empresa lo paga directamente a Zadarma: cantidad orientativa, sin coste para la plataforma (en el recorrido de prueba es simulada)";
const OWN_TELEPHONY = "Core: consumo propio de la plataforma por la telefonía de la empresa (en el recorrido de prueba es simulado)";
const telephony = (id: string, label: string, source: string, group: MetricDef["group"] = "comunicaciones", unit: MetricDef["unit"] = "count"): MetricDef => ({ id, label, unit, kind: "measured", source, group });

/** Telefonía (Zadarma): solo se muestra a las empresas con algún consumo en el periodo. No hay archivos de telefonía almacenados. */
export const TELEPHONY_METRIC_CATALOG: MetricDef[] = [
  telephony("ext.zadarma.calls", "Telefonía: peticiones a la API de Zadarma", OWN_TELEPHONY, "integraciones"),
  telephony("ext.zadarma.errors", "Telefonía: errores del proveedor", OWN_TELEPHONY, "integraciones"),
  telephony("telephony.api.retries", "Telefonía: reintentos de lecturas", OWN_TELEPHONY, "integraciones"),
  telephony("ext.zadarma.ms", "Telefonía: tiempo en peticiones a Zadarma", OWN_TELEPHONY, "procesamiento", "ms"),
  telephony("telephony.webhook.events", "Telefonía: avisos recibidos", OWN_TELEPHONY, "integraciones"),
  telephony("telephony.webhook.duplicates", "Telefonía: avisos repetidos", OWN_TELEPHONY, "integraciones"),
  telephony("telephony.calls.in", "Llamadas entrantes", PAID_TO_ZADARMA),
  telephony("telephony.calls.out", "Llamadas salientes", PAID_TO_ZADARMA),
  telephony("telephony.minutes.in", "Minutos entrantes", PAID_TO_ZADARMA),
  telephony("telephony.minutes.out", "Minutos salientes", PAID_TO_ZADARMA),
  telephony("telephony.sms.in", "SMS recibidos", PAID_TO_ZADARMA),
  telephony("telephony.sms.out", "SMS enviados", PAID_TO_ZADARMA),
  telephony("telephony.numbers.ordered", "Números pedidos", PAID_TO_ZADARMA),
];

/** ¿Tiene la empresa licencia de Elephant Academy (`learning`)? `null` = no se pudo determinar. */
export type AcademyLicenseLookup = (tenantId: string) => Promise<boolean | null>;

/**
 * Licencia de Academy: fila de módulo `learning` vigente (incluido o activo) O licencia por capacidad `learning` en cualquier
 * estado salvo cancelada (en solo lectura los datos siguen ocupando bucket, así que se sigue midiendo). Función pura.
 */
export function academyLicensedOf(input: { moduleState?: string | null; grants?: Array<{ capabilityId: string; status: string }> | null }): boolean {
  if (input.moduleState === "included" || input.moduleState === "active") return true;
  return (input.grants ?? []).some((g) => g.capabilityId === "learning" && g.status !== "cancelled");
}

export interface TenantMetric extends MetricDef {
  /** Valor del periodo (medidas) o del momento (calculadas); `null` si no está disponible. */
  value: number | null;
  /** Motivo cuando una métrica medible o calculable no tiene valor ahora mismo. */
  missing?: string;
}

export interface TenantDbProbe {
  /** Tamaño de la base (datos + índices) y usuarios, con las credenciales PROPIAS de la empresa. */
  (tenantId: string): Promise<{ dbSizeBytes: number; usersEnabled: number; usersActive30d: number; storageBytes?: number | null; emailDelivered30d?: number | null; emailProblems30d?: number | null; academyStorageBytes?: number | null; academyStorageFiles?: number | null; academyStoragePendingBytes?: number | null; academyStorageRetainedBytes?: number | null; academyStudentsActive?: number | null } | null>;
}

export async function tenantMetrics(
  d: { usage?: Pick<UsageStore, "list">; probe?: TenantDbProbe; seatLimit?: (tenantId: string) => Promise<number | null>; academyLicensed?: AcademyLicenseLookup },
  tenantId: string,
  now: number,
  days: number,
): Promise<{ metrics: TenantMetric[]; measurement: "ok" | "not_configured"; days: number; daily: Array<{ date: string } & Record<string, number | string>>; trend: Record<string, TrendInfo> }> {
  const totals: Record<string, number> = {};
  // Histórico diario (día civil de Madrid) de las métricas medidas, para tendencias
  const byDay = new Map<string, Record<string, number>>();
  if (d.usage) {
    const to = now + 3_600_000;
    for (const r of await d.usage.list(tenantId, to - days * 86_400_000, to)) {
      totals[r.metric] = (totals[r.metric] ?? 0) + r.quantity;
      const day = madridDay(r.hourStart);
      const row = byDay.get(day) ?? {};
      row[r.metric] = (row[r.metric] ?? 0) + r.quantity;
      byDay.set(day, row);
    }
  }
  const daily = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, ...v }));
  // La telefonía solo aparece a quien la ha usado en el periodo
  const telephonyRows = TELEPHONY_METRIC_CATALOG.some((m) => (totals[m.id] ?? 0) > 0) ? TELEPHONY_METRIC_CATALOG : [];
  const catalog = [...METRIC_CATALOG, ...telephonyRows];
  const trend = d.usage ? trendOf(daily, catalog.filter((m) => m.kind === "measured").map((m) => m.id), madridDay(now), days) : {};
  const probe = d.probe ? await d.probe(tenantId).catch(() => null) : null;
  const seats = d.seatLimit ? await d.seatLimit(tenantId).catch(() => undefined) : undefined;
  // Academy: solo se muestra si la empresa la tiene (tablas presentes) o ya hay tráfico de aula medido
  const legacyHasAcademy = (probe?.academyStudentsActive ?? null) !== null || (totals[ACADEMY_DELIVERY] ?? 0) > 0;
  // Fase 2D: con la consulta de licencia disponible, la visibilidad se liga a la licencia `learning` (fila de módulo o
  // capacidad). Sin licencia solo se muestra si hay uso REAL (ficheros, alumnos o tráfico); una empresa sin Academy
  // deja de ver filas a cero. Si la licencia no puede consultarse, rige el criterio anterior (nunca se oculta por error).
  let licensed: boolean | null | undefined;
  if (d.academyLicensed) licensed = await d.academyLicensed(tenantId).catch(() => null);
  const inUse = (probe?.academyStudentsActive ?? 0) > 0 || (probe?.academyStorageFiles ?? 0) > 0 || (probe?.academyStorageBytes ?? 0) > 0 || (probe?.academyStorageRetainedBytes ?? 0) > 0 || (totals[ACADEMY_DELIVERY] ?? 0) > 0;
  const hasAcademy = licensed === true ? true : licensed === false ? inUse : legacyHasAcademy;
  const metrics = catalog.filter((m) => !m.id.startsWith("academy.") || hasAcademy).map((m): TenantMetric => {
    if (m.kind === "unavailable") return { ...m, value: null };
    if (m.kind === "measured") return d.usage ? { ...m, value: totals[m.id] ?? 0 } : { ...m, value: null, missing: "Medición no configurada en este entorno" };
    if (m.id === "users.contracted") {
      if (seats === undefined) return { ...m, value: null, missing: "Sin información del plan" };
      return seats === null ? { ...m, value: null, missing: "Sin límite técnico (según contrato)" } : { ...m, value: seats };
    }
    if (!probe) return { ...m, value: null, missing: "No se pudo consultar la base de la empresa" };
    const v =
      m.id === "db.size.bytes" ? probe.dbSizeBytes
      : m.id === "users.active" ? probe.usersActive30d
      : m.id === "users.enabled" ? probe.usersEnabled
      : m.id === "storage.total.bytes" ? probe.storageBytes
      : m.id === "email.delivered.30d" ? probe.emailDelivered30d
      : m.id === "email.problems.30d" ? probe.emailProblems30d
      : m.id === "academy.storage.bytes" ? probe.academyStorageBytes
      : m.id === "academy.storage.files" ? probe.academyStorageFiles
      : m.id === "academy.storage.pending.bytes" ? probe.academyStoragePendingBytes
      : m.id === "academy.storage.retained.bytes" ? probe.academyStorageRetainedBytes
      : m.id === "academy.students.active" ? probe.academyStudentsActive
      : undefined;
    if (v === undefined || v === null) return { ...m, value: null, missing: "La base de la empresa aún no tiene este dato" };
    return { ...m, value: v };
  });
  return { metrics, measurement: d.usage ? "ok" : "not_configured", days, daily, trend };
}

/** Día civil de Madrid (AAAA-MM-DD) de un instante. */
export const madridDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

export interface TrendInfo {
  /** Media diaria de los últimos 7 días frente a la de los 7 anteriores (solo con al menos 14 días de periodo). */
  last7: number;
  previous7: number | null;
  change: number | null;
  direction: "up" | "down" | "flat" | "unknown";
}

/** Tendencia por métrica: últimos 7 días frente a los 7 anteriores (días sin consumo cuentan como 0). */
export function trendOf(daily: Array<{ date: string } & Record<string, number | string>>, metrics: string[], today: string, days: number): Record<string, TrendInfo> {
  const back = (n: number) => {
    const t = new Date(`${today}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() - n);
    return t.toISOString().slice(0, 10);
  };
  const sum = (from: number, to: number, m: string) => daily.filter((r) => r.date > back(to) && r.date <= back(from)).reduce((a, r) => a + Number(r[m] ?? 0), 0);
  const out: Record<string, TrendInfo> = {};
  for (const m of metrics) {
    const last7 = sum(0, 7, m) / 7;
    const previous7 = days >= 14 ? sum(7, 14, m) / 7 : null;
    const change = previous7 === null || previous7 === 0 ? null : (last7 - previous7) / previous7;
    const direction = previous7 === null ? "unknown" : previous7 === 0 ? (last7 > 0 ? "up" : "flat") : Math.abs(change!) < 0.1 ? "flat" : change! > 0 ? "up" : "down";
    out[m] = { last7: Math.round(last7 * 100) / 100, previous7: previous7 === null ? null : Math.round(previous7 * 100) / 100, change: change === null ? null : Math.round(change * 1000) / 1000, direction };
  }
  return out;
}

/** Sonda real: conecta con el DSN de la empresa (sus credenciales) y solo lee agregados de su propia base. */
export function mysqlTenantDbProbe(getDsn: (tenantId: string) => Promise<string | null>, connect: (dsn: string) => Promise<{ query: (sql: string) => Promise<[unknown, unknown]>; end: () => Promise<void> }>): TenantDbProbe {
  return async (tenantId) => {
    const dsn = await getDsn(tenantId);
    if (!dsn) return null;
    const c = await connect(dsn);
    try {
      const [size] = (await c.query("SELECT COALESCE(SUM(data_length + index_length), 0) AS b FROM information_schema.TABLES WHERE table_schema = DATABASE()")) as [Array<{ b: number | string }>, unknown];
      const [u] = (await c.query(
        "SELECT SUM(isActive = 1) AS enabled, SUM(isActive = 1 AND lastSignedIn >= NOW() - INTERVAL 30 DAY AND lastSignedIn > createdAt + INTERVAL 2 SECOND) AS active FROM users",
      )) as [Array<{ enabled: number | string | null; active: number | string | null }>, unknown];
      // Tablas de módulos posteriores al alta de algunas empresas: sin ellas, el dato queda «sin dato» (nunca 0 inventado)
      const optional = async (sql: string): Promise<Array<Record<string, unknown>> | null> => {
        try {
          return ((await c.query(sql)) as [Array<Record<string, unknown>>, unknown])[0];
        } catch (e) {
          if (/ER_NO_SUCH_TABLE|doesn't exist|ER_BAD_FIELD/i.test(String((e as { code?: string }).code ?? "") + String((e as Error).message))) return null;
          throw e;
        }
      };
      const st = await optional("SELECT COALESCE(SUM(size_bytes), 0) AS n FROM stored_objects WHERE status IN ('pending', 'active') AND category <> 'data-export'");
      const ml = await optional(
        "SELECT SUM(status IN ('accepted','delivered')) AS ok, SUM(status IN ('bounced','soft_bounced','blocked','complained','failed')) AS bad FROM mail_outbox WHERE created_at >= (UNIX_TIMESTAMP() - 30 * 86400) * 1000",
      );
      // Academy (solo lectura): ficheros del aula y alumnos distintos con matrícula activa en ventana
      const nowMs = Date.now();
      // Una sola lectura: vigente (activo + pendiente), de ello pendiente, y retenido (sustituido/borrado con bytes aún en el bucket)
      const as = await optional(
        "SELECT COALESCE(SUM(CASE WHEN status IN ('pending','active') THEN size_bytes END), 0) AS n, COALESCE(SUM(status IN ('pending','active')), 0) AS files, COALESCE(SUM(CASE WHEN status = 'pending' THEN size_bytes END), 0) AS pend, COALESCE(SUM(CASE WHEN status IN ('replaced','deleted') AND bytes_removed_at IS NULL THEN size_bytes END), 0) AS kept FROM stored_objects WHERE category = 'learning-content'",
      );
      const an = await optional(
        `SELECT COUNT(DISTINCT user_id) AS n FROM learning_enrollments WHERE status = 'active' AND starts_at <= ${nowMs} AND (ends_at IS NULL OR ends_at > ${nowMs})`,
      );
      return {
        academyStorageBytes: an && as ? Number(as[0]?.n ?? 0) : null,
        academyStorageFiles: an && as ? Number(as[0]?.files ?? 0) : null,
        academyStoragePendingBytes: an && as ? Number(as[0]?.pend ?? 0) : null,
        academyStorageRetainedBytes: an && as ? Number(as[0]?.kept ?? 0) : null,
        academyStudentsActive: an ? Number(an[0]?.n ?? 0) : null,
        dbSizeBytes: Number(size[0]?.b ?? 0),
        usersEnabled: Number(u[0]?.enabled ?? 0),
        usersActive30d: Number(u[0]?.active ?? 0),
        storageBytes: st ? Number(st[0]?.n ?? 0) : null,
        emailDelivered30d: ml ? Number(ml[0]?.ok ?? 0) : null,
        emailProblems30d: ml ? Number(ml[0]?.bad ?? 0) : null,
      };
    } finally {
      await c.end().catch(() => undefined);
    }
  };
}
