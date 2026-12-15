/**
 * «Comprobar cookies»: escenarios, resultado y reconocimiento de integraciones (lógica pura). El informe solo guarda lo
 * necesario para el diagnóstico: nombres de cookies, dominios, duración y host de cada petición; nunca valores ni
 * parámetros de las direcciones.
 */
export const AUDIT_SCENARIOS = [
  { id: "antes", label: "Antes de decidir" },
  { id: "rechazar", label: "Rechazar lo opcional" },
  { id: "analitica", label: "Aceptar solo analítica" },
  { id: "publicidad", label: "Aceptar solo publicidad" },
  { id: "retirar", label: "Retirar un permiso concedido" },
] as const;
export type AuditScenarioId = (typeof AUDIT_SCENARIOS)[number]["id"];

export interface AuditCookie {
  name: string;
  domain: string;
  /** Días que dura, o null si se borra al cerrar el navegador */
  days: number | null;
  thirdParty: boolean;
  integration: string | null;
}

export interface AuditRequest {
  host: string;
  /** Primer tramo de la ruta, sin parámetros */
  path: string;
  integration: string | null;
  count: number;
  /** Envío de datos que la comprobación registró y no dejó salir */
  blocked: boolean;
}

export interface AuditScenario {
  id: AuditScenarioId;
  status: "medido" | "no-aplica" | "incompleto";
  notes: string[];
  cookies: AuditCookie[];
  requests: AuditRequest[];
}

export interface AuditReport {
  host: string;
  startedAt: number;
  finishedAt: number;
  pages: string[];
  scenarios: AuditScenario[];
  limits: string[];
}

export const AUDIT_LIMITS = [
  "Los envíos de datos a Google y Meta se registran y se cortan: la prueba no suma visitas ni conversiones, y no se ven las cookies que el proveedor pondría al recibirlos.",
  "No se ven las cookies de proveedores que el navegador de prueba no llega a cargar, ni lo que solo ocurre al pulsar un vídeo, un mapa o un formulario.",
  "Se miden como mucho cinco páginas públicas. No se inicia sesión ni se compra nada.",
  "Una cookie guardada y una petición de red son cosas distintas: puede haber peticiones a terceros sin ninguna cookie.",
];

const HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)google-analytics\.com$|(^|\.)analytics\.google\.com$/, "Google Analytics"],
  [/(^|\.)googletagmanager\.com$/, "Google Tag (Analytics)"],
  [/(^|\.)doubleclick\.net$|(^|\.)googleadservices\.com$|(^|\.)googlesyndication\.com$/, "Google Ads"],
  [/(^|\.)facebook\.(com|net)$/, "Meta"],
  [/^maps\.|(^|\.)maps\.gstatic\.com$/, "Google Maps"],
  [/^fonts\.(googleapis|gstatic)\.com$/, "Google Fonts"],
  [/(^|\.)youtube(-nocookie)?\.com$|(^|\.)ytimg\.com$|(^|\.)googlevideo\.com$/, "YouTube"],
  [/(^|\.)vimeo\.com$|(^|\.)vimeocdn\.com$/, "Vimeo"],
  [/(^|\.)openstreetmap\.org$/, "OpenStreetMap"],
  [/^challenges\.cloudflare\.com$/, "Cloudflare Turnstile"],
  [/(^|\.)stripe\.(com|network)$/, "Stripe"],
];

export function requestIntegration(host: string, path: string): string | null {
  if (path.startsWith("/api/meta-capi")) return "Meta (desde el servidor)";
  if (/(^|\.)google\.com$/.test(host) && path.startsWith("/maps")) return "Google Maps";
  return HOSTS.find(([re]) => re.test(host))?.[1] ?? null;
}

const COOKIES: Array<[RegExp, string]> = [
  [/^_ga($|_)|^_gid$|^_gat($|_)/, "Google Analytics"],
  [/^_fb[pc]$/, "Meta"],
  [/^_gcl_/, "Google Ads"],
  [/^__cf|^_cf/, "Cloudflare"],
  [/^vuid$/, "Vimeo"],
  [/^YSC$|^VISITOR_/, "YouTube"],
  [/^NID$/, "Google"],
  [/^__stripe_/, "Stripe"],
];

export const cookieIntegration = (name: string) => COOKIES.find(([re]) => re.test(name))?.[1] ?? null;

/** Envíos de datos a un proveedor: se registran y no se dejan salir. */
export function isDataSubmission(host: string, path: string): boolean {
  if (path.startsWith("/api/meta-capi")) return true;
  if (/(^|\.)google-analytics\.com$|(^|\.)analytics\.google\.com$|(^|\.)doubleclick\.net$/.test(host)) return true;
  if (/(^|\.)facebook\.com$/.test(host) && /^\/(tr|privacy_sandbox)/.test(path)) return true;
  return /(^|\.)google\.[a-z.]+$/.test(host) && /^\/(ccm|pagead|g\/collect|measurement)/.test(path);
}

export const sameSite = (cookieDomain: string, host: string) => {
  const d = cookieDomain.replace(/^\./, "").toLowerCase();
  return host === d || host.endsWith(`.${d}`);
};

export function cookieDays(expires: number, now: number): number | null {
  return expires > 0 ? Math.max(0, Math.round(((expires * 1000 - now) / 86_400_000) * 10) / 10) : null;
}
