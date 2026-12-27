/**
 * Fase C · imágenes adaptativas (CAP-19), accesos de cabecera y aviso de cookies versionado (CAP-15, CAP-13).
 * Pruebas ligeras sin base de datos.
 */
import { describe, it, expect, beforeEach } from "vitest";
import sharp from "sharp";
import { hasVariants, IMAGE_SIZES, parseVariantQuery, ratioDimensions, responsiveImage, VARIANT_WIDTHS } from "../shared/studio/responsiveImage";
import { _clearVariantCache, makeVariant, variantEtag } from "./imageVariants";
import { consentTextOverrides, headerLinkLabel, parseSiteUi, serializeSiteUi } from "../shared/studio/siteUi";
import { cookieBodyFor, cookieUiText } from "../shared/cookieTexts";
import { parseConsent } from "../shared/consent";
import { buildTheme, cleanThemeValues, THEME_EDITABLE_KEYS, PUBLIC_THEME_KEYS } from "./_core/theme";
import { SITE_UI_SETTING } from "../shared/studio/siteUi";

const ID = "01hzxabcdefghjkmnpqrstvwxy";

describe("imágenes adaptativas: srcset y sizes solo para fotos propias", () => {
  it("reconoce las fotos públicas propias con extensión de imagen ráster", () => {
    expect(hasVariants(`/files/${ID}/portada.jpg`)).toBe(true);
    expect(hasVariants(`https://acme.example/files/${ID}/foto.WEBP`)).toBe(true);
    expect(hasVariants(`/files/${ID}/logo.svg`)).toBe(false);
    expect(hasVariants(`/files/${ID}/anim.gif`)).toBe(false);
    expect(hasVariants(`/files/${ID}`)).toBe(false);
    expect(hasVariants(`/api/files/${ID}`)).toBe(false);
    expect(hasVariants("https://otra.web/foto.jpg")).toBe(false);
    expect(hasVariants(undefined)).toBe(false);
  });
  it("sin variantes, la imagen se pinta como siempre (solo src)", () => {
    expect(responsiveImage("https://otra.web/foto.jpg", IMAGE_SIZES.content)).toEqual({ src: "https://otra.web/foto.jpg" });
  });
  it("con variantes, srcset en WebP a todos los anchos y sizes; src sigue siendo el original", () => {
    const r = responsiveImage(`/files/${ID}/portada.jpg`, IMAGE_SIZES.half);
    expect(r.src).toBe(`/files/${ID}/portada.jpg`);
    expect(r.sizes).toBe(IMAGE_SIZES.half);
    for (const w of VARIANT_WIDTHS) expect(r.srcSet).toContain(`/files/${ID}/portada.jpg?w=${w}&f=webp ${w}w`);
  });
  it("el servidor solo acepta los anchos y formatos de la lista", () => {
    expect(parseVariantQuery({ w: "960" })).toEqual({ width: 960, format: "webp" });
    expect(parseVariantQuery({ w: "480", f: "AVIF" })).toEqual({ width: 480, format: "avif" });
    expect(parseVariantQuery({ w: "5000" })).toBeNull();
    expect(parseVariantQuery({ w: "960", f: "png" })).toBeNull();
    expect(parseVariantQuery({ w: ["960"] })).toBeNull();
    expect(parseVariantQuery({})).toBeNull();
  });
  it("ancho y alto de la proporción elegida para reservar el hueco; «auto» no tiene", () => {
    expect(ratioDimensions("4-3")).toEqual({ width: 1200, height: 900 });
    expect(ratioDimensions("auto")).toBeNull();
    expect(ratioDimensions(undefined)).toBeNull();
  });
});

describe("variantes en el servidor (sharp)", () => {
  beforeEach(() => _clearVariantCache());
  it("redimensiona a WebP sin ampliar y reutiliza la memoria", async () => {
    const png = await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#336699" } }).png().toBuffer();
    let reads = 0;
    const src = { sha256: "abc", contentType: "image/png", read: async () => (reads++, png) };
    const v = await makeVariant(src, 480, "webp");
    expect(v?.contentType).toBe("image/webp");
    const meta = await sharp(v!.data).metadata();
    expect(meta.width).toBe(480);
    expect(meta.format).toBe("webp");
    const big = await makeVariant(src, 1600, "webp");
    expect((await sharp(big!.data).metadata()).width).toBe(1000);
    await makeVariant(src, 480, "webp");
    expect(reads).toBe(2); // la de 480 salió de la memoria la segunda vez
    expect(variantEtag("abc", 480, "webp")).toBe('"abc-480-webp"');
  });
  it("tipos que no son ráster, anchos fuera de lista o imágenes dañadas: sin variante (se sirve el original)", async () => {
    expect(await makeVariant({ sha256: "s", contentType: "image/svg+xml", read: async () => Buffer.from("<svg/>") }, 480, "webp")).toBeNull();
    expect(await makeVariant({ sha256: "g", contentType: "image/gif", read: async () => Buffer.from("GIF89a") }, 480, "webp")).toBeNull();
    expect(await makeVariant({ sha256: "w", contentType: "image/png", read: async () => Buffer.from("no soy una imagen") }, 777, "webp")).toBeNull();
    expect(await makeVariant({ sha256: "d", contentType: "image/png", read: async () => Buffer.from("no soy una imagen") }, 480, "webp")).toBeNull();
  });
});

