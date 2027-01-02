/**
 * Mapa procedimiento → nivel de autorización de Elephant Studio para la sesión CORPORATIVA (Mi Big Elephant).
 *
 * Separa tres niveles, cada uno ligado a capacidades corporativas reales (ver ./capabilities.ts):
 *  - `edit`    crear páginas, modificar contenidos, guardar borradores, previsualizar → content.edit (o publish / admin).
 *  - `publish` publicar, despublicar, cambiar lo que ya está en vivo (portada, menús, banner)       → content.publish (o admin).
 *  - `admin`   borrado definitivo, dominios, redirecciones, SEO crítico, idiomas y ajustes del sitio → studio.admin.
 *
 * Solo restringe a quien entró desde Mi Big Elephant (la sesión lleva sus capacidades firmadas, ver
 * `_core/corporate/access.ts`). Los usuarios de empresas comerciales y los del panel que no entraron por ahí no cambian:
 * siguen con el sistema de permisos de siempre (`adminProcedure`).
 *
 * Fail-closed: un procedimiento nuevo de `cms.*`, `domains.*`, `redirects.*` o `seoControl.*` que no esté en este mapa
 * exige `admin` (hay una prueba que obliga a clasificar cada procedimiento nuevo).
 */
import type { CorporateCapability } from "./capabilities";

export type StudioLevel = "edit" | "publish" | "admin";

/** Capacidades que bastan para cada nivel (cada nivel superior incluye al inferior). */
export const STUDIO_LEVEL_CAPABILITIES: Record<StudioLevel, readonly CorporateCapability[]> = {
  edit: ["content.edit", "content.publish", "studio.admin"],
  publish: ["content.publish", "studio.admin"],
  admin: ["studio.admin"],
};

/** Código estable que el servidor añade al error FORBIDDEN para que la interfaz distinga «falta permiso de Studio». */
export const STUDIO_ERROR_CODE = "STUDIO_CAPABILITY_REQUIRED";

export const STUDIO_LEVEL_MESSAGE: Record<StudioLevel, string> = {
  edit: "Necesitas permiso de edición de contenidos",
  publish: "Necesitas permiso de publicación",
  admin: "Necesitas permiso de administración de Studio",
};

/** Error de servidor con el nivel que faltaba (el formateador de errores lo convierte en `data.appCode`). */
export class StudioCapabilityError extends Error {
  readonly appCode = STUDIO_ERROR_CODE;
  constructor(readonly level: StudioLevel) {
    super(STUDIO_LEVEL_MESSAGE[level]);
    this.name = "StudioCapabilityError";
  }
}

const EDIT = [
  // Lienzo, borradores y vista previa (importHtmlPreview solo analiza y valida: no guarda, no publica)
  "pageEditor", "pagePreview", "pageSummarySize", "importHtmlPreview", "simulateForm", "pageExport", "pageImportPreview", "pageImportDraft", "pagePoints", "pagePoint", "recoverPoint", "savePageDraft", "discardPageDraft", "setPageMeta", "pageVersions", "pageVersionPreview", "studioTokens",
  "savedBlocks", "saveReusableBlock", "renameSavedBlock", "deleteSavedBlock",
  // Páginas (nacen en borrador, sin publicar)
  "sitePages", "getSiteBreakpoints", "getPages", "getPageBlocks", "createSitePage", "duplicateSitePage", "updatePageSettings",
  // Lectura de lo que Studio necesita para editar (medios, menús, banner, idiomas)
  "getMediaFiles", "getMenuItems", "menuPreview", "getSlideshowItems", "orphanPages", "styleImpact",
  "i18nConfig", "i18nPlan", "pagesOverview", "pageTranslations", "pageTranslationEditor", "translationStudio", "contentTranslations",
  "productTranslationEditor", "productPreview", "catalogTranslationOverview", "simpleTranslationEditor", "footerTranslationEditor", "categoryTranslationEditor",
  // Traducciones en borrador
  "savePageTranslation", "copyPageFromPrincipal", "createPageVersion", "saveTranslationBlocks", "discardPageTranslation", "markTranslationReviewed",
  "saveContentTranslation",
] as const;

