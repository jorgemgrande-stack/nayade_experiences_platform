/**
 * emailTemplates.ts — Plantillas HTML premium de Náyade Experiences.
 *
 * DISEÑO v2.0 — Resort Aventura Premium
 * Estética: agua · naturaleza · emoción · ocio organizado · resort moderno · experiencia premium
 *
 * Estructura visual homogénea:
 *  1. Cabecera hero: imagen aérea del lago en full-width + overlay azul oscuro + logo centrado
 *  2. Tarjeta central flotante: fondo blanco, sombra suave, bordes redondeados
 *  3. Caja de estado: verde suave (confirmación), naranja (advertencia), rojo (error)
 *  4. Bloques de detalles: tabla clara con iconos lineales
 *  5. Botón CTA: naranja degradado energético, ancho, centrado
 *  6. Bloque emocional: texto inspiracional sobre experiencia
 *  7. Footer: fondo beige arena, datos contacto, claim de marca
 *
 * Compatibilidad: Outlook desktop, Gmail, Apple Mail, responsive híbrido
 * Ancho máximo: 600px · Layout: tablas HTML · CSS inline
 */

import { brandSetting } from "./tenantBrand";
import { BIG_ELEPHANT, contrastRatio } from "../shared/loginBrand";
import { isMultiTenant } from "./_core/tenant";
import { publicBaseUrl } from "./_core/productIdentity";
import { roleLabel as roleLabelOf } from "../shared/roleLabels";
import { ew, emailsAreGeneric } from "./emailVocabulary";
import type { CampaignBlock } from "../shared/connectCampaigns";
import { siteUiText } from "../shared/siteUiText";

// ─── Dynamic brand helpers (read from config cache at call time) ──────────────
const getContactEmail = () => brandSetting("email_reservations", "");
/** Teléfono de atención de la empresa (o su teléfono general); sin ninguno, vacío. */
const getSupportPhone = () => brandSetting("brand_support_phone", "") || brandSetting("brand_phone", "");
/** Enlace para llamar a la empresa con su texto alrededor; sin teléfono, nada. */
function callUs(lead: string, color: string, weight: number, suffix = ""): string {
  const phone = getSupportPhone();
  if (!phone) return "";
  return `${lead}<a href="tel:${escAttr(phone.replace(/\s/g, ""))}" style="color:${color};text-decoration:none;font-weight:${weight};">${escAttr(phone)}</a>${suffix}`;
}

// ─── Marca de la empresa ──────────────────────────────────────────────────────
// Siempre la de la empresa en curso (sus ajustes); sin un dato, vacío: nunca la marca de otra instalación.
const getBrandLogo  = () => brandSetting("brand_logo_url", "");
const getBrandHero  = () => brandSetting("brand_hero_image_url", "");
const getBrandName  = () => brandSetting("brand_name", "");
const getBrandShort = () => brandSetting("brand_short_name", "") || getBrandName();
/** Web de la empresa para el pie: «www.» solo delante de un dominio raíz (no de un subdominio). */
const webHost = (d: string) => (d.startsWith("www.") || d.split(".").length > 2 ? d : `www.${d}`);
const escAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Logotipo de la cabecera: en multi, sin logotipo propio no se pinta (nunca el de otra empresa). */
function headerLogo(mso: boolean): string {
  if (!getBrandLogo()) return "";
  return mso
    ? `<table cellpadding="0" cellspacing="0" border="0"><tr>
                <td align="center" style="border:3px solid #ffffff;padding:4px;background-color:${BRAND_MID_BLUE()};">
                  <img src="${getBrandLogo()}" alt="${escAttr(getBrandName())}" width="72" height="72" style="display:block;border:0;" />
                </td>
              </tr></table>`
    : `<table cellpadding="0" cellspacing="0" border="0"><tr>
              <td align="center" style="display:inline-block;border-radius:50%;border:3px solid rgba(255,255,255,0.85);padding:4px;background:rgba(255,255,255,0.12);">
                <img src="${getBrandLogo()}" alt="${escAttr(getBrandName())}" width="72" height="72"
                     style="display:block;border-radius:50%;border:0;" />
              </td>
            </tr></table>`;
}
/** Nombre grande de la cabecera: el de la empresa. */
function headerBrand(): { title: string; subtitle: string } {
  return { title: escAttr(getBrandName()), subtitle: "" };
}
/**
 * Colores de los correos de la EMPRESA: los suyos (brand_primary_color / brand_accent_color); sin ellos, o si no se
 * leen sobre blanco (4,5:1), la identidad predeterminada de Big Elephant. Se calculan en cada envío (empresa en curso).
 */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
function brandColor(key: string, fallback: string): string {
  const v = brandSetting(key, "").trim();
  return HEX_COLOR.test(v) && (contrastRatio(v, "#ffffff") ?? 0) >= 4.5 ? v : fallback;
}
const BRAND_BLUE = () => brandColor("brand_primary_color", BIG_ELEPHANT.ink);
const BRAND_MID_BLUE = () => BRAND_BLUE();
const BRAND_ORANGE = () => brandColor("brand_accent_color", BIG_ELEPHANT.redInk);
const BRAND_SAND     = "#f5f0e8";  // beige arena para footer
const BRAND_SAND_MID = "#ede8dc";