describe("accesos de la cabecera y aviso de cookies editables", () => {
  it("un botón sin texto o sin destino válido no existe; el enlace se sanea", () => {
    const ui = parseSiteUi(JSON.stringify({ cta2: { label: "Prueba gratuita", url: "/prueba-gratuita", labels: { de: "Kostenlos testen", "no válido!": "x" } }, login: { label: "Acceder", url: "javascript:alert(1)" } }));
    expect(ui?.cta2).toEqual({ label: "Prueba gratuita", url: "/prueba-gratuita", labels: { de: "Kostenlos testen" } });
    expect(ui?.login).toBeUndefined();
    expect(headerLinkLabel(ui!.cta2!, "de-AT")).toBe("Kostenlos testen");
    expect(headerLinkLabel(ui!.cta2!, "es")).toBe("Prueba gratuita");
    expect(parseSiteUi("{ roto")).toBeNull();
    expect(parseSiteUi(JSON.stringify({ cta2: { label: "<b>x</b>", url: "//evil.com" } }))).toBeNull();
  });
  it("textos propios del aviso: solo lo escrito sustituye a lo de serie; bodyOptional exige sus huecos", () => {
    const ui = parseSiteUi(JSON.stringify({ consent: { version: " 2 ", texts: { es: { title: "Cookies de ACME", bodyOptional: "sin huecos", accept: "Vale" }, de: { bodyOptional: "Wir nutzen {owner} Cookies für {purposes}." } } } }));
    expect(ui?.consent?.version).toBe("2");
    expect(ui?.consent?.texts?.es).toEqual({ title: "Cookies de ACME", accept: "Vale" });
    const o = consentTextOverrides(ui?.consent, "es-ES");
    const t = cookieUiText("es", o);
    expect(t.title).toBe("Cookies de ACME");
    expect(t.reject).toBe(cookieUiText("es").reject);
    const de = cookieUiText("de");
    expect(cookieBodyFor({ analytics: true, marketing: false, preferences: false }, "de", consentTextOverrides(ui?.consent, "de"))).toBe(`Wir nutzen ${de.ownerThird} Cookies für ${de.purposeAnalytics}.`);
    // Sin textos propios todo es idéntico a lo de siempre
    expect(cookieUiText("de", undefined)).toBe(cookieUiText("de"));
    expect(consentTextOverrides(undefined, "es")).toBeUndefined();
  });
  it("viaja por el tema público, se guarda saneado y solo en multiempresa", () => {
    expect(THEME_EDITABLE_KEYS as readonly string[]).toContain(SITE_UI_SETTING);
    expect(PUBLIC_THEME_KEYS as readonly string[]).toContain(SITE_UI_SETTING);
    const value = JSON.stringify({ cta2: { label: "Hola", url: "/contacto" }, extra: 1 });
    const saved = cleanThemeValues({ [SITE_UI_SETTING]: value })[SITE_UI_SETTING];
    expect(JSON.parse(saved)).toEqual({ cta2: { label: "Hola", url: "/contacto" } });
    expect(cleanThemeValues({ [SITE_UI_SETTING]: "" })[SITE_UI_SETTING]).toBe("");
    expect(buildTheme((k) => (k === SITE_UI_SETTING ? saved : undefined), { multi: true }).siteUi?.cta2?.label).toBe("Hola");
    expect(buildTheme((k) => (k === SITE_UI_SETTING ? saved : undefined), { multi: false }).siteUi).toBeNull();
    expect(buildTheme(() => undefined, { multi: true }).siteUi).toBeNull();
    expect(serializeSiteUi({})).toBe("");
  });
});

describe("versión del consentimiento (CAP-13)", () => {
  const stored = (extra: object) => JSON.stringify({ accepted: true, necessary: true, analytics: true, marketing: false, preferences: false, timestamp: 1, ...extra });
  it("sin versión configurada, cualquier elección guardada vale (nada cambia)", () => {
    expect(parseConsent(stored({}))?.analytics).toBe(true);
    expect(parseConsent(stored({ version: "1" }))?.analytics).toBe(true);
  });
  it("al cambiar la versión de la política, la elección anterior (o sin versión) deja de valer", () => {
    expect(parseConsent(stored({ version: "1" }), "2")).toBeNull();
    expect(parseConsent(stored({}), "2")).toBeNull();
    expect(parseConsent(stored({ version: "2" }), "2")?.version).toBe("2");
  });
});