const PUBLISH = [
  // Lo que cambia la web en vivo
  "publishPage", "setPagePublished", "restorePageVersion", "setHomePage", "setSiteBreakpoints", "setPageInMenu", "savePageBlocks", "savePageContent", "upsertPage",
  "createMenuItem", "updateMenuItem", "deleteMenuItem", "reorderMenuItems",
  "createSlideshowItem", "updateSlideshowItem", "deleteSlideshowItem", "reorderSlideshowItems",
  // Traducciones: validar = publicar; quitar la validación = despublicar
  "publishPageTranslation", "validatePageTranslation", "validateContentTranslation", "unvalidateContentTranslation", "i18nSetLocaleValidated",
] as const;

const ADMIN = [
  // Borrado definitivo y configuración crítica del sitio
  "deleteSitePage", "deleteMediaFile", "captureReferenceUrl", "getRefCaptureHosts", "setRefCaptureHosts", "getSiteSettings", "updateSiteSettings", "testGHLConnection", "getGHLStatus",
  // SEO crítico: indexación, robots.txt y datos estructurados de la página y del sitio
  "getPageSeo", "setPageSeo", "setSiteSeo",
  // Idiomas del sitio
  "i18nPlanDefaultLocale", "i18nSetDefaultLocale", "i18nRollbackDefaultLocale", "i18nDefaultChanges", "i18nPurchaseReadiness", "i18nModule",
  "i18nModuleActivate", "i18nAddLocale", "i18nRemoveLocale", "i18nSettings",
] as const;

const LEVEL_BY_CMS = new Map<string, StudioLevel>([
  ...EDIT.map((n) => [n, "edit"] as [string, StudioLevel]),
  ...PUBLISH.map((n) => [n, "publish"] as [string, StudioLevel]),
  ...ADMIN.map((n) => [n, "admin"] as [string, StudioLevel]),
]);

/** Procedimientos sueltos de otros routers que Studio usa (el botón flotante de WhatsApp se edita y se publica desde Studio). */
const EXTRA = new Map<string, StudioLevel>([
  ["whatsappButton.get", "edit"],
  ["whatsappButton.save", "edit"],
  ["whatsappButton.discard", "edit"],
  ["whatsappButton.publish", "publish"],
  // Borrador de cabecera y pie: los menús, con el mismo nivel que `cms.*MenuItem`. Guardar ajustes, empezar, publicar y descartar
  // no se listan a propósito: exigen el permiso de panel de `integrations.themeSave`
  ["studioChromeDraft.state", "edit"],
  ["studioChromeDraft.menu", "edit"],
  ["studioChromeDraft.preview", "edit"],
  ["studioChromeDraft.createMenuItem", "publish"],
  ["studioChromeDraft.updateMenuItem", "publish"],
  ["studioChromeDraft.deleteMenuItem", "publish"],
  ["studioChromeDraft.reorderMenuItems", "publish"],
]);

/**
 * Catálogo propio de la empresa (`studioCatalog.*`, Fase A). Leer y preparar borradores = edición; lo que cambia lo que ve la web
 * (publicar o retirar tarifas y planes, y editar un plan ya publicado) = publicación. Sin clasificar → administración (fail-closed).
 */
export const STUDIO_CATALOG_LEVELS: Readonly<Record<string, StudioLevel>> = {
  overview: "edit", listPlans: "edit", listProducts: "edit", createPlan: "edit", deletePlan: "edit", createPrice: "edit", updatePrice: "edit", deletePrice: "edit",
  updatePlan: "publish", setPlanPublished: "publish", publishPrice: "publish", retirePrice: "publish",
};

/**
 * Bloques globales (CAP-20, router `studioGlobalBlocks`): leer y editar borradores = edición; publicar o retirar (cambia la web en vivo) =
 * publicación; eliminar (con o sin desvincular en todas las páginas) = administración. Lo no clasificado exige administración (falla cerrado).
 */
export const GLOBAL_BLOCKS_LEVELS: Readonly<Record<string, StudioLevel>> = {
  list: "edit", get: "edit", scope: "edit", versions: "edit", versionPreview: "edit", create: "edit", saveDraft: "edit", discardDraft: "edit", revert: "edit", unlinkCopy: "edit",
  publish: "publish", unpublish: "publish",
  remove: "admin",
};

/** Procedimientos de `cms.*` abiertos a cualquier usuario autenticado (solo informan; no cambian nada). */
const OPEN = new Set(["cms.studioPermissions"]);

/**
 * Colecciones y fichas dinámicas (CAP-03, router `studioCollections`): editar = crear y modificar fichas y verlas en vista previa;
 * publicar = publicar, despublicar y recuperar versiones (cambia lo que está en vivo); administrar = crear, reconfigurar y eliminar
 * colecciones y eliminar fichas. Los procedimientos `public*` son de lectura pública y no llevan nivel. Lo no clasificado exige `admin`.
 */
