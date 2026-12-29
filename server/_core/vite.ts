import express, { type Express } from "express";
import { compressedAssets } from "./staticAssets";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer } from "vite";
import viteConfig from "../../vite.config";
import { isMultiTenant } from "./tenant";
import { buildTenantMeta, escapeHtml, pageMetaOverride, safeUrl } from "./tenantSeo";
import { applyHtmlLang, applyLocaleSeo, withoutCanonical } from "./i18nHtml";
import { applyPageSeoHtml } from "./pageSeoHtml";
import { classifyPublicPath, defaultPublicRouteDeps, resolvePublicRoute, type PublicRouteDeps, type PublicRouteResult } from "./publicRoutes";
import { getSystemSetting } from "../config";
import { parseSiteFonts, SITE_FONT_KEYS, SITE_FONT_STYLE_ID, siteFontsCss } from "../../shared/siteFonts";
import { applyChromeHtml, CHROME_SETTING, parseChromeParts } from "../../shared/studio/chrome";
import { applyChromeAdvHtml, chromeForPath } from "../../shared/studio/chromeAdvanced";
import { parseSiteUi, SITE_UI_SETTING } from "../../shared/studio/siteUi";
import { applySiteAppearanceHtml, isPanelPath, parseSiteAppearance, SITE_APPEARANCE_KEYS } from "../../shared/siteAppearance";

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

// ─── Metadatos SEO del HTML público ──────────────────────────────────────────
// Título, descripción, canonical y Open Graph de la empresa (sus ajustes, `buildTenantMeta`) en cualquier modo, para
// que los rastreadores (también Meta/WhatsApp) los vean sin ejecutar JavaScript. Nunca los de otra instalación.

interface RouteMeta {
  title: string;
  description: string;
  h1: string;
  body: string;
  image?: string;
}

/**
 * HTML de la web de una empresa (multiempresa): sin la etiqueta de Google Analytics de la instalación original,
 * con su nombre como `og:site_name` y marcada para que el cliente no cargue analítica ni pixel ajenos.
 */
