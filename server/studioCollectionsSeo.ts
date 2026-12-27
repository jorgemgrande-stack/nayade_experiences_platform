/** SEO de la ficha de una colección para el HTML inicial (rastreadores y redes sociales sin ejecutar JavaScript). */
import { splitEntryPath } from "../shared/studio/collections";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#39;");

export interface CollectionEntryHtmlSeo {
  meta: { title: string; description: string; h1: string; body: string; image?: string };
  /** Ya escapado para un atributo HTML. */
  canonical: string;
  /** JSON listo para `<script type="application/ld+json">` (con `<` escapado), o null. */
  jsonLd: string | null;
  noindex: boolean;
}

/** `null` si la ruta no es una ficha publicada (la web sigue con su SEO genérico). */
export async function collectionEntryHtmlSeo(pathname: string, fallbackImage = ""): Promise<CollectionEntryHtmlSeo | null> {
  const parts = splitEntryPath(pathname);
  if (!parts) return null;
  const [{ collectionsService }, { publicBaseUrl }, { getSystemSetting }] = await Promise.all([import("./studioCollectionsRuntime"), import("./_core/productIdentity"), import("./config")]);
  const origin = publicBaseUrl().replace(/\/+$/, "");
  const brand = (await getSystemSetting("brand_name", "").catch(() => "")) || "";
  const r = await collectionsService().resolvePublic(parts.prefix, parts.slug, { origin, brand }).catch(() => null);
  if (!r) return null;
  return {
    meta: { title: esc(r.seo.title), description: esc(r.seo.description), h1: esc(r.title), body: esc(r.seo.description), image: r.seo.image ? esc(r.seo.image) : fallbackImage || undefined },
    canonical: esc(r.seo.canonical),
    jsonLd: r.seo.jsonLd,
    noindex: r.seo.noindex,
  };
}