const COLLECTIONS_EDIT = ["list", "get", "entries", "entry", "saveEntry", "previewEntry", "entryVersions", "reorderEntries", "exportCsv", "importCsv", "templateHealth", "priceOptions", "collectionChoices", "byTemplate"] as const;
const COLLECTIONS_PUBLISH = ["publishEntry", "unpublishEntry", "restoreVersion"] as const;
export const CLASSIFIED_COLLECTIONS_PROCEDURES: readonly string[] = [...COLLECTIONS_EDIT, ...COLLECTIONS_PUBLISH, "create", "update", "saveFields", "deleteCollection", "deleteEntry"];

function collectionsLevel(name: string): StudioLevel | null {
  if (name.startsWith("public")) return null;
  if ((COLLECTIONS_EDIT as readonly string[]).includes(name)) return "edit";
  if ((COLLECTIONS_PUBLISH as readonly string[]).includes(name)) return "publish";
  return "admin";
}

/** Routers enteros que son de administración de Studio: dominios, redirecciones y SEO. */
const ADMIN_ROUTERS = ["domains.", "redirects.", "seoControl."] as const;

/** Nivel que exige un procedimiento tRPC (`path` = «router.procedimiento»), o `null` si no es de Studio. */
export function studioLevelFor(path: string): StudioLevel | null {
  if (OPEN.has(path)) return null;
  const extra = EXTRA.get(path);
  if (extra) return extra;
  // ES-049: herramientas para agentes de IA. Mínimo edición; cada herramienta de publicación exige además el nivel `publish` (ver studioAgentTools)
  if (path.startsWith("studioAgent.")) return "edit";
  // ES-049: gestión de la conexión de agentes (interruptores y auditoría): administración de Studio
  // Mis conexiones: cualquier persona con acceso a Studio ve y revoca solo las suyas (equivalencia P0)
  if (path === "mcpConnections.myConnections" || path === "mcpConnections.revokeMine") return "edit";
  if (path.startsWith("mcpConnections.")) return "admin";
  if (path.startsWith("studioCatalog.")) return STUDIO_CATALOG_LEVELS[path.slice("studioCatalog.".length)] ?? "admin";
  if (path.startsWith("cms.")) return LEVEL_BY_CMS.get(path.slice(4)) ?? "admin";
  if (path.startsWith("studioCollections.")) return collectionsLevel(path.slice("studioCollections.".length));
  if (ADMIN_ROUTERS.some((p) => path.startsWith(p))) return "admin";
  if (path.startsWith("studioGlobalBlocks.")) return GLOBAL_BLOCKS_LEVELS[path.slice("studioGlobalBlocks.".length)] ?? "admin";
  return null;
}

/** Nombres de procedimientos de `cms.*` clasificados (para la prueba de que no queda ninguno sin clasificar). */
export const CLASSIFIED_CMS_PROCEDURES: readonly string[] = Array.from(LEVEL_BY_CMS.keys());

export function studioLevelAllowed(caps: ReadonlySet<CorporateCapability>, level: StudioLevel): boolean {
  return STUDIO_LEVEL_CAPABILITIES[level].some((c) => caps.has(c));
}

/**
 * ¿Puede una SESIÓN CORPORATIVA ejecutar una herramienta de agente de ese nivel? (ES-049). Misma regla que `corporateStudioGate`:
 * la capacidad firmada del nivel y, si el estado de permisos no se pudo verificar, nada que publique o administre.
 * Sin sesión corporativa (`corp` indefinido) decide el permiso de panel que ya exigió `adminProcedure`.
 */
export function corporateAgentAllow(corp: { caps: ReadonlySet<CorporateCapability>; verified?: boolean } | undefined | null, level: StudioLevel): boolean {
  if (!corp) return true;
  if (!studioLevelAllowed(corp.caps, level)) return false;
  return !((level === "publish" || level === "admin") && corp.verified === false);
}

/** Lo que puede hacer una persona en Studio, para la interfaz (la última palabra es siempre del servidor). */
export function studioPermissionsFor(caps: ReadonlySet<CorporateCapability>) {
  return { edit: studioLevelAllowed(caps, "edit"), publish: studioLevelAllowed(caps, "publish"), admin: studioLevelAllowed(caps, "admin") };
}
