/**
 * Mapas incrustables del bloque «Mapa» de Elephant Studio. Lista cerrada de proveedores (Google Maps y OpenStreetMap),
 * siempre por https y con las rutas de inserción conocidas: la usan el servidor al guardar y el editor al pintar.
 */
import { mapEmbedUrl, mapLinkUrl, type MappableLocation } from "./locationMap";

export type MapProvider = "google" | "osm";

const GOOGLE_HOSTS = ["www.google.com", "google.com", "maps.google.com"];

function parse(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  // La empresa suele copiar el código entero «<iframe …>» que le da el proveedor: se toma solo su dirección
  const code = /<iframe\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/i.exec(s);
  if (code) s = code[1].replace(/&amp;/g, "&");
  if (!s || s.length > 2000 || /\s/.test(s)) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password && !u.port ? u : null;
  } catch {
    return null;
  }
}

/** Dirección de inserción normalizada, o null si no es de un proveedor y un formato admitidos. */
export function safeMapEmbed(raw: unknown): { src: string; provider: MapProvider } | null {
  const u = parse(raw);
  if (!u) return null;
  if (GOOGLE_HOSTS.includes(u.hostname)) {
    // Google My Maps: también vale el enlace de compartir (visor o editor) con su identificador
    const mine = /^\/maps\/d\/(?:u\/\d\/)?(?:embed|viewer|edit)$/.test(u.pathname);
    if (mine) {
      const mid = u.searchParams.get("mid");
      if (!mid || !/^[\w-]{10,80}$/.test(mid)) return null;
      const extra = u.searchParams.get("ehbc");
      return { src: `https://www.google.com/maps/d/embed?mid=${mid}${extra && /^[0-9A-Fa-f]{6}$/.test(extra) ? `&ehbc=${extra}` : ""}`, provider: "google" };
    }
    if (u.pathname === "/maps/embed" && u.searchParams.get("pb")) return { src: `https://www.google.com/maps/embed?${u.searchParams.toString()}`, provider: "google" };
    if (u.pathname === "/maps" && u.searchParams.get("output") === "embed" && u.searchParams.get("q")) return { src: `https://maps.google.com/maps?${u.searchParams.toString()}`, provider: "google" };
    return null;
  }
  if (u.hostname === "www.openstreetmap.org" && u.pathname === "/export/embed.html" && u.searchParams.get("bbox")) {
    return { src: `https://www.openstreetmap.org/export/embed.html?${u.searchParams.toString()}`, provider: "osm" };
  }
  return null;
}

/** Enlace «Abrir mapa» escrito a mano: solo páginas de Google Maps u OpenStreetMap; lo demás, vacío. */
export function safeMapLink(raw: unknown): string {
  const u = parse(raw);
  if (!u) return "";
  const ok =
    (GOOGLE_HOSTS.includes(u.hostname) && (u.pathname === "/maps" || u.pathname.startsWith("/maps/"))) ||
    u.hostname === "maps.app.goo.gl" ||
    (u.hostname === "goo.gl" && u.pathname.startsWith("/maps/")) ||
    u.hostname === "www.openstreetmap.org";
  return ok ? u.href : "";
}

/** Página del proveedor que corresponde a una inserción (para «Abrir mapa» cuando no se ha escrito otra). */
function linkFromEmbed(src: string): string {
  const u = new URL(src);
  if (u.pathname === "/maps/d/embed") return `https://www.google.com/maps/d/viewer?mid=${u.searchParams.get("mid")}`;
  if (u.hostname === "www.openstreetmap.org") {
    const [w, s, e, n] = (u.searchParams.get("bbox") ?? "").split(",").map(Number);
    return [w, s, e, n].every(Number.isFinite) ? `https://www.openstreetmap.org/?mlat=${(s + n) / 2}&mlon=${(w + e) / 2}#map=15/${(s + n) / 2}/${(w + e) / 2}` : "https://www.openstreetmap.org/";
  }
  const q = u.searchParams.get("q");
  const pb = u.searchParams.get("pb") ?? "";
  const lng = /!2d(-?\d+(?:\.\d+)?)/.exec(pb)?.[1];
  const lat = /!3d(-?\d+(?:\.\d+)?)/.exec(pb)?.[1];
  const query = q ?? (lat && lng ? `${lat},${lng}` : "");
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "https://www.google.com/maps";
}

export interface MapData {
  source: "sede" | "custom";
  locationSlug: string;
  embedUrl: string;
  address: string;
  linkUrl: string;
}

export interface ResolvedMap {
  src: string;
  link: string;
  provider: MapProvider;
  /** Nombre de la sede, para el título del marco */
  name: string;
}

/** Mapa a mostrar: la sede elegida (o la primera con ubicación) o el mapa propio de la empresa. Sin datos, null. */
export function resolveMap(d: MapData, locations: ReadonlyArray<MappableLocation & { slug: string; name: string }>): ResolvedMap | null {
  const own = safeMapLink(d.linkUrl);
  if (d.source === "sede") {
    const loc = d.locationSlug ? locations.find((l) => l.slug === d.locationSlug) : locations.find((l) => mapEmbedUrl(l));
    const src = loc ? mapEmbedUrl(loc) : null;
    return loc && src ? { src, link: own || mapLinkUrl(loc)!, provider: "google", name: loc.name } : null;
  }
  const embed = safeMapEmbed(d.embedUrl);
  if (embed) return { ...embed, link: own || linkFromEmbed(embed.src), name: "" };
  const src = mapEmbedUrl({ address: d.address });
  return src ? { src, link: own || mapLinkUrl({ address: d.address })!, provider: "google", name: "" } : null;
}
