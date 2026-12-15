/**
 * Elephant Studio: identidad de los elementos de lista (subidas tardías) y botón flotante de WhatsApp (destino,
 * alcance, contraste y lectura defensiva del ajuste). Lógica pura, sin base de datos.
 */
import { describe, expect, it } from "vitest";
import { itemKey, patchByKey } from "../shared/studio/itemKeys";
import {
  DEFAULT_WHATSAPP_BUTTON, normalizeWhatsappLink, parseWhatsappButtonConfig, whatsappForeground, whatsappLinkUrl, whatsappOnPage, whatsappTarget,
  type WhatsappButtonConfig,
} from "../shared/whatsappButton";
import { whatsappButtonInput } from "./routers/whatsappButton";

describe("elementos de lista: una respuesta tardía solo toca su elemento", () => {
  const slides = () => [{ title: "a", url: "" }, { title: "b", url: "" }, { title: "c", url: "" }];

  it("tras reordenar, la subida cae en la diapositiva donde empezó", () => {
    const list = slides();
    const third = itemKey(list[2]);
    const moved = [list[2], list[0], list[1]];
    expect(patchByKey(moved, third, () => ({ url: "x" })).map((s) => `${s.title}:${s.url}`)).toEqual(["c:x", "a:", "b:"]);
  });

  it("si mientras tanto se editó el elemento, sigue siendo el mismo", () => {
    let list = slides();
    const second = itemKey(list[1]);
    list = patchByKey(list, second, () => ({ title: "B nueva" }));
    list = patchByKey(list, second, () => ({ url: "y" }));
    expect(list[1]).toEqual({ title: "B nueva", url: "y" });
  });

  it("si se quitó, no cambia ningún otro", () => {
    const list = slides();
    const first = itemKey(list[0]);
    const rest = list.slice(1);
    expect(patchByKey(rest, first, () => ({ url: "z" }))).toBe(rest);
  });
});

const theme = (config: Partial<WhatsappButtonConfig>, whatsapp: string | null = "34600112233") => ({
  neutralSite: true,
  brandName: "Taller",
  contact: { whatsapp },
  whatsappButton: { ...DEFAULT_WHATSAPP_BUTTON, ...config },
});

describe("enlace directo de WhatsApp", () => {
  it("solo admite los destinos oficiales por https", () => {
    expect(normalizeWhatsappLink("wa.me/34600112233")).toBe("https://wa.me/34600112233");
    expect(normalizeWhatsappLink("https://wa.me/message/ABC123XYZ")).toBe("https://wa.me/message/ABC123XYZ");
    expect(normalizeWhatsappLink("https://api.whatsapp.com/send?phone=34600112233")).toBeTruthy();
    for (const bad of ["http://wa.me/34600112233", "https://wa.me.example.com/34600112233", "https://example.com/?u=wa.me", "javascript:alert(1)", "https://user@wa.me/34600112233", "https://wa.me/", "https://wa.me/34600112233#x", "https://chat.whatsapp.com/abc"]) {
      expect(normalizeWhatsappLink(bad), bad).toBeNull();
    }
  });

  it("añade el mensaje solo si el enlace lo admite y no trae ya uno", () => {
    expect(whatsappLinkUrl("https://wa.me/34600112233", "Hola & adiós")).toBe("https://wa.me/34600112233?text=Hola%20%26%20adi%C3%B3s");
    expect(whatsappLinkUrl("https://wa.me/34600112233?text=Ya", "Otro")).toBe("https://wa.me/34600112233?text=Ya");
    expect(whatsappLinkUrl("https://wa.me/message/ABC123XYZ", "Otro")).toBe("https://wa.me/message/ABC123XYZ");
  });

  it("funciona sin número de la empresa y usa el mensaje del idioma", () => {
    const t = theme({ mode: "link", link: "https://wa.me/4917600000000", messages: { de: "Hallo" } }, null);
    expect(whatsappTarget(t, "de-AT")?.url).toBe("https://wa.me/4917600000000?text=Hallo");
    expect(whatsappTarget(t, "es")?.url).toBe("https://wa.me/4917600000000");
    expect(whatsappTarget(theme({ mode: "link", link: "" }), "es")).toBeNull();
  });

  it("en modo número, el idioma sin mensaje propio usa el base y después el texto de siempre", () => {
    expect(whatsappTarget(theme({ messages: { de: "Hallo" } }), "de-AT")!.url).toContain("text=Hallo");
    expect(decodeURIComponent(whatsappTarget(theme({ messages: { de: "Hallo" } }), "en")!.url)).toContain("Hola Taller");
  });
});

describe("alcance, contraste y compatibilidad del ajuste", () => {
  it("páginas elegidas o excluidas, con o sin barra final y con la ruta antigua", () => {
    const include = { scope: "include" as const, pages: ["/contacto", "/de/kontakt"] };
    expect(whatsappOnPage(include, "/contacto/")).toBe(true);
    expect(whatsappOnPage(include, "/pagina/contacto?x=1")).toBe(true);
    expect(whatsappOnPage(include, "/precios")).toBe(false);
    expect(whatsappOnPage({ scope: "exclude", pages: ["/"] }, "/")).toBe(false);
    expect(whatsappOnPage({ scope: "exclude", pages: ["/"] }, "/precios")).toBe(true);
  });

  it("el icono pasa a oscuro sobre fondos claros", () => {
    expect(whatsappForeground("#ffffff")).toBe("#111111");
    expect(whatsappForeground("#0b3d2e")).toBe("#ffffff");
    expect(whatsappForeground("#25d366")).toBe("#ffffff");
  });

  it("un ajuste guardado antes del cambio se lee con el aspecto de siempre", () => {
    expect(parseWhatsappButtonConfig(JSON.stringify({ enabled: true, position: "left", messages: { es: "Hola" } }))).toEqual({
      ...DEFAULT_WHATSAPP_BUTTON, position: "left", messages: { es: "Hola" },
    });
  });

  it("limpia valores que no valen", () => {
    const c = parseWhatsappButtonConfig(JSON.stringify({ color: "red;x", link: "https://evil.example", offsetX: 9999, shape: "star", pages: ["javascript:1", "/ok"], hideOn: ["mobile", "tv"] }));
    expect(c).toMatchObject({ color: "", link: "", offsetX: 200, shape: "circle", pages: ["/ok"], hideOn: ["mobile"] });
  });

  it("el servidor sigue aceptando la forma anterior y rechaza campos desconocidos", () => {
    const old = { enabled: true, whatsapp: "600112233", position: "right" as const, messages: {} };
    expect(whatsappButtonInput.safeParse(old).success).toBe(true);
    expect(whatsappButtonInput.safeParse({ ...old, extra: 1 }).success).toBe(false);
    expect(whatsappButtonInput.safeParse({ ...old, color: "url(x)" }).success).toBe(false);
  });
});
