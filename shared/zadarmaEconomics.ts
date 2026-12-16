/**
 * Economía de la telefonía (comisión del proveedor): funciones puras, usadas por el plano de control.
 *
 * Reglas que no se saltan:
 *  - Una comisión ESTIMADA (a partir de las recargas que comunica el proveedor) nunca es un ingreso. Solo es «confirmada» la que
 *    se anota con la referencia de un extracto del proveedor, y solo es «recibida» la liquidación cobrada. El consumo estimado o
 *    un cambio de saldo no generan ningún apunte.
 *  - Solo se estima sobre empresas con la atribución CONFIRMADA y desde la fecha confirmada. Sin registro de atribución, la
 *    empresa está «sin confirmar».
 *  - Importes en unidades menores (céntimos) con su moneda; nunca se suman monedas distintas.
 */

/** Monedas admitidas: todas con dos decimales. */
export const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "PLN"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);


export const ENTRY_KINDS = ["topup", "commission", "settlement"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  topup: "Recarga comunicada por el proveedor",
  commission: "Comisión confirmada por el proveedor",
  settlement: "Liquidación recibida",
};

export const ATTRIBUTION_STATES = ["unconfirmed", "confirmed", "not_attributable"] as const;
export type AttributionState = (typeof ATTRIBUTION_STATES)[number];

export interface NewEntry {
  kind: EntryKind;
  tenantId: string | null;
  /** Mes al que corresponde (YYYY-MM). En las recargas, el de su fecha. */
  period: string;
  /** Fecha de la recarga, de la confirmación o de la liquidación (YYYY-MM-DD). */
  date: string;
  amountMinor: number;
  currency: Currency;
  reference: string;
  note: string | null;
}

export interface Entry extends NewEntry {
  id: number;
  source: "manual" | "csv";
  createdBy: string;
  createdAt: number;
  voidedAt: number | null;
  voidedBy: string | null;
  voidReason: string | null;
}

export interface CommissionRate {
  id: number;
  /** Porcentaje en puntos básicos (100 = 1 %). */
  rateBps: number;
  validFrom: string;
  /** Último día incluido; null = sin fin. */
  validTo: string | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedAt: number | null;
}

export interface Attribution {
  tenantId: string;
  state: AttributionState;
  /** Desde qué día se atribuyen sus recargas (solo con estado confirmado). */
  attributedFrom: string | null;
  note: string | null;
  updatedBy: string;
  updatedAt: number;
}

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const isPeriod = (s: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

/** «12,34» o «12.34» → 1234. Sin separadores de millar ni signo: cualquier otra cosa es null. */
export function parseAmountMinor(text: string): number | null {
  const m = /^(\d{1,11})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const v = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return v > 0 ? v : null;
}

/** Identidad de un apunte: la misma referencia, clase, empresa, periodo y moneda es el mismo movimiento. */
export const entryIdentity = (e: Pick<NewEntry, "kind" | "reference" | "tenantId" | "period" | "currency">): string =>
  [e.kind, e.reference.trim().toLowerCase(), e.tenantId ?? "", e.kind === "topup" ? "" : e.period, e.currency].join("|");

/** Mismo movimiento ya anotado pero con otro importe o fecha: no es un duplicado, es un conflicto que revisa una persona. */
export const sameMovement = (a: Pick<NewEntry, "amountMinor" | "date">, b: Pick<NewEntry, "amountMinor" | "date">): boolean => a.amountMinor === b.amountMinor && a.date === b.date;

export function validateEntry(e: NewEntry): string[] {
  const out: string[] = [];
  if (!(ENTRY_KINDS as readonly string[]).includes(e.kind)) out.push("Clase de apunte desconocida.");
  if (!isDate(e.date)) out.push("La fecha debe ser AAAA-MM-DD.");
  else if (e.kind === "settlement" && !isDate(e.date)) out.push("La fecha de la liquidación no es válida.");
  if (!isPeriod(e.period)) out.push("El periodo debe ser AAAA-MM.");
  if (!Number.isSafeInteger(e.amountMinor) || e.amountMinor <= 0) out.push("El importe debe ser positivo, con dos decimales como máximo.");
  if (!isCurrency(e.currency)) out.push(`Moneda no admitida (${CURRENCIES.join(", ")}).`);
  if (!/^[^\x00-\x1f]{3,120}$/.test(e.reference.trim())) out.push("La referencia del proveedor es obligatoria (3 a 120 caracteres).");
  if (e.kind === "topup" && !e.tenantId) out.push("Una recarga necesita la empresa.");
  return out;
}

// ─── Porcentajes por periodo de vigencia ─────────────────────────────────────

const END = "9999-12-31";
export function ratesOverlap(a: Pick<CommissionRate, "validFrom" | "validTo">, b: Pick<CommissionRate, "validFrom" | "validTo">): boolean {
  return a.validFrom <= (b.validTo ?? END) && b.validFrom <= (a.validTo ?? END);
}
export function rateOn(rates: readonly CommissionRate[], date: string): CommissionRate | null {
  return rates.find((r) => !r.voidedAt && r.validFrom <= date && date <= (r.validTo ?? END)) ?? null;
}
export const commissionOf = (amountMinor: number, rateBps: number): number => Math.round((amountMinor * rateBps) / 10_000);

// ─── Resumen por periodo y moneda ────────────────────────────────────────────

export interface Figures {
  topupsMinor: number;
  /** Recargas de empresas sin atribución confirmada (o anteriores a la fecha atribuida): no generan estimación. */
  unattributedTopupsMinor: number;
  /** Recargas atribuidas en una fecha sin porcentaje vigente: no generan estimación. */
  noRateTopupsMinor: number;
  estimatedMinor: number;
  confirmedMinor: number;
  receivedMinor: number;
  /** Confirmada menos recibida: positiva = pendiente de cobro; negativa = cobrado sin confirmación. */
  pendingMinor: number;
  /** Estimada menos confirmada: solo orientativa. */
  estimateGapMinor: number;
}
export type PeriodRow = Figures & { period: string; currency: Currency };
export type CurrencyTotal = Figures & { currency: Currency };

const ZERO = (): Figures => ({ topupsMinor: 0, unattributedTopupsMinor: 0, noRateTopupsMinor: 0, estimatedMinor: 0, confirmedMinor: 0, receivedMinor: 0, pendingMinor: 0, estimateGapMinor: 0 });

export function summarize(
  entries: readonly Entry[],
  rates: readonly CommissionRate[],
  attributions: readonly Attribution[],
  range: { from?: string; to?: string } = {},
): { periods: PeriodRow[]; totals: CurrencyTotal[] } {
  const byTenant = new Map(attributions.map((a) => [a.tenantId, a]));
  const rows = new Map<string, PeriodRow>();
  for (const e of entries) {
    if (e.voidedAt || (range.from && e.period < range.from) || (range.to && e.period > range.to)) continue;
    const k = `${e.period}|${e.currency}`;
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { period: e.period, currency: e.currency, ...ZERO() }));
    if (e.kind === "commission") r.confirmedMinor += e.amountMinor;
    else if (e.kind === "settlement") r.receivedMinor += e.amountMinor;
    else {
      r.topupsMinor += e.amountMinor;
      const a = e.tenantId ? byTenant.get(e.tenantId) : undefined;
      if (!a || a.state !== "confirmed" || !a.attributedFrom || e.date < a.attributedFrom) r.unattributedTopupsMinor += e.amountMinor;
      else {
        const rate = rateOn(rates, e.date);
        if (!rate) r.noRateTopupsMinor += e.amountMinor;
        else r.estimatedMinor += commissionOf(e.amountMinor, rate.rateBps);
      }
    }
  }
  const periods = Array.from(rows.values()).sort((a, b) => b.period.localeCompare(a.period) || a.currency.localeCompare(b.currency));
  const totals = new Map<Currency, CurrencyTotal>();
  for (const r of periods) {
    r.pendingMinor = r.confirmedMinor - r.receivedMinor;
    r.estimateGapMinor = r.estimatedMinor - r.confirmedMinor;
    let t = totals.get(r.currency);
    if (!t) totals.set(r.currency, (t = { currency: r.currency, ...ZERO() }));
    for (const key of Object.keys(ZERO()) as Array<keyof Figures>) t[key] += r[key];
  }
  return { periods, totals: Array.from(totals.values()).sort((a, b) => a.currency.localeCompare(b.currency)) };
}

