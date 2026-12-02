/**
 * Resource Manager — COSTES COMPARTIDOS DE UN MES, cargados desde un CSV y validados (fila 94 del registro).
 *
 *  - Entrada: una tabla simple por línea de factura: proveedor, concepto, importe sin IVA, IVA (opcional), periodo
 *    (YYYY-MM), moneda y evidencia (referencia de la factura). Separador `,` o `;` (se detecta por la cabecera).
 *  - Validación: cabecera completa, importes numéricos, moneda EUR, un solo periodo, sin duplicados, evidencia en cada
 *    línea y, si se declara, el total sin IVA del mes coincide con la suma de las líneas. Un fichero con errores no se
 *    carga a medias: o entra entero o no entra.
 *  - Persistencia: `SharedCostStore` (memoria o MySQL, registro 0019), SOLO con inserciones: cada carga de un mes es una
 *    versión nueva y la vigente es la última; ninguna carga anterior se reescribe ni se borra. El fichero no se guarda:
 *    solo su huella.
 *  - Reparto: el total del mes se reparte entre empresas por el MÉTODO EXISTENTE (métrica de reparto de las tarifas,
 *    por defecto `http.request`) con el consumo medido de ese mes natural. Sin medición no se reparte: «No disponible».
 *
 * Solo lectura económica interna: nunca cobra, factura ni cambia las tarifas vigentes (erm_cost_model).
 */
import crypto from "node:crypto";
import type mysql from "mysql2/promise";
import type { UsageStore } from "./types";

export const SHARED_COST_MAX_LINES = 500;
export const SHARED_COST_CURRENCY = "EUR";
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface SharedCostLine {
  /** Número de línea en el fichero (1 = primera línea de datos, tras la cabecera). */
  line: number;
  provider: string;
  concept: string;
  category: string | null;
  amountCents: number;
  vatCents: number | null;
  period: string;
  currency: string;
  evidence: string;
}

export interface SharedCostIssue {
  code:
    | "empty"
    | "header"
    | "columns"
    | "amount"
    | "vat"
    | "currency"
    | "period_format"
    | "period_mixed"
    | "period_expected"
    | "duplicate"
    | "evidence"
    | "provider"
    | "concept"
    | "total_mismatch"
    | "too_many_lines"
    | "negative";
  line?: number;
  message: string;
}

export interface SharedCostValidation {
  ok: boolean;
  period: string | null;
  currency: string;
  totalCents: number;
  vatCents: number | null;
  lineCount: number;
  errors: SharedCostIssue[];
  warnings: SharedCostIssue[];
  byProvider: Array<{ provider: string; cents: number; lines: number }>;
  byConcept: Array<{ provider: string; concept: string; category: string | null; cents: number }>;
  lines: SharedCostLine[];
}

/** Columnas admitidas (en español o inglés, sin distinguir mayúsculas ni acentos). */
const COLUMNS: Record<string, string[]> = {
  provider: ["proveedor", "provider"],
  concept: ["concepto", "concept"],
  amount: ["importe_sin_iva", "importe sin iva", "importe", "base", "base_imponible", "amount", "net"],
  vat: ["iva", "vat", "tax"],
  period: ["periodo", "period", "mes", "month"],
  currency: ["moneda", "currency"],
  evidence: ["evidencia", "evidence", "factura", "invoice", "referencia"],
  category: ["categoria", "category"],
};
const REQUIRED = ["provider", "concept", "amount", "period", "currency", "evidence"] as const;

