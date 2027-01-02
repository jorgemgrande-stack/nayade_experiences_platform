/**
 * Elephant Connect (pack integral de comunicaciones) · reglas económicas y recomendaciones.
 *
 * Funciones PURAS sobre importes en céntimos que salen del catálogo (nunca de un texto): si cambia una tarifa, cambia la
 * comparativa sin tocar la ficha. No concede ni cobra nada: solo calcula lo que se muestra.
 *
 * - El ahorro mensual es «suma de los tres por separado − cuota del pack»; el anual, doce mensualidades de esa diferencia, sin
 *   implicar permanencia. Si no hay ahorro (≤ 0) no se anuncia: la comparativa lo dice de forma neutra o no aparece.
 * - Las recomendaciones usan las tarifas ESTÁNDAR del catálogo. Solo se afirma una diferencia real cuando quien llama garantiza
 *   (`certain`) que los módulos de la empresa se pagan a tarifa estándar, sin descuentos, cortesías, tarifas personalizadas, pruebas,
 *   licencias corporativas ni otros paquetes; en otro caso se muestra únicamente la comparación estándar, nunca un cobro.
 */
import { COMMS_IDENTITY, PACK_KEY, RECEPTION_KEY, VOICE_KEY, WHATSAPP_KEY, commsT as t, commsText, type CommsKey } from "./connectComms";
import type { Locale } from "./i18n/core";

export { PACK_KEY };
export const PACK_MODULES: readonly CommsKey[] = [VOICE_KEY, RECEPTION_KEY, WHATSAPP_KEY];

/** Cuota mensual en céntimos de cada producto y del pack; null si el catálogo no la tiene. */
export interface PackPrices {
  [VOICE_KEY]: number | null;
  [RECEPTION_KEY]: number | null;
  [WHATSAPP_KEY]: number | null;
  pack: number | null;
}

export interface PackEconomics {
  separateCents: number;
  packCents: number;
  /** Ahorro mensual (>0 solo si lo hay). */
  monthlySavingCents: number;
  /** Doce mensualidades del ahorro mensual. */
  annualSavingCents: number;
  hasSaving: boolean;
}

/** Comparativa del pack con los tres por separado; null si falta algún precio (no se inventa ninguno). */
export function packEconomics(p: PackPrices): PackEconomics | null {
  const parts = PACK_MODULES.map((k) => p[k]);
  if (p.pack === null || parts.some((x) => x === null || x < 0) || p.pack < 0) return null;
  const separateCents = (parts as number[]).reduce((a, b) => a + b, 0);
  const diff = separateCents - p.pack;
  const hasSaving = diff > 0;
  return { separateCents, packCents: p.pack, monthlySavingCents: hasSaving ? diff : 0, annualSavingCents: hasSaving ? diff * 12 : 0, hasSaving };
}

export type PackAdviceMode = "none" | "owns_pack" | "standard" | "delta";

export interface PackAdvice {
  mode: PackAdviceMode;
  /** Módulos de la familia que la empresa ya tiene (por cualquier vía). */
  owned: CommsKey[];
  /** Módulos que el pack añadiría. */
  missing: CommsKey[];
  /** Cuota del pack − suma estándar de lo que ya tiene (puede ser negativa = ahorro). Solo con `mode: "delta"`. */
  deltaCents: number | null;
  /** Ahorro mensual de pasar de los tres sueltos al pack (solo si los tiene los tres y hay ahorro). */
  monthlySavingCents: number | null;
}

/**
 * Qué recomendar según lo que la empresa ya tiene. `owned`: módulos de la familia con licencia vigente o en puesta en marcha.
 * `certain`: la empresa los paga a tarifa estándar (ver cabecera); por defecto NO, y entonces solo se compara a tarifas estándar.
 */
export function packAdvice(owned: readonly CommsKey[], prices: PackPrices, o: { ownsPack?: boolean; certain?: boolean } = {}): PackAdvice {
  const own = PACK_MODULES.filter((k) => owned.includes(k));
  const missing = PACK_MODULES.filter((k) => !own.includes(k));
  const base = { owned: own, missing, deltaCents: null, monthlySavingCents: null };
  if (o.ownsPack) return { mode: "owns_pack", ...base, missing: [] };
  const eco = packEconomics(prices);
  if (!eco) return { mode: "none", ...base };
  if (own.length === 0) return { mode: "standard", ...base };
  const ownedCents = own.reduce((a, k) => a + (prices[k] ?? 0), 0);
  if (!o.certain) return { mode: "standard", ...base };
  if (missing.length === 0) return { mode: "delta", ...base, deltaCents: eco.packCents - ownedCents, monthlySavingCents: eco.hasSaving ? eco.monthlySavingCents : null };
  return { mode: "delta", ...base, deltaCents: eco.packCents - ownedCents };
}