// ─── SVG icons inline (email-safe) ───────────────────────────────────────────
const SVG = {
  get calendar() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`; },
  get users() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`; },
  get star() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="${BRAND_ORANGE()}" stroke="${BRAND_ORANGE()}" stroke-width="1" style="display:inline-block;vertical-align:middle;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`; },
  get key() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/></svg>`; },
  get fork() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>`; },
  get clock() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`; },
  get phone() { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.79 19.79 0 0 1 1.61 3.41 2 2 0 0 1 3.6 1.21h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 8.91a16 16 0 0 0 6 6l.81-.81a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 21.73 16a2 2 0 0 1 .27.92z"/></svg>`; },
  get mail() { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>`; },
  get map() { return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`; },
  get person() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`; },
  get tag() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`; },
  get chat() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`; },
  get lock() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`; },
  check:    `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><polyline points="20 6 9 17 4 12"/></svg>`,
  alert:    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  error:    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
  get child() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><circle cx="12" cy="5" r="3"/><path d="M12 8v8"/><path d="M9 14l3 4 3-4"/></svg>`; },
  get ref() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`; },
  get wave() { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${BRAND_ORANGE()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle;"><path d="M2 12c.5-2 2-3 4-3s3.5 1 5 3 2.5 3 5 3 3.5-1 4-3"/><path d="M2 6c.5-2 2-3 4-3s3.5 1 5 3 2.5 3 5 3 3.5-1 4-3"/><path d="M2 18c.5-2 2-3 4-3s3.5 1 5 3 2.5 3 5 3 3.5-1 4-3"/></svg>`; },
};

// ─── COMPONENTE 1: Cabecera hero con imagen aérea del lago ────────────────────
// Estructura: imagen de fondo full-width + overlay azul oscuro + logo + titular
// Outlook: VML con type="frame" + tablas sin rgba/gradient/SVG
// Modernos: background-image CSS + gradient overlay + SVG wave
function emailHeader(subtitle?: string, tagline?: string): string {
  const heroHeight = subtitle && tagline ? 260 : subtitle ? 240 : 220;
  return `
  <tr>
    <td style="padding:0;margin:0;">

      <!--[if gte mso 9]>
      <v:rect xmlns:v="urn:schemas-microsoft-com:vml" fill="true" stroke="false"
              style="width:600px;height:${heroHeight}px;display:block;">
        <v:fill type="frame" src="${getBrandHero()}" color="${BRAND_BLUE()}" />
        <v:textbox inset="0,0,0,0">
        <table width="600" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td align="center" style="padding:36px 40px 28px;background-color:${BRAND_BLUE()};">
              ${headerLogo(true)}
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr><td align="center" style="color:#ffffff;font-size:28px;font-weight:900;letter-spacing:5px;font-family:Georgia,serif;padding-top:12px;">${headerBrand().title}</td></tr>
                ${headerBrand().subtitle ? `<tr><td align="center" style="color:#c8d8f0;font-size:10px;letter-spacing:6px;text-transform:uppercase;font-family:Arial,sans-serif;padding-top:2px;">${headerBrand().subtitle}</td></tr>` : ""}
              </table>
              ${subtitle ? `<table cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
                <tr><td align="center" style="background-color:${BRAND_ORANGE()};color:#ffffff;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;padding:6px 20px;font-family:Arial,sans-serif;">${subtitle}</td></tr>
              </table>` : ""}
              ${tagline ? `<table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr><td align="center" style="color:#c8d8f0;font-size:13px;font-family:Arial,sans-serif;line-height:1.5;font-style:italic;padding-top:8px;">${tagline}</td></tr>
              </table>` : ""}
            </td>
          </tr>
        </table>
        </v:textbox>
      </v:rect>
      <table width="600" cellpadding="0" cellspacing="0" border="0"><tr>
        <td height="8" style="background-color:#ffffff;font-size:0;line-height:0;"></td>
      </tr></table>
      <![endif]-->

      <!--[if !mso]><!-->
      <table width="100%" cellpadding="0" cellspacing="0" border="0"
             style="background-color:${BRAND_BLUE()};background-image:url('${getBrandHero()}');background-size:cover;background-position:center top;">
        <tr>
          <td align="center" style="padding:36px 40px 28px;background:linear-gradient(180deg,rgba(10,22,40,0.72) 0%,rgba(10,22,40,0.88) 100%);">
            ${headerLogo(false)}
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
              <tr><td align="center" style="color:#ffffff;font-size:30px;font-weight:900;letter-spacing:5px;font-family:Georgia,'Times New Roman',serif;text-shadow:0 2px 12px rgba(0,0,0,0.5);">${headerBrand().title}</td></tr>
              ${headerBrand().subtitle ? `<tr><td align="center" style="color:rgba(255,255,255,0.65);font-size:10px;letter-spacing:7px;text-transform:uppercase;margin-top:2px;font-family:Arial,sans-serif;padding-top:2px;">${headerBrand().subtitle}</td></tr>` : ""}
            </table>
            ${subtitle ? `<table cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
              <tr><td align="center" style="background:${BRAND_ORANGE()};color:#ffffff;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;padding:6px 20px;border-radius:20px;font-family:Arial,sans-serif;">${subtitle}</td></tr>
            </table>` : ""}
            ${tagline ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px;">
              <tr><td align="center" style="color:rgba(255,255,255,0.80);font-size:13px;font-family:Arial,sans-serif;line-height:1.5;font-style:italic;">${tagline}</td></tr>
            </table>` : ""}
          </td>
        </tr>
      </table>
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${BRAND_BLUE()};"><tr>
        <td style="line-height:0;padding:0;font-size:0;">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 32" preserveAspectRatio="none" width="100%" height="32" style="display:block;width:100%;">
            <path d="M0,16 C100,32 200,0 300,16 C400,32 500,0 600,16 L600,32 L0,32 Z" fill="#ffffff"/>
          </svg>
        </td>
      </tr></table>
      <!--<![endif]-->

    </td>
  </tr>`;
}

// ─── COMPONENTE 7: pie con los datos de la empresa ────────────────────────────
function emailFooter(): string {
  return tenantEmailFooter();
}

/**
 * Pie en multiempresa: los datos de contacto y el nombre de la empresa en curso. Solo lo que tenga
 * configurado (sin respaldos heredados de otra empresa) y sin el lema de Náyade.
 */
function tenantEmailFooter(): string {
  const phone = brandSetting("brand_support_phone", "") || brandSetting("brand_phone", "");
  const email = brandSetting("email_reservations", "");
  const location = brandSetting("brand_location", "");
  const name = getBrandName();
  const contact = [
    phone ? `${SVG.phone}&nbsp;<a href="tel:${escAttr(phone.replace(/\s/g, ""))}" style="color:#8b6914;text-decoration:none;font-weight:600;">${escAttr(phone)}</a>` : "",
    email ? `${SVG.mail}&nbsp;<a href="mailto:${escAttr(email)}" style="color:#8b6914;text-decoration:none;font-weight:600;">${escAttr(email)}</a>` : "",
  ].filter(Boolean).join("&nbsp;&nbsp;&nbsp;");
  return `
  <tr>
    <td style="padding:0;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${BRAND_SAND};"><tr>
        <td style="padding:24px 40px 20px;text-align:center;">
          ${contact ? `<p style="color:#6b5c3e;font-size:13px;margin:0 0 6px;font-family:Arial,sans-serif;line-height:1.8;">${contact}</p>` : ""}
          ${location ? `<p style="color:#8b7355;font-size:12px;margin:0 0 12px;font-family:Arial,sans-serif;">${SVG.map}&nbsp;${escAttr(location)}</p>` : ""}
          ${name ? `<p style="color:#7a6448;font-size:11px;margin:0;font-family:Arial,sans-serif;letter-spacing:1px;">&copy; ${new Date().getFullYear()} ${escAttr(name.toUpperCase())}</p>` : ""}
        </td>
      </tr></table>
    </td>
  </tr>`;
}

// ─── COMPONENTE: Wrapper HTML completo ───────────────────────────────────────
function emailWrapper(title: string, bodyRows: string, lang = "es"): string {
  return `<!DOCTYPE html>
<html lang="${escAttr(lang)}" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>${title.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:AllowPNG/>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#e8edf5;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#e8edf5;padding:32px 0;">
    <tr><td align="center" style="padding:0;">
      <!--[if (gte mso 9)|(IE)]>
      <table width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td>
      <![endif]-->
      <table width="100%" cellpadding="0" cellspacing="0" border="0"
             style="width:100%;background:#ffffff;border-radius:12px;overflow:hidden;max-width:600px;box-shadow:0 4px 24px rgba(10,22,40,0.12);">
        ${bodyRows}
      </table>
      <!--[if (gte mso 9)|(IE)]>
      </td></tr></table>
      <![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}

// ─── COMPONENTE: Fila de detalle con icono ────────────────────────────────────
function detailRow(icon: string, label: string, value: string): string {
  return `<tr>
    <td style="padding:10px 0;border-bottom:1px solid #eef2f7;">
      <table width="100%" cellpadding="0" cellspacing="0"><tr>
        <td width="26" style="vertical-align:middle;">${icon}</td>
        <td style="color:#6b7280;font-size:13px;vertical-align:middle;font-family:Arial,sans-serif;">${label}</td>
        <td align="right" style="color:${BRAND_BLUE()};font-size:13px;font-weight:700;vertical-align:middle;font-family:Arial,sans-serif;">${value}</td>
      </tr></table>
    </td>
  </tr>`;
}

// ─── COMPONENTE 3: Caja de estado ─────────────────────────────────────────────
function statusBlock(type: "success" | "warning" | "error", title: string, body: string): string {
  const cfg = {
    success: { bg: "#f0fdf4", border: "#22c55e", icon: SVG.check,  titleColor: "#166534", bodyColor: "#15803d" },
    warning: { bg: "#fffbeb", border: "#f59e0b", icon: SVG.alert,  titleColor: "#92400e", bodyColor: "#b45309" },
    error:   { bg: "#fef2f2", border: "#ef4444", icon: SVG.error,  titleColor: "#991b1b", bodyColor: "#b91c1c" },
  };
  const c = cfg[type];
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;">
    <tr><td style="background:${c.bg};border-left:4px solid ${c.border};border-radius:0 8px 8px 0;padding:14px 18px;">
      <p style="margin:0 0 5px;color:${c.titleColor};font-weight:700;font-size:14px;font-family:Arial,sans-serif;">${c.icon}&nbsp;${title}</p>
      <p style="margin:0;color:${c.bodyColor};font-size:13px;line-height:1.6;font-family:Arial,sans-serif;">${body}</p>
    </td></tr>
  </table>`;
}

// ─── COMPONENTE 5: Botón CTA naranja degradado ────────────────────────────────
// Estructura segura para email: tabla con celda coloreada (compatible Outlook)
// Botón a prueba de clientes: VML (roundrect) para Outlook + <a> con color
// SÓLIDO para el resto. Sin degradados (Outlook no los soporta) y SIEMPRE con
// texto blanco explícito, para que la tipografía nunca quede invisible.
function ctaButton(text: string, href: string, fillColor: string = BRAND_ORANGE()): string {
  // Sin correo de contacto configurado, un botón «mailto:» vacío no lleva a ningún sitio: no se pinta
  if (/^mailto:\s*$/i.test(href)) return "";
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
    <tr><td align="center">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word"
        href="${href}" style="height:52px;v-text-anchor:middle;width:320px;" arcsize="10%" stroke="f" fillcolor="${fillColor}">
        <w:anchorlock/>
        <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;letter-spacing:0.5px;">${text}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-->
      <a href="${href}"
         style="display:inline-block;background-color:${fillColor};background:${fillColor};color:#ffffff;font-size:16px;font-weight:800;padding:15px 44px;border-radius:8px;text-decoration:none;letter-spacing:0.5px;font-family:Arial,Helvetica,sans-serif;border:0;mso-hide:all;">
        ${text}
      </a>
      <!--<![endif]-->
    </td></tr>
  </table>`;
}

// ─── COMPONENTE 4: Bloque de detalles con fondo ───────────────────────────────
function detailsCard(rows: string, cardTitle?: string): string {
  return `<tr><td style="padding:0 32px 12px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
      <tr><td style="padding:18px 22px;">
        <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">
          ${cardTitle ?? ew("DETALLES DE TU EXPERIENCIA", "DETALLES")}
        </p>
        <table width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      </td></tr>
    </table>
  </td></tr>`;
}

// ─── COMPONENTE 6: Bloque emocional (texto inspiracional) ─────────────────────
function emotionalBlock(text: string): string {
  // Fallback Outlook: bgcolor + background-color sólido ANTES del linear-gradient.
  // Outlook no renderiza linear-gradient — sin fallback, el fondo se queda blanco
  // y el texto blanco queda invisible.
  return `<tr><td style="padding:0 32px 16px;">
    <table width="100%" cellpadding="0" cellspacing="0" bgcolor="${BRAND_MID_BLUE()}" style="background-color:${BRAND_MID_BLUE()};background:linear-gradient(135deg,${BRAND_BLUE()},${BRAND_MID_BLUE()});border-radius:10px;">
      <tr><td style="padding:20px 24px;text-align:center;">
        <p style="color:#ffffff;font-size:14px;font-family:Georgia,'Times New Roman',serif;font-style:italic;line-height:1.7;margin:0;">${text}</p>
      </td></tr>
    </table>
  </td></tr>`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 1: Confirmación de reserva de experiencia/pack (pago Redsys OK)
// ═══════════════════════════════════════════════════════════════════════════════
export interface ReservationConfirmData {
  merchantOrder: string;
  productName: string;
  customerName: string;
  date: string;
  people: number;
  amount: string;              // total final pagado, ej. "44,00 €"
  extras?: string;
  reservationUrl?: string;     // URL pública /presupuesto/{publicToken} — botón "Ver tu reserva"
  // Desglose opcional — si llegan, se renderiza una tabla "Subtotal / Descuento / Total"
  quantity?: number;           // unidades del producto principal (ej. 5 pases)
  unitPrice?: number;          // precio unitario en €
  subtotal?: number;           // subtotal antes de descuento, en €
  discount?: number;           // importe del descuento, en € (omitir o 0 si no hay)
  discountReason?: string;     // motivo legible del descuento (ej. "Código WELCOME10 (-10%)")
  /** true si la reserva queda confirmada pero el pago aún está pendiente de cobro
   *  (ej. presupuesto convertido a reserva por el admin sin cobro inmediato).
   *  Por defecto false: mantiene el copy actual de "pago procesado correctamente". */
  paymentPending?: boolean;
}

export function buildReservationConfirmHtml(d: ReservationConfirmData): string {
  const body = `
    ${emailHeader(ew("Reserva Confirmada", "Pedido Confirmado"), ew("Tu experiencia perfecta empieza aqu&iacute;", "Gracias por tu compra"))}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.customerName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        ${ew("Tu reserva ha sido", "Tu pedido ha sido")} <strong style="color:#166534;">${ew("confirmada", "confirmado")}</strong>${d.paymentPending ? "" : " y el pago procesado correctamente"}.
        ${ew("&#161;Te esperamos!", "Gracias por confiar en nosotros.")}
      </p>
      ${d.paymentPending
        ? statusBlock("success", ew("Reserva confirmada", "Pedido confirmado"), ew("Tu plaza est&aacute; reservada. El pago queda pendiente de gesti&oacute;n con nuestro equipo.", "El pago queda pendiente de gesti&oacute;n con nuestro equipo."))
        : statusBlock("success", "Pago procesado correctamente", ew("Tu plaza est&aacute; reservada. Recibir&aacute;s toda la informaci&oacute;n necesaria para el d&iacute;a de tu visita.", "Hemos recibido tu pago. Te avisaremos de cualquier novedad sobre tu pedido."))}
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.star,     ew("Experiencia", "Producto o servicio"),  d.productName)}
      ${detailRow(SVG.calendar, "Fecha",        d.date)}
      ${detailRow(SVG.users,    ew("Personas", "Cantidad"),     emailsAreGeneric() ? String(d.people) : `${d.people} persona${d.people !== 1 ? "s" : ""}`)}
      ${d.extras && d.extras !== "Ninguno" ? detailRow(SVG.tag, "Extras", d.extras) : ""}
    `)}
    ${(d.quantity != null && d.unitPrice != null && d.subtotal != null) ? `
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;">
        <tr><td style="padding:14px 18px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="padding:4px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">
                ${d.quantity} &times; ${Number(d.unitPrice).toFixed(2).replace(".", ",")} &euro;
              </td>
              <td align="right" style="padding:4px 0;color:#1e293b;font-size:13px;font-family:Arial,sans-serif;">
                ${Number(d.subtotal).toFixed(2).replace(".", ",")} &euro;
              </td>
            </tr>
            ${(d.discount != null && Number(d.discount) > 0) ? `
            <tr>
              <td style="padding:4px 0;color:#16a34a;font-size:13px;font-family:Arial,sans-serif;">
                Descuento${d.discountReason ? ` &mdash; <span style="color:#9ca3af;font-size:12px;">${d.discountReason}</span>` : ""}
              </td>
              <td align="right" style="padding:4px 0;color:#16a34a;font-size:13px;font-weight:700;font-family:Arial,sans-serif;">
                -${Number(d.discount).toFixed(2).replace(".", ",")} &euro;
              </td>
            </tr>` : ""}
          </table>
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" bgcolor="${BRAND_MID_BLUE()}" style="background-color:${BRAND_MID_BLUE()};background:linear-gradient(135deg,${BRAND_BLUE()},${BRAND_MID_BLUE()});border-radius:10px;">
        <tr>
          <td style="padding:14px 20px;color:#ffffff;font-size:13px;font-family:Arial,sans-serif;">Total pagado</td>
          <td align="right" style="padding:14px 20px;color:#ffffff;font-size:26px;font-weight:900;font-family:Georgia,serif;">${d.amount}</td>
        </tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
            ${SVG.ref}&nbsp;<strong>${ew("Referencia de reserva", "Referencia del pedido")}:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.merchantOrder}</span><br/>
            <span style="color:#9ca3af;font-size:12px;">Guarda este n&uacute;mero para cualquier consulta.</span>
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${d.reservationUrl ? `<tr><td style="padding:8px 32px 24px;text-align:center;">
        ${ctaButton(ew("Ver tu reserva", "Ver tu pedido"), d.reservationUrl)}
        <p style="color:#9ca3af;font-size:11px;margin:10px 0 0;font-family:Arial,sans-serif;">
          Accede a los detalles, descarga tu factura y consulta ${ew("tu reserva", "tu pedido")} en cualquier momento
        </p>
      </td></tr>` : ""}
    ${emotionalBlock(ew("El agua, la naturaleza y la emoci&oacute;n te esperan. &#161;Nos vemos pronto!", "Gracias por confiar en nosotros."))}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar ${ew("tu reserva", "tu pedido")}? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(ew("Reserva Confirmada", "Pedido Confirmado") + " — " + getBrandName(), body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 1-PARTNER: Confirmación de reserva DELEGADA por un PARTNER
// El cliente final paga AL PARTNER (no a Náyade), y no conocemos ese pago. Por eso
// es una plantilla propia: sin "pago procesado", sin importe/Total, y aclarando que
// el cobro se gestiona con el partner.
// ═══════════════════════════════════════════════════════════════════════════════
export interface PartnerReservationConfirmData {
  merchantOrder: string;
  productName: string;
  customerName: string;
  date: string;
  people: number;
  partnerName: string;
  reservationUrl?: string;
  /** Desglose de actividades (multi-línea), SIN importes. HTML ya formateado. */
  detailHtml?: string;
}

export function buildPartnerReservationConfirmHtml(d: PartnerReservationConfirmData): string {
  const body = `
    ${emailHeader(ew("Reserva Confirmada", "Pedido Confirmado"), ew("Tu experiencia perfecta empieza aqu&iacute;", "Gracias por tu compra"))}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.customerName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        ${ew("Tu reserva ha sido", "Tu pedido ha sido")} <strong style="color:#166534;">${ew("confirmada", "confirmado")}</strong>.
        ${ew("&#161;Te esperamos!", "Gracias por confiar en nosotros.")}
      </p>
      ${statusBlock("success", ew("Reserva confirmada", "Pedido confirmado"), `${ew("Tu reserva ha sido gestionada", "Tu pedido ha sido gestionado")} a trav&eacute;s de <strong>${d.partnerName}</strong>. El pago se tramita directamente con ellos; para cualquier cuesti&oacute;n sobre el cobro, contacta con <strong>${d.partnerName}</strong>${ew(". Recibir&aacute;s toda la informaci&oacute;n necesaria para el d&iacute;a de tu visita.", ".")}`)}
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.star,     ew("Experiencia", "Producto o servicio"),    d.productName)}
      ${detailRow(SVG.calendar, "Fecha",          d.date)}
      ${detailRow(SVG.users,    ew("Personas", "Cantidad"),       emailsAreGeneric() ? String(d.people) : `${d.people} persona${d.people !== 1 ? "s" : ""}`)}
      ${detailRow(SVG.tag,      "Gestionada por", d.partnerName)}
    `)}
    ${d.detailHtml ? `<tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;">
        <tr><td style="padding:14px 18px;color:#374151;font-size:13px;line-height:1.7;font-family:Arial,sans-serif;">
          <strong>${ew("Detalle de actividades", "Detalle")}:</strong><br/>${d.detailHtml}
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
            ${SVG.ref}&nbsp;<strong>${ew("Referencia de reserva", "Referencia del pedido")}:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.merchantOrder}</span><br/>
            <span style="color:#9ca3af;font-size:12px;">Guarda este n&uacute;mero para cualquier consulta.</span>
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${d.reservationUrl ? `<tr><td style="padding:8px 32px 24px;text-align:center;">
        ${ctaButton(ew("Ver tu reserva", "Ver tu pedido"), d.reservationUrl)}
        <p style="color:#9ca3af;font-size:11px;margin:10px 0 0;font-family:Arial,sans-serif;">
          Accede a los detalles de ${ew("tu reserva", "tu pedido")} en cualquier momento
        </p>
      </td></tr>` : ""}
    ${emotionalBlock(ew("El agua, la naturaleza y la emoci&oacute;n te esperan. &#161;Nos vemos pronto!", "Gracias por confiar en nosotros."))}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar ${ew("tu reserva", "tu pedido")}? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(ew("Reserva Confirmada", "Pedido Confirmado") + " — " + getBrandName(), body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 2: Pago fallido de experiencia/pack (Redsys KO)
// ═══════════════════════════════════════════════════════════════════════════════
export interface ReservationFailedData {
  merchantOrder: string;
  productName: string;
  customerName: string;
  responseCode: string;
}

export function buildReservationFailedHtml(d: ReservationFailedData): string {
  const body = `
    ${emailHeader("Pago No Completado")}
    <tr><td style="padding:28px 32px 24px;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.customerName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Lamentablemente no hemos podido procesar el pago de ${ew("tu reserva para", "tu pedido de")}
        <strong>${d.productName}</strong>. Esto puede deberse a un problema temporal con tu banco.
      </p>
      ${statusBlock("error", "Pago no procesado", `Referencia: <strong>${d.merchantOrder}</strong> &middot; C&oacute;digo: ${d.responseCode}`)}
      <p style="color:#6b7280;font-size:14px;margin:16px 0 0;line-height:1.7;font-family:Arial,sans-serif;">
        Puedes intentarlo de nuevo o contactarnos y te ayudamos a completar ${ew("la reserva", "el pedido")}:
      </p>
      ${ctaButton("Contactar ahora", `mailto:${getContactEmail()}`)}
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper("Pago No Completado — " + getBrandName(), body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 3: Reserva de restaurante recibida (cliente)
// ═══════════════════════════════════════════════════════════════════════════════
export interface RestaurantBookingData {
  guestName: string;
  restaurantName: string;
  date: string;
  time: string;
  guests: number;
  locator: string;
  depositAmount: string;
  requiresPayment: boolean;
}

export function buildRestaurantConfirmHtml(d: RestaurantBookingData): string {
  const status = d.requiresPayment
    ? statusBlock("warning", "Dep&oacute;sito pendiente",
        `Tu reserva est&aacute; registrada pero necesita el pago del dep&oacute;sito (<strong>${d.depositAmount} &euro;</strong>) para quedar confirmada. Recibir&aacute;s el enlace de pago en breve.`)
    : statusBlock("success", "Reserva confirmada",
        "&#161;Tu mesa est&aacute; reservada! Te esperamos para disfrutar de la mejor gastronom&iacute;a.");

  const body = `
    ${emailHeader(`Mesa en ${d.restaurantName}`, "Tu mesa est&aacute; reservada")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.guestName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos recibido tu solicitud de reserva en <strong>${d.restaurantName}</strong>. Aqu&iacute; tienes el resumen:
      </p>
      ${status}
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.fork,     "Restaurante",  d.restaurantName)}
      ${detailRow(SVG.calendar, "Fecha",        d.date)}
      ${detailRow(SVG.clock,    "Hora",         d.time)}
      ${detailRow(SVG.users,    "Comensales",   `${d.guests} persona${d.guests !== 1 ? "s" : ""}`)}
      ${detailRow(SVG.key,      "Localizador",  `<span style="font-size:17px;color:${BRAND_ORANGE()};font-weight:900;">${d.locator}</span>`)}
    `)}
    ${emotionalBlock("La mejor gastronom&iacute;a y momentos inolvidables te esperan.")}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar tu reserva? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Reserva en ${d.restaurantName} — ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 4: Link de pago de depósito de restaurante (cliente)
// ═══════════════════════════════════════════════════════════════════════════════
export interface RestaurantPaymentLinkData {
  guestName: string;
  guestEmail: string;
  restaurantName: string;
  date: string;
  time: string;
  guests: number;
  locator: string;
  depositAmount: string;
  redsysUrl: string;
  merchantParams: string;
  signatureVersion: string;
  signature: string;
}

export function buildRestaurantPaymentLinkHtml(d: RestaurantPaymentLinkData): string {
  const body = `
    ${emailHeader("Confirma tu Reserva", `Dep&oacute;sito de ${d.depositAmount} &euro; pendiente`)}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.guestName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Tu reserva en <strong>${d.restaurantName}</strong> est&aacute; casi lista.
        Para confirmarla, abona el dep&oacute;sito de <strong style="color:${BRAND_ORANGE()};font-size:17px;">${d.depositAmount} &euro;</strong>.
      </p>
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.fork,     "Restaurante",  d.restaurantName)}
      ${detailRow(SVG.calendar, "Fecha",        d.date)}
      ${detailRow(SVG.clock,    "Hora",         d.time)}
      ${detailRow(SVG.users,    "Comensales",   `${d.guests} persona${d.guests !== 1 ? "s" : ""}`)}
      ${detailRow(SVG.key,      "Localizador",  `<span style="font-size:17px;color:${BRAND_ORANGE()};font-weight:900;">${d.locator}</span>`)}
    `)}
    <tr><td style="padding:8px 32px 28px;text-align:center;">
      <p style="color:#374151;font-size:14px;margin:0 0 16px;font-family:Arial,sans-serif;">Haz clic para pagar el dep&oacute;sito de forma segura:</p>
      <form method="POST" action="${d.redsysUrl}" style="display:inline;">
        <input type="hidden" name="Ds_SignatureVersion" value="${d.signatureVersion}" />
        <input type="hidden" name="Ds_MerchantParameters" value="${d.merchantParams}" />
        <input type="hidden" name="Ds_Signature" value="${d.signature}" />
        <button type="submit"
          style="display:inline-block;background-color:${BRAND_ORANGE()};background:${BRAND_ORANGE()};color:#ffffff;border:none;padding:16px 44px;border-radius:8px;font-size:16px;font-weight:900;cursor:pointer;letter-spacing:0.5px;font-family:Arial,sans-serif;">
          Pagar ${d.depositAmount} &euro;
        </button>
      </form>
      <p style="color:#9ca3af;font-size:12px;margin:14px 0 0;font-family:Arial,sans-serif;">
        Pago seguro. Tu reserva quedar&aacute; confirmada autom&aacute;ticamente.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Confirma tu reserva — ${d.restaurantName} — ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 5: Invitación / activación de cuenta (usuario del backoffice)
// ═══════════════════════════════════════════════════════════════════════════════
export interface InviteEmailData {
  name: string;
  role: string;
  setPasswordUrl: string;
}

export function buildInviteHtml(d: InviteEmailData): string {
  const roleLabel = roleLabelOf(d.role);
  const body = `
    ${emailHeader("Bienvenido al Equipo", `Plataforma de Gesti&oacute;n de ${escAttr(getBrandName())}`)}
    <tr><td style="padding:28px 32px 0;">
      <h2 style="color:${BRAND_BLUE()};font-size:22px;margin:0 0 12px;font-weight:700;font-family:Georgia,serif;">&#161;Hola ${escAttr(d.name)}!</h2>
      <p style="color:#6b7280;font-size:15px;line-height:1.7;margin:0 0 16px;font-family:Arial,sans-serif;">
        Se ha creado una cuenta para ti en la plataforma de gesti&oacute;n de <strong>${escAttr(getBrandName())}</strong>
        con el rol de:
      </p>
      <table cellpadding="0" cellspacing="0" style="margin-bottom:20px;"><tr>
        <td style="background:linear-gradient(135deg,${BRAND_BLUE()},${BRAND_MID_BLUE()});color:#ffffff;padding:8px 22px;border-radius:20px;font-size:13px;font-weight:700;letter-spacing:1px;font-family:Arial,sans-serif;">
          ${roleLabel}
        </td>
      </tr></table>
      <p style="color:#6b7280;font-size:15px;line-height:1.7;margin:0 0 8px;font-family:Arial,sans-serif;">
        Para activar tu cuenta y establecer tu contrase&ntilde;a, haz clic en el bot&oacute;n de abajo.
        Este enlace es v&aacute;lido durante <strong>72 horas</strong>.
      </p>
      ${ctaButton("Activar mi cuenta", d.setPasswordUrl)}
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
        <tr><td style="background:#f8fafc;border-left:4px solid ${BRAND_BLUE()};border-radius:0 8px 8px 0;padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
            Si el bot&oacute;n no funciona, copia y pega este enlace en tu navegador:<br/>
            <a href="${d.setPasswordUrl}" style="color:${BRAND_ORANGE()};word-break:break-all;font-size:12px;">${d.setPasswordUrl}</a>
          </p>
        </td></tr>
      </table>
      <p style="color:#9ca3af;font-size:13px;line-height:1.6;margin:0 0 28px;font-family:Arial,sans-serif;">
        Si no esperabas este email, puedes ignorarlo con seguridad.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Bienvenido a ${getBrandName()} — Activa tu cuenta`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 6: Recuperación de contraseña
// ═══════════════════════════════════════════════════════════════════════════════
export interface PasswordResetData {
  name: string;
  resetUrl: string;
  expiryMinutes: number;
}

export function buildPasswordResetHtml(d: PasswordResetData): string {
  const body = `
    ${emailHeader("Recuperar Contrase&ntilde;a")}
    <tr><td style="padding:28px 32px 0;">
      <h2 style="color:${BRAND_BLUE()};font-size:20px;margin:0 0 12px;font-weight:700;font-family:Georgia,serif;">Restablecer contrase&ntilde;a</h2>
      <p style="color:#6b7280;font-size:15px;line-height:1.7;margin:0 0 12px;font-family:Arial,sans-serif;">Hola <strong>${d.name}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;line-height:1.7;margin:0 0 8px;font-family:Arial,sans-serif;">
        Hemos recibido una solicitud para restablecer la contrase&ntilde;a de tu cuenta.
        Haz clic en el bot&oacute;n de abajo para crear una nueva contrase&ntilde;a:
      </p>
      ${ctaButton("Restablecer contrase&ntilde;a", d.resetUrl)}
      ${statusBlock("warning", "Enlace temporal",
        `Este enlace caduca en <strong>${d.expiryMinutes} minutos</strong>. Si no solicitaste este cambio, puedes ignorar este mensaje.`)}
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
        <tr><td style="background:#f8fafc;border-left:4px solid ${BRAND_BLUE()};border-radius:0 8px 8px 0;padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
            Si el bot&oacute;n no funciona, copia y pega este enlace en tu navegador:<br/>
            <a href="${d.resetUrl}" style="color:${BRAND_ORANGE()};word-break:break-all;font-size:12px;">${d.resetUrl}</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper("Recuperar contraseña — " + getBrandName(), body);
}

