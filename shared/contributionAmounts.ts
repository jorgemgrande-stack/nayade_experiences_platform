/** Importes de las aportaciones voluntarias: lectura de lo que escribe la persona y formato. Puro (se usa en la web y en las pruebas). */
export const CONTRIBUTION_MIN_CENTS = 50;
export const CONTRIBUTION_MAX_CENTS = 99_999_999;

/** «75», «12,50», «1.250,5», «12.5» → céntimos; null si no es un importe. */
export function parseAmountToCents(raw: string): number | null {
  let s = raw.replace(/[€\s]/g, "");
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return Number.isFinite(cents) ? cents : null;
}

export function formatAmount(cents: number, locale: string): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
}

/** Textos de serie de la modalidad mensual (el bloque puede sobrescribirlos; neutros, sin nombres de empresa). */
export const MONTHLY_TEXT = {
  es: {
    choiceLabel: "¿Cómo quieres aportar?",
    onceLabel: "Una sola vez",
    monthlyLabel: "Cada mes",
    info: "Se cobrará {amount} cada mes de forma automática con el mismo medio de pago, hasta que lo canceles. Puedes cancelar cuando quieras respondiendo al correo que recibirás; no hay permanencia.",
    consentLabel: "Autorizo una aportación mensual recurrente por el importe seleccionado. Podré cancelarla en cualquier momento.",
    consentMessage: "Marca la casilla para confirmar el cobro mensual.",
    payLabel: "Aportar {amount} al mes",
    payLabelOnce: "Aportar {amount}",
    note: "Pago mensual seguro con Stripe: se renueva cada mes hasta que lo canceles, cuando quieras y sin permanencia. No necesitas crear una cuenta. Es una aportación voluntaria: no es una reserva ni una compra.",
  },
  de: {
    choiceLabel: "Wie möchtest du beitragen?",
    onceLabel: "Einmalig",
    monthlyLabel: "Monatlich",
    info: "Dir werden jeden Monat automatisch {amount} mit derselben Zahlungsart berechnet, bis du kündigst. Du kannst jederzeit kündigen, indem du auf die E-Mail antwortest, die du erhältst; es gibt keine Mindestlaufzeit.",
    consentLabel: "Ich autorisiere einen wiederkehrenden monatlichen Beitrag in Höhe des ausgewählten Betrags. Ich kann ihn jederzeit kündigen.",
    consentMessage: "Bitte bestätige die monatliche Abbuchung mit dem Kästchen.",
    payLabel: "Monatlich {amount} beitragen",
    payLabelOnce: "Einmalig {amount} beitragen",
    note: "Sichere monatliche Zahlung über Stripe: Der Beitrag erneuert sich jeden Monat, bis du ihn kündigst, jederzeit und ohne Mindestlaufzeit. Du brauchst kein Konto. Es handelt sich um einen freiwilligen Beitrag: keine Buchung und kein Kauf.",
  },
} as const;

type MonthlyKey = "choiceLabel" | "onceLabel" | "monthlyLabel" | "info" | "consentLabel" | "consentMessage" | "payLabel" | "payLabelOnce" | "note";
const MONTHLY_DATA_KEY: Record<MonthlyKey, string> = { choiceLabel: "monthlyChoiceLabel", onceLabel: "onceLabel", monthlyLabel: "monthlyLabel", info: "monthlyInfo", consentLabel: "monthlyConsentLabel", consentMessage: "monthlyConsentMessage", payLabel: "monthlyPayLabel", payLabelOnce: "onceLabelPay", note: "monthlyNote" };

/** Texto de la modalidad mensual: el del bloque si lo hay; si no, el de serie del idioma. {amount} se sustituye por el importe ya formateado. */
export function monthlyText(data: object, lang: "de" | "es", key: MonthlyKey, amount = ""): string {
  const own = (data as Record<string, unknown>)[MONTHLY_DATA_KEY[key]];
  const base = typeof own === "string" && own.trim() ? own : MONTHLY_TEXT[lang][key];
  return base.replace(/\{amount\}/g, amount);
}

/** «20, 50, 100, 150» → [2000, 5000, 10000, 15000] (sin repetidos, solo importes válidos, como mucho 6). */
export function parseSuggestedAmounts(raw: string): number[] {
  const out = raw
    .split(/[;\s]+|,(?!\d{1,2}\b)/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => parseAmountToCents(x))
    .filter((c): c is number => c != null && c >= CONTRIBUTION_MIN_CENTS && c <= CONTRIBUTION_MAX_CENTS);
  return Array.from(new Set(out)).slice(0, 6);
}