export function tenantSiteHtml(html: string, siteName: string): string {
  return html
    .replace(/[ \t]*<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=[^"]*"><\/script>\r?\n?/, "")
    .replace(/<meta property="og:site_name" content="[^"]*"/, `<meta property="og:site_name" content="${siteName}"`)
    .replace(/<meta charset="UTF-8" \/>/, '<meta charset="UTF-8" />\n    <meta name="elephant-tenant-site" content="multi" />');
}

// Cache the built index.html so we only read it from disk once per process.
let _htmlCache: string | null = null;

/** El canonical llega escapado para HTML; para los datos estructurados hace falta la URL tal cual. */
const unescapeCanonical = (c: string) => c.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#36;/g, "$");

function injectSeoMeta(
  html: string,
  seo: { meta: RouteMeta; canonical: string },
): string {
  // Metadatos de la empresa, ya escapados
  const { meta, canonical } = seo;
  const imageUrl = meta.image ?? "";

  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${meta.title}</title>`)
    .replace(
      /<meta name="description" content="[^"]*"/,
      `<meta name="description" content="${meta.description}"`
    )
    .replace(
      /<link rel="canonical" href="[^"]*"/,
      `<link rel="canonical" href="${canonical}"`
    )
    .replace(
      /<meta property="og:url" content="[^"]*"/,
      `<meta property="og:url" content="${canonical}"`
    )
    .replace(
      /<meta property="og:title" content="[^"]*"/,
      `<meta property="og:title" content="${meta.title}"`
    )
    .replace(
      /<meta property="og:description" content="[^"]*"/,
      `<meta property="og:description" content="${meta.description}"`
    )
    .replace(
      /<meta property="og:image" content="[^"]*"/,
      `<meta property="og:image" content="${imageUrl}"`
    )
    .replace(
      /<meta name="twitter:title" content="[^"]*"/,
      `<meta name="twitter:title" content="${meta.title}"`
    )
    .replace(
      /<meta name="twitter:description" content="[^"]*"/,
      `<meta name="twitter:description" content="${meta.description}"`
    )
    .replace(
      /<meta name="twitter:image" content="[^"]*"/,
      `<meta name="twitter:image" content="${imageUrl}"`
    )
    // Replace static fallback content in #root with route-specific text
    .replace(
      /<div id="root">[\s\S]*?<\/div>/,
      `<div id="root"><h1>${meta.h1}</h1><p>${meta.body}</p></div>`
    );
}

/**
 * SEO propio de una página de la empresa (ajustes de Studio) aplicado al HTML: `noindex` (también en la cabecera), imagen
 * social propia, datos estructurados (JSON-LD) y migas. Sin ajustes ni contenido que los motive, devuelve el HTML tal cual.
 */
async function applyStudioPageSeo(
  html: string,
  c: { pathname: string; host: unknown; i18n: Awaited<ReturnType<typeof resolveLocalizedRequest>>; route: PublicRouteResult; isHome: boolean; brandName: string; logoUrl: string; ogImageUrl: string; description: string; canonical: string; pageTitle: string; res: { setHeader(k: string, v: string): unknown } },
): Promise<string> {
  const { normalizeHost } = await import("./tenantRegistry/host");
  const host = normalizeHost(c.host);
  if (!host) return html;
  const origin = `https://${host}`;
  const i18n = c.i18n;
  const pg = i18n?.kind === "page" ? i18n : null;
  const slug = pg ? pg.principalSlug : c.route.page?.slug ?? null;
  const productMatch = /^\/(?:tienda|experiencias)\/([^/]+)\/?$/.exec(c.pathname);
  const productSlug = i18n?.kind === "product" ? i18n.principalSlug : productMatch ? decodeURIComponent(productMatch[1]) : null;
  if (!slug && !productSlug) return html;
  const { computePageSeo, productLdForSlug } = await import("../studioPageSeo");
  const { getPublishedBlocks } = await import("../pageBuilderDb");
  const locale = i18n && "locale" in i18n ? i18n.locale : null;
  const prefixed = !!pg && pg.prefixed;
  const isLocalHome = !!pg && c.pathname.replace(/\/+$/, "") === `/${pg.locale}`;
  const blocks = slug ? (pg?.page?.blocks ? pg.page.blocks : await getPublishedBlocks(slug)) : null;
  const r = await computePageSeo({
    origin, url: c.canonical, slug, isHome: !!slug && (c.isHome || isLocalHome), locale, prefix: prefixed && pg ? `/${pg.locale}` : "",
    siteName: c.brandName, logoUrl: safeUrl(c.logoUrl) ?? undefined, pageTitle: c.pageTitle, description: c.description,
    siteImage: safeUrl(c.ogImageUrl) ?? safeUrl(c.logoUrl) ?? undefined,
    translatedImage: pg?.page?.ogImageUrl ?? undefined,
    blocks, product: productSlug ? await productLdForSlug(productSlug, origin, c.canonical) : null,
  });
  if (r.noindex) c.res.setHeader("X-Robots-Tag", "noindex");
  return applyPageSeoHtml(html, { noindex: r.noindex, ogImage: pg?.page?.ogImageUrl ? undefined : r.ogImage, imageAlt: r.imageAlt, ldScript: r.ldScript });
}

/** Idioma de la petición (E-1). Nunca rompe la web: ante cualquier fallo se sirve como siempre. */
async function resolveLocalizedRequest(pathname: string, host: unknown, originalUrl: string) {
  try {
    const { normalizeHost } = await import("./tenantRegistry/host");
    const h = normalizeHost(host);
    if (!h) return null;
    const [{ sqlI18nRepo }, { resolveRequest }] = await Promise.all([import("../i18nSqlRepo"), import("../i18nService")]);
    const r = await resolveRequest(sqlI18nRepo(), pathname, `https://${h}`);
    // `passthrough` se sirve como siempre, pero conserva `htmlLang` (idioma de la empresa) para el `<html lang>`
    if (r.kind === "passthrough") return r.htmlLang ? r : null;
    if (r.kind === "redirect") {
      const q = originalUrl.includes("?") ? originalUrl.slice(originalUrl.indexOf("?")) : "";
      // Defensa en profundidad: solo rutas internas (una `/` inicial, nunca `//host` ni `\`)
      const { isSafeRedirectTarget } = await import("../../shared/i18n");
      return isSafeRedirectTarget(r.to) ? { ...r, to: r.to + q } : { kind: "notFound" as const };
    }
    return r;
  } catch {
    return null;
  }
}

export function serveStatic(app: Express, opts: { distPath?: string; routeDeps?: (multi: boolean) => PublicRouteDeps } = {}) {
  const distPath =
    opts.distPath ??
    (process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public"));
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // Sin índice automático: la portada también pasa por la inyección de metadatos de la empresa (si no, `/`
  // serviría el index.html con el título vacío)
  app.use(compressedAssets(distPath));
  app.use(express.static(distPath, { index: false }));

  // SPA fallback: inject route-specific SEO meta before sending index.html
  app.use("*", async (req, res) => {
    const indexPath = path.resolve(distPath, "index.html");
    if (!_htmlCache) {
      try {
        _htmlCache = fs.readFileSync(indexPath, "utf-8");
      } catch {
        // El HTML del índice nunca se reutiliza sin revalidar: un índice antiguo apunta a ficheros con hash que ya no existen
        res.set("Cache-Control", "no-cache");
        return res.sendFile(indexPath);
      }
    }
    // req.path is "/" for all routes under app.use("*") — use originalUrl instead
    const pathname = req.originalUrl.split("?")[0] || "/";
    // Metadatos de la empresa (sus ajustes) en cualquier modo
    {
      const multi = isMultiTenant();
      // 404 real para lo que no existe en la web de la empresa (el cliente muestra su «no encontrada»)
      const deps = (opts.routeDeps ?? defaultPublicRouteDeps)(multi);
      // Multidioma (E-1): solo si la empresa tiene idiomas adicionales; si no, `null` y todo sigue exactamente igual
      const i18n = multi ? await resolveLocalizedRequest(pathname, req.headers.host, req.originalUrl) : null;
      if (i18n?.kind === "redirect") return res.redirect(i18n.status, i18n.to);
      // Ficha con prefijo de idioma: las mismas reglas que su /tienda/<slug> (sección contratada, tienda de pyme…); si no, 404
      let route: PublicRouteResult = i18n?.kind === "notFound" ? { status: 404 } : i18n?.kind === "page" && i18n.prefixed ? { status: 200 } : i18n?.kind === "product" && i18n.prefixed ? await resolvePublicRoute(`/tienda/${i18n.principalSlug}`, deps) : i18n?.kind === "catalog" ? await resolvePublicRoute("/tienda", deps) : (i18n?.kind === "blog" || i18n?.kind === "blogPost") && i18n.prefixed ? await resolvePublicRoute(i18n.kind === "blog" ? "/blog" : `/blog/${i18n.principalSlug}`, deps) : await resolvePublicRoute(pathname, deps);
      // Ficha sin prefijo cuyo producto ya no existe con esa dirección (p. ej. tras localizar su slug): /tienda/:slug es una ruta
      // de la aplicación y daba 200 siempre, así que una redirección de la empresa nunca llegaba a aplicarse. Se trata como 404 solo
      // si el producto no existe o no está publicado, para que entre la redirección (o el 404 real).
      if (route.status === 200 && i18n?.kind === "passthrough" && (req.method === "GET" || req.method === "HEAD")) {
        const m = /^\/tienda\/([^/]+)\/?$/.exec(pathname);
        if (m) {
          try {
            const { getExperienceBySlug } = await import("../db");
            const e = await getExperienceBySlug(decodeURIComponent(m[1]));
            if (!e || !e.isPublished) route = { status: 404 };
          } catch {
            /* ante cualquier fallo, la web sigue como siempre */
          }
        }
      }
      // Redirecciones permanentes de la empresa (panel → Redirecciones): SOLO cuando la ruta no existe (404), así nunca tapan una
      // página, un producto ni las pantallas de acceso o de pago. Solo GET/HEAD. Nunca rompen la web: ante cualquier fallo, sigue el 404.
      if (route.status === 404 && (req.method === "GET" || req.method === "HEAD")) {
        try {
          const search = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
          const { resolveTenantRedirect } = await import("../redirectsDb");
          const rd = await resolveTenantRedirect(pathname, search);
          if (rd) {
            // Un 301 lo guardan navegadores y CDN: caducidad corta para que borrar o corregir una regla surta efecto pronto
            res.set("Cache-Control", rd.status === 301 ? "public, max-age=300" : "no-store");
            return res.redirect(rd.status, rd.to);
          }
        } catch {
          /* la web sigue sin redirigir */
        }
      }
      const isHome = pathname.replace(/\/+$/, "") === "";
      const [brandName, description, logoUrl, ogImageUrl] = await Promise.all([
        getSystemSetting("brand_name", ""),
        getSystemSetting("seo_description", ""),
        getSystemSetting("brand_logo_url", ""),
        getSystemSetting("seo_og_image_url", ""),
      ]);
      const m = buildTenantMeta({
        settings: { brandName, description, logoUrl, ogImageUrl },
        host: req.headers.host,
        pathname,
      });
      const seo: { meta: RouteMeta; canonical: string } = {
        meta: { title: m.title, description: m.description, h1: m.h1, body: m.body, image: m.image },
        canonical: m.canonical,
      };
      // Página propia de la empresa (portada «inicio» incluida): su título y descripción
      const page = route.page ?? (multi && isHome ? await deps.tenantPage("inicio").catch(() => null) : null);
      if (page) seo.meta = { ...seo.meta, ...pageMetaOverride(page, brandName, isHome, { keepDescription: isHome && !!description.trim() }) };
      // Página traducida: su título, descripción e imagen (nunca los del principal mezclados)
      if (i18n?.kind === "page" && i18n.page) {
        const own = i18n.page;
        const isLocalHome = pathname.replace(/\/+$/, "") === `/${i18n.locale}`;
        seo.meta = { ...seo.meta, ...pageMetaOverride({ title: own.title, metaTitle: own.metaTitle, metaDescription: own.metaDescription }, brandName, isLocalHome) };
        const img = safeUrl(own.ogImageUrl ?? undefined);
        if (img) seo.meta.image = escapeHtml(img);
      }
      // Ficha de producto traducida: su título y descripción en ese idioma
      if (i18n?.kind === "product" && i18n.meta) seo.meta = { ...seo.meta, ...pageMetaOverride(i18n.meta, brandName, false) };
      // Ficha en el idioma principal (o sin traducir): su propio título y descripción, no los genéricos de la empresa
      if (i18n?.kind === "product" && !i18n.meta) {
        try {
          const { getExperienceBySlug } = await import("../db");
          const e = await getExperienceBySlug(i18n.principalSlug);
          if (e) seo.meta = { ...seo.meta, ...pageMetaOverride({ title: e.title, metaTitle: e.metaTitle, metaDescription: e.metaDescription ?? e.shortDescription }, brandName, false) };
        } catch {
          /* SEO genérico de la empresa */
        }
      }
      // Catálogo: título en el idioma de la URL (el del menú que lleva a él)
      if (i18n?.kind === "catalog") seo.meta = { ...seo.meta, ...pageMetaOverride({ title: i18n.title, metaTitle: null, metaDescription: null }, brandName, false, { keepDescription: true }) };
      let blogJsonLd: string | null = null;
      // Blog: título, descripción e imagen de la entrada publicada (nunca de un borrador)
      if (pathname === "/blog" || pathname.startsWith("/blog/")) {
        try {
          const { blogMetaForRequest } = await import("../blogSeo");
          const b = await blogMetaForRequest(pathname, brandName, { url: unescapeCanonical(seo.canonical) });
          if (b) seo.meta = { ...b, image: b.image ?? m.image };
          if (b?.jsonLd) blogJsonLd = b.jsonLd;
        } catch {
          /* SEO genérico de la empresa */
        }
      }
      // Blog en un idioma adicional: la misma entrada con sus textos traducidos (nunca mezclados con los del principal)
      if ((i18n?.kind === "blog" || i18n?.kind === "blogPost") && i18n.prefixed) {
        try {
          const { blogMetaForRequest } = await import("../blogSeo");
          const b = await blogMetaForRequest(i18n.kind === "blog" ? "/blog" : `/blog/${i18n.principalSlug}`, brandName, { locale: i18n.locale, meta: i18n.kind === "blogPost" ? i18n.meta : null, url: unescapeCanonical(seo.canonical) });
          if (b) seo.meta = { ...b, image: b.image ?? m.image };
          blogJsonLd = b?.jsonLd ?? null;
        } catch {
          /* SEO genérico de la empresa */
        }
      }
      // Ficha de una colección de Studio (publicada): su título, descripción, imagen social, canonical y datos estructurados
      let collectionJsonLd: string | null = null;
      let collectionNoindex = false;
      if (route.status === 200 && classifyPublicPath(pathname, multi).kind === "collectionEntry") {
        try {
          const { collectionEntryHtmlSeo } = await import("../studioCollectionsSeo");
          const c = await collectionEntryHtmlSeo(pathname, m.image);
          if (c) {
            seo.meta = c.meta;
            seo.canonical = c.canonical;
            collectionJsonLd = c.jsonLd;
            collectionNoindex = c.noindex;
          }
        } catch {
          /* SEO genérico de la empresa */
        }
      }
      let html = injectSeoMeta(_htmlCache, seo);
      if (collectionJsonLd) html = html.replace(/<\/head>/, () => `<script type="application/ld+json">${collectionJsonLd}</script></head>`);
      if (collectionNoindex) html = withoutCanonical(html.replace(/<meta charset="UTF-8" \/>/, `<meta charset="UTF-8" />\n    <meta name="robots" content="noindex" />`));
      // Datos estructurados Article de una entrada publicada (solo entradas; el listado y lo demás, sin cambios)
      if (blogJsonLd) html = html.replace(/<\/head>/, () => `<script type="application/ld+json">${blogJsonLd}</script></head>`);
      if (i18n?.kind === "page" || i18n?.kind === "product" || i18n?.kind === "catalog" || i18n?.kind === "blog" || i18n?.kind === "blogPost") html = applyLocaleSeo(html, i18n.seo);
      // El resto de la web de la empresa (acceso, pago, blog, no encontrada…) declara su idioma, no el «es» de la plantilla
      else if ((i18n?.kind === "passthrough" || i18n?.kind === "notFound") && i18n.htmlLang) html = applyHtmlLang(html, i18n.htmlLang);
      // SEO propio de la página (Elephant Studio › Ajustes): no indexar, imagen social, datos estructurados. Solo lo configurado.
      if (multi && route.status === 200) {
        try {
          html = await applyStudioPageSeo(html, { pathname, host: req.headers.host, i18n, route, isHome, brandName, logoUrl, ogImageUrl, description: unescapeCanonical(seo.meta.description), canonical: unescapeCanonical(seo.canonical), pageTitle: unescapeCanonical(seo.meta.title), res });
        } catch {
          /* la página se sirve como siempre */
        }
      }
      if (isMultiTenant()) html = tenantSiteHtml(html, escapeHtml(brandName));
      // Paleta propia de la web pública: va en el HTML para que no haya un primer renderizado en blanco
      if (!isPanelPath(pathname)) {
        const values = await Promise.all(SITE_APPEARANCE_KEYS.map(async (k) => [k, await getSystemSetting(k, "")] as const));
        const appearance = parseSiteAppearance((k) => values.find(([key]) => key === k)?.[1] || undefined);
        if (appearance) html = applySiteAppearanceHtml(html, appearance);
        const fontValues = await Promise.all(SITE_FONT_KEYS.map(async (k) => [k, await getSystemSetting(k, "")] as const));
        const fonts = parseSiteFonts((k) => fontValues.find(([key]) => key === k)?.[1] || undefined);
        if (fonts) html = html.replace(/<\/head>/, () => `<style id="${SITE_FONT_STYLE_ID}">${siteFontsCss(fonts)}</style></head>`);
        // Ajustes propios de cabecera y pie (Studio): también en el HTML inicial, para que no cambien de aspecto al cargar
        html = applyChromeHtml(html, parseChromeParts(await getSystemSetting(CHROME_SETTING, "")));
        // ES-044: cabecera, pie y navegación avanzados (solo multiempresa, como el resto de ajustes de interfaz)
        if (isMultiTenant()) html = applyChromeAdvHtml(html, chromeForPath(parseSiteUi(await getSystemSetting(SITE_UI_SETTING, ""))?.chrome, pathname));
      }
      if (route.status === 404) html = withoutCanonical(html.replace(/<meta charset="UTF-8" \/>/, '<meta charset="UTF-8" />\n    <meta name="robots" content="noindex" />'));
      // Web oculta a los buscadores (empresa de demostración o web en preparación)
      if (multi) {
        const { searchIndexingOff, withNoindexMeta } = await import("../searchIndexing");
        const { isNoindexPath } = await import("../../shared/contributionPaths");
        if (await searchIndexingOff().catch(() => false)) {
          html = withNoindexMeta(html);
          res.setHeader("X-Robots-Tag", "noindex, nofollow");
        } else if (isNoindexPath(pathname)) {
          // Página concreta fuera de los buscadores (agradecimiento de aportaciones)
          html = withNoindexMeta(html);
          res.setHeader("X-Robots-Tag", "noindex, nofollow");
        }
      }
      // Solo el HTML (los ficheros con hash los sirve express.static con sus cabeceras de siempre): el navegador lo revalida
      // en cada visita para no arrancar con un índice antiguo cuyo script de entrada ya no existe
      if (!res.getHeader("Cache-Control")) res.set("Cache-Control", "no-cache");
      res.status(route.status).set("Content-Type", "text/html").send(html);
    }
  });
}
