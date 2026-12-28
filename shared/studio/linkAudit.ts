/** Elephant Studio: auditoría de enlaces de una página contra las páginas del sitio (ES-024). Pura; solo avisa. */
export interface SiteLinkPage { slug: string; isPublished: boolean }
export type LinkProblem = "draft" | "unknown" | "insecure" | "testing";

/** Primer tramo de rutas que NO son páginas de Studio (tienda, blog, panel…): no se puede saber si existen desde aquí. */
const RESERVED = new Set(["api", "admin", "tienda", "shop", "blog", "carrito", "cart", "checkout", "login", "registro", "cuenta", "mi-cuenta", "privacidad", "cookies", "es", "de", "en", "uploads", "assets", "sitemap.xml", "robots.txt"]);
/** Direcciones que delatan un entorno de pruebas o un servidor interno. */
const TESTING_HOST = /(^|\.)(localhost|127\.0\.0\.1|staging\.[^.]+|[^.]+\.up\.railway\.app|[^.]+\.vercel\.app|[^.]+\.netlify\.app|[^.]+\.ngrok(-free)?\.(app|io))$/i;

export function linkProblem(url: string, pages: readonly SiteLinkPage[]): LinkProblem | null {
  const u = url.trim();
  if (!u || u.startsWith("#") || /^(mailto|tel|sms|whatsapp):/i.test(u)) return null;
  if (/^http:\/\//i.test(u)) {
    try { if (!/^(localhost|127\.0\.0\.1)$/i.test(new URL(u).hostname)) return "insecure"; } catch { return null; }
  }
  if (/^https?:\/\//i.test(u)) {
    try { return TESTING_HOST.test(new URL(u).hostname) ? "testing" : null; } catch { return null; }
  }
  if (!u.startsWith("/") || u.startsWith("//")) return null;
  const path = (u.split(/[?#]/)[0] ?? "").replace(/\/+$/, "");
  if (!path) return null; // «/» = portada
  const slug = path.replace(/^\//, "");
  const hit = pages.find((p) => p.slug === slug);
  if (hit) return hit.isPublished ? null : "draft";
  const first = slug.split("/")[0] ?? "";
  if (slug.includes("/") || RESERVED.has(first.toLowerCase())) return null;
  return "unknown";
}