/** Importe en euros con la moneda del catálogo (formato del idioma). */
export function formatCents(cents: number, locale: Locale, currency = "EUR"): string {
  return new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
}

/**
 * Estado de cada módulo del pack y del conjunto en «Mi espacio». Un módulo pendiente no impide usar los otros.
 * Pura: parte del estado del marketplace de cada producto (shared/connectMarketplace.ts).
 */
export type PackModuleStatus = "contracted" | "pending_setup" | "operative" | "incident" | "not_held";
export function packModuleStatus(state: string | undefined): PackModuleStatus {
  switch (state) {
    case "active": return "operative";
    case "pending_setup": return "pending_setup";
    case "activating": return "contracted";
    case "incident": return "incident";
    default: return "not_held";
  }
}
export function packOverallStatus(states: ReadonlyArray<string | undefined>): Exclude<PackModuleStatus, "not_held"> | "partial" {
  const s = states.map(packModuleStatus);
  if (s.includes("incident")) return "incident";
  if (s.every((x) => x === "operative")) return "operative";
  if (s.every((x) => x === "contracted" || x === "not_held")) return "contracted";
  if (s.every((x) => x === "pending_setup" || x === "not_held")) return "pending_setup";
  return "partial";
}

// ── Textos de la interfaz del pack (ES con su DE) ───────────────────────────