const norm = (s: string) =>
  s
    .replace(/^﻿/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Divide una línea CSV respetando comillas dobles (`""` = comilla literal). */
export function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/**
 * Importe en céntimos desde «1234.56», «1.234,56», «1234,56», «1 234,56 €». `null` si no es un número.
 * Se redondea al céntimo; nunca se usa coma flotante para sumar.
 */
export function parseAmountCents(raw: string): number | null {
  let s = raw.replace(/[€\s]/g, "").replace(/^EUR/i, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // El último separador es el decimal; el otro, de miles
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // Coma sin punto: decimal («12,5», «12,50»); con exactamente tres cifras detrás y una sola coma, de miles («1,234»)
    const tail = s.length - lastComma - 1;
    s = tail === 3 && (s.match(/,/g) ?? []).length === 1 ? s.replace(",", "") : s.replace(/,/g, ".");
  } else if (lastDot >= 0 && (s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Lee el CSV a líneas de coste. Los errores de forma (cabecera, columnas, importes) van en `errors`. */
export function parseSharedCostsCsv(text: string): { lines: SharedCostLine[]; errors: SharedCostIssue[] } {
  const errors: SharedCostIssue[] = [];
  const rows = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((r) => r.trim() !== "");
  if (rows.length === 0) return { lines: [], errors: [{ code: "empty", message: "El fichero está vacío" }] };
  const delimiter = (rows[0].match(/;/g) ?? []).length > (rows[0].match(/,/g) ?? []).length ? ";" : ",";
  const header = splitCsvLine(rows[0], delimiter).map(norm);
  const index: Partial<Record<keyof typeof COLUMNS, number>> = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) index[key as keyof typeof COLUMNS] = i;
  }
  const missing = REQUIRED.filter((k) => index[k] === undefined);
  if (missing.length) {
    errors.push({ code: "header", message: `Faltan columnas en la cabecera: ${missing.map((k) => COLUMNS[k][0]).join(", ")} (admitidas: ${Object.values(COLUMNS).map((n) => n[0]).join(", ")})` });
    return { lines: [], errors };
  }
  const lines: SharedCostLine[] = [];
  const cell = (cells: string[], key: keyof typeof COLUMNS) => (index[key] === undefined ? "" : (cells[index[key]!] ?? ""));
  for (let r = 1; r < rows.length; r++) {
    const line = r;
    const cells = splitCsvLine(rows[r], delimiter);
    if (cells.length < REQUIRED.length) {
      errors.push({ code: "columns", line, message: `Línea ${line}: ${cells.length} columnas; se esperaban al menos ${REQUIRED.length}` });
      continue;
    }
    const amount = parseAmountCents(cell(cells, "amount"));
    if (amount === null) errors.push({ code: "amount", line, message: `Línea ${line}: importe sin IVA no numérico («${cell(cells, "amount")}»)` });
    const vatRaw = cell(cells, "vat");
    const vat = vatRaw === "" ? null : parseAmountCents(vatRaw);
    if (vatRaw !== "" && vat === null) errors.push({ code: "vat", line, message: `Línea ${line}: IVA no numérico («${vatRaw}»)` });
    if (amount === null || (vatRaw !== "" && vat === null)) continue;
    lines.push({
      line,
      provider: cell(cells, "provider").slice(0, 80),
      concept: cell(cells, "concept").slice(0, 160),
      category: cell(cells, "category") ? cell(cells, "category").slice(0, 40) : null,
      amountCents: amount,
      vatCents: vat,
      period: cell(cells, "period"),
      currency: cell(cells, "currency").toUpperCase(),
      evidence: cell(cells, "evidence").slice(0, 200),
    });
  }
  return { lines, errors };
}

/** Desglose por proveedor y por concepto (puro; sumas enteras en céntimos). */
export function breakdown(lines: SharedCostLine[]): Pick<SharedCostValidation, "byProvider" | "byConcept"> {
  const prov = new Map<string, { provider: string; cents: number; lines: number }>();
  const conc = new Map<string, { provider: string; concept: string; category: string | null; cents: number }>();
  for (const l of lines) {
    const p = prov.get(l.provider) ?? { provider: l.provider, cents: 0, lines: 0 };
    p.cents += l.amountCents;
    p.lines += 1;
    prov.set(l.provider, p);
    const k = `${l.provider}\u0000${l.concept}`;
    const c = conc.get(k) ?? { provider: l.provider, concept: l.concept, category: l.category, cents: 0 };
    c.cents += l.amountCents;
    conc.set(k, c);
  }
  return {
    byProvider: Array.from(prov.values()).sort((a, b) => b.cents - a.cents || a.provider.localeCompare(b.provider, "es")),
    byConcept: Array.from(conc.values()).sort((a, b) => b.cents - a.cents || a.concept.localeCompare(b.concept, "es")),
  };
}

/**
 * Valida un mes de costes. `expected.period` fija el periodo que debe traer el fichero; `expected.totalCents`, el total
 * sin IVA declarado por quien lo carga (p. ej. la suma de las facturas). Pura.
 */
export function validateSharedCosts(text: string, expected: { period?: string; totalCents?: number } = {}): SharedCostValidation {
  const parsed = parseSharedCostsCsv(text);
  const errors = [...parsed.errors];
  const warnings: SharedCostIssue[] = [];
  const lines = parsed.lines;
  if (lines.length === 0 && !errors.some((e) => e.code === "empty" || e.code === "header")) errors.push({ code: "empty", message: "El fichero no tiene líneas de datos" });
  if (lines.length > SHARED_COST_MAX_LINES) errors.push({ code: "too_many_lines", message: `Como máximo ${SHARED_COST_MAX_LINES} líneas por mes (hay ${lines.length})` });
  const seen = new Map<string, number>();
  const periods = new Set<string>();
  for (const l of lines) {
    if (!l.provider) errors.push({ code: "provider", line: l.line, message: `Línea ${l.line}: falta el proveedor` });
    if (!l.concept) errors.push({ code: "concept", line: l.line, message: `Línea ${l.line}: falta el concepto` });
    if (l.currency !== SHARED_COST_CURRENCY) errors.push({ code: "currency", line: l.line, message: `Línea ${l.line}: moneda «${l.currency || "(vacía)"}»; solo se admite ${SHARED_COST_CURRENCY}. Convertir antes con el tipo de la factura y anotarlo en la evidencia` });
    if (!PERIOD_RE.test(l.period)) errors.push({ code: "period_format", line: l.line, message: `Línea ${l.line}: periodo «${l.period || "(vacío)"}»; formato AAAA-MM` });
    else periods.add(l.period);
    if (!l.evidence) errors.push({ code: "evidence", line: l.line, message: `Línea ${l.line}: falta la evidencia (número o referencia de la factura)` });
    if (l.amountCents === 0) warnings.push({ code: "amount", line: l.line, message: `Línea ${l.line}: importe 0` });
    if (l.amountCents < 0) warnings.push({ code: "negative", line: l.line, message: `Línea ${l.line}: importe negativo (abono); resta del total` });
    const key = [norm(l.provider), norm(l.concept), l.period, l.amountCents, norm(l.evidence)].join("\u0000");
    const first = seen.get(key);
    if (first !== undefined) errors.push({ code: "duplicate", line: l.line, message: `Línea ${l.line}: repite la línea ${first} (mismo proveedor, concepto, periodo, importe y evidencia)` });
    else seen.set(key, l.line);
  }
  if (periods.size > 1) errors.push({ code: "period_mixed", message: `El fichero mezcla ${periods.size} periodos (${Array.from(periods).sort().join(", ")}); un fichero por mes` });
  const period = periods.size === 1 ? Array.from(periods)[0] : null;
  if (expected.period !== undefined && period !== null && period !== expected.period) errors.push({ code: "period_expected", message: `El fichero es de ${period} y se esperaba ${expected.period}` });
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const withVat = lines.filter((l) => l.vatCents !== null);
  const vatCents = withVat.length === lines.length && lines.length > 0 ? withVat.reduce((s, l) => s + l.vatCents!, 0) : null;
  if (expected.totalCents !== undefined && expected.totalCents !== totalCents) errors.push({ code: "total_mismatch", message: `La suma de las líneas (${(totalCents / 100).toFixed(2)} €) no coincide con el total declarado (${(expected.totalCents / 100).toFixed(2)} €)` });
  return { ok: errors.length === 0, period, currency: SHARED_COST_CURRENCY, totalCents, vatCents, lineCount: lines.length, errors, warnings, ...breakdown(lines), lines };
}

export const sha256 = (text: string) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

/** Mes natural [desde, hasta) en ms UTC de un periodo AAAA-MM. */
export function monthRange(period: string): { from: number; to: number } {
  const [y, m] = period.split("-").map(Number);
  return { from: Date.UTC(y, m - 1, 1), to: Date.UTC(y, m, 1) };
}

export interface SharedCostAllocation {
  /** Métrica de reparto (la de las tarifas vigentes). */
  basis: string;
  period: string;
  totalCents: number;
  /** `false`: sin medición en el mes; cada empresa sale como «No disponible». */
  available: boolean;
  reason: string | null;
  basisTotal: number;
  tenants: Array<{ tenantId: string; quantity: number | null; share: number | null; cents: number | null; available: boolean }>;
}

/**
 * Reparto del total del mes entre empresas por la métrica de reparto, con el consumo medido del mes natural (mismo
 * método que `tenantCosts`: proporcional). A diferencia de la estimación en curso, aquí NO se reparte a partes iguales
 * cuando falta la medición: el dato sale «No disponible». Los céntimos cuadran con el total (resto al mayor).
 */
export async function allocateSharedMonth(usage: Pick<UsageStore, "sum"> | undefined, o: { period: string; totalCents: number; basis: string; tenantIds: string[] }): Promise<SharedCostAllocation> {
  const unavailable = (reason: string): SharedCostAllocation => ({
    basis: o.basis,
    period: o.period,
    totalCents: o.totalCents,
    available: false,
    reason,
    basisTotal: 0,
    tenants: o.tenantIds.map((tenantId) => ({ tenantId, quantity: null, share: null, cents: null, available: false })),
  });
  if (!usage) return unavailable("Medición no configurada: sin consumo por empresa no se reparte");
  if (o.tenantIds.length === 0) return unavailable("Sin empresas entre las que repartir");
  const { from, to } = monthRange(o.period);
  const qty = new Map<string, number>();
  for (const id of o.tenantIds) qty.set(id, await usage.sum(id, o.basis, from, to));
  const basisTotal = Array.from(qty.values()).reduce((s, q) => s + q, 0);
  if (basisTotal <= 0) return unavailable(`Sin consumo medido de «${o.basis}» en ${o.period}: el reparto no está disponible`);
  // Reparto entero en céntimos: parte entera y resto al de mayor fracción, para que la suma sea exactamente el total
  const raw = o.tenantIds.map((id) => ({ id, q: qty.get(id)!, exact: (o.totalCents * qty.get(id)!) / basisTotal }));
  const floor = raw.map((r) => ({ ...r, cents: Math.trunc(r.exact) }));
  let rest = o.totalCents - floor.reduce((s, r) => s + r.cents, 0);
  const order = [...floor].sort((a, b) => b.exact - b.cents - (a.exact - a.cents) || a.id.localeCompare(b.id));
  for (const r of order) {
    if (rest === 0) break;
    const step = rest > 0 ? 1 : -1;
    r.cents += step;
    rest -= step;
  }
  return {
    basis: o.basis,
    period: o.period,
    totalCents: o.totalCents,
    available: true,
    reason: null,
    basisTotal,
    tenants: floor.map((r) => ({ tenantId: r.id, quantity: r.q, share: Math.round((r.q / basisTotal) * 10_000) / 10_000, cents: r.cents, available: true })),
  };
}

export interface SharedCostMonth {
  period: string;
  currency: string;
  totalCents: number;
  vatCents: number | null;
  lineCount: number;
  fileName: string | null;
  fileSha256: string;
  note: string | null;
  version: number;
  loadedBy: string;
  loadedAt: number;
}

export type SharedCostSaveStatus = "created" | "replaced" | "unchanged";

export class SharedCostMonthExists extends Error {
  constructor(public readonly period: string, public readonly version: number) {
    super(`El mes ${period} ya está cargado (versión ${version}): para sustituirlo hay que pedirlo de forma expresa`);
    this.name = "SharedCostMonthExists";
  }
}

export interface SharedCostStore {
  list(): Promise<SharedCostMonth[]>;
  get(period: string): Promise<{ month: SharedCostMonth; lines: SharedCostLine[] } | null>;
  /**
   * Guarda un mes validado como una CARGA NUEVA (solo inserciones; nunca se reescribe ni se borra una carga anterior).
   * Si la carga vigente del mes tiene la misma huella, no cambia nada (`unchanged`); si tiene otra y no se pide
   * `replace`, lanza SharedCostMonthExists; con `replace`, inserta la versión siguiente, que pasa a ser la vigente.
   */
  save(v: SharedCostValidation & { period: string }, o: { fileName: string | null; fileSha256: string; note: string | null; actor: string; now: number; replace: boolean }): Promise<{ status: SharedCostSaveStatus; month: SharedCostMonth }>;
}

const headerOf = (v: SharedCostValidation & { period: string }, o: { fileName: string | null; fileSha256: string; note: string | null; actor: string; now: number }, version: number): SharedCostMonth => ({
  period: v.period,
  currency: v.currency,
  totalCents: v.totalCents,
  vatCents: v.vatCents,
  lineCount: v.lineCount,
  fileName: o.fileName,
  fileSha256: o.fileSha256,
  note: o.note,
  version,
  loadedBy: o.actor.slice(0, 100),
  loadedAt: o.now,
});

export class MemorySharedCostStore implements SharedCostStore {
  /** Todas las cargas, en orden de inserción; la vigente de un mes es la última de ese periodo. */
  private loads: Array<{ month: SharedCostMonth; lines: SharedCostLine[] }> = [];
  private latest(period: string) {
    for (let i = this.loads.length - 1; i >= 0; i--) if (this.loads[i].month.period === period) return this.loads[i];
    return null;
  }
  async list() {
    const byPeriod = new Map<string, SharedCostMonth>();
    for (const l of this.loads) byPeriod.set(l.month.period, l.month);
    return Array.from(byPeriod.values())
      .map((m) => structuredClone(m))
      .sort((a, b) => b.period.localeCompare(a.period));
  }
  async get(period: string) {
    const m = this.latest(period);
    return m ? structuredClone(m) : null;
  }
  async save(v: SharedCostValidation & { period: string }, o: { fileName: string | null; fileSha256: string; note: string | null; actor: string; now: number; replace: boolean }) {
    if (!v.ok) throw new Error("No se guarda un mes con errores de validación");
    const cur = this.latest(v.period);
    if (cur && cur.month.fileSha256 === o.fileSha256) return { status: "unchanged" as const, month: structuredClone(cur.month) };
    if (cur && !o.replace) throw new SharedCostMonthExists(v.period, cur.month.version);
    const month = headerOf(v, o, (cur?.month.version ?? 0) + 1);
    this.loads.push({ month, lines: structuredClone(v.lines) });
    return { status: cur ? ("replaced" as const) : ("created" as const), month: structuredClone(month) };
  }
}

export class MysqlSharedCostStore implements SharedCostStore {
  constructor(private pool: mysql.Pool) {}
  private row(r: mysql.RowDataPacket): SharedCostMonth {
    return {
      period: String(r.period),
      currency: String(r.currency),
      totalCents: Number(r.total_cents),
      vatCents: r.vat_cents === null ? null : Number(r.vat_cents),
      lineCount: Number(r.line_count),
      fileName: r.file_name === null ? null : String(r.file_name),
      fileSha256: String(r.file_sha256),
      note: r.note === null ? null : String(r.note),
      version: Number(r.version),
      loadedBy: String(r.loaded_by),
      loadedAt: Number(r.loaded_at),
    };
  }
  private static readonly COLS = "id, period, currency, total_cents, vat_cents, line_count, file_name, file_sha256, note, version, loaded_by, loaded_at";
  /** La carga vigente de cada mes: la de mayor versión. */
  async list() {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      `SELECT ${MysqlSharedCostStore.COLS} FROM erm_shared_cost_months m WHERE version = (SELECT MAX(version) FROM erm_shared_cost_months x WHERE x.period = m.period) ORDER BY period DESC`,
    );
    return rows.map((r) => this.row(r));
  }
  async get(period: string) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT ${MysqlSharedCostStore.COLS} FROM erm_shared_cost_months WHERE period = ? ORDER BY version DESC LIMIT 1`, [period]);
    const r = rows[0];
    if (!r) return null;
    const [ls] = await this.pool.query<mysql.RowDataPacket[]>("SELECT line_no, provider, concept, category, amount_cents, vat_cents, currency, evidence FROM erm_shared_cost_lines WHERE month_id = ? ORDER BY line_no", [Number(r.id)]);
    return {
      month: this.row(r),
      lines: ls.map((l) => ({
        line: Number(l.line_no),
        provider: String(l.provider),
        concept: String(l.concept),
        category: l.category === null ? null : String(l.category),
        amountCents: Number(l.amount_cents),
        vatCents: l.vat_cents === null ? null : Number(l.vat_cents),
        period,
        currency: String(l.currency),
        evidence: String(l.evidence),
      })),
    };
  }
  async save(v: SharedCostValidation & { period: string }, o: { fileName: string | null; fileSha256: string; note: string | null; actor: string; now: number; replace: boolean }) {
    if (!v.ok) throw new Error("No se guarda un mes con errores de validación");
    const c = await this.pool.getConnection();
    try {
      await c.beginTransaction();
      // Carga vigente del mes (bloqueada hasta insertar la siguiente versión); solo se INSERTA, nunca se reescribe
      const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT file_sha256, version FROM erm_shared_cost_months WHERE period = ? ORDER BY version DESC LIMIT 1 FOR UPDATE", [v.period]);
      const cur = rows[0];
      if (cur && String(cur.file_sha256) === o.fileSha256) {
        await c.rollback();
        return { status: "unchanged" as const, month: (await this.get(v.period))!.month };
      }
      if (cur && !o.replace) throw new SharedCostMonthExists(v.period, Number(cur.version));
      const version = cur ? Number(cur.version) + 1 : 1;
      const month = headerOf(v, o, version);
      const [ins] = (await c.query("INSERT INTO erm_shared_cost_months (period, currency, total_cents, vat_cents, line_count, file_name, file_sha256, note, version, loaded_by, loaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        month.period,
        month.currency,
        month.totalCents,
        month.vatCents,
        month.lineCount,
        month.fileName,
        month.fileSha256,
        month.note,
        version,
        month.loadedBy,
        month.loadedAt,
      ])) as unknown as [{ insertId: number }];
      const id = ins.insertId;
      if (v.lines.length) {
        await c.query("INSERT INTO erm_shared_cost_lines (month_id, line_no, provider, concept, category, amount_cents, vat_cents, currency, evidence) VALUES ?", [
          v.lines.map((l) => [id, l.line, l.provider, l.concept, l.category, l.amountCents, l.vatCents, l.currency, l.evidence]),
        ]);
      }
      await c.commit();
      return { status: cur ? ("replaced" as const) : ("created" as const), month };
    } catch (e) {
      await c.rollback().catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
}
