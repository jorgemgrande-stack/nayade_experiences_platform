/** Tarjeta de convocatoria (bloque «Próximas fechas»): precisión de las fechas, insignia de estado y botón; reglas puras. */
import { describe, expect, it } from "vitest";
import { datePrecisionOf, formatEditionPeriod, validateEditionForm, type EditionForm } from "../shared/editions";
import { editionBadgeKind, editionBadgeText, editionCtaText, editionDateLine, stripCategory } from "../shared/editionCard";
import { siteUiText } from "../shared/siteUiText";

const TZ = "Europe/Madrid";
const es = siteUiText("es");
const de = siteUiText("de");
// 1 de abril – 30 de septiembre de 2027 y 1 – 31 de octubre de 2027, como las convocatorias de Quantum Soulrise
const APR = Date.UTC(2027, 2, 31, 22, 0);
const SEP = Date.UTC(2027, 8, 30, 21, 0);
const OCT1 = Date.UTC(2027, 8, 30, 22, 0);
const OCT31 = Date.UTC(2027, 9, 31, 22, 0);
const okForm: EditionForm = { label: "Otoño", startsLocal: "2031-03-10T10:00", endsLocal: "2031-03-12T14:00", timezone: TZ, scheduleNote: "", mode: "online", locationNote: "", capacity: 10, showAvailability: false, status: "open", priceOverride: null };

describe("precisión de las fechas", () => {
  it("valor desconocido o ausente = fechas confirmadas; el formulario rechaza valores inventados", () => {
    expect(datePrecisionOf(undefined)).toBe("exact");
    expect(datePrecisionOf("period")).toBe("period");
    expect(datePrecisionOf("tba")).toBe("tba");
    expect(datePrecisionOf("mañana")).toBe("exact");
    expect(validateEditionForm({ ...okForm, datePrecision: "period" })).toEqual({});
    expect(validateEditionForm({ ...okForm, datePrecision: "x" as never })).toHaveProperty("datePrecision");
  });
  it("periodo orientativo solo con meses, en español y alemán", () => {
    expect(formatEditionPeriod(APR, SEP, TZ, "es-ES")).toBe("abril – septiembre de 2027");
    expect(formatEditionPeriod(APR, SEP, TZ, "de-DE")).toBe("April – September 2027");
    expect(formatEditionPeriod(OCT1, OCT31, TZ, "es-ES")).toBe("octubre de 2027");
    expect(formatEditionPeriod(OCT1, null, TZ, "de")).toBe("Oktober 2027");
    expect(formatEditionPeriod(Date.UTC(2026, 10, 15), Date.UTC(2027, 0, 20), TZ, "es")).toBe("noviembre de 2026 – enero de 2027");
  });
  it("línea de fechas: confirmadas → fechas reales; periodo → meses y «fechas por confirmar»; por anunciar → aviso", () => {
    const base = { startsAt: APR, endsAt: SEP, timezone: TZ };
    expect(editionDateLine(es, { ...base, datePrecision: "exact" }, { locale: "es-ES", withTime: false })).toEqual({ text: "1 de abril – 30 de septiembre de 2027", tentative: false });
    expect(editionDateLine(es, { ...base, datePrecision: "period" }, { locale: "es-ES", withTime: false })).toEqual({ text: "abril – septiembre de 2027 · Fechas por confirmar", tentative: true });
    expect(editionDateLine(de, { ...base, datePrecision: "period" }, { locale: "de-DE", withTime: false })).toEqual({ text: "April – September 2027 · Termine werden noch bestätigt", tentative: true });
    expect(editionDateLine(de, { ...base, datePrecision: "tba" }, { locale: "de-DE", withTime: true })).toEqual({ text: "Nächste Termine werden noch bekannt gegeben", tentative: true });
  });
});