export interface ActivityEmailEntry {
  experienceTitle: string;
  participants: number;
  details: Record<string, string | number>;
}

// ─── Helper: bloque de actividades enriquecidas ─────────────────────────────
function buildActivitiesBlock(activities: ActivityEmailEntry[]): string {
  const labelMap: Record<string, string> = {
    duration: 'Duraci\u00f3n', jumps: 'Saltos', level: 'Nivel', type: 'Tipo', notes: 'Notas'
  };
  const rows = activities.map((act) => {
    const detailChips = Object.entries(act.details || {})
      .map(([k, v]) => `<span style="display:inline-block;background:#dbeafe;color:#1e40af;border-radius:20px;padding:2px 10px;font-size:11px;font-weight:600;margin:2px 3px 2px 0;font-family:Arial,sans-serif;">${labelMap[k] ?? k}: ${String(v)}</span>`)
      .join('');
    return `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #eef2f7;">
          <table width="100%" cellpadding="0" cellspacing="0"><tr>
            <td style="color:${BRAND_BLUE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">
              ${SVG.star}&nbsp;${act.experienceTitle}
            </td>
            <td align="right" style="color:${BRAND_ORANGE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;white-space:nowrap;">
              ${act.participants} pax
            </td>
          </tr></table>
          ${detailChips ? `<div style="margin-top:5px;">${detailChips}</div>` : ''}
        </td>
      </tr>`;
  }).join('');
  return `<tr><td style="padding:0 32px 12px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:linear-gradient(135deg,#eff6ff,#dbeafe);border-radius:10px;border:1px solid #bfdbfe;">
      <tr><td style="padding:18px 22px;">
        <p style="color:#1e40af;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">${ew("Actividades solicitadas", "Productos o servicios solicitados")}</p>
        <table width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      </td></tr>
    </table>
  </td></tr>`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 7: Solicitud de presupuesto — Email al usuario (confirmación)
// ═══════════════════════════════════════════════════════════════════════════════

export interface BudgetRequestEmailData {
  name: string;
  email: string;
  phone: string;
  arrivalDate: string;
  adults: number;
  children: number;
  selectedCategory: string;
  selectedProduct: string;
  comments: string;
  submittedAt: string;
  activitiesJson?: ActivityEmailEntry[];
}

/** Los datos de la solicitud llegan de un formulario PÚBLICO: nunca entran sin escapar en el HTML. */
function safeBudget(d: BudgetRequestEmailData): BudgetRequestEmailData {
  return {
    ...d,
    name: escAttr(d.name ?? ""),
    email: escAttr(d.email ?? ""),
    phone: escAttr(d.phone ?? ""),
    arrivalDate: escAttr(d.arrivalDate ?? ""),
    selectedCategory: escAttr(d.selectedCategory ?? ""),
    selectedProduct: escAttr(d.selectedProduct ?? ""),
    comments: escAttr(d.comments ?? ""),
    submittedAt: escAttr(d.submittedAt ?? ""),
  };
}

export function buildBudgetRequestUserHtml(raw: BudgetRequestEmailData): string {
  const d = safeBudget(raw);
  const body = `
    ${emailHeader("Solicitud Recibida", ew("Tu experiencia perfecta empieza aqu&iacute;", "Te responderemos muy pronto"))}
    <tr><td style="padding:28px 32px 0;">
      <h2 style="color:${BRAND_BLUE()};font-size:22px;margin:0 0 12px;font-weight:700;font-family:Georgia,serif;">&#161;Hola ${escAttr(d.name)}!</h2>
      <p style="color:#6b7280;font-size:15px;line-height:1.7;margin:0 0 16px;font-family:Arial,sans-serif;">
        Hemos recibido tu solicitud de presupuesto y ya estamos preparando una propuesta personalizada
        ${ew("para que vivas una jornada inolvidable", "a tu medida")}${emailsAreGeneric() ? "" : getBrandName() ? ` con ${escAttr(getBrandName())}` : ""}.
      </p>
      ${statusBlock("success", "Solicitud recibida correctamente",
        "Te contactaremos en menos de 24 horas.")}
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.calendar, "Fecha prevista",          d.arrivalDate)}
      ${detailRow(SVG.users,    "Adultos",                 String(d.adults))}
      ${detailRow(SVG.child,    "Ni&ntilde;os",            String(d.children))}
      ${detailRow(SVG.tag,      "Categor&iacute;a",        d.selectedCategory)}
      ${!d.activitiesJson?.length ? detailRow(SVG.star, ew("Experiencia solicitada", "Producto o servicio solicitado"), d.selectedProduct) : ""}
      ${d.comments ? detailRow(SVG.chat, "Comentarios", d.comments) : ""}
      ${detailRow(SVG.phone,    "Tel&eacute;fono de contacto", d.phone)}
    `)}
    ${d.activitiesJson?.length ? buildActivitiesBlock(d.activitiesJson) : ""}
    ${emotionalBlock("&#161;Te esperamos! Gracias por confiar en nosotros.")}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar alg&uacute;n dato? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper("Solicitud de presupuesto recibida — " + getBrandName(), body);
}

