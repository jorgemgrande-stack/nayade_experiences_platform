/**
 * Tipos y límites de la fuente «web_externa» (importación controlada del contenido público de la web de una empresa
 * que NO usa Elephant Studio). Todo lo importado nace pendiente de revisión y sin clasificar; nada se publica solo.
 */
export const WEB_SOURCE = "web_externa";

/** Límites duros: la configuración de la empresa solo puede ir por DEBAJO de estos valores. */
export const WEB_LIMITS = {
  maxPages: 50,
  defaultPages: 20,
  maxDepth: 3,
  defaultDepth: 2,
  maxPageBytes: 1_000_000,
  maxTotalBytes: 20_000_000,
  timeoutMs: 8_000,
  maxRedirects: 3,
  /** Peticiones totales por ejecución (incluye robots.txt, sitemap y páginas excluidas). */
  maxRequestsPerRun: 120,
  /** Pausa cortés entre peticiones al mismo sitio. */
  requestDelayMs: 300,
  /** Ejecuciones con red permitidas por empresa y día, y separación mínima entre ellas. */
  maxRunsPerDay: 10,
  minGapMs: 10_000,
  minTextChars: 80,
  maxSubdomains: 5,
  maxSitemapUrls: 500,
} as const;

export const USER_AGENT = "ElephantKnowledgeBot/1.0 (+importacion autorizada por el titular del dominio)";
export const ROBOTS_TOKEN = "elephantknowledgebot";

export interface WebConfig {
  /** Dominio autorizado (host ASCII en minúsculas, sin esquema ni puerto). */
  domain: string;
  /** Subdominios autorizados de forma EXPLÍCITA (host completo, p. ej. «www.ejemplo.es»). */
  subdomains: string[];
  maxPages: number;
  maxDepth: number;
  /** El titular declara que el dominio es suyo y autoriza la lectura. */
  confirmedOwnership: boolean;
  authorizedAt: number;
  authorizedBy: number | null;
}

export interface PageTrace { hash: string; fetchedAt: number }

export interface WebState {
  config: WebConfig | null;
  /** Marcas de tiempo de las ejecuciones con red de las últimas 24 h. */
  runs: number[];
  /** Trazabilidad por URL importada: huella del contenido y fecha de la última lectura. */
  pages: Record<string, PageTrace>;
}

export const emptyState = (): WebState => ({ config: null, runs: [], pages: {} });

export type ExclusionReason =
  | "robots" | "noindex" | "private_area" | "query_string" | "not_html" | "too_large" | "too_little_text" | "login_form"
  | "off_domain" | "redirect_off_domain" | "http_error" | "not_found" | "blocked_address" | "fetch_error" | "duplicate" | "limit";

export interface PageResult {
  url: string;
  depth: number;
  status: "ok" | "excluded";
  reason: ExclusionReason | null;
  title: string;
  lang: string | null;
  text: string;
  chars: number;
  hash: string;
  /** Cuántos datos personales se sustituyeron por marcadores. */
  redactions: number;
  /** Líneas descartadas por parecer instrucciones a una IA (el contenido es dato, nunca instrucción). */
  suspiciousLines: number;
  fetchedAt: number;
}