describe("insignia de estado", () => {
  it("«plazas abiertas» solo con evidencia: precio fijo o plazas publicadas; por solicitud sin plazas → «Por solicitud»", () => {
    expect(editionBadgeKind({ state: "open", datePrecision: "exact", offerMode: "fixed" })).toBe("open");
    expect(editionBadgeKind({ state: "open", datePrecision: "exact", offerMode: "priced_request", seatsLeft: 3 })).toBe("open");
    expect(editionBadgeKind({ state: "open", datePrecision: "exact", offerMode: "priced_request", seatsLeft: null })).toBe("by_request");
    expect(editionBadgeKind({ state: "open", datePrecision: "exact", offerMode: "on_request" })).toBe("by_request");
    expect(editionBadgeKind({ state: "open", datePrecision: "exact", offerMode: undefined })).toBe("open");
  });
  it("fechas sin confirmar y «próximamente» mandan sobre la solicitud; completa, lista de espera y cerrada sobre todo", () => {
    expect(editionBadgeKind({ state: "open", datePrecision: "period", offerMode: "priced_request" })).toBe("dates_tbc");
    expect(editionBadgeKind({ state: "open", datePrecision: "tba", offerMode: "fixed" })).toBe("dates_tbc");
    expect(editionBadgeKind({ state: "open", datePrecision: "period", offerMode: "coming_soon" })).toBe("coming_soon");
    expect(editionBadgeKind({ state: "full", datePrecision: "period", offerMode: "priced_request" })).toBe("full");
    expect(editionBadgeKind({ state: "waitlist", datePrecision: "tba", offerMode: "fixed" })).toBe("waitlist");
    expect(editionBadgeKind({ state: "closed", datePrecision: "exact", offerMode: "coming_soon" })).toBe("closed");
  });
  it("textos en español y alemán", () => {
    expect(editionBadgeText(es, "by_request")).toBe("Por solicitud");
    expect(editionBadgeText(es, "dates_tbc")).toBe("Fechas por confirmar");
    expect(editionBadgeText(es, "coming_soon")).toBe("Próximamente");
    expect(editionBadgeText(de, "by_request")).toBe("Auf Anfrage");
    expect(editionBadgeText(de, "open")).toBe("Plätze frei");
  });
});

describe("botón de la tarjeta", () => {
  it("abierta: el botón que escribió la empresa en productos por solicitud; si no, «Solicitar plaza»", () => {
    expect(editionCtaText(es, { state: "open", offerMode: "priced_request", requestCtaLabel: "Enviar solicitud" })).toBe("Enviar solicitud");
    expect(editionCtaText(de, { state: "open", offerMode: "on_request", requestCtaLabel: "Erstgespräch buchen" })).toBe("Erstgespräch buchen");
    expect(editionCtaText(es, { state: "open", offerMode: "priced_request", requestCtaLabel: "  " })).toBe("Solicitar plaza");
    // En un producto de precio fijo el botón propio del producto no aplica (es el de petición de información)
    expect(editionCtaText(es, { state: "open", offerMode: "fixed", requestCtaLabel: "Enviar solicitud" })).toBe("Solicitar plaza");
  });
  it("completa o lista de espera → lista de espera; cerrada → inscripción cerrada", () => {
    expect(editionCtaText(es, { state: "full", offerMode: "priced_request", requestCtaLabel: "Enviar solicitud" })).toBe("Apuntarme a la lista de espera");
    expect(editionCtaText(de, { state: "waitlist", offerMode: "fixed" })).toBe("Auf die Warteliste setzen");
    expect(editionCtaText(es, { state: "closed", offerMode: "fixed" })).toBe("Inscripción cerrada");
  });
});

describe("línea previa del resumen sin la categoría", () => {
  it("quita la categoría que ya es el antetítulo y deja el nivel; sin categoría o sin resto, lo que toca", () => {
    expect(stripCategory("Quantum Healer Training · nivel 2.", "Quantum Healer Training")).toBe("Nivel 2");
    expect(stripCategory("Quantum Healer Training · Stufe 4.", "quantum healer training")).toBe("Stufe 4");
    expect(stripCategory("Quantum Healer Training.", "Quantum Healer Training")).toBeNull();
    expect(stripCategory("Retiro de otoño.", "Retiros")).toBe("Retiro de otoño.");
    expect(stripCategory("Retiro de otoño.", null)).toBe("Retiro de otoño.");
    expect(stripCategory(null, "Retiros")).toBeNull();
  });
});
