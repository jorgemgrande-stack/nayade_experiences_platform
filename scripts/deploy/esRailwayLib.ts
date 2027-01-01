/**
 * Lógica pura del despliegue de Elephant Source (scripts/deploy/esRailway.ts): qué órdenes de operación se
 * permiten, qué se excluye del export y cuándo un token NO es del proyecto o entorno pedido. Sin red ni secretos.
 */
import { createHash } from "node:crypto";

export interface DeployConfig {
  projectId: string;
  environments: string[];
  services: Record<string, { kind: "core" | "gateway" | "ops" | "crm" | "web" }>;
}


const BJ = "node dist-cp/backup-job.js";
/** Segunda carpeta de la importación de Studio (`--set=adicionales`), solo en las órdenes que la admiten. */
const SET = "( --set=adicionales)?";
const ONLY = "( --only [a-z0-9][a-z0-9-]{1,62}(,[a-z0-9][a-z0-9-]{1,62})*)?";
/** Órdenes de operación que el flujo puede lanzar en restore-drill (nada de restauraciones ni retención). */
export const DRILL_ALLOWED: RegExp[] = [
  new RegExp(`^${BJ} run${ONLY}$`),
  new RegExp(`^${BJ} list$`),
  new RegExp(`^${BJ} migrate-tenants${ONLY}$`),
  // Aplicar: UNA empresa (su copia previa comprobada va dentro de la orden) o sin empresa, que solo pasa sin pendientes
  new RegExp(`^${BJ} migrate-tenants( --only [a-z0-9][a-z0-9-]{1,62})? --apply$`),
  // En bloque, únicamente en el entorno de pruebas (la propia orden comprueba que se ejecuta en «live»)
  new RegExp(`^${BJ} migrate-tenants --apply --entorno-de-pruebas$`),
  new RegExp(`^${BJ} verify-tenant-schema${ONLY}$`),
  new RegExp(`^${BJ} pre-migration-copies [a-z0-9][a-z0-9-]{1,62}$`),
  // Migración retenida 0119 (recuperación de pagos), UNA empresa nombrada. Lectura en los dos entornos; ensayo de copia (restaura en base NUEVA), aplicar y habilitar, en «live» y, en production, solo la empresa del piloto (big-elephant)
  new RegExp(`^${BJ} payment-recovery (simular|estado) [a-z0-9][a-z0-9-]{1,62} --entorno (live|production)$`),
  new RegExp(`^${BJ} payment-recovery comprobar [a-z0-9][a-z0-9-]{1,62} --entorno live$`),
  new RegExp(`^${BJ} payment-recovery comprobar big-elephant --entorno production$`),
  new RegExp(`^${BJ} payment-recovery (copia|aplicar) big-elephant --entorno production --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  new RegExp(`^${BJ} payment-recovery anotar big-elephant activada --entorno production --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  new RegExp(`^${BJ} payment-recovery (copia|aplicar) [a-z0-9][a-z0-9-]{1,62} --entorno live --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  new RegExp(`^${BJ} payment-recovery anotar [a-z0-9][a-z0-9-]{1,62} (activada --entorno live|desactivada --entorno (live|production)) --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  // Migración retenida 0121 (uso del contenido de Knowledge), UNA empresa: en production SOLO big-elephant (también la lectura);
  // en «live», cualquiera (ensayo). Aplicar exige el identificador de su copia verificada; toda escritura lleva operador
  new RegExp(`^${BJ} knowledge-usage (estado|simular) (big-elephant --entorno production|[a-z0-9][a-z0-9-]{1,62} --entorno live)$`),
  new RegExp(`^${BJ} knowledge-usage (copia|revertir) (big-elephant --entorno production|[a-z0-9][a-z0-9-]{1,62} --entorno live) --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  new RegExp(`^${BJ} knowledge-usage aplicar (big-elephant --copia \\d{8}T\\d{6}Z-[0-9a-f]{8} --entorno production|[a-z0-9][a-z0-9-]{1,62} --copia \\d{8}T\\d{6}Z-[0-9a-f]{8} --entorno live) --actor gh:\\d{1,20}:[A-Za-z0-9-]{1,39}$`),
  // Restaurar la copia previa de UNA empresa en una base NUEVA (sin --switch) e informar de lo que se perdería
  new RegExp(`^${BJ} restore-tenant [a-z0-9][a-z0-9-]{1,62} --pre-migration \\d{8}T\\d{6}Z-[0-9a-f]{8} --apply$`),
  new RegExp(`^${BJ} check-data-exports${ONLY}$`),
  // Migraciones de plataforma con el paquete auditado de la imagen (sin --database: nunca otra base)
  /^node \.mig\/run\.cjs registry (plan|apply)$/,
  /^node \.mig\/run\.cjs crm (status|plan|apply)$/,
  // Prueba de restauración: restaura la copia de UNA empresa en una base NUEVA y la verifica; sin --switch, la base real
  // no se toca (autorizado por el propietario el 23/10/2026)
  /^node dist-cp\/backup-job\.js restore-tenant [a-z0-9][a-z0-9-]{1,62} --apply$/,
  // La misma prueba con la primera empresa con copia verificada (no depende de una empresa concreta)
  /^node dist-cp\/backup-job\.js restore-tenant --any --apply$/,
  // Simulacro de recuperación de ficheros de UNA empresa: solo comprueba hashes de la réplica, no escribe ni restaura nada
  /^node dist-cp\/backup-job\.js verify-files [a-z0-9][a-z0-9-]{1,62}$/,
  // Base de medición del Resource Manager (es_erm): idempotente, permisos mínimos y sonda sin restos
  new RegExp(`^${BJ} erm-setup( --apply)?$`),
  // Usuario MySQL de solo lectura y vistas del catálogo publicado (ruta de precios por plan) y su reversión; simulación salvo --apply
  new RegExp(`^${BJ} plan-price-reader(-revert)?( --apply)?$`),
  // Las 4 concesiones del catálogo publicado a big-elephant (lista cerrada en el código) y su reversión; simulación salvo --apply
  new RegExp(`^${BJ} catalog-grants-big-elephant(-revert)?( --apply)?$`),
  // Purga definitiva de las empresas de prueba (lista cerrada en el código). Simulación (con o sin la huella esperada) o borrado: el
  // borrado EXIGE la huella autorizada del plan y la referencia de auditoría; `--apply` sin ellas no es una orden permitida
  new RegExp(`^${BJ} purge-test-companies(?: --expected-plan-hash=[0-9a-f]{64}| --apply --expected-plan-hash=[0-9a-f]{64} --audit-ref=[0-9]+:[A-Za-z0-9-]{1,39})?$`),
  // Recursos huérfanos del aprovisionamiento (solo lectura)
  new RegExp(`^${BJ} orphans$`),
  // Revisión de estados comerciales del catálogo por el flujo del CRM (simulación o --apply; nunca precios ni licencias)
  // Con el modo de Stripe explícito (live o test) y, solo para el entorno de pruebas, la variante `--solo whatsapp` (sus tres revisiones)
  new RegExp(`^${BJ} catalog-review( --apply)?( --stripe-mode (live|test))?( --solo (whatsapp|pack-connect))?$`),
  // Fichas comerciales en borradores (simulación o --apply; nunca publica, ni precios ni licencias)
  new RegExp(`^${BJ} catalog-commercial-import( --apply)?$`),
  // Publicación por lotes de las fichas o reversión del último lote (simulación o --apply; solo fichas ya publicadas)
  new RegExp(`^${BJ} catalog-commercial-(publish|revert)( --apply)?$`),
  // Derecho adquirido del TPV: licencia tpv-acquired-rights a quien tenía la caja del plan y marca de sembrado (simulación o --apply)
  new RegExp(`^${BJ} tpv-acquired-rights( --apply)?$`),
  // Integridad de facturas y cobros por empresa (solo lectura, sin datos personales): reservas con factura inexistente, presupuestos
  // con varias facturas, huecos de numeración, facturas huérfanas y cobros sin factura
  new RegExp(`^${BJ} invoice-integrity${ONLY}$`),
  // Conciliación de pagos, pedidos y facturas por empresa (solo lectura, sin datos personales ni referencias de Stripe)
  new RegExp(`^${BJ} conciliacion-pagos${ONLY}$`),
  // Diagnóstico económico por empresa (solo lectura): TPV, reserva 0, facturas huérfanas o duplicadas y cobros sin apunte
  new RegExp(`^${BJ} diagnostico-economico${ONLY}$`),
  // Importación remota de Studio (empresa y operador fijos en el código; solo borradores). Escribir exige --apply, la huella autorizada y el
  // commit; no admite nombres de fichero ni de empresa en la orden.
  new RegExp(`^${BJ} studio-import preparar${SET} --source-ref=([0-9a-f]{7,40}|bandeja) --docs-hash=[0-9a-f]{64}$`),
  // Ejecuciones agrupadas: A = preparar+validar+ensayo+piloto+verificar (huella calculada dentro); B = lotes 1..N (exige A con la misma huella)
  new RegExp(`^${BJ} studio-import piloto-completo --source-ref=([0-9a-f]{7,40}|bandeja) --docs-hash=[0-9a-f]{64} --sha=[0-9a-f]{40}$`),
  new RegExp(`^${BJ} studio-import lotes${SET} --plan-hash=[0-9a-f]{64} --sha=[0-9a-f]{40}$`),
  new RegExp(`^${BJ} studio-import (validar|estado)${SET}$`),
  new RegExp(`^${BJ} studio-import ensayo${SET} --sha=[0-9a-f]{40}$`),
  new RegExp(`^${BJ} studio-import (piloto|verificar${SET}) --plan-hash=[0-9a-f]{64} --sha=[0-9a-f]{40}( --apply)?$`),
  new RegExp(`^${BJ} studio-import lote --lote=[1-9][0-9]? --plan-hash=[0-9a-f]{64} --sha=[0-9a-f]{40}( --apply)?$`),
  new RegExp(`^${BJ} studio-import revertir${SET} --lote=(piloto|todo|[1-9][0-9]?) --plan-hash=[0-9a-f]{64} --sha=[0-9a-f]{40}( --apply)?$`),
  // Foto de solo lectura de suscripciones, pedidos, pagos y licencias (recuentos y huellas)
  new RegExp(`^${BJ} commercial-integrity$`),
  // Conexiones del MySQL compartido (solo lectura: recuentos, sin consultas ni direcciones; sin argumentos)
  new RegExp(`^${BJ} db-status$`),
];
export const isAllowedDrill = (cmd: string) => DRILL_ALLOWED.some((r) => r.test(cmd.trim()));
export const DRILL_IDLE = `${BJ} list`;

/** Ficheros que NO van al servicio: la configuración de Railway de Náyade (raíz) y datos de semilla. */
export const EXCLUDED_FROM_EXPORT = ["railway.toml", "data/seed.json"];

export interface TokenScope {
  projectId: string;
  environmentId: string;
  environmentName: string;
  services: string[];
}

/** Decide si se puede actuar: proyecto y entorno exactos, y servicio conocido y existente. */
export function guard(cfg: DeployConfig, scope: TokenScope, want: { env: string; service?: string }): string[] {
  const out: string[] = [];
  if (scope.projectId !== cfg.projectId) out.push("el token no es del proyecto de Elephant Source");
  if (!cfg.environments.includes(want.env)) out.push(`entorno no admitido: ${want.env}`);
  if (scope.environmentName !== want.env) out.push(`el token es del entorno «${scope.environmentName}», no de «${want.env}»`);
  if (want.service) {
    if (!cfg.services[want.service]) out.push(`servicio no admitido: ${want.service}`);
    else if (!scope.services.includes(want.service)) out.push(`el servicio ${want.service} no existe en el entorno`);
  }
  return out;
}

/** Variables de almacenamiento que el diagnóstico describe (copias, destino secundario y ficheros). */
export const STORAGE_VARS = [
  "BACKUP_STORAGE",
  ...["", "SECONDARY_"].flatMap((p) => ["ENDPOINT", "BUCKET", "REGION", "PREFIX", "FORCE_PATH_STYLE", "ACCESS_KEY", "SECRET_KEY"].map((k) => `BACKUP_${p}S3_${k}`)),
  ...["ENDPOINT", "BUCKET", "REGION", "FORCE_PATH_STYLE", "ACCESS_KEY", "SECRET_KEY"].map((k) => `S3_${k}`),
];

/**
 * Describe una variable de almacenamiento SIN revelar secretos. Las claves (ACCESS_KEY, SECRET_KEY) solo dicen si
 * son una referencia de Railway (`${{Servicio.VAR}}`, se renueva sola) o un valor fijo, más una huella de 8
 * caracteres del valor efectivo para comparar servicios. El resto (endpoint, bucket, región…) se muestra tal cual.
 */
export function describeStorageVar(name: string, unrendered: string | undefined, rendered: string | undefined): string {
  if (!unrendered) return "—";
  const isRef = /^\s*(\$\{\{[^}]+\}\}\s*)+$/.test(unrendered);
  if (/(ACCESS|SECRET)_KEY$/.test(name)) {
    const print = rendered ? ` · huella ${createHash("sha256").update(rendered).digest("hex").slice(0, 8)}` : "";
    return isRef ? `referencia ${unrendered.trim()}${print}` : `valor fijo${print}`;
  }
  return isRef ? `referencia ${unrendered.trim()} → ${rendered ?? "?"}` : unrendered;
}

/**
 * Almacenamiento de live como REFERENCIAS de Railway a sus buckets (se renuevan solas si se rota una clave), en lugar de
 * valores fijos copiados a mano. Copias: bucket `es-live-backups`; ficheros de las empresas: `es-live-media`.
 * Solo live: production tiene sus propios buckets y su propia aprobación.
 */
const ref = (bucket: string, v: string) => `\${{${bucket}.${v}}}`;
const s3Refs = (prefix: string, bucket: string): Record<string, string> => ({
  [`${prefix}ENDPOINT`]: ref(bucket, "ENDPOINT"),
  [`${prefix}BUCKET`]: ref(bucket, "BUCKET"),
  [`${prefix}REGION`]: ref(bucket, "REGION"),
  [`${prefix}ACCESS_KEY`]: ref(bucket, "ACCESS_KEY_ID"),
  [`${prefix}SECRET_KEY`]: ref(bucket, "SECRET_ACCESS_KEY"),
});
export const STORAGE_BUCKETS: Record<string, { backups: string; media: string }> = {
  live: { backups: "es-live-backups", media: "es-live-media" },
  // Production (autorizado por el propietario el 23/10/2026)
  production: { backups: "elephant-source-backups", media: "elephant-source-media" },
};
export function storageReferences(env: string): Record<string, Record<string, string>> {
  const b = STORAGE_BUCKETS[env];
  if (!b) throw new Error(`sin buckets definidos para el entorno «${env}»`);
  const ops = {
    "backup-job": { ...s3Refs("BACKUP_S3_", b.backups), ...s3Refs("S3_", b.media) },
    "restore-drill": { ...s3Refs("BACKUP_S3_", b.backups), ...s3Refs("S3_", b.media) },
  };
  // Production: también el Core desde el 23/10/2026 (autorizado: sus claves de ficheros eran incorrectas)
  return { ...ops, core: s3Refs("S3_", b.media) };
}

/**
 * Medición (Resource Manager): el plano de control lee el consumo de la MISMA base del ERM que escribe el Core, por
 * referencia a su variable (sin copiar credenciales). Solo live; en production es una operación protegida aparte.
 */
export function meteringReferences(env: string): Record<string, Record<string, string>> {
  return env === "live" ? { controlplane: { ERM_DATABASE_URL: "${{core.ERM_DATABASE_URL}}" } } : {};
}

/**
 * Pasarelas de las empresas de PRUEBA de live: Railway da un dominio por servicio y el Core elige la empresa por el
 * host, así que cada empresa de prueba usa una pasarela propia de live (`gw-prueba-a`, `gw-prueba-b`; autorizadas por el
 * propietario el 23/10/2026) con el dominio `<empresa>.up.railway.app`. Solo identificadores de empresas de prueba;
 * nunca dominios comerciales.
 */
export const TEST_TENANT_GATEWAYS = ["gw-prueba-a", "gw-prueba-b"] as const;
/** Pasarela de referencia de live: de ella se copian la construcción y estas variables (nunca PUBLIC_HOSTS: siguen protegidas). */
export const GATEWAY_TEMPLATE_SERVICE = "core-gateway";
export const GATEWAY_COPIED_VARS = ["GATEWAY_USER", "GATEWAY_PASSWORD_HASH", "UPSTREAM"] as const;
export const TEST_TENANT_RE = /^cms-prueba-[ab]-\d{8}$/;
export function testTenantDomains(env: string, only: string): Array<{ service: string; tenantId: string; domain: string }> {
  if (env !== "live") throw new Error("las pasarelas de prueba solo existen en live");
  const ids = only.split(",").map((x) => x.trim()).filter(Boolean);
  if (ids.length !== TEST_TENANT_GATEWAYS.length) throw new Error(`hacen falta ${TEST_TENANT_GATEWAYS.length} empresas de prueba (only)`);
  for (const id of ids) if (!TEST_TENANT_RE.test(id)) throw new Error(`no es una empresa de prueba: ${id}`);
  if (new Set(ids).size !== ids.length) throw new Error("empresas repetidas");
  return ids.map((tenantId, i) => ({ service: TEST_TENANT_GATEWAYS[i], tenantId, domain: `${tenantId}.up.railway.app` }));
}

/** Quita del registro cualquier cosa con forma de DSN, clave o token antes de mostrarlo. */
/**
 * Railway guarda las líneas de registro que son JSON con «message» vacío y los campos en «attributes» ([{key,value}] con el
 * valor serializado en JSON). Reconstruye la línea JSON original para que no se pierda (p. ej. {orden, ok:false, motivo}).
 */
export function logLineText(l: { message?: string | null; attributes?: Array<{ key: string; value: string }> | null }): string {
  if (l.message && l.message.trim()) return l.message;
  const attrs = (l.attributes ?? []).filter((a) => a && typeof a.key === "string");
  if (!attrs.length) return l.message ?? "";
  const o: Record<string, unknown> = {};
  for (const a of attrs) {
    try {
      o[a.key] = JSON.parse(a.value);
    } catch {
      o[a.key] = a.value;
    }
  }
  return JSON.stringify(o);
}

export const scrub = (s: string) =>
  s
    .replace(/mysql:\/\/[^\s"']+/g, "mysql://***")
    .replace(/(sk|rk|whsec|pk)_(live|test)_[A-Za-z0-9]+/g, "***")
    .replace(/(token|password|secret|key)=([^\s&"']+)/gi, "$1=***");


/**
 * Correo de PRUEBAS en live con Postmark (autorizado por el propietario el 23/10/2026): MAIL_MODE=sandbox, que solo
 * entrega a la lista de destinatarios autorizados. Nunca en production (allí MAIL_MODE sigue en off).
 */
export const MAIL_TEST_SERVICES = ["controlplane", "core"] as const;
export const MAIL_SENDING_DOMAIN_LIVE = "bigelephant.es";
const ALLOW_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/** Destinatarios de prueba: direcciones completas (sin dominios enteros ni comodines), entre 1 y 10. */
export function parseMailAllowlist(raw: string): string[] {
  const list = raw.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!list.length || list.length > 10) throw new Error("la lista de destinatarios de prueba debe tener entre 1 y 10 direcciones");
  for (const a of list) if (!ALLOW_EMAIL.test(a)) throw new Error(`no es una dirección de correo completa: ${a}`);
  return Array.from(new Set(list));
}

export type MailChange = { service: string; name: string; value?: string; generate?: true; copyFrom?: string };

/** Qué hay que poner en cada servicio para el sandbox; sin token de Postmark en ningún servicio, no se puede (acción humana). */
export function mailSandboxPlan(env: string, vars: Record<string, Record<string, string>>, allow: string[]): { changes: MailChange[]; problems: string[] } {
  const problems: string[] = [];
  if (env !== "live") problems.push("el correo de pruebas solo se configura en live (production sigue en off)");
  const has = (s: string, k: string) => !!(vars[s]?.[k] ?? "").trim();
  const tokenAt = MAIL_TEST_SERVICES.filter((s) => has(s, "POSTMARK_SERVER_TOKEN"));
  if (!tokenAt.length) problems.push("falta POSTMARK_SERVER_TOKEN en controlplane y core (lo pone el propietario desde Postmark)");
  const changes: MailChange[] = [];
  for (const s of MAIL_TEST_SERVICES) {
    if (!has(s, "POSTMARK_SERVER_TOKEN") && tokenAt.length) changes.push({ service: s, name: "POSTMARK_SERVER_TOKEN", copyFrom: tokenAt[0] });
    // En el sandbox de pruebas la batería completa (≈80 correos) va a 1-10 buzones propios: el límite por destinatario
    // de producción (8/h) la retendría. Solo aquí; en production no se toca.
    const want: Record<string, string> = { MAIL_PROVIDER: "postmark", MAIL_MODE: "sandbox", MAIL_SENDING_DOMAIN: MAIL_SENDING_DOMAIN_LIVE, MAIL_SANDBOX_ALLOWLIST: allow.join(","), MAIL_RATE_RECIPIENT_PER_HOUR: "200" };
    for (const [k, v] of Object.entries(want)) if ((vars[s]?.[k] ?? "") !== v) changes.push({ service: s, name: k, value: v });
    if ((vars[s]?.MAIL_LIVE_AUTHORIZED ?? "") === "1") problems.push(`${s} tiene MAIL_LIVE_AUTHORIZED=1: no se toca sin el propietario`);
  }
  if ((vars.controlplane?.POSTMARK_WEBHOOK_TOKEN ?? "").length < 32) changes.push({ service: "controlplane", name: "POSTMARK_WEBHOOK_TOKEN", generate: true });
  if ((vars.crm?.POSTMARK_WEBHOOK_PUBLIC ?? "") !== "1") changes.push({ service: "crm", name: "POSTMARK_WEBHOOK_PUBLIC", value: "1" });
  return { changes, problems };
}

/** Eventos del webhook de Postmark (sin aperturas ni clics: no se hace seguimiento). */
export const POSTMARK_WEBHOOK_TRIGGERS = {
  Open: { Enabled: false },
  Click: { Enabled: false },
  Delivery: { Enabled: true },
  Bounce: { Enabled: true, IncludeContent: false },
  SpamComplaint: { Enabled: true, IncludeContent: false },
  SubscriptionChange: { Enabled: true },
};

/**
 * Correo de ACCESO de las empresas en production (docs/runbooks/CORREO_ACCESO_EMPRESAS.md): solo el servicio `core`,
 * solo las empresas indicadas y solo invitación, restablecimiento y aviso de contraseña cambiada. El plano de control
 * (avisos de prueba y comerciales) se queda en off. El token de Postmark lo pone el propietario en Railway: aquí solo se
 * comprueba que existe, nunca se copia ni se imprime.
 */
export const MAIL_ACCESS_CATEGORIES = "user_invite,password_reset,security_notice";
export const MAIL_ACCESS_SENDING_DOMAIN = "bigelephant.es";
const TENANT_ID_SHAPE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function mailAccessPlan(
  env: string,
  vars: Record<string, Record<string, string>>,
  o: { action: "activar" | "desactivar"; tenants: string[] },
): { changes: MailChange[]; problems: string[] } {
  const problems: string[] = [];
  const changes: MailChange[] = [];
  if (env !== "production") problems.push("el correo de acceso limitado se gestiona solo en production (live usa el sandbox)");
  const core = vars.core ?? {};
  const cp = vars.controlplane ?? {};
  if (o.action === "desactivar") {
    if ((core.MAIL_MODE ?? "off") !== "off") changes.push({ service: "core", name: "MAIL_MODE", value: "off" });
    return { changes, problems };
  }
  const tenants = Array.from(new Set(o.tenants.map((t) => t.trim()).filter(Boolean)));
  if (!tenants.length) problems.push("indica las empresas (ES_ONLY), p. ej. t5-skibox: nunca se activa para todas");
  for (const t of tenants) if (!TENANT_ID_SHAPE.test(t)) problems.push(`identificador de empresa no válido: ${t}`);
  if (tenants.length > 5) problems.push("como máximo 5 empresas por activación");
  if (!(core.POSTMARK_SERVER_TOKEN ?? "").trim()) problems.push("falta POSTMARK_SERVER_TOKEN en core (lo pone el propietario en Railway, como variable sellada)");
  // El plano de control (avisos comerciales y de prueba) nunca en live; off o sandbox (solo buzones propios) se respetan
  if ((cp.MAIL_MODE ?? "off") === "live") problems.push("el plano de control tiene MAIL_MODE=live: los avisos comerciales y de prueba no se activan con el correo de acceso");
  // Orden: primero el ámbito y el proveedor, al final el modo (un fallo a mitad deja el correo como estaba: off)
  const want: Array<[string, string]> = [
    ["MAIL_PROVIDER", "postmark"],
    ["MAIL_SENDING_DOMAIN", MAIL_ACCESS_SENDING_DOMAIN],
    ["MAIL_SCOPE_CATEGORIES", MAIL_ACCESS_CATEGORIES],
    ["MAIL_SCOPE_TENANTS", tenants.join(",")],
    ["MAIL_LIVE_AUTHORIZED", "1"],
    ["MAIL_MODE", "live"],
  ];
  for (const [k, v] of want) if ((core[k] ?? "") !== v) changes.push({ service: "core", name: k, value: v });
  return { changes, problems };
}

/**
 * Avisos INTERNOS de solicitudes web en production (server/crm/leadNotices.ts): solo el plano de control, en modo
 * `sandbox` (solo a los buzones internos indicados), solo la empresa «platform» y solo la categoría
 * `lead_request_notice`. Cualquier otro correo del plano de control (pruebas, pedidos, clientes) sigue sin salir.
 * El token de Postmark es el del servidor de PRODUCTION que ya usa `core` (mismo entorno, nunca el de live).
 */
export const LEAD_NOTICE_CATEGORY = "lead_request_notice";
export const LEAD_NOTICE_CRM_URL = "https://admin.bigelephant.es";
export function leadNoticesMailPlan(
  env: string,
  vars: Record<string, Record<string, string>>,
  o: { action: "activar" | "desactivar"; recipients: string[] },
): { changes: MailChange[]; problems: string[] } {
  const problems: string[] = [];
  const changes: MailChange[] = [];
  if (env !== "production") problems.push("los avisos de solicitudes se gestionan aquí solo en production (live usa el sandbox de pruebas)");
  const cp = vars.controlplane ?? {};
  if (o.action === "desactivar") {
    if ((cp.MAIL_MODE ?? "off") !== "off") changes.push({ service: "controlplane", name: "MAIL_MODE", value: "off" });
    return { changes, problems };
  }
  if (!o.recipients.length) problems.push("indica los buzones internos que reciben los avisos (destinatarios)");
  if ((cp.MAIL_MODE ?? "off") === "live" || cp.MAIL_LIVE_AUTHORIZED === "1") problems.push("el plano de control tiene correo live autorizado: no se toca sin el propietario");
  const scopeTenants = (cp.MAIL_SCOPE_TENANTS ?? "").trim();
  if (scopeTenants && scopeTenants !== "platform") problems.push(`el plano de control tiene otro ámbito de empresas (${scopeTenants}): no se amplía`);
  if (!(cp.POSTMARK_SERVER_TOKEN ?? "").trim()) {
    if ((vars.core?.POSTMARK_SERVER_TOKEN ?? "").trim()) changes.push({ service: "controlplane", name: "POSTMARK_SERVER_TOKEN", copyFrom: "core" });
    else problems.push("falta POSTMARK_SERVER_TOKEN en core y en controlplane (lo pone el propietario desde Postmark)");
  }
  if ((cp.POSTMARK_WEBHOOK_TOKEN ?? "").length < 32) changes.push({ service: "controlplane", name: "POSTMARK_WEBHOOK_TOKEN", generate: true });
  // Orden: ámbito, destinatarios y proveedor primero; el modo al final (un fallo a mitad deja el correo en off)
  const want: Array<[string, string]> = [
    ["MAIL_PROVIDER", "postmark"],
    ["MAIL_SENDING_DOMAIN", MAIL_ACCESS_SENDING_DOMAIN],
    ["MAIL_SCOPE_TENANTS", "platform"],
    // Conserva el correo de contratos si ya estaba abierto (contractMailPlan): reactivar los avisos no lo cierra
    ["MAIL_SCOPE_CATEGORIES", [LEAD_NOTICE_CATEGORY, ...SANDBOX_EXTRA_CATEGORIES.filter((c) => scopeCategories(cp).includes(c))].join(",")],
    ["MAIL_SANDBOX_ALLOWLIST", o.recipients.join(",")],
    // Varias solicitudes seguidas no deben quedarse sin aviso por el límite general (8/h por destinatario)
    ["MAIL_RATE_RECIPIENT_PER_HOUR", "30"],
    ["CP_CRM_URL", LEAD_NOTICE_CRM_URL],
    ["MAIL_MODE", "sandbox"],
  ];
  for (const [k, v] of want) if ((cp[k] ?? "") !== v) changes.push({ service: "controlplane", name: k, value: v });
  return { changes, problems };
}

/**
 * Correo de CONTRATOS de servicios externos en production (server/external, categoría `contract_invitation`): AÑADE la
 * categoría y los buzones de los representantes al sandbox que ya tiene el plano de control (el de los avisos de
 * solicitudes), sin quitar nada y sin pasar a live. Solo pueden salir esa categoría y la que ya salía, y solo a los
 * buzones de la lista. Exige ese sandbox ya configurado (ámbito «platform», Postmark de production): no lo crea.
 */
export const CONTRACT_MAIL_CATEGORY = "contract_invitation";
/**
 * Alertas administrativas internas (server/adminAlerts, categoría `operational`): mismo procedimiento que los contratos,
 * con los buzones internos (administración y el destinatario de pruebas del CRM).
 */
export const ADMIN_ALERTS_MAIL_CATEGORY = "operational";
export const SANDBOX_EXTRA_CATEGORIES = [CONTRACT_MAIL_CATEGORY, ADMIN_ALERTS_MAIL_CATEGORY] as const;
const scopeCategories = (cp: Record<string, string>) => (cp.MAIL_SCOPE_CATEGORIES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
export function contractMailPlan(env: string, vars: Record<string, Record<string, string>>, o: { recipients: string[]; category?: (typeof SANDBOX_EXTRA_CATEGORIES)[number] }): { changes: MailChange[]; problems: string[] } {
  const problems: string[] = [];
  const changes: MailChange[] = [];
  const cp = vars.controlplane ?? {};
  const category = o.category ?? CONTRACT_MAIL_CATEGORY;
  if (!(SANDBOX_EXTRA_CATEGORIES as readonly string[]).includes(category)) problems.push(`categoría no prevista: ${category}`);
  if (env !== "production") problems.push("el correo de contratos se gestiona aquí solo en production");
  if (!o.recipients.length) problems.push("indica los buzones de los representantes (destinatarios)");
  if ((cp.MAIL_MODE ?? "off") !== "sandbox") problems.push(`el plano de control no está en sandbox (${cp.MAIL_MODE ?? "off"}): primero los avisos de solicitudes (avisos-solicitudes-activar)`);
  if (cp.MAIL_LIVE_AUTHORIZED === "1") problems.push("el plano de control tiene correo live autorizado: no se toca sin el propietario");
  if ((cp.MAIL_SCOPE_TENANTS ?? "").trim() !== "platform") problems.push("el ámbito de empresas del plano de control no es «platform»: no se amplía");
  if (!(cp.POSTMARK_SERVER_TOKEN ?? "").trim()) problems.push("el plano de control no tiene Postmark configurado");
  const cats = scopeCategories(cp);
  if (!cats.length) problems.push("el plano de control no tiene ámbito de categorías: abrir contratos abriría todo el correo");
  if (!cats.includes(category)) changes.push({ service: "controlplane", name: "MAIL_SCOPE_CATEGORIES", value: [...cats, category].join(",") });
  const allow = parseMailAllowlist(cp.MAIL_SANDBOX_ALLOWLIST ?? "");
  const added = o.recipients.filter((r) => !allow.includes(r));
  if (added.length) changes.push({ service: "controlplane", name: "MAIL_SANDBOX_ALLOWLIST", value: [...allow, ...added].join(",") });
  return { changes, problems };
}

/**
 * Correo REAL de production (autorizado por el propietario el 30/10/2026): el plano de control y el Core salen del sandbox
 * y envían a los destinatarios legítimos de cada empresa. Se conservan el modo autorizado (MAIL_LIVE_AUTHORIZED), la
 * lista explícita de categorías (sin `legacy`), los límites por hora, la idempotencia, el consentimiento comercial y las
 * bajas (server/communications), y el registro de cada envío. Se quita el ámbito de empresas (MAIL_SCOPE_TENANTS): en
 * live su valor vacío no deja salir nada, así que se BORRA. Postmark (token y dominio) no se toca; live sigue en sandbox.
 */
export const LIVE_MAIL_CATEGORIES = [
  "email_verification", "tenant_welcome", "user_invite", "password_reset", "signup_confirmation", "signup_received",
  "trial_activated", "trial_expiry", "trial_status", "usage_threshold", "contract_confirmed", "test_payment_confirmed",
  "payment_confirmed", "invoice_available", "renewal_confirmed", "subscription_reactivated", "payment_failed", "cancellation",
  "withdrawal_receipt", "security_notice", "data_export", "withdrawal_resolution", "subscription_suspended", "subscription_ended",
  "plan_changed", "access_read_only", "module_activated", "module_change", "refund_recorded", "billing_incident", "quote_sent",
  "contract_invitation", "tenant_domain", "onboarding", "operational", "lead_request_notice", "service_notice", "survey", "marketing",
] as const;
export const LIVE_MAIL_SERVICES = ["controlplane", "core"] as const;
export type MailVarChange = MailChange & { remove?: true };
export function productionMailPlan(env: string, vars: Record<string, Record<string, string>>): { changes: MailVarChange[]; problems: string[] } {
  const problems: string[] = [];
  const changes: MailVarChange[] = [];
  if (env !== "production") problems.push("el correo real solo se activa en production (live sigue en sandbox)");
  for (const s of LIVE_MAIL_SERVICES) {
    const v = vars[s] ?? {};
    if (!(v.POSTMARK_SERVER_TOKEN ?? "").trim()) problems.push(`${s}: falta POSTMARK_SERVER_TOKEN (no se crea ni se copia aquí)`);
    if ((v.MAIL_PROVIDER ?? "postmark") !== "postmark") problems.push(`${s}: el proveedor no es Postmark (${v.MAIL_PROVIDER})`);
    if ((v.MAIL_SENDING_DOMAIN ?? "") !== MAIL_ACCESS_SENDING_DOMAIN) problems.push(`${s}: el dominio de envío no es ${MAIL_ACCESS_SENDING_DOMAIN}`);
    // Orden: ámbito y autorización primero; el modo al final (un fallo a mitad deja el correo como estaba)
    const want: Array<[string, string]> = [["MAIL_SCOPE_CATEGORIES", LIVE_MAIL_CATEGORIES.join(",")], ["MAIL_LIVE_AUTHORIZED", "1"]];
    for (const [k, val] of want) if ((v[k] ?? "") !== val) changes.push({ service: s, name: k, value: val });
    if (hasVar(v, "MAIL_SCOPE_TENANTS")) changes.push({ service: s, name: "MAIL_SCOPE_TENANTS", remove: true });
    if ((v.MAIL_MODE ?? "off") !== "live") changes.push({ service: s, name: "MAIL_MODE", value: "live" });
  }
  return { changes, problems };
}
const hasVar = (v: Record<string, string>, k: string) => Object.prototype.hasOwnProperty.call(v, k);

// ── Publicación continua (docs/elephant-source/PROTOCOLO_PUBLICACION.md) ─────────

/** Servicios que publica un despliegue ordinario, en este orden. Nada de copias, restore-drill ni pasarelas de prueba. */
export const ORDINARY_SERVICES = ["controlplane", "core", "core-gateway"] as const;

/** ¿Despliegue nativo de Railway desde GitHub (no una subida con `railway up`)? */
export function isNativeDeploy(meta: unknown): boolean {
  if (!meta || typeof meta !== "object") return false;
  const { repo, commitHash } = meta as { repo?: unknown; commitHash?: unknown };
  return typeof repo === "string" && repo.includes("/") && typeof commitHash === "string" && /^[0-9a-f]{40}$/.test(commitHash);
}

/**
 * Commit de un despliegue a partir de sus metadatos de Railway: el del despliegue nativo desde GitHub (`repo` y
 * `commitHash`) o el mensaje «<repositorio> <commit>» de `railway up`.
 */
export function shaFromDeployMeta(meta: unknown, repository: string): string | null {
  if (meta && typeof meta === "object") {
    const { repo, commitHash } = meta as { repo?: unknown; commitHash?: unknown };
    if (typeof repo === "string" && typeof commitHash === "string" && (repo === repository || repo.endsWith(`/${repository}`)) && /^[0-9a-f]{40}$/.test(commitHash)) return commitHash;
  }
  const text = typeof meta === "string" ? meta : JSON.stringify(meta ?? {});
  const i = text.indexOf(`${repository} `);
  const m = i >= 0 ? /^[0-9a-f]{40}\b/.exec(text.slice(i + repository.length + 1)) : null;
  return m ? m[0] : null;
}

/**
 * Cambios que un despliegue ORDINARIO de production no puede llevar: migraciones y esquema, infraestructura de
 * construcción (imágenes, dependencias, configuración de compilación) y los interruptores de funciones comerciales
 * bloqueadas. Si aparecen, hay que usar el procedimiento protegido (con aprobación).
 */
export const PROTECTED_PATHS: Array<{ re: RegExp; why: string }> = [
  { re: /^db\//, why: "migraciones o esquema" },
  { re: /^drizzle\//, why: "migraciones o esquema" },
  { re: /(^|\/)migrations?\//, why: "migraciones" },
  { re: /^scripts\/db\//, why: "herramienta de migraciones" },
  { re: /^deploy\//, why: "infraestructura (imágenes y configuración de Railway)" },
  { re: /(^|\/)Dockerfile[^/]*$/, why: "infraestructura (imagen)" },
  { re: /(^|\/)(railway[^/]*\.(toml|json)|nixpacks\.toml|Caddyfile[^/]*)$/, why: "infraestructura" },
  { re: /^server\/mail\/policy\.ts$/, why: "política del correo real" },
  { re: /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|tsconfig[^/]*\.json|vite\.config\.ts|esbuild[^/]*)$/, why: "dependencias o compilación" },
];

/** Interruptores de funciones bloqueadas (cobros, autoservicio, IA y correo real): una línea del diff que los toque es protegida. */
export const LOCKED_SWITCHES = /\b(CP_[A-Z_]*_ENABLED|CP_STRIPE_MODE|MAIL_MODE|MAIL_LIVE_AUTHORIZED|MAIL_SANDBOX_ALLOWLIST|LLM_[A-Z_]+|ES_AI_[A-Z_]+|IMAGE_MODEL|TENANT_MODE)\b/;

export function protectedChanges(files: string[], diff = ""): string[] {
  const out: string[] = [];
  for (const f of files) {
    const hit = PROTECTED_PATHS.find((p) => p.re.test(f));
    if (hit) out.push(`${f} — ${hit.why}`);
  }
  for (const line of diff.split("\n")) {
    if (!/^[+-](?![+-])/.test(line)) continue;
    const m = line.match(LOCKED_SWITCHES);
    if (m) out.push(`cambio en ${m[1]} — funciones bloqueadas`);
  }
  return [...new Set(out)];
}

/** ¿El diff trae migraciones? En live se aplican solas antes de publicar; en production, nunca en un despliegue ordinario. */
export const hasMigrations = (files: string[]) => files.some((f) => /^db\/|(^|\/)migrations?\//.test(f));

/** Comprobaciones funcionales tras publicar. `auth`: credencial de la pasarela de live (secreto del entorno). */
export const FUNCTIONAL_CHECKS: Record<string, Array<{ url: string; expect: number; auth?: boolean }>> = {
  live: [
    // Salud de la plataforma, sin depender de ninguna empresa (las de prueba se purgan)
    { url: "https://core-live-ebb6.up.railway.app/readyz", expect: 200, auth: true },
    { url: "https://core-live-ebb6.up.railway.app/healthz", expect: 200, auth: true },
    { url: "https://elephant-source-crm-live.up.railway.app/healthz", expect: 200, auth: true },
  ],
  production: [
    { url: "https://app.bigelephant.es/readyz", expect: 200 },
    { url: "https://app.bigelephant.es/", expect: 200 },
  ],
};

/**
 * Acceso al administrador central tras cada publicación (incidencia del 29/10/2026: la recuperación de contraseña
 * quedó apagada en production por configuración y ninguna comprobación lo vio). `resetRequired`: la recuperación
 * por correo debe estar disponible (false: solo se informa). Nada de esto envía correos: la cuenta de la sonda
 * no existe, y a una cuenta inexistente nunca se le envía nada.
 */
export const ACCESS_CHECKS: Record<string, { base: string; resetRequired: boolean; auth?: boolean }> = {
  // Live va tras la pasarela del equipo (autenticación básica, que Caddy no reenvía al plano de control)
  live: { base: "https://elephant-source-crm-live.up.railway.app", resetRequired: false, auth: true },
  production: { base: "https://admin.bigelephant.es", resetRequired: true },
};
export const ACCESS_PROBE_USER = "sonda-despliegue-inexistente";

export interface AccessProbe {
  options: { status: number; body: any };
  anonSession: number;
  anonPrivate: number;
  badLogin: { status: number; body: any };
  reset: { status: number; body: any; raw: string };
}

/** Fallos del acceso (vacío: todo correcto). Pura, para probarla sin red. */
export function accessProblems(p: AccessProbe, resetRequired: boolean): string[] {
  const out: string[] = [];
  if (p.options.status !== 200 || p.options.body?.passwordLogin !== true) out.push(`inicio de sesión no disponible (/auth/options → ${p.options.status})`);
  if (p.anonSession !== 401) out.push(`sesión anónima aceptada o error (/auth/session → ${p.anonSession}, se espera 401)`);
  if (p.anonPrivate !== 401) out.push(`ruta privada sin sesión (/crm/companies → ${p.anonPrivate}, se espera 401)`);
  if (p.badLogin.status !== 401 || p.badLogin.body?.error !== "invalid_credentials") out.push(`login con credenciales falsas → ${p.badLogin.status} ${p.badLogin.body?.error ?? ""} (se espera 401 invalid_credentials)`);
  const resetOn = p.options.body?.passwordReset === true;
  if (resetRequired && !resetOn) out.push("recuperación de contraseña NO disponible (/auth/options passwordReset=false: revisa CP_RESET_URL y MAIL_SCOPE_*)");
  if (resetOn && p.reset.status !== 202) out.push(`recuperación anunciada pero la solicitud responde ${p.reset.status}`);
  if (!resetOn && p.reset.status !== 501) out.push(`solicitud de recuperación sin recuperación disponible → ${p.reset.status} (se espera 501)`);
  if (/token|[0-9a-f]{32,}/i.test(p.reset.raw)) out.push("la respuesta de la recuperación expone un token");
  return out;
}

/** Estado de commit que deja live al superar la publicación: production solo publica commits que lo tengan. */
export const LIVE_STATUS_CONTEXT = "elephant-source/live";

// ── CRM en la publicación continua ─────────────────────────────────────────────

/** Comprobaciones funcionales del CRM tras publicarlo (live, tras la pasarela del equipo; production, público). */
export const CRM_CHECKS: Record<string, Array<{ url: string; expect: number; auth?: boolean }>> = {
  live: [{ url: "https://elephant-source-crm-live.up.railway.app/healthz", expect: 200, auth: true }],
  production: [
    { url: "https://admin.bigelephant.es/__gateway/health", expect: 200 },
    { url: "https://admin.bigelephant.es/healthz", expect: 200 },
    { url: "https://admin.bigelephant.es/", expect: 200 },
  ],
};

/** Cambios del CRM que un despliegue ORDINARIO de production no puede llevar: imagen, pasarela, Railway y dependencias. */
export const CRM_PROTECTED_PATHS: Array<{ re: RegExp; why: string }> = [
  { re: /^deploy\//, why: "infraestructura (imagen, pasarela o configuración de Railway)" },
  { re: /(^|\/)(Dockerfile[^/]*|Caddyfile[^/]*|railway[^/]*\.(toml|json)|nixpacks\.toml)$/, why: "infraestructura" },
  { re: /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc)$/, why: "dependencias" },
];
export function crmProtectedChanges(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const hit = CRM_PROTECTED_PATHS.find((p) => p.re.test(f));
    if (hit) out.push(`${f} — ${hit.why}`);
  }
  return out;
}

// ── Ordinario frente a extraordinario (orden permanente del propietario, 26/10/2026) ─────────────────────────────
//
// ORDINARIO (production sin aprobación, tras CI y live superados por el mismo commit): código, interfaces, catálogos,
// dependencias, compilación e imágenes (probadas en live, con vuelta atrás automática) y migraciones ADITIVAS (copia y
// verificación de la copia antes; registro y CRM; empresas con canario primero).
// EXTRAORDINARIO (con aprobación del propietario): migraciones destructivas, interruptores de funciones bloqueadas
// (cobros, autoservicio, correo real, IA), la política del correo real y la pasarela de seguridad (quién accede).

/** Ficheros cuyo cambio sigue siendo extraordinario en el Core. */
export const EXTRAORDINARY_PATHS: Array<{ re: RegExp; why: string }> = [{ re: /^server\/mail\/policy\.ts$/, why: "política del correo real" }];

/** Identidad de los avisos (marca, línea legal y logotipo) en la política del correo: textos, no deciden quién recibe. */
export const MAIL_POLICY_IDENTITY = /^export const (PLATFORM_BRAND|PLATFORM_LEGAL_LINE|DEFAULT_MAIL_LOGO_URL) = "[^"\\]*";$/;
const identityOnly = (file: string, diff: string) => {
  const lines = effectiveChangedLines(diff).filter((l) => l.file === file);
  return lines.length > 0 && lines.every((l) => MAIL_POLICY_IDENTITY.test(l.code.trim()));
};

/**
 * ¿Una migración (solo el fichero de subida) borra o reescribe datos o esquema? Aditivo = crear tablas, añadir columnas
 * o índices y datos nuevos. Devuelve el motivo, o null si es aditiva. Ante la duda (sentencia no reconocida), extraordinaria.
 */
export function destructiveMigration(sql: string): string | null {
  const code = sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .toUpperCase();
  const rules: Array<[RegExp, string]> = [
    [/\bDROP\s+(TABLE|DATABASE|SCHEMA|VIEW|TRIGGER|PROCEDURE|FUNCTION)\b/, "borra objetos"],
    [/\bDROP\s+(COLUMN|INDEX|KEY|FOREIGN\s+KEY|PRIMARY\s+KEY|CONSTRAINT|CHECK)\b/, "quita columnas, índices o restricciones"],
    [/\bALTER\s+TABLE\s+\S+\s+DROP\b/, "quita partes de una tabla"],
    [/\bTRUNCATE\b/, "vacía tablas"],
    [/\bDELETE\s+FROM\b/, "borra datos"],
    [/\bUPDATE\s+\S+\s+SET\b/, "reescribe datos"],
    [/\b(MODIFY|CHANGE)\s+(COLUMN\s+)?\S+/, "cambia el tipo o el nombre de columnas"],
    [/\bRENAME\s+(TABLE|COLUMN|TO|AS)\b/, "renombra"],
  ];
  for (const [re, why] of rules) if (re.test(code)) return why;
  for (const stmt of code.split(";").map((s) => s.trim()).filter(Boolean)) {
    if (!/^(CREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX)|ALTER\s+TABLE\s+\S+\s+(ADD|ALTER\s+COLUMN\s+\S+\s+SET\s+DEFAULT)|INSERT\s+INTO|SET\s|SELECT\b)/.test(stmt)) return `sentencia no reconocida como aditiva: ${stmt.slice(0, 60)}`;
  }
  return null;
}

/** Ficheros de migración de SUBIDA (los `.down.sql` no se aplican al publicar). */
export const migrationUpFiles = (files: string[]) => files.filter((f) => /(^db\/.*|(^|\/)migrations?\/.*)\.sql$/.test(f) && !/\.down\.sql$/.test(f) && !/(^|\/)README/i.test(f) && !/(^|\/)baseline\//.test(f));

/**
 * Lo que un despliegue de production del Core NO puede publicar por sí solo. `sqlOf` lee el contenido de una migración en
 * el commit de destino (null si se borró: borrar una migración es extraordinario).
 */
export function extraordinaryChanges(files: string[], diff: string, sqlOf: (file: string) => string | null, opts: { existsInBase?: (name: string) => boolean } = {}): string[] {
  const out: string[] = [];
  for (const f of files) {
    const hit = EXTRAORDINARY_PATHS.find((p) => p.re.test(f));
    if (hit && !identityOnly(f, diff)) out.push(`${f} — ${hit.why}`);
  }
  for (const f of migrationUpFiles(files)) {
    const sql = sqlOf(f);
    const why = sql === null ? "migración borrada" : destructiveMigration(sql);
    if (why) out.push(`${f} — migración no aditiva (${why})`);
  }
  // Solo el código que se ejecuta: un comentario o un documento que mencionen un interruptor no lo cambian
  out.push(...coreLockedChanges(diff, opts));
  // Cobros, autorización, seguridad y borrados aunque no toquen ningún interruptor
  out.push(...criticalChanges(files, diff));
  return [...new Set(out)];
}

/** CRM y web: extraordinario solo la pasarela de seguridad (Caddyfile: quién accede y qué es público). */
export const EXTERNAL_EXTRAORDINARY_PATHS: Array<{ re: RegExp; why: string }> = [{ re: /(^|\/)Caddyfile[^/]*$/, why: "pasarela de seguridad (accesos y rutas públicas)" }];
export function externalExtraordinaryChanges(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const hit = EXTERNAL_EXTRAORDINARY_PATHS.find((p) => p.re.test(f));
    if (hit) out.push(`${f} — ${hit.why}`);
  }
  return out;
}

/**
 * Acciones de production que no cambian nada sensible (solo lectura, copias o revisiones auditadas y reversibles): van
 * por el entorno de despliegue ordinario, sin aprobación. El resto (variables, secretos, almacenamiento, correo real,
 * aplicar a mano migraciones o restauraciones) sigue en el entorno protegido.
 */
export const ORDINARY_PRODUCTION_ACTIONS = [
  "publicar",
  "estado",
  "verificar-token",
  "comprobar-salud",
  "diagnostico-almacenamiento",
  "copia-de-seguridad",
  "verificar-copia",
  "migraciones-plataforma-simulacion",
  "migraciones-simulacion",
  "verificar-migraciones",
  "huerfanos",
  "correo-acceso-estado",
  "avisos-solicitudes-estado",
  "connect-canal-estado",
  "dominios-estado",
  "medicion-comprobar",
  "simular-purga-empresas-prueba",
  "catalogo-revision",
  "catalogo-revision-aplicar",
  "catalogo-revision-pack",
  "catalogo-revision-pack-aplicar",
  // Derecho adquirido del TPV: licencia auditada (con su evento) y marca de sembrado; simulación o aplicación
  "derechos-adquiridos-tpv",
  "derechos-adquiridos-tpv-aplicar",
  "catalogo-fichas",
  "catalogo-fichas-aplicar",
  "catalogo-fichas-publicar",
  "catalogo-fichas-publicar-aplicar",
  "catalogo-fichas-revertir",
  "catalogo-fichas-revertir-aplicar",
  "catalogo-fichas-integridad",
  "integridad-facturas",
  "conciliacion-pagos",
  "diagnostico-economico",
] as const;

/** Estado que deja live con el commit del CRM que ha superado live (production solo publica ese). */
export const CRM_LIVE_STATUS_CONTEXT = "elephant-source/crm-live";
export const crmLiveStatusDescription = (sha: string) => `crm ${sha}`;
export function crmShaFromStatus(description: string | null | undefined): string | null {
  const m = /^crm ([0-9a-f]{40})$/.exec((description ?? "").trim());
  return m ? m[1] : null;
}

// ── Web comercial en la publicación continua (mismo modelo que el CRM) ──────────

/** Rama del repositorio bigelephant-web que se publica (la de los despliegues de production hasta ahora). */
export const WEB_BRANCH = "feat/elephant-web-portfolio";

/**
 * Comprobaciones de la web comercial tras publicarla. Desde el 25/10/2026 la web es pública SOLO en el dominio
 * público (www.bigelephant.es); en los dominios de Railway sigue la contraseña de la pasarela salvo la salud y las
 * páginas de vuelta del pago. Se comprueban rutas abiertas antes y después de ese cambio, para que publicar una
 * versión anterior o la nueva no dispare una vuelta atrás.
 */
export const WEB_CHECKS: Record<string, Array<{ url: string; expect: number; auth?: boolean }>> = {
  live: [
    { url: "https://elephant-source-web-live.up.railway.app/__gateway/health", expect: 200 },
    { url: "https://elephant-source-web-live.up.railway.app/contratacion/estado", expect: 200 },
  ],
  production: [
    { url: "https://www.bigelephant.es/", expect: 200 },
    { url: "https://elephant-source-web.up.railway.app/contratacion/estado", expect: 200 },
  ],
};

export const WEB_LIVE_STATUS_CONTEXT = "elephant-source/web-live";

/**
 * Catálogo publicado que la web toma AL COMPILARSE. Su versión se escribe en el export (`CATALOG_STAMP_FILE`) antes de
 * subirlo: así la capa `RUN pnpm build` de la imagen solo se reutiliza si el catálogo no ha cambiado (sin esto, un
 * cambio de estado o de precio publicado desde el CRM no llegaba a la web hasta el siguiente cambio de código).
 */
export const WEB_CATALOG_SITE: Record<string, string> = {
  live: "https://elephant-source-web-live.up.railway.app/cp/v1/public/site",
  production: "https://www.bigelephant.es/cp/v1/public/site",
};
export const CATALOG_STAMP_FILE = "catalog-version.txt";

/** Servicios de otros repositorios que la publicación continua despliega por su commit verificado. */
export type ExternalService = "crm" | "web";
export const isExternalService = (s: string): s is ExternalService => s === "crm" || s === "web";
/** Mismas reglas para los dos: imagen, pasarela, Railway y dependencias exigen el procedimiento protegido. */
export const externalProtectedChanges = (files: string[]) => crmProtectedChanges(files);

/** Interruptores bloqueados en los repositorios externos (web y CRM): checkout, autoservicio, Stripe y la pasarela. */
export const EXTERNAL_LOCKED_SWITCHES = /\b(?:VITE_)?(?:PUBLIC_CHECKOUT_ENABLED|CHECKOUT_ENABLED|SELF_SERVICE[A-Z_]*|STRIPE_[A-Z_]+|GATEWAY_(?:USER|PASSWORD[A-Z_]*)|POSTMARK_WEBHOOK_PUBLIC|STRIPE_WEBHOOK_PUBLIC)\b/;

/**
 * Dominio de plataforma de LIVE (subdominios automáticos de las empresas de prueba): un comodín propio
 * `*.<dominio>` en la pasarela compartida core-gateway, como `*.app.bigelephant.es` en production. Railway no enruta
 * subdominios arbitrarios de `up.railway.app` (cada uno exige un servicio), así que ese dominio no sirve para altas.
 * Solo subdominios de bigelephant.es que no sean los de production ni corporativos.
 */
export const LIVE_PLATFORM_DOMAIN_DEFAULT = "live.bigelephant.es";
export function livePlatformDomainProblems(env: string, domain: string): string[] {
  const p: string[] = [];
  if (env !== "live") p.push("el dominio de plataforma de pruebas solo se prepara en live (production ya tiene *.app.bigelephant.es)");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.bigelephant\.es$/.test(domain)) p.push(`«${domain}» debe ser <etiqueta>.bigelephant.es`);
  if (["app.bigelephant.es", "www.bigelephant.es", "admin.bigelephant.es", "api.bigelephant.es", "mail.bigelephant.es"].includes(domain)) p.push(`«${domain}» es un dominio de production o corporativo`);
  return p;
}
/** Valor de CP_PLATFORM_DOMAINS: el comodín nuevo primero (altas nuevas) y los anteriores después (transición). */
export function platformDomainsValue(domain: string, current: string | undefined): string {
  const rest = (current ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x !== domain);
  return [domain, ...rest].join(",");
}

/**
 * Medición del Resource Manager (base `es_erm`, como live desde el 21/10/2026). Todo por REFERENCIA: la contraseña del
 * usuario `es_erm` vive solo en `MySQL.ES_ERM_PASSWORD` (generada si falta; nunca se imprime ni se copia).
 *  - restore-drill: `ES_ERM_PASSWORD` → la usa `backup-job erm-setup` para crear o ajustar el usuario;
 *  - core: `ERM_DATABASE_URL` (escribe el consumo);
 *  - controlplane: la misma URL por referencia al core (lee el consumo: Resource Manager y costes).
 */
export const ERM_PASSWORD_VAR = "ES_ERM_PASSWORD";
export const ERM_DB_SERVICE = "MySQL";
const ermRef = (service: string, name: string) => "${{" + service + "." + name + "}}";
export function ermUrlTemplate(hostVar: string, portVar: string): string {
  return `mysql://es_erm:${ermRef(ERM_DB_SERVICE, ERM_PASSWORD_VAR)}@${ermRef(ERM_DB_SERVICE, hostVar)}:${ermRef(ERM_DB_SERVICE, portVar)}/es_erm`;
}
/** Variables por servicio (sin valores en claro). `coreCurrent`: la URL actual del core, que se respeta si ya existe. */
export function meteringPlan(hostVar: string, portVar: string, coreCurrent?: string): Record<string, Record<string, string>> {
  return {
    "restore-drill": { [ERM_PASSWORD_VAR]: ermRef(ERM_DB_SERVICE, ERM_PASSWORD_VAR) },
    core: { ERM_DATABASE_URL: coreCurrent || ermUrlTemplate(hostVar, portVar) },
    controlplane: { ERM_DATABASE_URL: ermRef("core", "ERM_DATABASE_URL") },
  };
}

// ── Clasificación por cambios EFECTIVOS (docs/elephant-source/AUTONOMIA_DESPLIEGUES.md) ───────────────────────────
//
// Un despliegue no se vuelve extraordinario porque un comentario, un documento o una prueba mencionen un interruptor:
// solo cuenta el código que se ejecuta. Se descartan documentación, pruebas y e2e; en cada línea cambiada se quitan los
// comentarios (con las cadenas respetadas: lo que va dentro de una cadena sí cuenta). Ante la duda, cuenta como código.

/** Ficheros que no se ejecutan en el servicio: documentación, imágenes, pruebas, e2e y ejemplos de variables. */
const NON_EFFECTIVE = /(^|\/)(docs?|e2e|__tests__)\/|\.(md|mdx|txt|png|jpe?g|gif|svg|webp|ico|pdf)$|\.(test|spec|e2e)\.[cm]?[jt]sx?$|(^|\/)\.?env\.example$/i;
const HASH_COMMENTS = /(^|\/)(Caddyfile[^/]*|Dockerfile[^/]*|[^/]*\.(ya?ml|toml|sh|conf)|\.env[^/]*)$/i;

/** Línea sin comentarios. `lang` js (por defecto): //, /* *\/ y continuaciones de JSDoc; hash: #; html: <!-- -->. */
export function codeOfLine(line: string, lang: "js" | "hash" | "html" = "js"): string {
  if (lang === "html") return line.replace(/<!--[\s\S]*?(-->|$)/g, "");
  const t = line.trim();
  // Continuación de un bloque de comentario (JSDoc): solo cuenta lo que haya tras su cierre
  if (lang === "js" && (t.startsWith("*") || t.startsWith("/*"))) {
    const end = line.indexOf("*/");
    if (end < 0) return "";
    line = line.slice(end + 2);
  }
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      out += line.slice(i, i + 2);
      i++;
      continue;
    }
    if (quote) {
      out += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || (lang === "js" && c === "`")) {
      quote = c;
      out += c;
      continue;
    }
    if (lang === "hash" && c === "#") break;
    if (lang === "js" && c === "/" && line[i + 1] === "/") break;
    if (lang === "js" && c === "/" && line[i + 1] === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * Líneas añadidas o quitadas de un diff unificado, con su fichero y sin comentarios; sin los ficheros que no se
 * ejecutan. Un diff sin cabeceras (fragmento suelto) se trata como código.
 */
export function effectiveChangedLines(diff: string): Array<{ file: string; code: string; sign: "+" | "-" }> {
  const out: Array<{ file: string; code: string; sign: "+" | "-" }> = [];
  let file = "";
  for (const line of diff.split("\n")) {
    const h = /^diff --git a\/\S+ b\/(\S+)/.exec(line);
    if (h) {
      file = h[1];
      continue;
    }
    if (/^(\+\+\+|---) /.test(line)) continue;
    if (!/^[+-]/.test(line) || NON_EFFECTIVE.test(file)) continue;
    const lang = HASH_COMMENTS.test(file) ? "hash" : /\.html?$/i.test(file) ? "html" : "js";
    const code = codeOfLine(line.slice(1), lang);
    if (code.trim()) out.push({ file, code, sign: line[0] === "-" ? "-" : "+" });
  }
  return out;
}

/** Línea normalizada (sin espacios) para reconocer una línea movida sin cambios. */
const norm = (code: string) => code.replace(/\s+/g, "");

/**
 * Líneas que DEBILITAN una salvaguarda: una línea existente con el patrón que desaparece o cambia (quitada y no vuelta a
 * añadir idéntica en el mismo fichero). Añadir líneas nuevas con el patrón no debilita nada.
 */
export function weakenedLines(lines: Array<{ file: string; code: string; sign: "+" | "-" }>, re: RegExp): Array<{ file: string; code: string }> {
  const key = (l: { file: string; code: string }) => `${l.file}\u0000${norm(l.code)}`;
  const added = new Map<string, number>();
  for (const l of lines) if (l.sign === "+" && re.test(l.code)) added.set(key(l), (added.get(key(l)) ?? 0) + 1);
  const out: Array<{ file: string; code: string }> = [];
  for (const l of lines) {
    if (l.sign !== "-" || !re.test(l.code)) continue;
    const n = added.get(key(l)) ?? 0;
    if (n > 0) added.set(key(l), n - 1);
    else out.push(l);
  }
  return out;
}

/** Ficheros de configuración del CRM o la web donde un interruptor cuenta en cualquier parte del código (no solo leído). */
const EXTERNAL_CONFIG_FILES = /(^|\/)(\.env[^/]*|vite\.config\.[cm]?[jt]s|Dockerfile[^/]*|railway[^/]*\.(json|toml)|nixpacks\.toml|index\.html)$/i;
const ENV_READ = /(?:import\.meta\.env|process\.env|\benv)\s*(?:\.\s*|\[\s*["'`])([A-Z][A-Z0-9_]*)/g;

/**
 * Interruptores de funciones bloqueadas (cobros, autoservicio, Stripe, accesos de la pasarela) que un cambio del CRM o
 * de la web toca DE VERDAD: una lectura de variable en el código (`import.meta.env.X`, `process.env.X`, `env.X`) o
 * el nombre en un fichero de configuración (variables, compilación, imagen). Un comentario, una constante con un
 * nombre parecido (p. ej. `STRIPE_LIVE_PROVIDER`) o un texto no lo son. La pasarela (Caddyfile) ya es extraordinaria.
 */
export function externalLockedChanges(diff: string): string[] {
  const out = new Set<string>();
  const anywhere = new RegExp(EXTERNAL_LOCKED_SWITCHES.source, "g");
  for (const { file, code } of effectiveChangedLines(diff)) {
    if (EXTERNAL_CONFIG_FILES.test(file)) {
      for (const m of code.matchAll(anywhere)) out.add(`${file}: cambio en ${m[0]} — funciones bloqueadas`);
      continue;
    }
    for (const m of code.matchAll(ENV_READ)) if (EXTERNAL_LOCKED_SWITCHES.test(m[1])) out.add(`${file}: lectura de ${m[1]} — funciones bloqueadas`);
  }
  return Array.from(out);
}

/**
 * Interruptores del Core tocados en código efectivo: lecturas de la variable (`process.env.X`, `env.X`), su nombre exacto
 * como cadena (`"X"`) o su asignación (`X=...`). Un nombre parecido (`Metrics.LLM_TOKENS_INPUT`) o un texto que lo cite
 * (`"MAIL_MODE=off"`) no lo son.
 *  - quitar o cambiar una línea existente que lee un interruptor → extraordinario (puede encender o apagar algo);
 *  - añadir lecturas de un interruptor que YA existía en lo publicado → extraordinario (puede encender algo con él);
 *  - añadir un interruptor NUEVO (no existía en lo publicado) → ordinario: nace desactivado y activarlo exige su variable,
 *    que es una operación protegida aparte. Sin `existsInBase` se supone que existía (lo prudente).
 */
const LOCKED_NAMES = LOCKED_SWITCHES.source.slice(2, -2);
export const LOCKED_SWITCH_USE = new RegExp(`(?:process\\.env|\\benv)\\s*(?:\\.\\s*|\\[\\s*["'\`])${LOCKED_NAMES}\\b|["'\`]${LOCKED_NAMES}["'\`]|^\\s*(?:export\\s+)?${LOCKED_NAMES}\\s*=`);
export function coreLockedChanges(diff: string, opts: { existsInBase?: (name: string) => boolean } = {}): string[] {
  const out = new Set<string>();
  const lines = effectiveChangedLines(diff);
  const name = (m: RegExpMatchArray) => m[1] ?? m[2] ?? m[3];
  for (const { file, code } of weakenedLines(lines, LOCKED_SWITCH_USE)) out.add(`${file ? `${file}: ` : ""}cambio en ${name(code.match(LOCKED_SWITCH_USE)!)} — funciones bloqueadas`);
  const all = new RegExp(LOCKED_SWITCH_USE.source, "g");
  for (const { file, code, sign } of lines) {
    if (sign !== "+") continue;
    for (const m of code.matchAll(all)) {
      const brandNew = opts.existsInBase ? !opts.existsInBase(name(m)) : false;
      if (!brandNew) out.add(`${file ? `${file}: ` : ""}cambio en ${name(m)} — funciones bloqueadas`);
    }
  }
  return Array.from(out);
}

/**
 * Commit del CRM sellado en cada despliegue (se sirve como fichero estático): tras publicar se comprueba que el dominio
 * REAL sirve ese commit; si no, vuelta atrás.
 */
export const CRM_VERSION_FILE = "public/version.txt";
export const CRM_VERSION_URL: Record<string, { url: string; auth?: boolean }> = {
  live: { url: "https://elephant-source-crm-live.up.railway.app/version.txt", auth: true },
  production: { url: "https://admin.bigelephant.es/version.txt" },
};

// ── Puntos críticos sin variables de entorno: cobros, autorización, seguridad y borrados ───────────────────────────
//
// Un cambio real en estas piezas es extraordinario aunque no toque ningún interruptor. Se protege la ENVOLVENTE (lo que
// decide si se cobra de verdad, quién entra y qué se borra), no cada línea de una funcionalidad: los flujos de Checkout,
// compras o suscripciones siguen siendo ordinarios porque en live los cobros dependen de esta envolvente y de sus
// interruptores, que sí están protegidos.

/** Ficheros del Core cuyo cambio (fuera de las pruebas) exige el procedimiento protegido. */
export const CRITICAL_PATHS: Array<{ re: RegExp; why: string }> = [
  // Cobros: modo live/test, claves, interruptores, política fiscal, firma de webhooks y quién puede pagar
  { re: /^server\/stripe\/(config|liveReadiness|webhook|eligibility)\.ts$/, why: "cobros: modo, claves, firma de webhooks o elegibilidad" },
  // Autorización: tokens y permisos del plano de control, operadores, MFA, sesiones y roles
  { re: /^server\/controlPlane\/(auth|operatorAuth|operatorRoles|operatorMfaKeys)\.ts$/, why: "autorización del plano de control y operadores" },
  { re: /^server\/(authGuard|localAuth|passwordReset)\.ts$/, why: "autenticación y sesiones" },
  { re: /^server\/_core\/(centralAuth|expressAuth|oauth|rbac|cookies|loginThrottle|companyOwner)\.ts$/, why: "autenticación, roles o sesiones" },
  // Canal interno firmado plano de control → Core (las acciones que transporta son funcionalidad ordinaria)
  { re: /^server\/_core\/opsAccess\/(token|router)\.ts$/, why: "canal firmado de acceso de operaciones" },
  // Seguridad: bóveda y cifrado de credenciales (el catálogo y la salud de las integraciones son ordinarios), claves del
  // registro, guardas de endpoints públicos y saneado
  { re: /^server\/_core\/credentials\/(vault|runtime|cache|legacyFields|legacyMigration)\.ts$/, why: "bóveda y cifrado de credenciales" },
  { re: /^server\/_core\/tenantRegistry\/crypto\.ts$/, why: "cifrado del registro de empresas" },
  { re: /^server\/_core\/(publicEndpointGuards|safeRedirect|htmlSanitize|requestOrigin)\.ts$/, why: "guardas de seguridad" },
  { re: /(^|\/)\.gitleaks[^/]*$/, why: "control de secretos" },
];

/**
 * Cambios efectivos de código que son extraordinarios estén donde estén (sin comentarios ni pruebas):
 *  - borrados destructivos (DROP, TRUNCATE, DELETE FROM, borrado de bases o de empresas, borrado recursivo);
 *  - verificación de firmas y modo live de Stripe;
 *  - RETIRAR una comprobación de autorización (añadir una ruta con un permiso existente es ordinario).
 */
export const CRITICAL_CODE: Array<{ re: RegExp; why: string; destructive?: boolean }> = [
  // Sentencias SQL destructivas. TRUNCATE se reconoce por separado: en minúsculas coincide con la clase CSS `truncate` de Tailwind
  // (p. ej. `truncate text-xs`), que no borra nada; ver server/clasificacionEfectiva.test.ts.
  { re: /\b(DROP\s+(TABLE|DATABASE|SCHEMA|USER)|DELETE\s+FROM)\b/i, why: "operación destructiva de datos", destructive: true },
  // TRUNCATE TABLE <tabla>, en cualquier combinación de mayúsculas
  { re: /\bTRUNCATE\s+TABLE\s+[`"\w]/i, why: "operación destructiva de datos", destructive: true },
  // TRUNCATE <tabla> en mayúsculas (SQL; la clase CSS es siempre minúscula)
  { re: /\bTRUNCATE\s+[`"]?[A-Za-z_]\w*/, why: "operación destructiva de datos", destructive: true },
  // truncate <tabla> en minúsculas: solo si lo que sigue es un identificador simple. Una clase de utilidad (`truncate text-xs`,
  // `truncate flex-1`, `truncate block`) lleva guion, dos puntos, corchetes o es una palabra de utilidad conocida.
  { re: /\btruncate\s+(?!(?:block|inline|flex|grid|hidden|relative|absolute|static|fixed|sticky|italic|underline|uppercase|lowercase|capitalize|border|rounded|shadow|container|transition|group|peer|font|text|leading|tracking|min|max|w|h|p|m|px|py|mx|my|gap|space|items|justify|self|overflow|whitespace|break)\b)[`"]?[a-z_]\w*[`"]?(?![\w:\/\[.-])/, why: "operación destructiva de datos", destructive: true },
  { re: /\b(dropDatabase|deleteTenant\w*|purgeTenant\w*)\s*\(|rmSync\s*\([^)]*recursive/, why: "borrado de bases, empresas o ficheros", destructive: true },
  { re: /\b(sk|rk)_live_/, why: "clave live de Stripe en el código" },
];

/**
 * Salvaguardas de cobro (firma de webhooks, separación entre live y pruebas): quitarlas o cambiarlas es extraordinario;
 * añadir comprobaciones nuevas (p. ej. assertModeObject en una operación nueva) no debilita nada y es ordinario.
 */
export const STRIPE_SAFEGUARDS = /\b(constructEvent|generateTestHeaderString|assertModeObject|livemode)\b/;

/**
 * Comprobaciones de autorización de un fichero (permiso exacto incluido). Que una desaparezca, o cambie de permiso, es
 * extraordinario; moverla o añadir otras iguales, no.
 */
const AUTH_CHECK = /\b(?:requireScope|requireRole|requireOperator\w*)\s*\([^)]*\)|\b(?:protectedProcedure|adminProcedure)\b|ctx\.user\.role\s*[!=]==?\s*["'`][^"'`]+["'`]/g;

/**
 * Código destructivo que SOLO se ejecuta mediante una acción protegida con aprobación (no al arrancar ni al publicar):
 * desplegarlo no borra nada, así que su presencia en el historial no convierte cada publicación posterior en
 * extraordinaria. La protección está en la ejecución: `purge-test-companies --apply` solo lo lanza la acción
 * `purgar-empresas-prueba` (entorno con aprobación), y server/publicacionContinua.test.ts exige que solo esa orden
 * importe el módulo. Las demás reglas críticas (claves live, autorización, Stripe) se siguen aplicando.
 */
export const APPROVAL_GATED_CODE: RegExp[] = [/^server\/_core\/ops\/purgeTestCompanies\.ts$/];

export function criticalChanges(files: string[], diff: string): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (NON_EFFECTIVE.test(f)) continue;
    const hit = CRITICAL_PATHS.find((p) => p.re.test(f));
    if (hit) out.add(`${f} — ${hit.why}`);
  }
  // Comprobaciones de autorización por fichero: quitadas frente a añadidas (con su permiso exacto)
  const auth = new Map<string, Map<string, number>>();
  let file = "";
  for (const line of diff.split("\n")) {
    const h = /^diff --git a\/\S+ b\/(\S+)/.exec(line);
    if (h) {
      file = h[1];
      continue;
    }
    if (/^(\+\+\+|---) /.test(line) || !/^[+-]/.test(line) || NON_EFFECTIVE.test(file)) continue;
    const code = codeOfLine(line.slice(1), HASH_COMMENTS.test(file) ? "hash" : "js");
    // Un borrado solo cuenta si se AÑADE fuera del código que exige una acción protegida (retirarlo no borra nada)
    const skipDestructive = line[0] === "-" || APPROVAL_GATED_CODE.some((r) => r.test(file));
    for (const c of CRITICAL_CODE) if (c.re.test(code) && !(skipDestructive && c.destructive)) out.add(`${file ? `${file}: ` : ""}${c.why}`);
    const counts = auth.get(file) ?? new Map<string, number>();
    for (const m of code.matchAll(AUTH_CHECK)) {
      const k = m[0].replace(/\s+/g, "");
      counts.set(k, (counts.get(k) ?? 0) + (line[0] === "-" ? 1 : -1));
    }
    auth.set(file, counts);
  }
  for (const [f, counts] of Array.from(auth.entries()))
    for (const [k, n] of Array.from(counts.entries())) if (n > 0) out.add(`${f ? `${f}: ` : ""}se retira una comprobación de autorización (${k.slice(0, 60)})`);
  for (const { file: f } of weakenedLines(effectiveChangedLines(diff), STRIPE_SAFEGUARDS)) out.add(`${f ? `${f}: ` : ""}cobros: se quita o cambia una salvaguarda de Stripe (firma de webhooks o modo live)`);
  return Array.from(out);
}

/**
 * Canal del Core con el plano de control (`/cp/v1/commerce`): catálogo de Elephant Connect en el panel, compra,
 * desistimiento y soporte. Sin `CP_COMMERCE_URL` y `CP_COMMERCE_TOKEN` en `core`, «Amplía tu empresa» no puede
 * consultar el catálogo publicado.
 *
 * El token del Core es propio y mínimo: una entrada `core-commerce` en `controlplane.CP_TOKENS` (solo su hash) con
 * los ámbitos del Core. La lista existente se conserva entera: se lee, se añade o sustituye solo `core-commerce` y se
 * escribe. Repetirlo con el canal ya correcto no cambia nada. Nunca toca `CP_COMMERCE_PURCHASES_ENABLED`: abrir la
 * compra en línea es otra decisión.
 */
export const CORE_COMMERCE_TOKEN_ID = "core-commerce";
export const CORE_COMMERCE_SCOPES = ["commerce:purchase", "commerce:withdrawal", "commerce:support"] as const;
export const coreCommerceUrlRef = (port: string) => `http://\${{controlplane.RAILWAY_PRIVATE_DOMAIN}}:${port}`;

export interface CommerceChannelStatus {
  url: string | null;
  tokenDefined: boolean;
  /** Id de la entrada de CP_TOKENS que acepta el token del Core (null: ninguna). */
  acceptedBy: string | null;
  scopes: string[];
  missingScopes: string[];
  purchasesEnabled: boolean;
}

export interface CommerceChannelPlan {
  status: CommerceChannelStatus;
  /** CP_TOKENS nuevo (JSON) o null si no cambia. */
  cpTokens: string | null;
  /** Variables de core que cambian (el token se marca como `generate`: lo crea quien aplica el plan). */
  core: Array<{ name: string; value?: string; generate?: true }>;
  problems: string[];
}

type TokenEntry = { id?: unknown; sha256?: unknown; scopes?: unknown };

/**
 * Qué hace falta para que el Core hable con el plano de control. `raw` son las variables SIN resolver (para ver las
 * referencias) y `coreToken` el valor efectivo del token del Core (solo se usa su hash; nunca se devuelve).
 * `newTokenSha256` es el hash del token que se pondría si hay que crearlo.
 */
export function commerceChannelPlan(raw: { controlplane: Record<string, string>; core: Record<string, string> }, o: { newTokenSha256: string }): CommerceChannelPlan {
  const problems: string[] = [];
  const cp = raw.controlplane;
  const core = raw.core;
  const port = (cp.PORT ?? cp.CP_PORT ?? "4100").trim();
  const wantUrl = coreCommerceUrlRef(port);
  let entries: TokenEntry[] = [];
  const rawTokens = (cp.CP_TOKENS ?? "").trim();
  if (!rawTokens) problems.push("controlplane no tiene CP_TOKENS: el plano de control no arrancaría sin él; no se toca");
  else if (/\$\{\{/.test(rawTokens)) problems.push("CP_TOKENS es una referencia a otra variable: no se reescribe desde aquí");
  else {
    try {
      const parsed = JSON.parse(rawTokens);
      if (!Array.isArray(parsed)) problems.push("CP_TOKENS no es una lista JSON: no se toca");
      else entries = parsed as TokenEntry[];
    } catch {
      problems.push("CP_TOKENS no es JSON válido: no se toca");
    }
  }
  const coreToken = (core.CP_COMMERCE_TOKEN ?? "").trim();
  const coreHash = coreToken && !/\$\{\{/.test(coreToken) ? createHash("sha256").update(coreToken).digest("hex") : null;
  const accepted = coreHash ? entries.find((e) => e && e.sha256 === coreHash) : undefined;
  const scopes = Array.isArray(accepted?.scopes) ? (accepted!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
  const missingScopes = accepted ? CORE_COMMERCE_SCOPES.filter((s) => !scopes.includes(s)) : [...CORE_COMMERCE_SCOPES];
  const url = (core.CP_COMMERCE_URL ?? "").trim() || null;
  const status: CommerceChannelStatus = {
    url,
    tokenDefined: !!coreToken,
    acceptedBy: accepted && typeof accepted.id === "string" ? accepted.id : null,
    scopes,
    missingScopes,
    purchasesEnabled: cp.CP_COMMERCE_PURCHASES_ENABLED === "1",
  };
  const plan: CommerceChannelPlan = { status, cpTokens: null, core: [], problems };
  if (problems.length) return plan;
  // Un token del Core aceptado por OTRA entrada con todos los ámbitos (p. ej. un token de arranque) no se toca. Si a esa
  // entrada le faltan ámbitos (incidente de live, 12/12/2026: «core-desistimiento» sin commerce:purchase, y el catálogo del
  // panel devolvía 403), el Core pasa a un token propio «core-commerce» con la unión de los ámbitos que ya tenía y los del
  // canal; la entrada antigua se conserva entera (otros usuarios de ese token no se ven afectados).
  if (accepted && status.acceptedBy === CORE_COMMERCE_TOKEN_ID && !missingScopes.length) {
    // canal correcto: solo puede faltar la URL
  } else if (!accepted || missingScopes.length) {
    if (!/^[a-f0-9]{64}$/.test(o.newTokenSha256)) problems.push("hash del token nuevo no válido");
    else {
      const kept = entries.filter((e) => !(e && e.id === CORE_COMMERCE_TOKEN_ID));
      const union = Array.from(new Set<string>([...CORE_COMMERCE_SCOPES, ...(accepted && status.acceptedBy !== CORE_COMMERCE_TOKEN_ID ? scopes : [])]));
      plan.cpTokens = JSON.stringify([...kept, { id: CORE_COMMERCE_TOKEN_ID, sha256: o.newTokenSha256, scopes: union }]);
      plan.core.push({ name: "CP_COMMERCE_TOKEN", generate: true });
    }
  }
  if (url !== wantUrl) plan.core.push({ name: "CP_COMMERCE_URL", value: wantUrl });
  return plan;
}

/**
 * Espera de una publicación con `railway up`: se sigue SU despliegue (el no nativo cuyo mensaje es el de la subida,
 * `-m "<repo> <commit>"`), no «el último del servicio». Un despliegue nativo posterior (una fusión que llega mientras
 * tanto y espera a su CI) ya no hace que la espera se agote ni que se vuelva atrás lo que sí se publicó bien
 * (incidente del 10/11/2026: f0bde492 sano, deshecho por el despliegue nativo de be0fb32b).
 *
 * `nodes`: despliegues del servicio, del más reciente al más antiguo. `after`: el último que había antes de subir.
 *  - pending: aún no aparece el propio o no ha terminado;
 *  - done: el propio terminó (SUCCESS, FAILED, CRASHED…);
 *  - superseded: el propio quedó REMOVED porque llegó otro posterior; NO es un fallo del propio y no se vuelve atrás
 *    (lo que sirve el servicio es ya responsabilidad de ese despliegue posterior).
 *
 * Lo mismo vale para las demás órdenes que crean un despliegue (vuelta atrás, redespliegue de la misma imagen): cada una
 * espera al suyo (`OwnDeployTarget`), nunca al último del servicio.
 */
export type OwnDeployState = { state: "pending"; id: string | null } | { state: "done"; id: string; status: string } | { state: "superseded"; id: string; by: string };
/**
 * Cómo se reconoce el despliegue propio de una orden:
 *  - mark: subida con `railway up -m <mark>` (no nativa);
 *  - id: la orden devolvió el identificador (redespliegue de la misma imagen, despliegue de la instancia);
 *  - rollbackOf: vuelta atrás a un despliegue anterior. Railway no devuelve el identificador: crea uno nuevo con
 *    `reason: "rollback"` que copia el origen del destino (commit, mensaje de la subida, imagen). `rollbackOf` son los
 *    metadatos del destino (null si no se conocen: vale cualquier vuelta atrás nueva);
 *  - first: no hay cómo distinguirlo; se toma el primero que apareció tras el punto de partida (nunca «el último»).
 */
export type OwnDeployTarget = { mark: string } | { id: string } | { rollbackOf: unknown } | { first: true };
const DEPLOY_FINAL = new Set(["SUCCESS", "FAILED", "CRASHED", "REMOVED", "SKIPPED"]);
const ROLLBACK_ORIGIN_KEYS = ["commitHash", "cliMessage", "imageDigest"] as const;
/** ¿Es `meta` una vuelta atrás al despliegue de metadatos `target`? Ningún dato de origen común puede contradecirse. */
export function isRollbackOf(meta: unknown, target: unknown): boolean {
  if (!meta || typeof meta !== "object" || (meta as { reason?: unknown }).reason !== "rollback") return false;
  if (!target || typeof target !== "object") return true;
  const m = meta as Record<string, unknown>;
  const t = target as Record<string, unknown>;
  return ROLLBACK_ORIGIN_KEYS.every((k) => typeof m[k] !== "string" || typeof t[k] !== "string" || m[k] === t[k]);
}
export function ownDeployState(nodes: ReadonlyArray<{ id: string; status: string; meta: unknown }>, o: { after: string | null } & OwnDeployTarget): OwnDeployState {
  let pool: ReadonlyArray<{ id: string; status: string; meta: unknown }>;
  let isOwn: (n: { id: string; meta: unknown }) => boolean;
  const cut = o.after ? nodes.findIndex((n) => n.id === o.after) : -1;
  if ("id" in o) {
    // Con identificador no hace falta el punto de partida
    pool = nodes;
    isOwn = (n) => n.id === o.id;
  } else {
    // Sin el punto de partida entre los consultados no se puede saber qué es nuevo: se sigue esperando
    if (o.after && cut < 0) return { state: "pending", id: null };
    pool = cut >= 0 ? nodes.slice(0, cut) : nodes.slice();
    if ("mark" in o) isOwn = (n) => !isNativeDeploy(n.meta) && (n.meta as { reason?: unknown } | null)?.reason !== "rollback" && JSON.stringify(n.meta ?? {}).includes(o.mark);
    else if ("rollbackOf" in o) isOwn = (n) => isRollbackOf(n.meta, o.rollbackOf);
    else isOwn = () => true;
  }
  // El propio: el más antiguo de los candidatos
  let ownIdx = -1;
  for (let i = pool.length - 1; i >= 0; i--) {
    if (isOwn(pool[i])) {
      ownIdx = i;
      break;
    }
  }
  if (ownIdx < 0) return { state: "pending", id: null };
  const own = pool[ownIdx];
  if (!DEPLOY_FINAL.has(own.status)) return { state: "pending", id: own.id };
  if (own.status === "REMOVED") {
    if (ownIdx > 0) return { state: "superseded", id: own.id, by: pool[ownIdx - 1].id };
    // También lo sustituye uno creado ANTES que él pero después del punto de partida (un nativo que esperaba a su CI y
    // se activó más tarde): está activo o en curso mientras el propio ya está retirado
    if (cut > 0) {
      const earlier = nodes.slice(1, cut).find((n) => n.id !== own.id && (n.status === "SUCCESS" || !DEPLOY_FINAL.has(n.status)));
      if (earlier) return { state: "superseded", id: own.id, by: earlier.id };
    }
  }
  return { state: "done", id: own.id, status: own.status };
}

// ── Fin real de una orden de restore-drill ──────────────────────────────────────────────────────────────────────────
// Railway da el despliegue por SUCCESS al arrancar el contenedor (reinicio NEVER), no al terminar la orden: el 21/11 una
// verificación de 16 GB se mató a los 54 s al devolver el reposo. Las órdenes largas imprimen «FIN-ORDEN codigo=N» al final.

/** Órdenes del drill que pueden tardar minutos y por tanto se esperan hasta su marca de fin. */
export const DRILL_WAITS_FOR_END = /^node dist-cp\/backup-job\.js (?:verify-files|purge-test-companies|studio-import|conciliacion-pagos|payment-recovery|knowledge-usage|migrate-tenants|verify-tenant-schema|restore-tenant|pre-migration-copies|diagnostico-economico)\b/;
export const DRILL_END_TIMEOUT_MS = 45 * 60_000;

/** Código de salida de la ÚLTIMA marca «FIN-ORDEN codigo=N» (solo al principio de línea); null si aún no hay. */
export function parseFinOrden(out: string): number | null {
  let code: number | null = null;
  for (const m of out.matchAll(/^FIN-ORDEN codigo=(-?\d+)[ \t]*$/gm)) code = Number(m[1]);
  return code;
}

export type DrillEnd = { state: "done"; code: number; out: string } | { state: "timeout"; out: string };

/** Consulta el registro hasta ver la marca de fin; agotado el límite NO da nada por terminado. */
export async function waitForFinOrden(
  fetchLogs: () => Promise<string>,
  o: { timeoutMs?: number; intervalMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<DrillEnd> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = o.timeoutMs ?? DRILL_END_TIMEOUT_MS;
  const t0 = now();
  let out = "";
  for (;;) {
    try {
      out = await fetchLogs();
    } catch {
      /* el registro puede tardar o fallar de forma transitoria: se vuelve a consultar */
    }
    const code = parseFinOrden(out);
    if (code !== null) return { state: "done", code, out };
    if (now() - t0 >= timeoutMs) return { state: "timeout", out };
    await sleep(o.intervalMs ?? 15_000);
  }
}

export interface VerifyFilesCheck {
  ok: boolean;
  files: number;
  bytes: number;
  failures: number;
  digest: string;
  problems: string[];
}

/**
 * Comprueba la salida de `verify-files` sin fiarse del resumen: recuenta las líneas por objeto, suma los bytes verificados, cuenta
 * los fallos y recalcula el digest (sha256 de las líneas `clave:sha256` ordenadas). Un registro incompleto o incoherente NO es ok.
 */
export function checkVerifyFilesOutput(out: string): VerifyFilesCheck {
  const problems: string[] = [];
  const summaries = [...out.matchAll(/^VERIFY-FICHEROS RESUMEN empresa=(\S+) origen=(\S+) ficheros=(\d+) bytes=(\d+) fallos=(\d+) digest=([0-9a-f]{64})[ \t]*$/gm)];
  const entries = [...out.matchAll(/^VERIFY-FICHEROS ENTRADA\t(ok|fallo)\t(\d+)\t([0-9a-f]{64})\t([^\r\n]*)$/gm)].map((m) => ({ ok: m[1] === "ok", bytes: Number(m[2]), sha: m[3], key: m[4] }));
  const end = parseFinOrden(out);
  if (end === null) problems.push("falta la marca FIN-ORDEN: la orden no terminó");
  else if (end !== 0) problems.push(`la orden terminó con código ${end}`);
  if (summaries.length !== 1) problems.push(summaries.length ? "hay más de un resumen" : "falta el resumen");
  const s = summaries[0];
  const files = s ? Number(s[3]) : 0;
  const bytes = s ? Number(s[4]) : 0;
  const failures = s ? Number(s[5]) : 0;
  const digest = s ? s[6] : "";
  if (s) {
    if (entries.length !== files) problems.push(`el resumen declara ${files} objetos y hay ${entries.length} líneas`);
    if (new Set(entries.map((e) => e.key)).size !== entries.length) problems.push("hay claves repetidas");
    const okBytes = entries.filter((e) => e.ok).reduce((a, e) => a + e.bytes, 0);
    if (okBytes !== bytes) problems.push(`los bytes verificados suman ${okBytes} y el resumen dice ${bytes}`);
    const bad = entries.filter((e) => !e.ok).length;
    if (bad !== failures) problems.push(`el resumen declara ${failures} fallos y hay ${bad} objetos con fallo`);
    if (failures !== 0) problems.push(`${failures} objetos no verificados`);
    const again = createHash("sha256").update([...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((e) => `${e.key}:${e.sha}`).join("\n")).digest("hex");
    if (again !== digest) problems.push("el digest no coincide con las líneas por objeto");
  }
  return { ok: problems.length === 0, files, bytes, failures, digest, problems };
}

/**
 * Interruptor de la recuperación de pagos (variable PAYMENT_RECOVERY_TENANTS del servicio core), empresa a empresa: el
 * resto de la lista se conserva tal cual, nunca se escribe «*» y en production solo se puede activar la empresa del piloto. Desactivar no toca
 * ningún dato: los avisos y efectos pendientes se quedan en la base de la empresa.
 */
export const PAYMENT_RECOVERY_VAR = "PAYMENT_RECOVERY_TENANTS";
export function paymentRecoveryPlan(env: string, current: string, o: { action: "activar" | "desactivar"; tenant: string }): { problems: string[]; value: string; change: boolean } {
  const list = current.split(",").map((s) => s.trim()).filter(Boolean);
  const problems: string[] = [];
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(o.tenant)) problems.push("indica UNA empresa (identificador exacto; nunca una lista ni «*»)");
  if (o.action === "activar" && env !== "live" && !(env === "production" && o.tenant === "big-elephant")) problems.push(`en esta versión la recuperación de ${o.tenant} no se activa en ${env}`);
  if (list.includes("*")) problems.push(`${PAYMENT_RECOVERY_VAR} contiene «*»: no se puede gestionar por empresa; corrígelo a mano`);
  const next = o.action === "activar" ? (list.includes(o.tenant) ? list : [...list, o.tenant]) : list.filter((t) => t !== o.tenant);
  return { problems, value: next.join(","), change: next.join(",") !== list.join(",") };
}