// ─── Importación de liquidaciones por CSV ────────────────────────────────────

export const SETTLEMENT_CSV_COLUMNS = ["fecha_liquidacion", "periodo", "importe", "moneda", "referencia", "empresa"] as const;
export const SETTLEMENT_CSV_MAX_ROWS = 1000;

export interface CsvError { line: number; message: string }

function splitCsvLine(line: string, sep: string): string[] | null {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === "") quoted = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  if (quoted) return null;
  out.push(cur.trim());
  return out;
}

/** Cabecera obligatoria; separador «;» o «,». Devuelve filas válidas y TODOS los errores (con un solo error no se importa nada). */
export function parseSettlementCsv(text: string): { rows: Array<NewEntry & { line: number }>; errors: CsvError[] } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const header = lines[0] ?? "";
  const sep = header.includes(";") ? ";" : ",";
  const cols = (splitCsvLine(header, sep) ?? []).map((c) => c.toLowerCase());
  const required = SETTLEMENT_CSV_COLUMNS.filter((c) => c !== "empresa");
  const missing = required.filter((c) => !cols.includes(c));
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Faltan columnas en la cabecera: ${missing.join(", ")}.` }] };
  const rows: Array<NewEntry & { line: number }> = [];
  const errors: CsvError[] = [];
  const seen = new Map<string, number>();
  const data = lines.map((l, i) => ({ l, line: i + 1 })).slice(1).filter((x) => x.l.trim() !== "");
  if (!data.length) return { rows, errors: [{ line: 1, message: "El fichero no tiene filas." }] };
  if (data.length > SETTLEMENT_CSV_MAX_ROWS) return { rows, errors: [{ line: 1, message: `Máximo ${SETTLEMENT_CSV_MAX_ROWS} filas por fichero.` }] };
  for (const { l, line } of data) {
    const cells = splitCsvLine(l, sep);
    if (!cells || cells.length !== cols.length) { errors.push({ line, message: "Número de columnas distinto al de la cabecera o comillas sin cerrar." }); continue; }
    const get = (name: string) => cells[cols.indexOf(name)] ?? "";
    const amount = parseAmountMinor(get("importe"));
    const e: NewEntry = {
      kind: "settlement",
      tenantId: get("empresa") || null,
      period: get("periodo"),
      date: get("fecha_liquidacion"),
      amountMinor: amount ?? 0,
      currency: get("moneda").toUpperCase() as Currency,
      reference: get("referencia"),
      note: null,
    };
    const problems = validateEntry(e);
    if (problems.length) { errors.push({ line, message: problems.join(" ") }); continue; }
    const id = entryIdentity(e);
    const prev = seen.get(id);
    if (prev !== undefined) { errors.push({ line, message: `Repite el movimiento de la línea ${prev}.` }); continue; }
    seen.set(id, line);
    rows.push({ ...e, line });
  }
  return { rows, errors };
}