export function buildBudgetRequestAdminHtml(raw: BudgetRequestEmailData): string {
  const d = safeBudget(raw);
  const body = `
    ${emailHeader("Nueva Solicitud", "Acci&oacute;n requerida en menos de 24h")}
    <tr><td style="padding:28px 32px 0;">
      <h2 style="color:${BRAND_BLUE()};font-size:20px;margin:0 0 12px;font-weight:700;font-family:Georgia,serif;">Nueva solicitud de presupuesto</h2>
      ${statusBlock("warning", "Acci&oacute;n requerida",
        "Se ha recibido una nueva solicitud de presupuesto. Contacta al cliente en menos de 24 horas.")}
    </td></tr>
    ${detailsCard(`
      ${detailRow(SVG.person,   "Nombre",                  d.name)}
      ${detailRow(SVG.mail,     "Email",                   d.email)}
      ${detailRow(SVG.phone,    "Tel&eacute;fono",         d.phone)}
      ${detailRow(SVG.calendar, ew("D&iacute;a de llegada", "Fecha prevista"),   d.arrivalDate)}
      ${detailRow(SVG.users,    "Adultos",                 String(d.adults))}
      ${detailRow(SVG.child,    "Ni&ntilde;os",            String(d.children))}
      ${detailRow(SVG.tag,      "Categor&iacute;a",        d.selectedCategory)}
      ${!d.activitiesJson?.length ? detailRow(SVG.star, ew("Experiencia solicitada", "Producto o servicio solicitado"), d.selectedProduct) : ""}
      ${d.comments ? detailRow(SVG.chat, "Comentarios", d.comments) : ""}
      ${detailRow(SVG.clock,    "Fecha de env&iacute;o",   d.submittedAt)}
    `)}
    ${d.activitiesJson?.length ? buildActivitiesBlock(d.activitiesJson) : ""}
    <tr><td style="padding:0 32px 28px;">
      ${ctaButton("Contactar al cliente", `mailto:${d.email}`)}
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper("Nueva solicitud de presupuesto — " + getBrandName(), body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 8: Presupuesto enviado al cliente (CRM → Cliente)
// ═══════════════════════════════════════════════════════════════════════════════
export interface QuoteEmailData {
  quoteNumber: string;
  title: string;
  clientName: string;
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  validUntil?: Date;
  notes?: string;
  conditions?: string;
  paymentLinkUrl?: string;
  installmentPlan?: {
    firstRequiredAmountCents: number | null;
    installments: {
      installmentNumber: number;
      amountCents: number;
      dueDate: string;
      isRequiredForConfirmation: boolean;
    }[];
  };
}

export function buildQuoteHtml(d: QuoteEmailData): string {
  const itemRowsHtml = d.items
    .map(
      (item) =>
        `<tr>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${item.description}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:center;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${item.quantity}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${Number(item.unitPrice).toFixed(2)} &euro;</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${Number(item.total).toFixed(2)} &euro;</td>
        </tr>`
    )
    .join("");

  const totalsBlock = `<tr><td style="padding:0 32px 12px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
      <tr><td style="padding:18px 22px;">
        <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">${d.title}</p>
        <table width="100%" cellpadding="0" cellspacing="0">
          <thead>
            <tr style="background:${BRAND_BLUE()};">
              <th style="padding:9px 8px;text-align:left;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Descripci&oacute;n</th>
              <th style="padding:9px 8px;text-align:center;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Cant.</th>
              <th style="padding:9px 8px;text-align:right;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Precio</th>
              <th style="padding:9px 8px;text-align:right;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Total</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">
          ${Number(d.discount) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Descuento</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">-${Number(d.discount).toFixed(2)} &euro;</td></tr>` : ""}
          ${Number(d.tax) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${Number(d.tax).toFixed(2)} &euro;</td></tr>` : ""}
          <tr style="background:${BRAND_BLUE()};"><td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;font-family:Arial,sans-serif;">TOTAL</td><td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${Number(d.total).toFixed(2)} &euro;</td></tr>
        </table>
      </td></tr>
    </table>
  </td></tr>`;

  const validUntilBlock = d.validUntil
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fffbeb;border-left:4px solid #f59e0b;border-radius:0 8px 8px 0;">
          <tr><td style="padding:12px 18px;">
            <p style="color:#92400e;font-size:13px;margin:0;font-family:Arial,sans-serif;">
              &#9203; Esta propuesta es v&aacute;lida hasta el <strong>${new Date(d.validUntil).toLocaleDateString("es-ES")}</strong>
            </p>
          </td></tr>
        </table>
      </td></tr>`
    : "";

  const notesBlock = d.notes
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
          <tr><td style="padding:14px 18px;">
            <p style="color:#374151;font-size:14px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">${d.notes}</p>
          </td></tr>
        </table>
      </td></tr>`
    : "";

  const installmentBlock = d.installmentPlan && d.installmentPlan.installments.length > 0
    ? (() => {
        const plan = d.installmentPlan!;
        const firstAmountEuros = plan.firstRequiredAmountCents ? (plan.firstRequiredAmountCents / 100).toFixed(2) : null;
        const rowsHtml = plan.installments.map((inst) => {
          const isRequired = inst.isRequiredForConfirmation;
          const euros = (inst.amountCents / 100).toFixed(2);
          const dueDateStr = inst.dueDate;
          return `<tr>
            <td style="padding:9px 12px;border-bottom:1px solid #ede9fe;color:#374151;font-size:13px;font-family:Arial,sans-serif;">
              Cuota ${inst.installmentNumber}${isRequired ? ` <span style="font-size:11px;color:#7c3aed;font-weight:700;">(inaplazable)</span>` : ""}
            </td>
            <td style="padding:9px 12px;border-bottom:1px solid #ede9fe;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${dueDateStr}</td>
            <td style="padding:9px 12px;border-bottom:1px solid #ede9fe;text-align:right;color:#7c3aed;font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${euros} &euro;</td>
          </tr>`;
        }).join("");
        return `<tr><td style="padding:0 32px 12px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf5ff;border:2px solid #ddd6fe;border-radius:10px;">
            <tr><td style="padding:16px 22px 0;">
              <p style="color:#5b21b6;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 4px;font-family:Arial,sans-serif;">&#128197; Plan de Pago Fraccionado</p>
              <p style="color:#7c3aed;font-size:13px;margin:0 0 12px;font-family:Arial,sans-serif;">
                Este presupuesto se abona en ${plan.installments.length} cuota${plan.installments.length !== 1 ? "s" : ""}.
                ${firstAmountEuros ? `El primer pago que se realizar&aacute; ahora es de <strong>${firstAmountEuros} &euro;</strong>.` : ""}
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                <thead>
                  <tr style="background:#7c3aed;">
                    <th style="padding:8px 12px;text-align:left;color:#fff;font-size:11px;font-family:Arial,sans-serif;">Cuota</th>
                    <th style="padding:8px 12px;text-align:left;color:#fff;font-size:11px;font-family:Arial,sans-serif;">Fecha</th>
                    <th style="padding:8px 12px;text-align:right;color:#fff;font-size:11px;font-family:Arial,sans-serif;">Importe</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </td></tr>
            <tr><td style="padding:12px 22px;">
              <p style="color:#9ca3af;font-size:12px;margin:0;font-family:Arial,sans-serif;">Importe total del presupuesto: ${Number(d.total).toFixed(2)} &euro;</p>
            </td></tr>
          </table>
        </td></tr>`;
      })()
    : "";

  const ctaBlock = d.paymentLinkUrl
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:2px solid #fed7aa;border-radius:10px;">
          <tr><td style="padding:24px;text-align:center;">
            <p style="color:#9a3412;font-size:14px;font-weight:700;margin:0 0 6px;font-family:Arial,sans-serif;">&#128274; ${ew("Tu reserva", "Tu pedido")} est&aacute; a un clic</p>
            <p style="color:#c2410c;font-size:13px;margin:0 0 16px;font-family:Arial,sans-serif;">Haz clic en el bot&oacute;n para confirmar y pagar de forma segura</p>
            ${ctaButton("Confirmar y Pagar Ahora", d.paymentLinkUrl)}
            <p style="color:#9ca3af;font-size:12px;margin:0;font-family:Arial,sans-serif;">&#128274; Pago 100% seguro &middot; SSL</p>
          </td></tr>
        </table>
      </td></tr>`
    : `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;">
          <tr><td style="padding:18px;text-align:center;">
            <p style="color:#374151;font-size:14px;margin:0;font-family:Arial,sans-serif;">
              Para confirmar ${ew("tu reserva", "el presupuesto")}, contacta con nosotros:<br/>
              <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};font-weight:700;text-decoration:none;">${getContactEmail()}</a>
              ${callUs("&nbsp;&middot;&nbsp;", BRAND_ORANGE(), 700, "&nbsp;(WhatsApp)")}
            </p>
          </td></tr>
        </table>
      </td></tr>`;

  const conditionsBlock = d.conditions
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;">
          <tr><td style="padding:18px 22px;">
            <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Condiciones</p>
            <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0;font-family:Arial,sans-serif;">${d.conditions}</p>
          </td></tr>
        </table>
      </td></tr>`
    : "";

  const body = `
    ${emailHeader("Tu Propuesta Personalizada", `Presupuesto <strong>${d.quoteNumber}</strong> preparado especialmente para ti`)}
    <tr><td style="padding:28px 32px 16px;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.clientName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos preparado tu propuesta personalizada con todos los detalles.
        Rev&iacute;sala con calma y no dudes en contactarnos si tienes alguna pregunta.
      </p>
    </td></tr>
    ${totalsBlock}
    ${validUntilBlock}
    ${installmentBlock}
    ${notesBlock}
    ${ctaBlock}
    ${conditionsBlock}
    ${emotionalBlock(ew("Una experiencia &uacute;nica te espera. &#161;Conf&iacute;a en nosotros para hacerla inolvidable!", "Gracias por confiar en nosotros."))}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar algo? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Presupuesto ${d.quoteNumber} — ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 9: Confirmación de reserva desde CRM (pago confirmado por admin)
// ═══════════════════════════════════════════════════════════════════════════════
export interface ConfirmationEmailData {
  clientName: string;
  reservationRef: string;   // número de factura
  quoteNumber?: string;     // número de presupuesto original
  quoteTitle: string;
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal?: string;
  taxAmount?: string;
  total: string;
  invoiceUrl?: string;      // legacy — ya no se renderiza botón propio
  quoteUrl?: string;        // legacy — fallback si reservationUrl no se pasa
  reservationUrl?: string;  // URL pública /presupuesto/{publicToken} — botón "Ver tu reserva"
  bookingDate?: string;     // fecha del evento si aplica
  selectedTime?: string;     // horario seleccionado (time slot) - opcional
  contactPhone?: string;
  contactEmail?: string;
  installmentPlan?: {
    installments: Array<{
      installmentNumber: number;
      amountCents: number;
      dueDate: string;
      status: string;
      isRequiredForConfirmation: boolean;
    }>;
  };
}

export function buildConfirmationHtml(d: ConfirmationEmailData): string {
  const itemRowsHtml = d.items
    .map(
      (item) =>
        `<tr>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${item.description}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${Number(item.total).toFixed(2)} &euro;</td>
        </tr>`
    )
    .join("");

  // Botón único "Ver tu reserva" — punto de entrada al portal del cliente.
  // Prioriza reservationUrl (nuevo, todos los canales) y cae a quoteUrl (legacy).
  // La página destino ya muestra "Descargar factura" cuando está disponible,
  // así que no necesitamos un botón aparte para la factura.
  const publicUrl = d.reservationUrl ?? d.quoteUrl;
  const reservationButtonBlock = publicUrl
    ? `<tr><td style="padding:0 32px 24px;text-align:center;">
        ${ctaButton(ew("Ver tu reserva", "Ver tu pedido"), publicUrl)}
        <p style="color:#9ca3af;font-size:11px;margin:10px 0 0;font-family:Arial,sans-serif;">
          Accede a los detalles, descarga tu factura y consulta ${ew("tu reserva", "tu pedido")} en cualquier momento
        </p>
      </td></tr>`
    : "";
  // Mantengo invoiceButtonBlock vacío para retrocompat de variable name en el body
  const invoiceButtonBlock = "";
  const quoteUrlBlock = reservationButtonBlock;

  const subtotalRow = d.subtotal
    ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Subtotal</td><td style="padding:6px 0;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${Number(d.subtotal).toFixed(2)} &euro;</td></tr>`
    : "";
  const taxRow = d.taxAmount
    ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA (21%)</td><td style="padding:6px 0;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${Number(d.taxAmount).toFixed(2)} &euro;</td></tr>`
    : "";
  const bookingDateRow = d.bookingDate
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fffbeb;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
          <tr><td style="padding:12px 18px;">
            <p style="color:#374151;font-size:13px;margin:0;font-family:Arial,sans-serif;">&#128197; <strong>${ew("Fecha de la actividad", "Fecha de servicio")}:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.bookingDate}</span>${d.selectedTime ? ` &nbsp;&#128336; <strong>Horario:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.selectedTime}</span>` : ""}</p>
          </td></tr>
        </table>
      </td></tr>`
    : "";
  const quoteRefRow = d.quoteNumber
    ? `<br/><span style="color:#9ca3af;font-size:12px;">Presupuesto original: <strong>${d.quoteNumber}</strong></span>`
    : "";
  const contactPhone = d.contactPhone ?? getSupportPhone();
  const contactEmail = d.contactEmail ?? getContactEmail();

  const installmentBlock = d.installmentPlan?.installments?.length
    ? (() => {
        const rows = d.installmentPlan!.installments.map((inst) => {
          const isPaid = inst.status === "paid";
          const bg = isPaid ? "#f0fdf4" : "#fffbeb";
          const amtColor = isPaid ? "#166534" : "#92400e";
          const badgeBg = isPaid ? "#dcfce7" : "#fef3c7";
          const badgeColor = isPaid ? "#166534" : "#92400e";
          const badgeText = isPaid ? "✓ Pagada" : "Pendiente";
          return `<tr style="background:${bg};">
            <td style="padding:8px 14px;color:#374151;font-size:12px;font-family:Arial,sans-serif;border-bottom:1px solid #e5e7eb;">Cuota #${inst.installmentNumber}${inst.isRequiredForConfirmation ? " <span style='color:#7c3aed;font-size:10px;'>(inaplazable)</span>" : ""}</td>
            <td style="padding:8px 14px;font-weight:700;font-size:13px;font-family:Arial,sans-serif;border-bottom:1px solid #e5e7eb;color:${amtColor};">${(inst.amountCents / 100).toFixed(2)} &euro;</td>
            <td style="padding:8px 14px;color:#6b7280;font-size:12px;font-family:Arial,sans-serif;border-bottom:1px solid #e5e7eb;">Vence: ${inst.dueDate}</td>
            <td style="padding:8px 14px;text-align:right;font-size:11px;font-family:Arial,sans-serif;border-bottom:1px solid #e5e7eb;">
              <span style="background:${badgeBg};color:${badgeColor};padding:3px 10px;border-radius:12px;font-weight:700;">${badgeText}</span>
            </td>
          </tr>`;
        }).join("");
        const paidTotal = d.installmentPlan!.installments.filter(i => i.status === "paid").reduce((s, i) => s + i.amountCents, 0);
        const pendingTotal = d.installmentPlan!.installments.filter(i => i.status !== "paid").reduce((s, i) => s + i.amountCents, 0);
        return `<tr><td style="padding:0 32px 14px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-radius:10px;overflow:hidden;border:1px solid #ddd6fe;">
            <tr style="background:#6d28d9;">
              <td colspan="4" style="padding:14px 18px;">
                <p style="color:#fff;font-size:13px;font-weight:700;margin:0;font-family:Arial,sans-serif;">&#x1F4B3; Plan de Pago Fraccionado</p>
                <p style="color:#ede9fe;font-size:11px;margin:6px 0 0;font-family:Arial,sans-serif;">${ew("Tu reserva se ha confirmado", "Tu pedido se ha confirmado")} con el pago de la cuota inicial. Recuerda abonar las cuotas pendientes en las fechas indicadas.</p>
              </td>
            </tr>
            ${rows}
            <tr style="background:#f5f3ff;">
              <td colspan="2" style="padding:10px 14px;font-size:12px;color:#4c1d95;font-family:Arial,sans-serif;">
                Cobrado: <strong style="color:#166534;">${(paidTotal / 100).toFixed(2)} &euro;</strong>
                ${pendingTotal > 0 ? `&nbsp;&nbsp;|&nbsp;&nbsp;Pendiente: <strong style="color:#92400e;">${(pendingTotal / 100).toFixed(2)} &euro;</strong>` : ""}
              </td>
              <td colspan="2" style="padding:10px 14px;text-align:right;font-size:11px;font-family:Arial,sans-serif;color:#5b21b6;">
                Total plan: <strong>${((paidTotal + pendingTotal) / 100).toFixed(2)} &euro;</strong>
              </td>
            </tr>
            <tr><td colspan="4" style="background:#ede9fe;padding:12px 18px;border-top:1px solid #ddd6fe;">
              <p style="color:#5b21b6;font-size:11px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
                &#x26A0;&#xFE0F; <strong>Compromiso de pago:</strong> Al confirmar ${ew("esta reserva", "este pedido")}, te comprometes a abonar las cuotas pendientes en las fechas indicadas seg&uacute;n el plan acordado.
              </p>
            </td></tr>
          </table>
        </td></tr>`;
      })()
    : "";

  const body = `
    ${emailHeader(ew("Reserva Confirmada", "Pedido Confirmado"), ew("Tu experiencia perfecta empieza aqu&iacute;", "Gracias por tu compra"))}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.clientName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        ${ew("Tu reserva ha sido", "Tu pedido ha sido")} <strong style="color:#166534;">${ew("confirmada", "confirmado")}</strong> y el pago procesado correctamente.
        ${ew("&#161;Te esperamos!", "Gracias por confiar en nosotros.")}
      </p>
      ${statusBlock("success", "Pago procesado correctamente", ew("Tu plaza est&aacute; reservada. Recibir&aacute;s toda la informaci&oacute;n necesaria para el d&iacute;a de tu visita.", "Hemos recibido tu pago. Te avisaremos de cualquier novedad sobre tu pedido."))}
    </td></tr>
    ${bookingDateRow}
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">${d.quoteTitle}</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tbody>${itemRowsHtml}</tbody>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid #e8eef7;">
            ${subtotalRow}
            ${taxRow}
            <tr style="background:${BRAND_BLUE()};"><td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;font-family:Arial,sans-serif;">Total pagado</td><td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${Number(d.total).toFixed(2)} &euro;</td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.8;font-family:Arial,sans-serif;">
            ${SVG.ref}&nbsp;<strong>Referencia de factura:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.reservationRef}</span>
            ${quoteRefRow}<br/>
            <span style="color:#9ca3af;font-size:12px;">Guarda este n&uacute;mero para cualquier consulta.</span>
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${installmentBlock}
    ${quoteUrlBlock}
    ${invoiceButtonBlock}
    ${emotionalBlock("&#161;Te esperamos! Gracias por confiar en nosotros.")}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar ${ew("tu reserva", "tu pedido")}? Escr&iacute;benos a
        <a href="mailto:${contactEmail}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${contactEmail}</a>
        o ll&aacute;manos al <a href="tel:${contactPhone.replace(/\s/g,"")}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${contactPhone}</a>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`${ew("Reserva Confirmada", "Pedido Confirmado")} ${d.reservationRef} — ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 10: HTML para PDF de presupuesto (descarga desde CRM)
// ═══════════════════════════════════════════════════════════════════════════════
export interface QuotePdfData {
  quoteNumber: string;
  title: string;
  clientName: string;
  clientEmail: string;
  clientPhone?: string | null;
  clientCompany?: string | null;
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: string;
  discount: string | null;
  tax: string | null;
  total: string;
  validUntil?: Date | null;
  notes?: string | null;
  conditions?: string | null;
  paymentLinkUrl?: string | null;
  createdAt: Date;
  // Datos de empresa facturadora (opcionales para compatibilidad)
  issuerName?: string;
  issuerCif?: string;
  issuerAddress?: string;
}

export function buildQuotePdfHtml(d: QuotePdfData): string {
  const itemRowsHtml = d.items
    .map(
      (item) =>
        `<tr>
          <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;font-size:13px;color:#374151;">${item.description}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;text-align:center;font-size:13px;color:#374151;">${item.quantity}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;text-align:right;font-size:13px;color:#374151;">${Number(item.unitPrice).toFixed(2)} €</td>
          <td style="padding:10px 12px;border-bottom:1px solid #eef2f7;text-align:right;font-size:13px;font-weight:700;color:${BRAND_ORANGE()};">${Number(item.total).toFixed(2)} €</td>
        </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>
  @page { margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; background: #fff; color: #1e293b; }
</style>
</head>
<body style="margin:0;padding:0;background:#fff;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:700px;margin:0 auto;background:#ffffff;min-height:100vh;">
    <!-- Encabezado azul oscuro -->
    <div style="background:#1a3a6b;padding:20px 40px;display:flex;align-items:center;justify-content:space-between;gap:20px;">
      <div style="display:flex;align-items:center;gap:16px;flex-shrink:0;">
        ${getBrandLogo() ? `<img src="${escAttr(getBrandLogo())}" alt="${escAttr(getBrandShort())}" width="90" height="90" style="display:block;border-radius:50%;border:3px solid rgba(255,255,255,0.85);object-fit:cover;" />` : ""}
        <div>
          <div style="color:#fff;font-size:20px;font-weight:900;letter-spacing:2px;text-transform:uppercase;line-height:1.1;">${getBrandShort()}</div>
          <div style="color:rgba(255,255,255,0.65);font-size:10px;letter-spacing:3px;text-transform:uppercase;margin-top:3px;">${getBrandName().replace(getBrandShort(), "").trim() || ew("Experiences", "")}</div>
        </div>
      </div>
      <div style="text-align:right;color:rgba(255,255,255,0.80);font-size:11.5px;line-height:1.7;">
        <strong style="color:#fff;font-size:12.5px;display:block;">${d.issuerName ?? getBrandName()}</strong>
        ${d.issuerAddress ?? ''}<br/>
        ${d.issuerCif ? 'CIF: ' + d.issuerCif : ''}
      </div>
    </div>
    <!-- Banda naranja con tipo de documento -->
    <div style="background:${BRAND_ORANGE()};padding:8px 40px;display:flex;align-items:center;justify-content:space-between;">
      <span style="color:#fff;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Presupuesto</span>
      <span style="color:#fff;font-size:13px;font-weight:700;">${d.quoteNumber} &nbsp;&middot;&nbsp; ${new Date(d.createdAt).toLocaleDateString("es-ES")}${d.validUntil ? " &nbsp;&middot;&nbsp; Válido hasta: " + new Date(d.validUntil).toLocaleDateString("es-ES") : ""}</span>
    </div>

    <!-- Meta row cliente -->
    <div style="padding:24px 40px 0;display:flex;justify-content:space-between;align-items:flex-start;">
      <div style="background:#f8fafc;border-radius:8px;padding:14px 16px;border:1px solid #e5e7eb;">
        <div style="font-size:10px;text-transform:uppercase;letter-spacing:1.5px;color:#1a3a6b;margin-bottom:8px;font-weight:700;">Cliente</div>
        <div style="font-size:15px;font-weight:700;color:#1a3a6b;">${d.clientName}</div>
        <div style="font-size:13px;color:#6b7280;margin-top:4px;line-height:1.6;">${d.clientEmail}${d.clientPhone ? "<br/>" + d.clientPhone : ""}${d.clientCompany ? "<br/>" + d.clientCompany : ""}</div>
      </div>
    </div>

    <!-- Items table -->
    <div style="padding:20px 40px;">
      <div style="background:#f8fafc;border-radius:10px;padding:18px 22px;border:1px solid #e8eef7;">
        <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">${d.title}</p>
        <table width="100%" cellpadding="0" cellspacing="0">
          <thead>
            <tr style="background:${BRAND_BLUE()};">
              <th style="padding:10px 12px;text-align:left;color:#fff;font-size:11px;font-weight:600;">Descripción</th>
              <th style="padding:10px 12px;text-align:center;color:#fff;font-size:11px;font-weight:600;">Cant.</th>
              <th style="padding:10px 12px;text-align:right;color:#fff;font-size:11px;font-weight:600;">Precio unit.</th>
              <th style="padding:10px 12px;text-align:right;color:#fff;font-size:11px;font-weight:600;">Total</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">
          ${Number(d.discount) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;">Descuento</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;">-${Number(d.discount).toFixed(2)} €</td></tr>` : ""}
          ${Number(d.tax) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;">IVA</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;">${Number(d.tax).toFixed(2)} €</td></tr>` : ""}
          <tr style="background:${BRAND_BLUE()};"><td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;">TOTAL</td><td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${Number(d.total).toFixed(2)} €</td></tr>
        </table>
      </div>
    </div>

    ${d.notes ? `<div style="padding:0 40px 16px;"><div style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;padding:14px 18px;"><p style="color:#374151;font-size:13px;margin:0;line-height:1.6;">${d.notes}</p></div></div>` : ""}
    ${d.conditions ? `<div style="padding:0 40px 16px;"><div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;padding:18px 22px;"><p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;">Condiciones</p><p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0;">${d.conditions}</p></div></div>` : ""}
    ${d.paymentLinkUrl ? `<div style="padding:0 40px 16px;text-align:center;"><div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;padding:16px;"><p style="color:#374151;font-size:13px;margin:0 0 6px;">Enlace de pago:</p><p style="color:${BRAND_ORANGE()};font-size:13px;font-weight:600;word-break:break-all;margin:0;">${d.paymentLinkUrl}</p></div></div>` : ""}

    <!-- Footer -->
    <div style="padding:16px 40px;border-top:2px solid #1a3a6b;text-align:center;color:#9ca3af;font-size:11px;line-height:1.8;">
      <p style="margin:0;">Gracias por confiar en ${brandSetting('brand_name', '')}${brandSetting('brand_domain', '') ? ` &middot; ${webHost(brandSetting('brand_domain', ''))}` : ''}</p>
      <p style="margin:0;">${getSupportPhone() ? `${escAttr(getSupportPhone())} &nbsp;&middot;&nbsp; ` : ''}${escAttr(getContactEmail())}${brandSetting('brand_location', '') ? ` &nbsp;&middot;&nbsp; ${brandSetting('brand_location', '')}` : ''}</p>
    </div>
  </div>
</body>
</html>`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA 11: Confirmación de pago por transferencia bancaria (cliente)
// ═══════════════════════════════════════════════════════════════════════════════
export interface TransferConfirmationEmailData {
  clientName: string;
  invoiceNumber: string;       // FAC-2026-XXXX
  reservationRef: string;      // RES-XXXXXX
  quoteTitle: string;
  quoteNumber?: string;
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: string;
  taxAmount: string;
  total: string;
  invoiceUrl?: string | null;  // legacy — ya no se renderiza botón propio
  reservationUrl?: string;     // URL pública /presupuesto/{publicToken} — botón "Ver tu reserva"
  confirmedBy?: string;        // Nombre del agente que validó
  confirmedAt?: Date;
}

export function buildTransferConfirmationHtml(d: TransferConfirmationEmailData): string {
  const confirmedDate = d.confirmedAt
    ? d.confirmedAt.toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" })
    : new Date().toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" });

  const itemRowsHtml = d.items
    .map(
      (item) =>
        `<tr>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${item.description}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:center;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${item.quantity}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${Number(item.total).toFixed(2)} &euro;</td>
        </tr>`
    )
    .join("");

  // Botón único "Ver tu reserva" — punto de entrada al portal del cliente.
  // Reemplaza el botón antiguo de "Descargar Factura". La página destino ya
  // ofrece descarga de factura cuando está disponible.
  const invoiceButtonBlock = d.reservationUrl
    ? `<tr><td style="padding:0 32px 24px;text-align:center;">
        ${ctaButton(ew("Ver tu reserva", "Ver tu pedido"), d.reservationUrl)}
        <p style="color:#9ca3af;font-size:11px;margin:10px 0 0;font-family:Arial,sans-serif;">
          Accede a los detalles, descarga tu factura y consulta ${ew("tu reserva", "tu pedido")} en cualquier momento
        </p>
      </td></tr>`
    : "";

  const quoteRefRow = d.quoteNumber
    ? `<br/><span style="color:#9ca3af;font-size:12px;">Presupuesto original: <strong>${d.quoteNumber}</strong></span>`
    : "";

  const confirmedByRow = d.confirmedBy
    ? `<br/><span style="color:#9ca3af;font-size:12px;">Validado por: <strong>${d.confirmedBy}</strong></span>`
    : "";

  const body = `
    ${emailHeader("Pago Confirmado", "Tu transferencia ha sido validada")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.clientName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos recibido y <strong style="color:#166534;">validado correctamente</strong> tu pago por transferencia bancaria.
        ${ew("Tu reserva queda confirmada y ya puedes disfrutar de tu experiencia", "Tu pedido queda confirmado")}${emailsAreGeneric() ? "" : getBrandName() ? ` con ${escAttr(getBrandName())}` : ""}.
      </p>
      ${statusBlock("success", "Transferencia bancaria validada",
        `Pago confirmado el <strong>${confirmedDate}</strong>. Tu factura est&aacute; disponible para descargar.`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">${d.quoteTitle}</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <thead>
              <tr>
                <th style="text-align:left;color:#9ca3af;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:1px;padding:0 0 8px;font-family:Arial,sans-serif;">Concepto</th>
                <th style="text-align:center;color:#9ca3af;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:1px;padding:0 0 8px;font-family:Arial,sans-serif;">Uds.</th>
                <th style="text-align:right;color:#9ca3af;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:1px;padding:0 0 8px;font-family:Arial,sans-serif;">Importe</th>
              </tr>
            </thead>
            <tbody>${itemRowsHtml}</tbody>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid #e8eef7;">
            <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Subtotal</td><td style="padding:6px 0;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${Number(d.subtotal).toFixed(2)} &euro;</td></tr>
            <tr><td style="padding:6px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA (21%)</td><td style="padding:6px 0;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${Number(d.taxAmount).toFixed(2)} &euro;</td></tr>
            <tr style="background:${BRAND_BLUE()};">
              <td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;font-family:Arial,sans-serif;">Total pagado</td>
              <td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${Number(d.total).toFixed(2)} &euro;</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.8;font-family:Arial,sans-serif;">
            ${SVG.ref}&nbsp;<strong>N&uacute;mero de factura:</strong> <span style="color:${BRAND_ORANGE()};font-weight:700;">${d.invoiceNumber}</span>
            ${quoteRefRow}
            ${confirmedByRow}<br/>
            <span style="color:#9ca3af;font-size:12px;">Guarda este n&uacute;mero para cualquier consulta.</span>
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${invoiceButtonBlock}
    ${emotionalBlock("&#161;Te esperamos! Gracias por confiar en nosotros.")}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Tienes alguna pregunta sobre ${ew("tu reserva", "tu pedido")}? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;

  return emailWrapper(`Pago confirmado — ${d.invoiceNumber} · ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLAS DE ANULACIÓN (normalizadas al diseño base Náyade)
// ═══════════════════════════════════════════════════════════════════════════════

// PLANTILLA 12: Solicitud de anulación recibida
export function buildCancellationReceivedHtml(d: {
  fullName: string;
  requestId: number;
  locator?: string;
  reason?: string;
}): string {
  const body = `
    ${emailHeader("Anulación Recibida", "Hemos recibido tu solicitud")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos recibido tu solicitud de anulación. Nuestro equipo la revisará y te contactará en el menor tiempo posible.
      </p>
      ${statusBlock("warning", "Solicitud en revisión",
        `Tu solicitud <strong>#${d.requestId}</strong> ha sido registrada y está siendo procesada.`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Datos de tu solicitud</p>
          ${detailRow(SVG.ref, "Número de solicitud", `#${d.requestId}`)}
          ${d.locator ? detailRow(SVG.tag, ew("Localizador de reserva", "Referencia del pedido"), d.locator) : ""}
          ${d.reason ? detailRow(SVG.alert, "Motivo indicado", d.reason) : ""}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.8;font-family:Arial,sans-serif;">
            Si tienes alguna duda, contacta en
            <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
            indicando tu número de solicitud <strong>#${d.requestId}</strong>.
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${emotionalBlock("Entendemos que los imprevistos ocurren. Haremos todo lo posible para resolverlo de la mejor manera.")}
    ${emailFooter()}`;
  return emailWrapper(`Solicitud de anulación #${d.requestId} recibida · ${getBrandName()}`, body);
}

// PLANTILLA 13: Resolución de anulación — Rechazo
export function buildCancellationRejectedHtml(d: {
  fullName: string;
  requestId: number;
  adminText?: string;
}): string {
  const body = `
    ${emailHeader("Resolución de Solicitud", "Resultado de tu anulación")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos revisado tu solicitud de anulación <strong>#${d.requestId}</strong>.
      </p>
      ${statusBlock("error", "Solicitud no aceptada",
        `Tras revisar tu solicitud, la reclamación no se encuentra sujeta a los supuestos de devolución recogidos en los términos y condiciones de ${getBrandName()}.`)}
    </td></tr>
    ${d.adminText ? `
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Nota del equipo</p>
          <p style="color:#374151;font-size:14px;margin:0;line-height:1.7;font-family:Arial,sans-serif;">${d.adminText}</p>
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        Si tienes alguna pregunta, escríbenos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Resolución solicitud #${d.requestId} · ${getBrandName()}`, body);
}

// PLANTILLA 14: Aceptación con devolución económica
export function buildCancellationAcceptedRefundHtml(d: {
  fullName: string;
  requestId: number;
  amount: string;
  isPartial: boolean;
}): string {
  const tipo = d.isPartial ? "parcial" : "total";
  const body = `
    ${emailHeader("Anulación Aceptada", `Devolución ${tipo} aprobada`)}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Nos complace informarte que tu solicitud de anulación ha sido <strong>aceptada</strong>.
      </p>
      ${statusBlock("success", `Devolución ${tipo} aprobada`,
        `Devolución de <strong style="color:${BRAND_ORANGE()};font-size:18px;">${d.amount} €</strong> en 5-10 días hábiles.`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          ${detailRow(SVG.ref, "Número de solicitud", `#${d.requestId}`)}
          ${detailRow(SVG.check, "Tipo de resolución", `Devolución ${tipo}`)}
          ${detailRow(SVG.tag, "Importe a devolver", `${d.amount} €`)}
          ${detailRow(SVG.clock, "Plazo estimado", "5-10 días hábiles")}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        La devolución se realizará por el mismo medio de pago utilizado en ${ew("la reserva original", "la compra original")}.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Devolución ${tipo} aprobada — Solicitud #${d.requestId} · ${getBrandName()}`, body);
}

// PLANTILLA 15: Aceptación con bono de compensación
export function buildCancellationAcceptedVoucherHtml(d: {
  fullName: string;
  requestId: number;
  voucherCode: string;
  activityName: string;
  value: string;
  expiresAt: string;
  isPartial: boolean;
}): string {
  const tipo = d.isPartial ? "parcial" : "total";
  // multi: la URL pública de la empresa (el APP_URL del proceso no es suyo)
  const appUrl = isMultiTenant() ? publicBaseUrl() : process.env.APP_URL ?? brandSetting('brand_website_url', '');
  const verifyUrl = `${appUrl}/verificar-bono`;
  const bookUrl = `${appUrl}${ew("/experiencias", "/tienda")}`;
  const body = `
    ${emailHeader(ew("Bono de Compensación", "Vale de Compra"), "Tu anulación ha sido resuelta")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Tu solicitud de anulación ha sido resuelta de forma <strong>${tipo}</strong> mediante ${ew("un bono de actividades", "un vale de compra")}.
      </p>
      ${statusBlock("success", `${ew("Bono de compensación", "Vale de compra")} ${tipo}`, ew("Tu bono está listo para ser utilizado.", "Tu vale está listo para usarse."))}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND_BLUE()};border-radius:12px;text-align:center;">
        <tr><td style="padding:28px 32px;">
          <p style="color:rgba(255,255,255,0.6);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:3px;margin:0 0 8px;font-family:Arial,sans-serif;">${ew("Código de bono", "Código del vale")}</p>
          <p style="color:${BRAND_ORANGE()};font-size:32px;font-weight:900;letter-spacing:4px;margin:0 0 12px;font-family:Georgia,serif;">${d.voucherCode}</p>
          <p style="color:#ffffff;font-size:15px;font-weight:600;margin:0 0 4px;font-family:Arial,sans-serif;">${d.activityName}</p>
          <p style="color:rgba(255,255,255,0.6);font-size:13px;margin:0;font-family:Arial,sans-serif;">
            Valor: <strong style="color:${BRAND_ORANGE()};">${d.value} €</strong> &nbsp;·&nbsp; Caduca: ${d.expiresAt}
          </p>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:12px 32px 4px;">
      <p style="color:#374151;font-size:14px;margin:0 0 12px;line-height:1.7;font-family:Arial,sans-serif;">
        <strong>${ew("¿Cómo usar tu bono?", "¿Cómo usar tu vale?")}</strong><br>
        ${ew("Entra en nuestra web, elige la experiencia que quieras y aplica el código en el paso de pago.", "Entra en nuestra tienda online, elige lo que quieras y aplica el código en el paso de pago.")}
        El importe se descontará automáticamente de ${ew("tu reserva", "tu compra")}.
      </p>
      <table cellpadding="0" cellspacing="0" style="width:100%;">
        <tr>
          <td style="padding-right:6px;width:50%;">
            ${ctaButton(ew("Reservar experiencia", "Ir a la tienda"), bookUrl)}
          </td>
          <td style="padding-left:6px;width:50%;">
            <a href="${verifyUrl}?code=${d.voucherCode}" style="display:block;text-align:center;background:#f3f4f6;color:#374151;font-size:13px;font-weight:600;padding:12px 20px;border-radius:8px;text-decoration:none;font-family:Arial,sans-serif;border:1px solid #e5e7eb;">
              ${ew("Verificar bono", "Comprobar vale")}
            </a>
          </td>
        </tr>
      </table>
    </td></tr>
    <tr><td style="padding:12px 32px 28px;">
      <p style="color:#9ca3af;font-size:12px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        También puedes consultar el estado de ${ew("tu bono", "tu vale")} en cualquier momento en
        <a href="${verifyUrl}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${ew(verifyUrl, "nuestra web")}</a>.
        Si tienes dudas, contacta en
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        indicando el código <strong>${d.voucherCode}</strong>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`${ew("Bono de compensación", "Vale de compra")} ${d.voucherCode} · ${getBrandName()}`, body);
}

// PLANTILLA 16: Solicitud de documentación adicional
export function buildCancellationDocumentationHtml(d: {
  fullName: string;
  requestId: number;
  adminText: string;
}): string {
  const body = `
    ${emailHeader("Documentación Requerida", "Necesitamos tu ayuda")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Para continuar con la revisión de tu solicitud <strong>#${d.requestId}</strong>, necesitamos la siguiente documentación:
      </p>
      ${statusBlock("warning", "Documentación pendiente", "Tu solicitud está en espera de la documentación indicada.")}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Documentación solicitada</p>
          <p style="color:#374151;font-size:14px;margin:0;line-height:1.7;font-family:Arial,sans-serif;">${d.adminText}</p>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        Envía la documentación a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        indicando tu número de solicitud <strong>#${d.requestId}</strong>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Documentación requerida — Solicitud #${d.requestId} · ${getBrandName()}`, body);
}

// PLANTILLA 17: Confirmación de devolución ejecutada
export function buildCancellationRefundExecutedHtml(d: {
  fullName: string;
  requestId: number;
  amount: string;
  executedAt: string;
}): string {
  const body = `
    ${emailHeader("Devolución Realizada", "Tu dinero está en camino")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.fullName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Te confirmamos que la devolución correspondiente a tu solicitud <strong>#${d.requestId}</strong> ha sido procesada y enviada.
      </p>
      ${statusBlock("success", "Devolución ejecutada", "El importe ha sido enviado por el mismo medio de pago original.")}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border-radius:10px;border:1px solid #bbf7d0;">
        <tr><td style="padding:18px 22px;">
          <p style="color:#166534;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Detalle de la devolución</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#374151;font-size:14px;font-family:Arial,sans-serif;padding:3px 0;">Importe</td>
              <td style="color:#166534;font-size:16px;font-weight:700;font-family:Arial,sans-serif;text-align:right;">${d.amount} €</td>
            </tr>
            <tr>
              <td style="color:#374151;font-size:14px;font-family:Arial,sans-serif;padding:3px 0;">Fecha de ejecución</td>
              <td style="color:#374151;font-size:14px;font-family:Arial,sans-serif;text-align:right;">${d.executedAt}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        El plazo de recepción depende de tu entidad bancaria (habitualmente 1-5 días hábiles).
        Si pasados 10 días hábiles no recibes el importe, contáctanos en
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        indicando la referencia <strong>#${d.requestId}</strong>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Devolución realizada — Solicitud #${d.requestId} · ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA TPV — Ticket de compra presencial
// ═══════════════════════════════════════════════════════════════════════════════

export function buildTpvTicketHtml(d: {
  ticketNumber: string;
  customerName?: string;
  createdAt: Date | number;
  items: { name: string; quantity: number; unitPrice: number; total: number }[];
  payments: { method: string; amount: number }[];
  total: number;
  subtotal?: number;
  taxAmount?: number;
}): string {
  const METHOD_LABELS: Record<string, string> = {
    cash: "Efectivo", card: "Tarjeta", bizum: "Bizum", transfer: "Transferencia", mixed: "Pago mixto",
  };
  const itemRowsHtml = d.items.map(item => `
    <tr>
      <td style="padding:8px 4px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${item.name}</td>
      <td style="padding:8px 4px;text-align:center;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${item.quantity}</td>
      <td style="padding:8px 4px;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${item.unitPrice.toFixed(2)} €</td>
      <td style="padding:8px 4px;text-align:right;color:#374151;font-size:13px;font-weight:600;font-family:Arial,sans-serif;">${item.total.toFixed(2)} €</td>
    </tr>`).join("");
  const paymentRowsHtml = d.payments.map(p => `
    <tr>
      <td style="padding:6px 4px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${METHOD_LABELS[p.method] ?? p.method}</td>
      <td style="padding:6px 4px;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${p.amount.toFixed(2)} €</td>
    </tr>`).join("");
  const ts = typeof d.createdAt === "number" ? d.createdAt : (d.createdAt as Date).getTime();
  const dateStr = new Date(ts).toLocaleString("es-ES");
  const body = `
    ${emailHeader("Ticket de Compra", ew("Gracias por tu visita", "Gracias por tu compra"))}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">
        ${d.customerName ? `Hola <strong>${d.customerName}</strong>,` : "¡Gracias por tu compra!"}
      </p>
      ${statusBlock("success", "Compra confirmada", `Ticket <strong>${d.ticketNumber}</strong> · ${dateStr}`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Detalle de la compra</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <thead><tr>
              <th style="text-align:left;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Producto</th>
              <th style="text-align:center;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Uds.</th>
              <th style="text-align:right;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">P.Unit.</th>
              <th style="text-align:right;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Total</th>
            </tr></thead>
            <tbody>${itemRowsHtml}</tbody>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid #e8eef7;">
            ${d.subtotal !== undefined ? `<tr><td style="padding:6px 4px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Subtotal</td><td style="padding:6px 4px;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${d.subtotal.toFixed(2)} €</td></tr>` : ""}
            ${d.taxAmount !== undefined ? `<tr><td style="padding:6px 4px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA (21%)</td><td style="padding:6px 4px;text-align:right;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${d.taxAmount.toFixed(2)} €</td></tr>` : ""}
            <tr style="background:${BRAND_BLUE()};">
              <td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;font-family:Arial,sans-serif;">TOTAL</td>
              <td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${d.total.toFixed(2)} €</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Forma de pago</p>
          <table width="100%" cellpadding="0" cellspacing="0"><tbody>${paymentRowsHtml}</tbody></table>
        </td></tr>
      </table>
    </td></tr>
    ${emotionalBlock(ew("¡Gracias por tu visita! Esperamos verte pronto de nuevo.", "¡Gracias por tu compra! Esperamos verte pronto de nuevo."))}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:11px;margin:0;line-height:1.6;font-family:Arial,sans-serif;text-align:center;">
        NEXTAIR, S.L. &middot; CIF: B16408031 &middot; C/JOSE LUIS PEREZ PUJADAS, Nº 14, PLTA.1, PUERTA D EDIFICIO FORUM &middot; 18006 GRANADA
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Ticket ${d.ticketNumber} · ${getBrandName()}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLAS TICKETING / CUPONES
// ═══════════════════════════════════════════════════════════════════════════════

export function buildCouponRedemptionReceivedHtml(d: {
  customerName: string;
  coupons: { couponCode: string; provider: string; securityCode?: string | null }[];
  submissionId: string;
  requestedDate?: string;
  /** Fecha en que se realizó la solicitud (createdAt), distinta de la fecha solicitada para la actividad. */
  requestDate?: string;
}): string {
  const couponRowsHtml = d.coupons.map(c => `
    <tr>
      <td style="padding:8px 4px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${c.provider}</td>
      <td style="padding:8px 4px;text-align:center;font-family:monospace;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;">${c.couponCode}</td>
      <td style="padding:8px 4px;text-align:right;font-family:monospace;color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;">${c.securityCode || "—"}</td>
    </tr>`).join("");
  const body = `
    ${emailHeader("Solicitud de Canje", "Hemos recibido tu solicitud")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.customerName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos registrado tu solicitud de canje correctamente. Nos pondremos en contacto para confirmar la disponibilidad.
      </p>
      ${statusBlock("success", "Solicitud registrada",
        `Referencia: <strong>${d.submissionId}</strong>${d.requestDate ? ` · Fecha de solicitud: <strong>${d.requestDate}</strong>` : ""}${d.requestedDate ? ` · Fecha solicitada: <strong>${d.requestedDate}</strong>` : ""}`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Cupones incluidos</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <thead><tr>
              <th style="text-align:left;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Proveedor</th>
              <th style="text-align:center;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Código</th>
              <th style="text-align:right;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Cód. seguridad</th>
            </tr></thead>
            <tbody>${couponRowsHtml}</tbody>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${emotionalBlock(ew("¡Nos vemos pronto! Tu experiencia está a punto de comenzar.", "Gracias. Te avisaremos en cuanto revisemos tu solicitud."))}
    ${emailFooter()}`;
  return emailWrapper("Solicitud de canje recibida · " + getBrandName(), body);
}

export function buildCouponPostponedHtml(d: {
  customerName: string;
  couponCode: string;
  provider: string;
  productName: string;
  requestedDate?: string;
}): string {
  const body = `
    ${emailHeader("Información sobre tu Canje", "Actualización de disponibilidad")}
    <tr><td style="padding:28px 32px 0;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.customerName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Te informamos sobre el estado de tu solicitud de canje para <strong>${d.productName}</strong>.
      </p>
      ${statusBlock("warning", "Sin disponibilidad para la fecha solicitada",
        `No hay disponibilidad${d.requestedDate ? ` para el <strong>${d.requestedDate}</strong>` : ""}. Tu solicitud queda en estado <strong>Pendiente</strong>.`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          ${detailRow(SVG.tag, "Código de cupón", d.couponCode)}
          ${detailRow(SVG.ref, "Proveedor", d.provider)}
          ${detailRow(SVG.wave, ew("Actividad", "Producto o servicio"), d.productName)}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        Nos pondremos en contacto para ofrecerte fechas alternativas. Escríbenos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>.
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper("Actualización solicitud de canje · " + getBrandName(), body);
}

export function buildCouponInternalAlertHtml(d: {
  customerName: string;
  email: string;
  phone?: string;
  coupons: { couponCode: string; provider: string; securityCode?: string | null }[];
  submissionId: string;
  requestedDate?: string;
  /** Fecha en que se realizó la solicitud (createdAt), distinta de la fecha solicitada. */
  requestDate?: string;
}): string {
  const couponRowsHtml = d.coupons.map(c => `
    <tr>
      <td style="padding:6px 4px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${c.provider}</td>
      <td style="padding:6px 4px;text-align:center;font-family:monospace;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;">${c.couponCode}</td>
      <td style="padding:6px 4px;text-align:right;font-family:monospace;color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;">${c.securityCode || "—"}</td>
    </tr>`).join("");
  const body = `
    ${emailHeader("Alerta Interna", "Nuevo envío de cupones")}
    <tr><td style="padding:28px 32px 0;">
      ${statusBlock("warning", "Nuevo envío de cupones recibido",
        `El cliente <strong>${d.customerName}</strong> ha enviado ${d.coupons.length} cupón${d.coupons.length > 1 ? "es" : ""} para canje.`)}
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Datos del cliente</p>
          ${detailRow(SVG.person, "Nombre", d.customerName)}
          ${detailRow(SVG.mail, "Email", d.email)}
          ${d.phone ? detailRow(SVG.phone, "Teléfono", d.phone) : ""}
          ${d.requestDate ? detailRow(SVG.clock, "Fecha de solicitud", d.requestDate) : ""}
          ${d.requestedDate ? detailRow(SVG.clock, "Fecha solicitada", d.requestedDate) : ""}
          ${detailRow(SVG.ref, "Referencia", d.submissionId)}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 32px 12px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Cupones enviados</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <thead><tr>
              <th style="text-align:left;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Proveedor</th>
              <th style="text-align:center;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Código</th>
              <th style="text-align:right;color:#9ca3af;font-size:10px;padding:0 4px 8px;font-family:Arial,sans-serif;">Cód. seguridad</th>
            </tr></thead>
            <tbody>${couponRowsHtml}</tbody>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`[Ticketing] Nuevo envío: ${d.coupons.length} cupón${d.coupons.length > 1 ? "es" : ""} — ${d.customerName}`, body);
}

// ─── PAGO PENDIENTE: Email inicial al cliente ─────────────────────────────────
export interface PendingPaymentEmailData {
  clientName: string;
  productName: string;
  amountFormatted: string;
  dueDate: string;
  reason?: string;
  ibanInfo?: string;
  origin: string;
}

export function buildPendingPaymentHtml(d: PendingPaymentEmailData): string {
  const body = `
    ${emailHeader("Pago Pendiente", ew("Tu reserva está confirmada", "Tu pedido está confirmado"))}
    <tr><td style="padding:28px 32px 8px;">
      <h2 style="color:${BRAND_MID_BLUE()};font-size:22px;font-weight:800;margin:0 0 6px;font-family:Arial,sans-serif;">
        ${ew("Reserva confirmada", "Pedido confirmado")} — Pago pendiente
      </h2>
      <p style="color:#64748b;font-size:14px;margin:0;font-family:Arial,sans-serif;">
        Hola ${d.clientName}, ${ew("tu reserva está confirmada", "tu pedido está confirmado")}. El pago queda pendiente hasta la fecha indicada.
      </p>
    </td></tr>
    <tr><td style="padding:16px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f7ff;border-radius:10px;border:1px solid #bfdbfe;">
        <tr><td style="padding:20px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 14px;font-family:Arial,sans-serif;">${ew("Detalle de la reserva", "Detalle del pedido")}</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${ew("Actividad", "Producto o servicio")}</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.productName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Importe total</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:15px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.amountFormatted}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Fecha límite de pago</td>
              <td style="color:${BRAND_ORANGE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.dueDate}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${d.ibanInfo ? `
    <tr><td style="padding:8px 32px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Datos para el pago</p>
          <p style="color:#374151;font-size:13px;margin:0;font-family:Arial,sans-serif;white-space:pre-line;">${d.ibanInfo}</p>
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:8px 32px 20px;">
      <p style="color:#64748b;font-size:12px;margin:0;font-family:Arial,sans-serif;">
        Si tienes alguna duda, contacta con nosotros en <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};">${getContactEmail()}</a>
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`${ew("Reserva confirmada", "Pedido confirmado")} — Pago pendiente hasta el ${d.dueDate}`, body);
}

// ─── PAGO PENDIENTE: Recordatorio 5 días antes ────────────────────────────────
export function buildPendingPaymentReminderHtml(d: PendingPaymentEmailData): string {
  const body = `
    ${emailHeader("Recordatorio de Pago", "Fecha l\u00edmite pr\u00f3xima")}
    <tr><td style="padding:28px 32px 8px;">
      <h2 style="color:#dc2626;font-size:22px;font-weight:800;margin:0 0 6px;font-family:Arial,sans-serif;">
        Recordatorio urgente de pago
      </h2>
      <p style="color:#64748b;font-size:14px;margin:0;font-family:Arial,sans-serif;">
        Hola ${d.clientName}, quedan <strong>5 días</strong> para la fecha límite de pago de ${ew("tu reserva", "tu pedido")}.
        Si no se recibe el pago antes del <strong>${d.dueDate}</strong>, ${ew("la reserva podría ser cancelada", "el pedido podría anularse")}.
      </p>
    </td></tr>
    <tr><td style="padding:16px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff5f5;border-radius:10px;border:1px solid #fecaca;">
        <tr><td style="padding:20px 22px;">
          <p style="color:#dc2626;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 14px;font-family:Arial,sans-serif;">Pago pendiente</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${ew("Actividad", "Producto o servicio")}</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.productName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Importe pendiente</td>
              <td style="color:#dc2626;font-size:15px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.amountFormatted}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Fecha límite</td>
              <td style="color:#dc2626;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.dueDate}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${d.ibanInfo ? `
    <tr><td style="padding:8px 32px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Datos para el pago</p>
          <p style="color:#374151;font-size:13px;margin:0;font-family:Arial,sans-serif;white-space:pre-line;">${d.ibanInfo}</p>
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:8px 32px 20px;">
      <p style="color:#64748b;font-size:12px;margin:0;font-family:Arial,sans-serif;">
        Para cualquier consulta urgente: <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};">${getContactEmail()}</a>
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Recordatorio: pago pendiente hasta el ${d.dueDate} — ${d.productName}`, body);
}

// ─── PAGO FRACCIONADO: Recordatorio de cuota próxima ─────────────────────────
export interface InstallmentReminderData {
  clientName: string;
  clientEmail: string;
  quoteNumber: string;
  installmentNumber: number;
  totalInstallments: number;
  amountFormatted: string;
  dueDate: string;
  ibanInfo?: string;
  paymentUrl?: string;
}

export function buildInstallmentReminderHtml(d: InstallmentReminderData): string {
  const body = `
    ${emailHeader("Recordatorio de Cuota", `Cuota ${d.installmentNumber} de ${d.totalInstallments}`)}
    <tr><td style="padding:28px 32px 8px;">
      <h2 style="color:${BRAND_MID_BLUE()};font-size:22px;font-weight:800;margin:0 0 6px;font-family:Arial,sans-serif;">
        Recordatorio: cuota ${d.installmentNumber}/${d.totalInstallments}
      </h2>
      <p style="color:#64748b;font-size:14px;margin:0;font-family:Arial,sans-serif;">
        Hola ${d.clientName}, te recordamos que tienes una cuota pendiente de pago
        del presupuesto <strong>${d.quoteNumber}</strong>.
      </p>
    </td></tr>
    <tr><td style="padding:16px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ff;border-radius:10px;border:1px solid #c4b5fd;">
        <tr><td style="padding:20px 22px;">
          <p style="color:#6d28d9;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 14px;font-family:Arial,sans-serif;">Detalle de la cuota</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Presupuesto</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.quoteNumber}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Cuota</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.installmentNumber} de ${d.totalInstallments}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Importe</td>
              <td style="color:#6d28d9;font-size:15px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.amountFormatted}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">Fecha límite</td>
              <td style="color:${BRAND_ORANGE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.dueDate}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${d.paymentUrl ? `
    <tr><td style="padding:8px 32px 4px;text-align:center;">
      ${ctaButton(`Pagar cuota ${d.installmentNumber} — ${d.amountFormatted}`, d.paymentUrl, "#6d28d9")}
      <p style="color:#94a3b8;font-size:11px;margin:8px 0 0;font-family:Arial,sans-serif;">O copia este enlace: <a href="${d.paymentUrl}" style="color:#6d28d9;">${d.paymentUrl}</a></p>
    </td></tr>` : ""}
    ${d.ibanInfo ? `
    <tr><td style="padding:8px 32px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e8eef7;">
        <tr><td style="padding:18px 22px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Datos bancarios para el pago</p>
          <p style="color:#374151;font-size:13px;margin:0;font-family:Arial,sans-serif;white-space:pre-line;">${d.ibanInfo}</p>
        </td></tr>
      </table>
    </td></tr>` : ""}
    <tr><td style="padding:8px 32px 20px;">
      <p style="color:#64748b;font-size:12px;margin:0;font-family:Arial,sans-serif;">
        Para cualquier consulta: <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};">${getContactEmail()}</a>
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Recordatorio cuota ${d.installmentNumber}/${d.totalInstallments} — ${d.amountFormatted} vence el ${d.dueDate}`, body);
}

// ─── APERTURA DE CAJA ─────────────────────────────────────────────────────────
export interface CashOpenParams {
  sessionId: number;
  cashierName: string;
  registerName: string;
  openingAmount: number;
  openedAt: Date;
}

export function buildCashOpenHtml(d: CashOpenParams): string {
  const dateStr = d.openedAt.toLocaleDateString("es-ES", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  const timeStr = d.openedAt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  const body = `
    ${emailHeader("Apertura de Caja", `Sesión iniciada el ${dateStr}`)}
    <tr><td style="padding:28px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border-radius:12px;border:1.5px solid #86efac;">
        <tr><td style="padding:18px 24px;text-align:center;">
          <div style="font-size:32px;margin-bottom:4px;">🟢</div>
          <p style="color:#15803d;font-size:16px;font-weight:800;margin:0;font-family:Arial,sans-serif;letter-spacing:0.5px;">Caja abierta correctamente</p>
          <p style="color:#166534;font-size:13px;margin:6px 0 0;font-family:Arial,sans-serif;">${timeStr} · Sesión #${d.sessionId}</p>
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:16px 32px 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:20px 24px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 14px;font-family:Arial,sans-serif;">Detalles de apertura</p>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">${SVG.person}&nbsp; Cajero</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.cashierName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">${SVG.tag}&nbsp; Caja</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.registerName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">${SVG.clock}&nbsp; Hora apertura</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${timeStr}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">${SVG.ref}&nbsp; ID Sesión</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">#${d.sessionId}</td>
            </tr>
            <tr>
              <td colspan="2" style="padding:8px 0 0;"><hr style="border:none;border-top:1px solid #e2e8f0;margin:4px 0;" /></td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:14px;padding:6px 0;font-family:Arial,sans-serif;font-weight:600;">Fondo inicial</td>
              <td style="color:#15803d;font-size:18px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.openingAmount.toFixed(2)} €</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Apertura de caja — ${d.registerName} — ${dateStr}`, body);
}

// ─── CIERRE DE CAJA ───────────────────────────────────────────────────────────
export interface ChannelSummary {
  channel: string;
  label: string;
  totalEfectivo: number;
  totalTarjeta: number;
  totalBizum: number;
  totalOtro: number;
  totalVentas: number;
  numVentas: number;
}

/**
 * Snapshot operativo del día (`getDailyControlCenter`) inyectado en el email
 * de cierre de caja. Solo se usan los subcampos necesarios — el resto del
 * payload del Control Diario (lista completa de operaciones, alertas, etc.)
 * se ignora a propósito para mantener el email manejable.
 *
 * Pasarlo como `null` (o no pasarlo) hace que el email se renderice en su
 * forma clásica, sin el resumen ejecutivo y con el desglose por canal antiguo.
 */
export interface CashCloseDailyControl {
  kpis: {
    facturacionTotal: number;
    cobradoHoy: number;
    pendienteCobro: number;
    nReservasEjecutadas: number;
    nOperacionesTPV: number;
    nPersonasAtendidas: number;
    ticketMedio: number;
  };
  channels: Array<{
    label: string;
    count: number;
    people: number;
    paid: number;
    pending: number;
    total: number;
    ticketMedio: number;
  }>;
}

export interface CashCloseParams {
  sessionId: number;
  cashierName: string;
  registerName: string;
  openedAt: Date;
  closedAt: Date;
  openingAmount: number;
  totalCash: number;
  totalCard: number;
  totalBizum: number;
  totalMixed: number;
  totalManualIn: number;
  totalManualOut: number;
  closingAmount: number;
  countedCash: number;
  cashDifference: number;
  channels: ChannelSummary[];
  notes?: string | null;
  /** Resumen operativo del día (KPIs + desglose enriquecido por canal). */
  dailyControl?: CashCloseDailyControl | null;
}

/** Tile compacto para el bloque "Resumen ejecutivo del día". */
function kpiTile(label: string, value: string, valueColor: string, sub?: string): string {
  return `
    <td width="33%" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;vertical-align:top;font-family:Arial,sans-serif;">
      <div style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">${label}</div>
      <div style="color:${valueColor};font-size:18px;font-weight:800;line-height:1.1;">${value}</div>
      ${sub ? `<div style="color:#64748b;font-size:11px;margin-top:4px;">${sub}</div>` : ""}
    </td>`;
}

/** Filas legacy (canal · efect. · tarj. · bizum · total) usadas como fallback. */
function channelRowsLegacy(channels: ChannelSummary[]): string {
  return channels.length ? channels.map(c => `
    <tr style="border-bottom:1px solid #f1f5f9;">
      <td style="color:#374151;font-size:13px;padding:7px 0;font-family:Arial,sans-serif;font-weight:600;">${c.label}</td>
      <td style="color:#64748b;font-size:12px;text-align:center;font-family:Arial,sans-serif;">${c.numVentas}</td>
      <td style="color:#15803d;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${c.totalEfectivo > 0 ? c.totalEfectivo.toFixed(2) + " €" : "—"}</td>
      <td style="color:#1d4ed8;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${c.totalTarjeta > 0 ? c.totalTarjeta.toFixed(2) + " €" : "—"}</td>
      <td style="color:#7c3aed;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${c.totalBizum > 0 ? c.totalBizum.toFixed(2) + " €" : "—"}</td>
      <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${c.totalVentas.toFixed(2)} €</td>
    </tr>`).join("") : "";
}

/**
 * Desglose por canal LEGACY (sin Control Diario).
 * Muestra el reparto por método de pago (efectivo/tarjeta/bizum) tal como
 * ha sido históricamente. Solo se usa cuando el cierre se dispara sin
 * snapshot del Control Diario disponible.
 */
function renderLegacyChannelTable(
  d: CashCloseParams,
  channelRowsHtml: string,
  totalTPV: number,
  totalAllChannels: number,
): string {
  return `
    <tr><td style="padding:16px 32px 8px;">
      <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Desglose por canal</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:16px 20px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr style="border-bottom:2px solid #e2e8f0;">
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;padding-bottom:8px;font-family:Arial,sans-serif;">Canal</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:center;padding-bottom:8px;font-family:Arial,sans-serif;">Ops</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Efect.</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Tarj.</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Bizum</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Total</td>
            </tr>
            <tr style="border-bottom:1px solid #f1f5f9;">
              <td style="color:#374151;font-size:13px;padding:7px 0;font-family:Arial,sans-serif;font-weight:600;">TPV Físico</td>
              <td style="color:#64748b;font-size:12px;text-align:center;font-family:Arial,sans-serif;">—</td>
              <td style="color:#15803d;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${d.totalCash > 0 ? d.totalCash.toFixed(2) + " €" : "—"}</td>
              <td style="color:#1d4ed8;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${d.totalCard > 0 ? d.totalCard.toFixed(2) + " €" : "—"}</td>
              <td style="color:#7c3aed;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${d.totalBizum > 0 ? d.totalBizum.toFixed(2) + " €" : "—"}</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${totalTPV.toFixed(2)} €</td>
            </tr>
            ${channelRowsHtml}
            <tr>
              <td colspan="5" style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:800;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">TOTAL GENERAL</td>
              <td style="color:${BRAND_ORANGE()};font-size:16px;font-weight:800;text-align:right;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${totalAllChannels.toFixed(2)} €</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>`;
}

/**
 * Desglose por canal ENRIQUECIDO (datos del Control Diario).
 * Cabecera: Canal · Ops · Personas · Cobrado · Pendiente · Total · Ticket medio.
 * Fila TOTAL al final con sumatorios.
 */
function renderEnrichedChannelTable(channels: CashCloseDailyControl["channels"]): string {
  const eur = (v: number) => v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";
  const totals = channels.reduce((acc, c) => ({
    count: acc.count + c.count,
    people: acc.people + c.people,
    paid: acc.paid + c.paid,
    pending: acc.pending + c.pending,
    total: acc.total + c.total,
  }), { count: 0, people: 0, paid: 0, pending: 0, total: 0 });
  const avgTicket = totals.count > 0 ? totals.total / totals.count : 0;

  const rows = channels.map(c => `
    <tr style="border-bottom:1px solid #f1f5f9;">
      <td style="color:#374151;font-size:13px;padding:7px 0;font-family:Arial,sans-serif;font-weight:600;">${c.label}</td>
      <td style="color:#64748b;font-size:12px;text-align:center;font-family:Arial,sans-serif;">${c.count}</td>
      <td style="color:#64748b;font-size:12px;text-align:center;font-family:Arial,sans-serif;">${c.people}</td>
      <td style="color:#15803d;font-size:12px;text-align:right;font-family:Arial,sans-serif;font-weight:600;">${eur(c.paid)}</td>
      <td style="color:${c.pending > 0 ? "#d97706" : "#94a3b8"};font-size:12px;text-align:right;font-family:Arial,sans-serif;${c.pending > 0 ? "font-weight:600;" : ""}">${c.pending > 0 ? eur(c.pending) : "—"}</td>
      <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${eur(c.total)}</td>
      <td style="color:#64748b;font-size:12px;text-align:right;font-family:Arial,sans-serif;">${eur(c.ticketMedio)}</td>
    </tr>`).join("");

  return `
    <tr><td style="padding:16px 32px 8px;">
      <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Desglose por canal</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:16px 20px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr style="border-bottom:2px solid #e2e8f0;">
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;padding-bottom:8px;font-family:Arial,sans-serif;">Canal</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:center;padding-bottom:8px;font-family:Arial,sans-serif;">Ops</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:center;padding-bottom:8px;font-family:Arial,sans-serif;">Pers.</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Cobrado</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Pendiente</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">Total</td>
              <td style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-align:right;padding-bottom:8px;font-family:Arial,sans-serif;">T. medio</td>
            </tr>
            ${rows || `<tr><td colspan="7" style="text-align:center;color:#94a3b8;font-size:12px;padding:14px 0;font-family:Arial,sans-serif;">Sin operaciones por canal en el día.</td></tr>`}
            <tr>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;font-weight:800;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">TOTAL GENERAL</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:12px;font-weight:800;text-align:center;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${totals.count}</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:12px;font-weight:800;text-align:center;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${totals.people}</td>
              <td style="color:#15803d;font-size:13px;font-weight:800;text-align:right;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${eur(totals.paid)}</td>
              <td style="color:${totals.pending > 0 ? "#d97706" : "#94a3b8"};font-size:13px;font-weight:800;text-align:right;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${totals.pending > 0 ? eur(totals.pending) : "—"}</td>
              <td style="color:${BRAND_ORANGE()};font-size:16px;font-weight:800;text-align:right;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${eur(totals.total)}</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:12px;font-weight:800;text-align:right;padding:10px 0 4px;font-family:Arial,sans-serif;border-top:2px solid #e2e8f0;">${eur(avgTicket)}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>`;
}

export function buildCashCloseHtml(d: CashCloseParams): string {
  const dateStr = d.closedAt.toLocaleDateString("es-ES", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  const openTimeStr = d.openedAt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  const closeTimeStr = d.closedAt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  const diffAbs = Math.abs(d.cashDifference);
  const hasDiff = diffAbs > 0.01;
  const diffColor = d.cashDifference < -0.01 ? "#dc2626" : d.cashDifference > 0.01 ? "#d97706" : "#15803d";
  const diffLabel = d.cashDifference < -0.01 ? `▼ Faltante` : d.cashDifference > 0.01 ? `▲ Sobrante` : "OK";
  const totalTPV = d.totalCash + d.totalCard + d.totalBizum + d.totalMixed;
  const totalAllChannels = d.channels.reduce((s, c) => s + c.totalVentas, 0) + totalTPV;
  const eur = (v: number) => v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";

  // ── Bloque "Resumen ejecutivo del día" — solo si llega el snapshot ──
  // Mismos KPIs que /admin/contabilidad/control-diario en un grid 3x2.
  const executiveBlock = d.dailyControl ? `
    <tr><td style="padding:16px 32px 8px;">
      <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Resumen ejecutivo del día</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:18px 20px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:8px;">
            <tr>
              ${kpiTile("Facturación total", eur(d.dailyControl.kpis.facturacionTotal), "${BRAND_MID_BLUE()}")}
              ${kpiTile("Cobrado hoy", eur(d.dailyControl.kpis.cobradoHoy), "#15803d")}
              ${kpiTile("Pendiente de cobro", eur(d.dailyControl.kpis.pendienteCobro), d.dailyControl.kpis.pendienteCobro > 0 ? "#d97706" : "#64748b")}
            </tr>
            <tr>
              ${kpiTile("Operaciones totales", `${d.dailyControl.kpis.nReservasEjecutadas + d.dailyControl.kpis.nOperacionesTPV}`, "${BRAND_MID_BLUE()}", `${d.dailyControl.kpis.nReservasEjecutadas} ${ew("reservas", "pedidos")} · ${d.dailyControl.kpis.nOperacionesTPV} TPV`)}
              ${kpiTile("Personas atendidas", `${d.dailyControl.kpis.nPersonasAtendidas}`, "${BRAND_MID_BLUE()}")}
              ${kpiTile("Ticket medio", eur(d.dailyControl.kpis.ticketMedio), "${BRAND_MID_BLUE()}", "Por operación")}
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>` : "";

  // ── Desglose por canal ──
  // Si llega snapshot del Control Diario, usamos la versión enriquecida
  // (Canal · Ops · Personas · Cobrado · Pendiente · Total · Ticket medio).
  // Si no, fallback al desglose clásico por método de pago (efect./tarj./bizum).
  const channelBlock = d.dailyControl && d.dailyControl.channels.length
    ? renderEnrichedChannelTable(d.dailyControl.channels)
    : renderLegacyChannelTable(d, channelRowsLegacy(d.channels), totalTPV, totalAllChannels);

  const body = `
    ${emailHeader("Cierre de Caja", `Sesión cerrada el ${dateStr}`)}
    <tr><td style="padding:28px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:${hasDiff ? (d.cashDifference < -0.01 ? "#fef2f2" : "#fffbeb") : "#f0fdf4"};border-radius:12px;border:1.5px solid ${hasDiff ? (d.cashDifference < -0.01 ? "#fca5a5" : "#fcd34d") : "#86efac"};">
        <tr><td style="padding:18px 24px;text-align:center;">
          <div style="font-size:32px;margin-bottom:4px;">${hasDiff ? (d.cashDifference < -0.01 ? "🔴" : "🟡") : "✅"}</div>
          <p style="color:${diffColor};font-size:16px;font-weight:800;margin:0;font-family:Arial,sans-serif;">Caja cerrada — ${hasDiff ? `Diferencia de ${diffAbs.toFixed(2)} € (${diffLabel})` : "Cuadre perfecto"}</p>
          <p style="color:#475569;font-size:13px;margin:6px 0 0;font-family:Arial,sans-serif;">${openTimeStr} → ${closeTimeStr} · Sesión #${d.sessionId}</p>
        </td></tr>
      </table>
    </td></tr>

    ${executiveBlock}

    ${channelBlock}

    <tr><td style="padding:8px 32px 8px;">
      <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Arqueo de caja (efectivo)</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:20px 24px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">Fondo inicial</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.openingAmount.toFixed(2)} €</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">+ Cobros en efectivo</td>
              <td style="color:#15803d;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">+ ${d.totalCash.toFixed(2)} €</td>
            </tr>
            ${d.totalManualIn > 0 ? `<tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">+ Entradas manuales</td>
              <td style="color:#15803d;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">+ ${d.totalManualIn.toFixed(2)} €</td>
            </tr>` : ""}
            ${d.totalManualOut > 0 ? `<tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">− Salidas manuales</td>
              <td style="color:#dc2626;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">− ${d.totalManualOut.toFixed(2)} €</td>
            </tr>` : ""}
            <tr>
              <td colspan="2" style="padding:4px 0;"><hr style="border:none;border-top:1px solid #e2e8f0;" /></td>
            </tr>
            <tr>
              <td style="color:${BRAND_MID_BLUE()};font-size:13px;padding:5px 0;font-family:Arial,sans-serif;font-weight:700;">Efectivo esperado</td>
              <td style="color:${BRAND_MID_BLUE()};font-size:14px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.closingAmount.toFixed(2)} €</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:5px 0;font-family:Arial,sans-serif;">Efectivo contado</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.countedCash.toFixed(2)} €</td>
            </tr>
            <tr>
              <td colspan="2" style="padding:4px 0;"><hr style="border:none;border-top:2px solid #e2e8f0;" /></td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:14px;padding:6px 0;font-family:Arial,sans-serif;font-weight:700;">Diferencia</td>
              <td style="color:${diffColor};font-size:18px;font-weight:800;text-align:right;font-family:Arial,sans-serif;">${d.cashDifference >= 0 ? "+" : ""}${d.cashDifference.toFixed(2)} €</td>
            </tr>
          </table>
          ${hasDiff ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;background:${d.cashDifference < -0.01 ? "#fef2f2" : "#fffbeb"};border-radius:8px;border:1px solid ${d.cashDifference < -0.01 ? "#fca5a5" : "#fcd34d"};">
            <tr><td style="padding:10px 14px;">
              <p style="color:${diffColor};font-size:12px;font-weight:700;margin:0;font-family:Arial,sans-serif;">
                ${SVG.alert}&nbsp; ${d.cashDifference < -0.01 ? `Faltante de ${diffAbs.toFixed(2)} €. Revisar cobros en efectivo y movimientos manuales.` : `Sobrante de ${diffAbs.toFixed(2)} €. Comprobar cambios entregados.`}
              </p>
            </td></tr>
          </table>` : ""}
        </td></tr>
      </table>
    </td></tr>

    ${d.notes ? `<tr><td style="padding:8px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:16px 24px;">
          <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 8px;font-family:Arial,sans-serif;">Notas</p>
          <p style="color:#374151;font-size:13px;margin:0;font-family:Arial,sans-serif;line-height:1.6;">${d.notes}</p>
        </td></tr>
      </table>
    </td></tr>` : ""}

    <tr><td style="padding:8px 32px 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
        <tr><td style="padding:14px 24px;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${SVG.person}&nbsp; Cajero</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.cashierName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${SVG.tag}&nbsp; Caja</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${d.registerName}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${SVG.clock}&nbsp; Apertura / Cierre</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">${openTimeStr} → ${closeTimeStr}</td>
            </tr>
            <tr>
              <td style="color:#64748b;font-size:13px;padding:4px 0;font-family:Arial,sans-serif;">${SVG.ref}&nbsp; ID Sesión</td>
              <td style="color:#1e293b;font-size:13px;font-weight:700;text-align:right;font-family:Arial,sans-serif;">#${d.sessionId}</td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Cierre de caja — ${d.registerName} — ${dateStr}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PLANTILLA: Propuesta Comercial enviada al cliente (pre-presupuesto)
// ═══════════════════════════════════════════════════════════════════════════════
export interface ProposalEmailData {
  proposalNumber: string;
  title: string;
  clientName: string;
  mode: "configurable" | "multi_option";
  // For configurable mode
  items?: { description: string; quantity: number; unitPrice: number; total: number; isOptional?: boolean }[];
  subtotal?: string;
  discount?: string;
  tax?: string;
  total?: string;
  // For multi_option mode
  options?: {
    title: string;
    description?: string;
    items: { description: string; quantity: number; unitPrice: number; total: number }[];
    subtotal: string;
    tax: string;
    total: string;
    isRecommended?: boolean;
  }[];
  validUntil?: Date;
  notes?: string;
  conditions?: string;
  publicUrl: string;
}

export function buildProposalHtml(d: ProposalEmailData): string {
  function itemRowsHtml(items: { description: string; quantity: number; unitPrice: number; total: number; isOptional?: boolean }[]): string {
    return items.map(item => `<tr>
      <td style="padding:10px 0;border-bottom:1px solid #eef2f7;color:#374151;font-size:13px;font-family:Arial,sans-serif;">
        ${item.description}${item.isOptional ? ' <span style="font-size:11px;color:#9ca3af;font-style:italic;">(opcional)</span>' : ""}
      </td>
      <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:center;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${item.quantity}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${Number(item.unitPrice).toFixed(2)} &euro;</td>
      <td style="padding:10px 0;border-bottom:1px solid #eef2f7;text-align:right;color:${BRAND_ORANGE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${Number(item.total).toFixed(2)} &euro;</td>
    </tr>`).join("");
  }

  function itemsTableBlock(title: string, items: { description: string; quantity: number; unitPrice: number; total: number; isOptional?: boolean }[], subtotal: string, tax: string, total: string, discount?: string, isRecommended?: boolean): string {
    return `<table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;border:${isRecommended ? `2px solid ${BRAND_ORANGE()}` : "1px solid #e8eef7"};margin-bottom:12px;">
      <tr><td style="padding:18px 22px;">
        <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 4px;font-family:Arial,sans-serif;">
          ${title}${isRecommended ? ' <span style="color:' + BRAND_ORANGE() + ';">★ Recomendada</span>' : ""}
        </p>
        <table width="100%" cellpadding="0" cellspacing="0">
          <thead>
            <tr style="background:${BRAND_BLUE()};">
              <th style="padding:9px 8px;text-align:left;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Descripci&oacute;n</th>
              <th style="padding:9px 8px;text-align:center;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Cant.</th>
              <th style="padding:9px 8px;text-align:right;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Precio</th>
              <th style="padding:9px 8px;text-align:right;color:#fff;font-size:11px;font-family:Arial,sans-serif;font-weight:600;">Total</th>
            </tr>
          </thead>
          <tbody>${itemRowsHtml(items)}</tbody>
        </table>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">
          ${Number(discount ?? 0) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Descuento</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">-${Number(discount).toFixed(2)} &euro;</td></tr>` : ""}
          ${Number(tax) > 0 ? `<tr><td style="padding:4px 0;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA</td><td style="padding:4px 0;text-align:right;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${Number(tax).toFixed(2)} &euro;</td></tr>` : ""}
          <tr style="background:${BRAND_BLUE()};"><td style="padding:10px 12px;color:#fff;font-size:14px;font-weight:700;font-family:Arial,sans-serif;">TOTAL</td><td style="padding:10px 12px;text-align:right;color:${BRAND_ORANGE()};font-size:22px;font-weight:900;font-family:Georgia,serif;">${Number(total).toFixed(2)} &euro;</td></tr>
        </table>
      </td></tr>
    </table>`;
  }

  const contentBlock = d.mode === "multi_option" && d.options?.length
    ? `<tr><td style="padding:0 32px 12px;">
        <p style="color:${BRAND_MID_BLUE()};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 12px;font-family:Arial,sans-serif;">Elige la opci&oacute;n que mejor se adapte a ti</p>
        ${d.options.map(opt => itemsTableBlock(opt.title, opt.items, opt.subtotal, opt.tax, opt.total, "0", opt.isRecommended)).join("")}
      </td></tr>`
    : `<tr><td style="padding:0 32px 12px;">
        ${itemsTableBlock(d.title, d.items ?? [], d.subtotal ?? "0", d.tax ?? "0", d.total ?? "0", d.discount)}
      </td></tr>`;

  const validUntilBlock = d.validUntil
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fffbeb;border-left:4px solid #f59e0b;border-radius:0 8px 8px 0;">
          <tr><td style="padding:12px 18px;">
            <p style="color:#92400e;font-size:13px;margin:0;font-family:Arial,sans-serif;">
              &#9203; Esta propuesta es v&aacute;lida hasta el <strong>${new Date(d.validUntil).toLocaleDateString("es-ES")}</strong>
            </p>
          </td></tr>
        </table>
      </td></tr>` : "";

  const notesBlock = d.notes
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;">
          <tr><td style="padding:14px 18px;">
            <p style="color:#374151;font-size:14px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">${d.notes}</p>
          </td></tr>
        </table>
      </td></tr>` : "";

  const conditionsBlock = d.conditions
    ? `<tr><td style="padding:0 32px 12px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;">
          <tr><td style="padding:18px 22px;">
            <p style="color:${BRAND_MID_BLUE()};font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:0 0 10px;font-family:Arial,sans-serif;">Condiciones</p>
            <p style="color:#6b7280;font-size:13px;line-height:1.6;margin:0;font-family:Arial,sans-serif;">${d.conditions}</p>
          </td></tr>
        </table>
      </td></tr>` : "";

  const ctaBlock = `<tr><td style="padding:0 32px 12px;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:2px solid #fed7aa;border-radius:10px;">
      <tr><td style="padding:24px;text-align:center;">
        <p style="color:#9a3412;font-size:14px;font-weight:700;margin:0 0 6px;font-family:Arial,sans-serif;">&#128203; Ver tu propuesta completa</p>
        <p style="color:#c2410c;font-size:13px;margin:0 0 16px;font-family:Arial,sans-serif;">Accede a todos los detalles y conf&iacute;rmanos tu elecci&oacute;n</p>
        ${ctaButton("Ver Propuesta Completa", d.publicUrl)}
        <p style="color:#9ca3af;font-size:12px;margin:8px 0 0;font-family:Arial,sans-serif;">O contacta con nosotros en <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};font-weight:700;text-decoration:none;">${getContactEmail()}</a></p>
      </td></tr>
    </table>
  </td></tr>`;

  const body = `
    ${emailHeader("Tu Propuesta Comercial", `Propuesta <strong>${d.proposalNumber}</strong> preparada especialmente para ti`)}
    <tr><td style="padding:28px 32px 16px;">
      <p style="color:#1e293b;font-size:17px;margin:0 0 8px;font-family:Arial,sans-serif;">Hola <strong>${d.clientName}</strong>,</p>
      <p style="color:#6b7280;font-size:15px;margin:0 0 16px;line-height:1.7;font-family:Arial,sans-serif;">
        Hemos preparado una propuesta personalizada para ti con todos los detalles.
        Rev&iacute;sala con calma y no dudes en contactarnos si tienes alguna pregunta o quieres ajustar algo.
      </p>
    </td></tr>
    ${contentBlock}
    ${validUntilBlock}
    ${notesBlock}
    ${ctaBlock}
    ${conditionsBlock}
    ${emotionalBlock(ew("Una experiencia &uacute;nica te espera. &#161;Conf&iacute;a en nosotros para hacerla inolvidable!", "Gracias por confiar en nosotros."))}
    <tr><td style="padding:0 32px 28px;">
      <p style="color:#9ca3af;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
        &iquest;Necesitas modificar algo? Escr&iacute;benos a
        <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
        ${callUs("o ll&aacute;manos al ", BRAND_ORANGE(), 600, "&nbsp;(tambi&eacute;n WhatsApp).")}
      </p>
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`Propuesta ${d.proposalNumber} — ${getBrandName()}`, body);
}

// ─── MÓDULO ATENCIÓN COMERCIAL — Plantillas de recordatorio ──────────────────

export interface CommercialReminderEmailData {
  clientName: string;
  quoteNumber: string;
  quoteTitle?: string | null;
  total?: string | null;
  paymentLinkUrl?: string | null;
  customSubject?: string;
  customBody?: string;
}

function buildReminderCtaBlock(paymentLinkUrl: string | null | undefined): string {
  if (!paymentLinkUrl) return "";
  return `<tr><td style="padding:24px 32px 8px;">${ctaButton("Ver mi propuesta", paymentLinkUrl)}</td></tr>`;
}

function buildCommercialReminderHtml(
  d: CommercialReminderEmailData,
  subtitle: string,
  tagline: string,
  bodyHtml: string,
): string {
  const body = `
    ${emailHeader(subtitle, tagline)}
    <tr><td style="padding:28px 32px 8px;">
      <p style="color:${BRAND_MID_BLUE()};font-size:22px;font-weight:700;margin:0 0 6px;font-family:Georgia,serif;">
        Hola, ${escHtml(d.clientName)}
      </p>
      ${d.quoteNumber ? `<p style="color:#6b7280;font-size:12px;margin:0;font-family:Arial,sans-serif;">Presupuesto <strong>${escHtml(d.quoteNumber)}</strong>${d.total ? ` · <strong style="color:${BRAND_ORANGE()};">${escHtml(d.total)} €</strong>` : ""}</p>` : ""}
    </td></tr>
    <tr><td style="padding:8px 32px 16px;">
      ${bodyHtml}
    </td></tr>
    ${buildReminderCtaBlock(d.paymentLinkUrl)}
    <tr><td style="padding:20px 32px 8px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0"
             style="background:#f0f4ff;border-radius:8px;border-left:4px solid ${BRAND_MID_BLUE()};">
        <tr><td style="padding:14px 18px;">
          <p style="color:#374151;font-size:13px;margin:0;line-height:1.6;font-family:Arial,sans-serif;">
            ¿Tienes alguna duda o quieres ajustar algo? Escríbenos a
            <a href="mailto:${getContactEmail()}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${getContactEmail()}</a>
            ${callUs("o llámanos al ", BRAND_ORANGE(), 600, " — también por WhatsApp.")}
          </p>
        </td></tr>
      </table>
    </td></tr>
    ${emotionalBlock(ew("Cada experiencia es única. Estamos aquí para hacer la tuya inolvidable.", "Gracias por confiar en nosotros."))}
    ${emailFooter()}`;
  return emailWrapper(`${d.customSubject ?? subtitle} — ${getBrandName()}`, body);
}

function escHtml(s: string | null | undefined): string {
  return (s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildCommercialReminder1Html(d: CommercialReminderEmailData): string {
  const bodyHtml = `
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">
      Te escribimos porque hace unas horas te enviamos tu propuesta para disfrutar de
      <strong style="color:${BRAND_MID_BLUE()};">${getBrandName()}</strong>.
    </p>
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:12px 0 0;font-family:Arial,sans-serif;">
      ${ew(`Si tienes cualquier duda, podemos ayudarte a terminar la reserva o ajustar
      la experiencia a lo que necesitas.`, "Si tienes cualquier duda, podemos ayudarte a confirmarla o a ajustarla a lo que necesitas.")} Solo tienes que decirnos.
    </p>`;
  return buildCommercialReminderHtml(
    d,
    "Tu propuesta te está esperando",
    ew("Queremos que disfrutes de una experiencia única", "Seguimos a tu disposición"),
    d.customBody
      ? `<p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">${escHtml(d.customBody).replace(/\n/g, "<br>")}</p>`
      : bodyHtml,
  );
}

export function buildCommercialReminder2Html(d: CommercialReminderEmailData): string {
  const bodyHtml = `
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">
      ${ew(`Tu propuesta sigue activa, pero te recomendamos confirmarla cuanto antes
      para asegurar <strong>disponibilidad en la fecha seleccionada</strong>.`, "Tu propuesta sigue activa. En cuanto la confirmes, nos ponemos con ella.")}
    </p>
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:12px 0 0;font-family:Arial,sans-serif;">
      ${ew("Las plazas son limitadas y no queremos que te quedes sin tu experiencia.", "Si tienes cualquier duda, estamos a tu disposición.")}
    </p>`;
  return buildCommercialReminderHtml(
    d,
    "Tu propuesta sigue disponible",
    ew("Confirma antes de que se agoten las plazas", "Confírmala cuando quieras"),
    d.customBody
      ? `<p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">${escHtml(d.customBody).replace(/\n/g, "<br>")}</p>`
      : bodyHtml,
  );
}

export function buildCommercialReminder3Html(d: CommercialReminderEmailData): string {
  const bodyHtml = `
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">
      Queríamos recordarte <strong>por última vez</strong> que tu propuesta sigue
      pendiente de confirmación.
    </p>
    <p style="color:#374151;font-size:15px;line-height:1.8;margin:12px 0 0;font-family:Arial,sans-serif;">
      ${ew("Si quieres mantener la fecha y la disponibilidad, puedes revisarla y confirmarla", "Si quieres seguir adelante, puedes revisarla y confirmarla")}
      desde aquí. Si has cambiado de planes, no te preocupes — entendemos perfectamente.
    </p>`;
  return buildCommercialReminderHtml(
    d,
    ew("Última llamada para tu experiencia", "Último recordatorio de tu propuesta"),
    "No queremos que te la pierdas",
    d.customBody
      ? `<p style="color:#374151;font-size:15px;line-height:1.8;margin:0;font-family:Arial,sans-serif;">${escHtml(d.customBody).replace(/\n/g, "<br>")}</p>`
      : bodyHtml,
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// AVISO GENÉRICO DE LA EMPRESA (invitaciones a portales, envío de facturas y liquidaciones…)
// ═══════════════════════════════════════════════════════════════════════════════
export interface NoticeEmailData {
  /** Título del cuerpo («Bienvenido al portal de colaboradores»). */
  title: string;
  /** Etiqueta de la cabecera, en mayúsculas pequeñas («Invitación»). */
  badge?: string;
  greetingName?: string | null;
  /** Párrafos en TEXTO PLANO: se escapan (nunca HTML de quien llama). */
  paragraphs: string[];
  cta?: { label: string; url: string } | null;
  /** Nota final en texto plano («Este enlace caduca en 7 días»). */
  note?: string | null;
  /** Idioma del destinatario para el saludo y el texto del enlace; sin él, español. */
  locale?: string | null;
}

/** Aviso de la empresa con su diseño (cabecera, colores, pie y adaptación a móvil); todo el texto se escapa. */
export function buildNoticeHtml(d: NoticeEmailData): string {
  const esc = (v: string) => escAttr(v);
  const paras = d.paragraphs.map((p) => `<p style="color:#4b5563;font-size:15px;line-height:1.7;margin:0 0 14px;font-family:Arial,sans-serif;">${esc(p)}</p>`).join("");
  const body = `
    ${emailHeader(d.badge ? esc(d.badge) : undefined)}
    <tr><td style="padding:28px 32px 8px;">
      <h2 style="color:${BRAND_BLUE()};font-size:21px;margin:0 0 14px;font-weight:700;font-family:Georgia,serif;">${esc(d.title)}</h2>
      ${d.greetingName ? `<p style="color:#111827;font-size:15px;margin:0 0 12px;font-family:Arial,sans-serif;">${esc(siteUiText(d.locale).emGreeting).replace("{name}", `<strong>${esc(d.greetingName)}</strong>`)}</p>` : ""}
      ${paras}
      ${d.cta ? ctaButton(esc(d.cta.label), escAttr(d.cta.url)) : ""}
      ${d.cta ? `<p style="color:#6b7280;font-size:12px;line-height:1.6;margin:0 0 14px;font-family:Arial,sans-serif;">${esc(siteUiText(d.locale).emButtonFallback)}<br/><a href="${escAttr(d.cta.url)}" style="color:${BRAND_ORANGE()};word-break:break-all;">${esc(d.cta.url)}</a></p>` : ""}
      ${d.note ? `<p style="color:#9ca3af;font-size:13px;line-height:1.6;margin:0 0 24px;font-family:Arial,sans-serif;">${esc(d.note)}</p>` : ""}
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(d.title, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// CAMPAÑA DE CORREO (Elephant Campaigns, enviada con la cuenta de Brevo de la empresa)
// ═══════════════════════════════════════════════════════════════════════════════
export interface CampaignEmailData {
  title: string;
  previewText?: string | null;
  blocks: CampaignBlock[];
  /** Enlace de baja: la etiqueta de Brevo con el atributo del contacto al enviar; una dirección real en la vista previa. */
  unsubscribeHref: string;
}

/**
 * Lo escrito se escapa y además pierde las llaves (`{` `}` como entidades): ningún texto puede colar una etiqueta de la
 * plantilla de Brevo (`{{ … }}`). El enlace de baja es lo único que la lleva y lo pone el servidor.
 */
const escCampaign = (v: string) => escAttr(v).replace(/'/g, "&#39;").replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");
const escCampaignUrl = (v: string) => escAttr(v).replace(/'/g, "%27").replace(/\{/g, "%7B").replace(/\}/g, "%7D");

export function buildCampaignHtml(d: CampaignEmailData): string {
  const rows = d.blocks
    .map((b) => {
      switch (b.type) {
        case "heading":
          return `<h2 style="color:${BRAND_BLUE()};font-size:21px;margin:0 0 14px;font-weight:700;font-family:Georgia,serif;">${escCampaign(b.text)}</h2>`;
        case "text":
          return b.text
            .split(/\n{2,}/)
            .map((p) => `<p style="color:#4b5563;font-size:15px;line-height:1.7;margin:0 0 14px;font-family:Arial,sans-serif;">${escCampaign(p).replace(/\n/g, "<br/>")}</p>`)
            .join("");
        case "button":
          return ctaButton(escCampaign(b.label), escCampaignUrl(b.url));
        case "image":
          return `<p style="margin:0 0 14px;"><img src="${escCampaignUrl(b.url)}" alt="${escCampaign(b.alt)}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:8px;" /></p>`;
        case "divider":
          return `<hr style="border:0;border-top:1px solid #e5e7eb;margin:20px 0;" />`;
      }
    })
    .join("");
  const preheader = d.previewText ? `<tr><td style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#ffffff;">${escCampaign(d.previewText)}</td></tr>` : "";
  const body = `
    ${preheader}
    ${emailHeader()}
    <tr><td style="padding:28px 32px 8px;">${rows}</td></tr>
    ${emailFooter()}
    <tr><td style="padding:12px 32px 24px;text-align:center;">
      <p style="color:#9ca3af;font-size:12px;line-height:1.6;margin:0;font-family:Arial,sans-serif;">Recibes este correo porque nos diste tu consentimiento para recibir comunicaciones comerciales. <a href="${d.unsubscribeHref}" style="color:#6b7280;text-decoration:underline;">Darse de baja</a></p>
    </td></tr>`;
  return emailWrapper(d.title.replace(/[{}]/g, ""), body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ENVÍO DE FACTURA (o factura rectificativa) al cliente, con el PDF adjunto
// ═══════════════════════════════════════════════════════════════════════════════
export interface InvoiceEmailData {
  clientName: string;
  invoiceNumber: string;
  isCreditNote: boolean;
  items: { description: string; quantity: number; unitPrice: number; total: number }[];
  subtotal: number;
  taxRate: string | number;
  taxAmount: number;
  total: number;
  /** URL pública del PDF (también va adjunto), o null. */
  pdfUrl: string | null;
  /** Abono: la factura que rectifica (número y fecha) y el motivo. */
  rectifies?: { invoiceNumber: string; issuedAt: Date | string; timeZone?: string } | null;
  reason?: string | null;
  /** false: el PDF no va adjunto, solo el enlace (por defecto, adjunto si hay PDF). */
  attached?: boolean;
  /** Bases y cuotas por tipo de IVA (si hay más de un tipo, una línea por tipo). */
  taxBreakdown?: { rate: number; base: number; amount: number }[] | null;
}

export function buildInvoiceEmailHtml(d: InvoiceEmailData): string {
  const eur = (n: number) => `${Number(n).toFixed(2).replace(".", ",")}&nbsp;&euro;`;
  const kind = d.isCreditNote ? "la factura rectificativa" : "tu factura";
  const title = d.isCreditNote ? "Factura rectificativa" : "Factura";
  const rectDate = d.rectifies ? (d.rectifies.issuedAt instanceof Date ? d.rectifies.issuedAt : new Date(d.rectifies.issuedAt)).toLocaleDateString("es-ES", d.rectifies.timeZone ? { timeZone: d.rectifies.timeZone } : undefined) : "";
  const rectText = d.isCreditNote && d.rectifies
    ? ` Rectifica la factura <strong>${escAttr(d.rectifies.invoiceNumber)}</strong> de fecha ${escAttr(rectDate)}${(d.reason ?? "").trim() ? `. Motivo: ${escAttr((d.reason ?? "").trim())}` : ""}.`
    : "";
  const taxRows = (d.taxBreakdown?.length ?? 0) > 1
    ? d.taxBreakdown!.map((b) => `<tr><td colspan="3" align="right" style="padding:8px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Base IVA ${escAttr(String(b.rate))}&nbsp;% · cuota</td><td align="right" style="padding:8px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${eur(b.base)} · ${eur(b.amount)}</td></tr>`).join("")
    : `<tr><td colspan="3" align="right" style="padding:8px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">IVA (${escAttr(String(d.taxRate))}&nbsp;%)</td><td align="right" style="padding:8px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${eur(d.taxAmount)}</td></tr>`;
  const rows = d.items
    .map(
      (i) => `<tr>
        <td style="padding:10px 8px;border-bottom:1px solid #eef2f7;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${escAttr(String(i.description ?? ""))}</td>
        <td align="right" style="padding:10px 8px;border-bottom:1px solid #eef2f7;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${Number(i.quantity)}</td>
        <td align="right" style="padding:10px 8px;border-bottom:1px solid #eef2f7;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">${eur(i.unitPrice)}</td>
        <td align="right" style="padding:10px 8px;border-bottom:1px solid #eef2f7;color:${BRAND_BLUE()};font-size:13px;font-weight:700;font-family:Arial,sans-serif;">${eur(i.total)}</td>
      </tr>`,
    )
    .join("");
  const body = `
    ${emailHeader(title)}
    <tr><td style="padding:28px 32px 8px;">
      <p style="color:#111827;font-size:15px;margin:0 0 12px;font-family:Arial,sans-serif;">Hola <strong>${escAttr(d.clientName)}</strong>,</p>
      <p style="color:#4b5563;font-size:15px;line-height:1.7;margin:0 0 16px;font-family:Arial,sans-serif;">Te enviamos ${kind} <strong>${escAttr(d.invoiceNumber)}</strong>.${rectText} ${d.pdfUrl ? (d.attached === false ? "Puedes verla y descargarla en PDF desde el enlace de abajo." : "La encontrar&aacute;s adjunta a este correo en PDF.") : ""}</p>
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:8px 0 16px;">
        <tr>
          <th align="left" style="padding:8px;background:${BRAND_BLUE()};color:#ffffff;font-size:12px;font-family:Arial,sans-serif;">Concepto</th>
          <th align="right" style="padding:8px;background:${BRAND_BLUE()};color:#ffffff;font-size:12px;font-family:Arial,sans-serif;">Cant.</th>
          <th align="right" style="padding:8px;background:${BRAND_BLUE()};color:#ffffff;font-size:12px;font-family:Arial,sans-serif;">Precio</th>
          <th align="right" style="padding:8px;background:${BRAND_BLUE()};color:#ffffff;font-size:12px;font-family:Arial,sans-serif;">Total</th>
        </tr>
        ${rows}
        <tr><td colspan="3" align="right" style="padding:8px;color:#6b7280;font-size:13px;font-family:Arial,sans-serif;">Base imponible</td><td align="right" style="padding:8px;color:#374151;font-size:13px;font-family:Arial,sans-serif;">${eur(d.subtotal)}</td></tr>
        ${taxRows}
        <tr><td colspan="3" align="right" style="padding:10px 8px;color:${BRAND_BLUE()};font-size:15px;font-weight:800;font-family:Arial,sans-serif;">Total</td><td align="right" style="padding:10px 8px;color:${BRAND_ORANGE()};font-size:17px;font-weight:800;font-family:Arial,sans-serif;">${eur(d.total)}</td></tr>
      </table>
      ${d.pdfUrl ? ctaButton(d.isCreditNote ? "Descargar la factura rectificativa" : "Descargar la factura", escAttr(d.pdfUrl)) : ""}
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`${title} ${d.invoiceNumber}`, body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// PEDIDO DE LA TIENDA ONLINE (pyme): confirmación y cambios de estado, sin vocabulario sectorial
// ═══════════════════════════════════════════════════════════════════════════════
export interface ShopOrderEmailData {
  /** Título del cuerpo («Pedido confirmado», «Tu pedido está preparado»). */
  title: string;
  badge?: string;
  customerName: string;
  orderNumber: string;
  /** Párrafo de texto plano bajo el saludo. */
  intro: string;
  /**
   * Datos opcionales de cada línea (fecha, edición, punto de encuentro, participantes): solo se muestran los que
   * existen en el pedido, ya formateados y en el idioma del comprador.
   */
  lines: { name: string; quantity: number; total: string; date?: string | null; edition?: string | null; meetingPoint?: string | null; participants?: string[]; sessions?: string[] }[];
  /** Idioma del comprador (es, de, en…); sin él o sin traducción, español. */
  locale?: string | null;
  /** Total ya formateado («48,40 €»), o null para no mostrarlo. */
  total: string | null;
  discount?: string | null;
  invoiceNumber?: string | null;
  statusLabel?: string | null;
  /** Enlace para ver el pedido y descargar el bono. */
  manageUrl?: string | null;
  /** Frase añadida cuando el correo lleva el bono adjunto. */
  attachmentNote?: string | null;
}

/** Correo de un pedido de la tienda: líneas, total y número de pedido. Todo el texto se escapa. */
export function buildShopOrderEmailHtml(d: ShopOrderEmailData): string {
  const esc = (v: string) => escAttr(v);
  const ui = siteUiText(d.locale);
  const td = "padding:8px 0;font-size:14px;font-family:Arial,sans-serif;border-bottom:1px solid #f1f5f9;";
  const detail = (l: ShopOrderEmailData["lines"][number]) => {
    const parts = [
      l.date ? `<strong>${esc(ui.emDateLabel)}</strong> ${esc(l.date)}` : "",
      l.edition ? `<strong>${esc(ui.emEditionLabel)}</strong> ${esc(l.edition)}` : "",
      l.sessions?.length ? `<strong>${esc(ui.emSessionsLabel)}</strong><br>${l.sessions.map((x) => esc(x)).join("<br>")}` : "",
      l.meetingPoint ? `<strong>${esc(ui.emMeetingLabel)}</strong> ${esc(l.meetingPoint)}` : "",
      l.participants?.length ? `<strong>${esc(ui.emParticipantsLabel)}</strong> ${l.participants.map(esc).join(", ")}` : "",
    ].filter(Boolean);
    return parts.length ? `<br/><span style="color:#6b7280;font-size:12px;line-height:1.6;">${parts.join("<br/>")}</span>` : "";
  };
  const rows = d.lines.map((l) => `<tr>
        <td style="${td}color:#1e293b;">${esc(l.name)}${detail(l)}</td>
        <td align="center" style="${td}color:#6b7280;white-space:nowrap;">${l.quantity}</td>
        <td align="right" style="${td}color:#1e293b;white-space:nowrap;">${esc(l.total)}</td>
      </tr>`).join("");
  const body = `
    ${emailHeader(d.badge ? esc(d.badge) : undefined)}
    <tr><td style="padding:28px 32px 8px;">
      <h2 style="color:${BRAND_BLUE()};font-size:21px;margin:0 0 14px;font-weight:700;font-family:Georgia,serif;">${esc(d.title)}</h2>
      <p style="color:#111827;font-size:15px;margin:0 0 12px;font-family:Arial,sans-serif;">${esc(ui.emGreeting).replace("{name}", `<strong>${esc(d.customerName)}</strong>`)}</p>
      <p style="color:#4b5563;font-size:15px;line-height:1.7;margin:0 0 18px;font-family:Arial,sans-serif;">${esc(d.intro)}</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;">
        <tr>
          <td style="padding:6px 0;color:#9ca3af;font-size:12px;font-family:Arial,sans-serif;text-transform:uppercase;letter-spacing:1px;">${esc(ui.emColItem)}</td>
          <td align="center" style="padding:6px 0;color:#9ca3af;font-size:12px;font-family:Arial,sans-serif;text-transform:uppercase;letter-spacing:1px;">${esc(ui.emColQty)}</td>
          <td align="right" style="padding:6px 0;color:#9ca3af;font-size:12px;font-family:Arial,sans-serif;text-transform:uppercase;letter-spacing:1px;">${esc(ui.emColAmount)}</td>
        </tr>
        ${rows}
        ${d.discount ? `<tr><td colspan="2" style="padding:8px 0;color:#16a34a;font-size:14px;font-family:Arial,sans-serif;">${esc(ui.emDiscount)}</td><td align="right" style="padding:8px 0;color:#16a34a;font-size:14px;font-family:Arial,sans-serif;white-space:nowrap;">-${esc(d.discount)}</td></tr>` : ""}
        ${d.total ? `<tr><td colspan="2" style="padding:12px 0 0;color:#111827;font-size:15px;font-weight:700;font-family:Arial,sans-serif;">${esc(ui.emTotalVat)}</td><td align="right" style="padding:12px 0 0;color:#111827;font-size:17px;font-weight:700;font-family:Arial,sans-serif;white-space:nowrap;">${esc(d.total)}</td></tr>` : ""}
      </table>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-left:4px solid ${BRAND_ORANGE()};border-radius:0 8px 8px 0;margin:8px 0 18px;">
        <tr><td style="padding:12px 16px;color:#374151;font-size:13px;line-height:1.7;font-family:Arial,sans-serif;">
          <strong>${esc(ui.emOrderNo)}</strong> ${esc(d.orderNumber)}<br/>
          ${d.statusLabel ? `<strong>${esc(ui.emStatusLabel)}</strong> ${esc(d.statusLabel)}<br/>` : ""}
          ${d.invoiceNumber ? `<strong>${esc(ui.emInvoiceLabel)}</strong> ${esc(d.invoiceNumber)}<br/>` : ""}
          <span style="color:#9ca3af;font-size:12px;">${esc(ui.emQuoteOrder)}</span>
        </td></tr>
      </table>
      ${d.attachmentNote ? `<p style="color:#4b5563;font-size:14px;line-height:1.6;margin:0 0 14px;font-family:Arial,sans-serif;">${esc(d.attachmentNote)}</p>` : ""}
      ${d.manageUrl ? `${ctaButton(esc(ui.emManageCta), escAttr(d.manageUrl))}<p style="color:#6b7280;font-size:12px;line-height:1.6;margin:0 0 14px;font-family:Arial,sans-serif;">${esc(ui.emButtonFallback)}<br/><a href="${escAttr(d.manageUrl)}" style="color:${BRAND_ORANGE()};word-break:break-all;">${esc(d.manageUrl)}</a></p>` : ""}
      ${getContactEmail() ? `<p style="color:#9ca3af;font-size:13px;line-height:1.6;margin:0 0 24px;font-family:Arial,sans-serif;">${esc(ui.emQuestions)} <a href="mailto:${escAttr(getContactEmail())}" style="color:${BRAND_ORANGE()};text-decoration:none;font-weight:600;">${esc(getContactEmail())}</a>.</p>` : ""}
    </td></tr>
    ${emailFooter()}`;
  return emailWrapper(`${d.title} · ${d.orderNumber}`, body, ui === siteUiText("de") ? "de" : ui === siteUiText("en") ? "en" : "es");
}
