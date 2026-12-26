/**
 * Protección SSRF de la importación web. Puro y determinista (la resolución DNS se inyecta).
 *  - Solo https, sin credenciales ni puerto, solo el dominio autorizado y los subdominios explícitos.
 *  - Rechaza IP literales, localhost, nombres internos y toda dirección no pública (privadas, loopback, link-local, metadata
 *    169.254.169.254, CGNAT, multicast, reservadas, IPv6 ULA, IPv4 mapeada/NAT64/6to4 con IPv4 interna…).
 *  - Se comprueban TODAS las direcciones resueltas; la conexión se fija después a una de las ya validadas (anti DNS-rebinding).
 */
import { isIP } from "node:net";

export class UrlRejected extends Error {
  constructor(public readonly code: "invalid_url" | "not_https" | "credentials" | "port" | "ip_literal" | "internal_host" | "off_domain" | "blocked_address" | "dns_failed", message: string) {
    super(message);
    this.name = "UrlRejected";
  }
}

const INTERNAL_SUFFIX = /\.(?:local|localhost|internal|intranet|lan|home|corp|private|test|invalid|example|onion|arpa)$/i;

/** Normaliza y valida el DOMINIO que declara el titular. Devuelve el host ASCII en minúsculas. */
export function normalizeDomain(input: string): string {
  let raw = String(input ?? "").trim().toLowerCase();
  if (!raw) throw new UrlRejected("invalid_url", "Indica el dominio de tu web.");
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(raw)) {
    if (!raw.startsWith("https://")) throw new UrlRejected("not_https", "Solo se admiten webs con https.");
    raw = raw.slice("https://".length);
  }
  raw = raw.replace(/\/.*$/, "");
  if (raw.includes("@")) throw new UrlRejected("credentials", "El dominio no puede llevar usuario ni contraseña.");
  if (/:\d+$/.test(raw)) throw new UrlRejected("port", "No se admiten puertos distintos del estándar.");
  let host: string;
  try { host = new URL(`https://${raw}/`).hostname; } catch { throw new UrlRejected("invalid_url", "El dominio no es válido."); }
  return assertPublicHostname(host);
}

/** Un nombre de host aceptable: nunca IP, nunca localhost ni nombres internos, al menos «nombre.tld». */
export function assertPublicHostname(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (isIP(h) || /^\[.*\]$/.test(h) || /^\d+(\.\d+)*$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) throw new UrlRejected("ip_literal", "No se admiten direcciones IP: indica un dominio.");
  if (h === "localhost" || INTERNAL_SUFFIX.test(h) || !h.includes(".")) throw new UrlRejected("internal_host", "No se admiten nombres internos ni locales.");
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(h)) throw new UrlRejected("invalid_url", "El dominio no es válido.");
  if (h.length > 253) throw new UrlRejected("invalid_url", "El dominio no es válido.");
  return h;
}

/** Hosts permitidos: el dominio y los subdominios EXPLÍCITOS (que deben colgar de él). */
export function normalizeHosts(domain: string, subdomains: readonly string[]): { domain: string; subdomains: string[] } {
  const d = normalizeDomain(domain);
  const subs: string[] = [];
  for (const s of subdomains) {
    const h = normalizeDomain(s);
    if (h === d) continue;
    if (!h.endsWith(`.${d}`)) throw new UrlRejected("off_domain", `«${h}» no es un subdominio de ${d}.`);
    if (!subs.includes(h)) subs.push(h);
  }
  return { domain: d, subdomains: subs };
}

export const allowedHosts = (c: { domain: string; subdomains: readonly string[] }): string[] => [c.domain, ...c.subdomains];

/** Valida una URL concreta contra los hosts permitidos. Devuelve la URL normalizada (sin fragmento). */
export function assertAllowedUrl(raw: string | URL, hosts: readonly string[]): URL {
  let u: URL;
  try { u = typeof raw === "string" ? new URL(raw) : new URL(raw.href); } catch { throw new UrlRejected("invalid_url", "URL no válida."); }
  if (u.protocol !== "https:") throw new UrlRejected("not_https", "Solo se admite https.");
  if (u.username || u.password) throw new UrlRejected("credentials", "La URL lleva credenciales.");
  if (u.port) throw new UrlRejected("port", "No se admiten puertos distintos del estándar.");
  assertPublicHostname(u.hostname);
  if (!hosts.includes(u.hostname.toLowerCase().replace(/\.$/, ""))) throw new UrlRejected("off_domain", "La URL no pertenece al dominio autorizado.");
  u.hash = "";
  return u;
}

// ── Direcciones IP ────────────────────────────────────────────────────────────
const v4 = (a: string): number[] | null => {
  const p = a.split(".");
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255)) return null;
  return p.map(Number);
};
const inV4 = (o: number[], base: string, bits: number) => {
  const b = v4(base)!;
  const n = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const m = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (n & mask) === (m & mask);
};
const BLOCKED_V4: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
export function isBlockedIPv4(a: string): boolean {
  const o = v4(a);
  if (!o) return true;
  return BLOCKED_V4.some(([b, bits]) => inV4(o, b, bits));
}

/** Expande una IPv6 a 8 grupos de 16 bits (admite «::» y cola IPv4). null si no es válida. */
export function expandIPv6(addr: string): number[] | null {
  let a = addr.toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(a) !== 6) return null;
  const tail = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const o = v4(tail[1]);
    if (!o) return null;
    a = a.slice(0, a.length - tail[1].length) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const [head, rest] = a.split("::");
  const h = head ? head.split(":") : [];
  const r = rest === undefined ? [] : rest ? rest.split(":") : [];
  const fill = rest === undefined ? 0 : 8 - h.length - r.length;
  if (fill < 0 || (rest === undefined && h.length !== 8)) return null;
  const g = [...h, ...Array(fill).fill("0"), ...r].map((x) => parseInt(x, 16));
  return g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : null;
}
const g2v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

export function isBlockedIPv6(a: string): boolean {
  const g = expandIPv6(a);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isBlockedIPv4(g2v4(g[6], g[7])); // mapeada / compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isBlockedIPv4(g2v4(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return isBlockedIPv4(g2v4(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
  if ((g[0] & 0xfe00) === 0xfc00) return true; // ULA fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentación
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true; // discard
  return false;
}

export const isBlockedAddress = (a: string): boolean => (isIP(a) === 4 ? isBlockedIPv4(a) : isIP(a) === 6 ? isBlockedIPv6(a) : true);

export type Resolver = (host: string) => Promise<string[]>;

/** Resuelve el host y exige que TODAS sus direcciones sean públicas. Devuelve la lista validada. */
export async function resolvePublic(host: string, resolve: Resolver): Promise<string[]> {
  let addrs: string[];
  try { addrs = await resolve(host); } catch { throw new UrlRejected("dns_failed", "No se pudo resolver el dominio."); }
  if (!addrs.length) throw new UrlRejected("dns_failed", "El dominio no tiene direcciones.");
  for (const a of addrs) if (isBlockedAddress(a)) throw new UrlRejected("blocked_address", "El dominio resuelve a una dirección no pública.");
  return addrs;
}
