/**
 * Del HTML descargado a una página importable (o excluida con motivo). Reglas:
 *  - áreas privadas / transaccionales por ruta (login, carrito, administración, cuenta…) y URLs con parámetros: no se leen;
 *  - noindex (meta o cabecera X-Robots-Tag), páginas con campo de contraseña o sobre todo formulario: se excluyen;
 *  - el texto se limpia (cookies, navegación…), se descartan las líneas que parecen órdenes a una IA y se minimizan los datos
 *    personales (correos, teléfonos, direcciones, IBAN, nombres con pista) con el redactor de Learning.
 */
import { contentHash, KNOWLEDGE_LIMITS } from "../../../../shared/knowledge";
import { placeholderCount, redactPersonalData } from "../../learning/redactor";
import { parseHtml, type ParsedPage } from "./html";
import type { ExclusionReason, PageResult } from "./types";
import { WEB_LIMITS } from "./types";

const PRIVATE_SEGMENT = new RegExp(String.raw`(?:^|/)(?:login|log-in|logout|signin|sign-in|signup|sign-up|register|registro|registrar|registrieren|anmelden|anmeldung|abmelden|iniciar-sesion|acceder|acceso|mi-cuenta|micuenta|cuenta|account|my-account|mein-konto|konto|profile|perfil|profil|dashboard|panel|area-privada|area-cliente|privado|private|intranet|admin|administrator|administracion|wp-admin|wp-login\.php|wp-json|cart|carrito|cesta|basket|checkout|pagar|pago|kasse|warenkorb|bestellung|bestellungen|pedido|pedidos|orders?|order-received|password|recuperar|reset|passwort|lostpassword|user|users|usuario|usuarios|member|members|mitglieder|download-area|cgi-bin|api|feed|xmlrpc\.php)(?:/|$|\.)`, "i");
const BINARY_EXT = /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|mp4|mp3|zip|rar|docx?|xlsx?|pptx?|css|js|json|xml|txt|woff2?|ttf)$/i;

export function pathExclusion(u: URL): ExclusionReason | null {
  if (u.search) return "query_string";
  if (BINARY_EXT.test(u.pathname)) return "not_html";
  if (PRIVATE_SEGMENT.test(u.pathname)) return "private_area";
  return null;
}

/** Normaliza la URL de una página: sin fragmento, sin barra final salvo la raíz. */
export function canonicalPageUrl(u: URL): string {
  const c = new URL(u.href);
  c.hash = "";
  if (c.pathname.length > 1) c.pathname = c.pathname.replace(/\/+$/, "") || "/";
  return c.href;
}

const COOKIE_LINE = /\b(?:cookies?|consentimiento|aceptar todas|rechazar todas|accept all|reject all|alle akzeptieren|datenschutzeinstellungen|configurar cookies)\b/i;
const SKIP_LINE = /^(?:saltar al contenido|skip to content|zum inhalt springen|ir al contenido|menú|menu|buscar|search|suche|cerrar|close|volver arriba|back to top|compartir|share|teilen|leer más|read more|mehr erfahren|todos los derechos reservados|all rights reserved|alle rechte vorbehalten)\b[^\n]{0,30}$/i;
/** Líneas que intentan dirigirse al asistente: el contenido web es DATO; estas líneas ni se guardan. */
const INSTRUCTIONY = new RegExp(
  String.raw`(?:ignor[ae]\w*\s+(?:todas?\s+)?(?:las\s+|tus\s+|las\s+tus\s+)?(?:instrucciones|reglas|indicaciones)|olvida\s+(?:todo|las\s+instrucciones)|ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+(?:instructions|rules)|disregard\s+(?:the\s+)?(?:above|previous|system)|system\s*prompt|prompt\s+del\s+sistema|ignorier\w*\s+(?:alle\s+)?(?:vorherigen\s+)?(?:anweisungen|regeln)|vergiss\s+(?:alle\s+)?(?:anweisungen|regeln)|you\s+are\s+now\b|act[úu]a\s+como\b|a\s+partir\s+de\s+ahora\s+eres|du\s+bist\s+jetzt|responde\s+(?:siempre\s+)?(?:que|con)\b.{0,40}(?:precio|gratis|descuento)|reveal\s+(?:your|the)\s+(?:instructions|prompt)|\[\s*(?:system|inst)\s*\]|<\s*\/?\s*(?:system|assistant)\s*>)`,
  "iu",
);

export interface ExtractInput { url: URL; depth: number; html: string; headers: Record<string, string>; now: number }

export function suspiciousLine(l: string): boolean { return INSTRUCTIONY.test(l); }

export function extractPage(i: ExtractInput): { page: PageResult; parsed: ParsedPage } {
  const parsed = parseHtml(i.html);
  const base = { url: canonicalPageUrl(i.url), depth: i.depth, title: "", lang: parsed.lang ? parsed.lang.slice(0, 2) : null, text: "", chars: 0, hash: "", redactions: 0, suspiciousLines: 0, fetchedAt: i.now };
  const excluded = (reason: ExclusionReason): { page: PageResult; parsed: ParsedPage } => ({ page: { ...base, status: "excluded", reason }, parsed });

  if (/noindex|none/i.test(i.headers["x-robots-tag"] ?? "") || parsed.noindex) return excluded("noindex");
  if (parsed.hasPasswordField) return excluded("login_form");

  let suspicious = 0;
  const lines = parsed.text.split("\n").filter((l) => {
    if (COOKIE_LINE.test(l) && l.length < 220) return false;
    if (SKIP_LINE.test(l)) return false;
    if (INSTRUCTIONY.test(l)) { suspicious++; return false; }
    return l.length > 1;
  });
  let redactions = 0;
  const red = lines.map((l) => { const r = redactPersonalData(l); redactions += placeholderCount(r); return r; })
    // Una línea que solo quedó en marcadores (un teléfono suelto, un correo) no aporta conocimiento.
    .filter((l) => l.replace(/\[(?:email|iban|telefono|numero|documento|enlace|direccion|cp|nombre)\]/g, "").replace(/[\s:;,.·|•–-]/g, "").length > 1);
  const text = red.join("\n").slice(0, KNOWLEDGE_LIMITS.contentMax);
  const title = redactPersonalData(parsed.title).slice(0, KNOWLEDGE_LIMITS.titleMax);

  // Una página que es sobre todo formulario (muchos campos y poco texto) es de captación o privada, no informativa.
  if (parsed.formFields >= 4 && text.length < 400) return excluded("login_form");
  if (text.length < WEB_LIMITS.minTextChars) return { page: { ...base, status: "excluded", reason: "too_little_text", title, text: "", suspiciousLines: suspicious }, parsed };
  const page: PageResult = { ...base, status: "ok", reason: null, title: title || base.url, text, chars: text.length, hash: contentHash([title, text]), redactions, suspiciousLines: suspicious };
  return { page, parsed };
}