export const PACK_UI = {
  featuredBadge: t("Pack completo", "Komplettpaket"),
  ownedBadge: t("Ya lo tienes", "Bereits vorhanden"),
  managePack: t("Gestionar Elephant Connect", "Elephant Connect verwalten"),
  featuredTag: t("Mejor precio conjunto", "Bester Gesamtpreis"),
  featuredCta: t("Descubrir Elephant Connect", "Elephant Connect entdecken"),
  featuredTitle: t("Elephant Connect: tu centralita, tu recepcionista virtual y tu WhatsApp, en una sola suscripción.", "Elephant Connect: deine Telefonanlage, deine virtuelle Rezeptionistin und dein WhatsApp in einem Abonnement."),
  perMonth: t("al mes", "pro Monat"),
  separately: t("por separado", "einzeln"),
  savingYear: t("de ahorro al año", "Ersparnis pro Jahr"),
  taxNote: t("Sin IVA, por empresa.", "Ohne MwSt., pro Unternehmen."),
  crossHeadline: t("¿Quieres tenerlo todo conectado?", "Möchtest du alles verbunden haben?"),
  crossText: t("Elephant Connect reúne Elephant Voice, Elephant Reception AI y Elephant WhatsApp AI en una única suscripción.", "Elephant Connect vereint Elephant Voice, Elephant Reception AI und Elephant WhatsApp AI in einem einzigen Abonnement."),
  crossCta: t("Descubrir el pack completo", "Das Komplettpaket entdecken"),
  crossOwnsPack: t("Tu empresa ya tiene Elephant Connect: cada módulo se abre y se configura por separado.", "Dein Unternehmen hat bereits Elephant Connect: Jedes Modul wird separat geöffnet und eingerichtet."),
  includedLabel: t("Incluido", "Enthalten"),
  includedTitle: t("Tres soluciones incluidas", "Drei enthaltene Lösungen"),
  includedOpen: t("Ver la ficha", "Zur Produktseite"),
  casesTitle: t("Cómo trabajan juntos", "So arbeiten sie zusammen"),
  casesNote: t("Cada módulo se configura por separado. Estos accesos funcionan cuando los módulos implicados están configurados.", "Jedes Modul wird separat eingerichtet. Diese Zugänge funktionieren, wenn die beteiligten Module eingerichtet sind."),
  compareTitle: t("Comparativa económica", "Wirtschaftlicher Vergleich"),
  compareSeparate: t("Los tres por separado", "Alle drei einzeln"),
  comparePack: t("Elephant Connect", "Elephant Connect"),
  compareSaving: t("Ahorro", "Ersparnis"),
  compareMonthly: t("al mes", "pro Monat"),
  compareAnnual: t("al año (doce mensualidades, sin permanencia)", "pro Jahr (zwölf Monatsbeträge, ohne Mindestlaufzeit)"),
  compareNoSaving: t("Elephant Connect reúne los tres productos en una sola suscripción.", "Elephant Connect vereint die drei Produkte in einem einzigen Abonnement."),
  compareFootnote: t("Importes sin IVA, con las tarifas vigentes del catálogo. Tu empresa puede tener condiciones propias; el importe definitivo lo confirma nuestro equipo.", "Beträge ohne MwSt., mit den aktuellen Katalogtarifen. Dein Unternehmen kann eigene Konditionen haben; den endgültigen Betrag bestätigt unser Team."),
  requestCta: t("Solicitar Elephant Connect", "Elephant Connect anfragen"),
  requestNote: t("Nuestro equipo te acompañará en la configuración de los tres módulos.", "Unser Team begleitet dich bei der Einrichtung der drei Module."),
  adviceTitle: t("Tu combinación de módulos", "Deine Modulkombination"),
  adviceNotImmediate: t("No es un cobro inmediato: el cambio se acuerda con nuestro equipo y puede aplicarse prorrateo.", "Das ist keine sofortige Belastung: Die Umstellung stimmst du mit unserem Team ab und kann anteilig berechnet werden."),
  adviceStandard: t("A tarifas estándar, los tres por separado suman {separate} al mes y Elephant Connect cuesta {pack} al mes. Tu empresa puede tener condiciones propias: nuestro equipo te confirma el importe real.", "Zu Standardtarifen kosten alle drei einzeln {separate} pro Monat und Elephant Connect {pack} pro Monat. Dein Unternehmen kann eigene Konditionen haben: Unser Team bestätigt dir den tatsächlichen Betrag."),
  adviceMore: t("A tarifas estándar, Elephant Connect costaría {delta} más al mes y añadiría {missing}.", "Zu Standardtarifen würde Elephant Connect {delta} pro Monat mehr kosten und {missing} hinzufügen."),
  adviceLess: t("A tarifas estándar, Elephant Connect costaría {delta} menos al mes y añadiría {missing}.", "Zu Standardtarifen würde Elephant Connect {delta} pro Monat weniger kosten und {missing} hinzufügen."),
  adviceAll: t("A tarifas estándar, pasar de los tres por separado a Elephant Connect ahorraría {saving} al mes ({annual} al año).", "Zu Standardtarifen würde der Wechsel von den drei Einzelprodukten zu Elephant Connect {saving} pro Monat sparen ({annual} pro Jahr)."),
  statusContracted: t("Contratado", "Gebucht"),
  statusPending: t("Pendiente de puesta en marcha", "Inbetriebnahme ausstehend"),
  statusPartial: t("Configuración parcial", "Teilweise eingerichtet"),
  statusOperative: t("Operativo", "In Betrieb"),
  statusIncident: t("Con incidencia", "Mit Störung"),
  openModule: t("Abrir módulo", "Modul öffnen"),
  completeSetup: t("Completar configuración", "Einrichtung abschließen"),
  includedInPack: t("Incluido en Elephant Connect", "In Elephant Connect enthalten"),
  packSpaceTitle: t("Elephant Connect – Pack integral de comunicaciones", "Elephant Connect – Integriertes Kommunikationspaket"),
} as const;

/** Sustituye `{marcadores}` de un texto ya localizado. */
export const fill = (text: string, v: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

const joinNames = (names: string[], locale: Locale): string => {
  const and = locale === "de" ? " und " : " y ";
  return names.length <= 1 ? (names[0] ?? "") : names.slice(0, -1).join(", ") + and + names[names.length - 1];
};

/** Frase de la recomendación (localizada); null si no hay nada que decir. */
export function packAdviceText(a: PackAdvice, prices: PackPrices, locale: Locale): string | null {
  if (a.mode === "none" || a.mode === "owns_pack") return null;
  const eco = packEconomics(prices);
  if (!eco) return null;
  const f = (c: number) => formatCents(Math.abs(c), locale);
  if (a.mode === "standard") return fill(commsText(PACK_UI.adviceStandard, locale), { separate: f(eco.separateCents), pack: f(eco.packCents) });
  const missing = joinNames(a.missing.map((k) => COMMS_IDENTITY[k].name), locale);
  if (a.missing.length === 0) return a.monthlySavingCents ? fill(commsText(PACK_UI.adviceAll, locale), { saving: f(a.monthlySavingCents), annual: f(a.monthlySavingCents * 12) }) : null;
  const d = a.deltaCents ?? 0;
  return fill(commsText(d > 0 ? PACK_UI.adviceMore : PACK_UI.adviceLess, locale), { delta: f(d), missing });
}

export { commsText };
