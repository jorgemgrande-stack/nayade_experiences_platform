import { assertAllSites } from "../sitesDb";
import { z } from "zod";
import { router, permissionProcedure } from "../_core/trpc";

// Lectura con accounting.expenses.view; toda escritura (mutaciones) exige accounting.expenses.manage.
// Fallback sin RBAC: users.role === "admin".
const adminProcedure = permissionProcedure("accounting.expenses.view", ["admin"]);
const manageProcedure = permissionProcedure("accounting.expenses.manage", ["admin"]);
// Lo que suma o mueve datos de toda la empresa: con varias sedes, solo quien trabaja en todas
const allSites = async (user: { id: number; role: unknown }) => assertAllSites({ id: user.id, role: String(user.role) });
const companyView = adminProcedure.use(async ({ ctx, next }) => {
  await allSites(ctx.user);
  return next();
});
const companyManage = manageProcedure.use(async ({ ctx, next }) => {
  await allSites(ctx.user);
  return next();
});
const asUser = (user: { id: number; role: unknown }) => ({ id: user.id, role: String(user.role) });
const _pool = legacyPool();
const db = legacyDb();
import {
  costCenters,
  expenseCategories,
  expenseEmailIngestionLogs,
  expenseFiles,
  expenseSuppliers,
  expenses,
  recurringExpenses,
  reservations,
  bankMovements,
  bankMovementLinks,
} from "../../drizzle/schema";
import { and, desc, eq, gte, lte, sql, inArray, isNull } from "drizzle-orm";
import { storagePut } from "../storage";
import { fileService, objectIdFromUrl, objectStorageEnabled } from "../_core/files/service";
import { calcGeneralTax } from "../taxUtils";
import { TRPCError } from "@trpc/server";
import { getDefaultCashAccountId, createCashMovementIfNotExists } from "./cashRegisterHelper";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { listExpenses, summarizeExpenses } from "../expensesQuery";
import { assertOwnExpense, expenseSiteFilter, expenseSites, resolveExpenseSite } from "../tpvSiteAccess";
import { assertOwnReservation } from "../salesSiteGuard";

// --- helpers -----------------------------------------------------------------
function randomSuffix() {
  return Math.random().toString(36).slice(2, 8);
}

function addMonths(dateStr: string, n: number) {
  const d = new Date(dateStr);
  d.setMonth(d.getMonth() + n);
  return d.toISOString().slice(0, 10);
}
function addWeeks(dateStr: string, n: number) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + n * 7);
  return d.toISOString().slice(0, 10);
}
function addYears(dateStr: string, n: number) {
  const d = new Date(dateStr);
  d.setFullYear(d.getFullYear() + n);
  return d.toISOString().slice(0, 10);
}

// --- Cost Centers -------------------------------------------------------------
const costCentersRouter = router({
  list: adminProcedure.query(async () => {
    return db.select().from(costCenters).orderBy(costCenters.name);
  }),

  create: manageProcedure
    .input(z.object({ name: z.string().min(1), description: z.string().optional() }))
    .mutation(async ({ input }) => {
      const [res] = await db.insert(costCenters).values({ name: input.name, description: input.description });
      return { id: res.insertId };
    }),

  update: manageProcedure
    .input(z.object({ id: z.number(), name: z.string().min(1), description: z.string().optional(), active: z.boolean().optional() }))
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      await db.update(costCenters).set(data).where(eq(costCenters.id, id));
      return { ok: true };
    }),

  delete: manageProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await db.delete(costCenters).where(eq(costCenters.id, input.id));
      return { ok: true };
    }),
});

// --- Expense Categories -------------------------------------------------------
const expenseCategoriesRouter = router({
  list: adminProcedure.query(async () => {
    return db.select().from(expenseCategories).orderBy(expenseCategories.name);
  }),

  create: manageProcedure
    .input(z.object({ name: z.string().min(1), description: z.string().optional() }))
    .mutation(async ({ input }) => {
      const [res] = await db.insert(expenseCategories).values({ name: input.name, description: input.description });
      return { id: res.insertId };
    }),

  update: manageProcedure
    .input(z.object({ id: z.number(), name: z.string().min(1), description: z.string().optional(), active: z.boolean().optional() }))
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      await db.update(expenseCategories).set(data).where(eq(expenseCategories.id, id));
      return { ok: true };
    }),

  delete: manageProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await db.delete(expenseCategories).where(eq(expenseCategories.id, input.id));
      return { ok: true };
    }),
});

// --- Expense Suppliers --------------------------------------------------------
const expenseSuppliersRouter = router({
  list: adminProcedure.query(async () => {
    return db.select().from(expenseSuppliers).orderBy(expenseSuppliers.name);
  }),

  create: manageProcedure
    .input(z.object({
      name: z.string().min(1),
      fiscalName: z.string().optional(),
      vatNumber: z.string().optional(),
      address: z.string().optional(),
      email: z.string().email().optional().or(z.literal("")),
      phone: z.string().optional(),
      iban: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      const [res] = await db.insert(expenseSuppliers).values(input);
      return { id: res.insertId };
    }),

  update: manageProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1),
      fiscalName: z.string().optional(),
      vatNumber: z.string().optional(),
      address: z.string().optional(),
      email: z.string().email().optional().or(z.literal("")),
      phone: z.string().optional(),
      iban: z.string().optional(),
      active: z.boolean().optional(),
    }))
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      await db.update(expenseSuppliers).set(data).where(eq(expenseSuppliers.id, id));
      return { ok: true };
    }),

  delete: manageProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await db.delete(expenseSuppliers).where(eq(expenseSuppliers.id, input.id));
      return { ok: true };
    }),
});

// --- Expenses -----------------------------------------------------------------
const expenseInputSchema = z.object({
  date: z.string().min(1),
  concept: z.string().min(1),
  amount: z.string().min(1),
  categoryId: z.number(),
  costCenterId: z.number(),
  supplierId: z.number().nullable().optional(),
  paymentMethod: z.enum(["cash", "card", "transfer", "direct_debit", "tpv_cash"]).default("transfer"),
  status: z.enum(["pending", "justified", "accounted", "conciliado"]).default("pending"),
  reservationId: z.number().nullable().optional(),
  productId: z.number().nullable().optional(),
  notes: z.string().optional(),
  // -- Gestoría e Impuestos (Fase 0) — desglose fiscal del IVA soportado --
  taxRate: z.string().optional(),
  deductiblePercent: z.string().optional(),
  invoiceType: z.enum([
    "ordinaria", "simplificada", "intracomunitaria", "importacion", "exenta", "sin_factura",
  ]).optional(),
  supplierNif: z.string().optional(),
  supplierName: z.string().optional(),
  retentionPercent: z.string().optional(),
  accrualDate: z.string().optional(),
  // Tratamiento operativo: true = computa en P&L/EBITDA/KPIs;
  // false = "solo fiscal" (gestoría/IVA/IS/tesorería sí, pero NO en KPIs operativos).
  // Default true para mantener compatibilidad con la UX existente.
  isOperational: z.boolean().default(true),
  siteId: z.string().max(63).nullish(),
});

/**
 * Deriva el desglose fiscal de un gasto. El `amount` es el total CON IVA:
 * base = total / (1 + tipo/100). La retención se calcula sobre la base.
 * Marca el gasto como `revisado` porque el desglose llega del formulario.
 */
function computeExpenseFiscal(input: { amount: string; taxRate?: string; retentionPercent?: string }) {
  const total = parseFloat(input.amount) || 0;
  const rate = input.taxRate != null ? parseFloat(input.taxRate) || 0 : 21;
  const { taxBase, taxAmount } = calcGeneralTax(total, rate);
  const retPct = input.retentionPercent ? parseFloat(input.retentionPercent) || 0 : 0;
  const retentionAmount = retPct > 0 ? Number((taxBase * retPct / 100).toFixed(2)) : null;
  return {
    taxBase: String(taxBase),
    taxAmount: String(taxAmount),
    retentionAmount: retentionAmount != null ? String(retentionAmount) : null,
    fiscalReviewStatus: "revisado" as const,
  };
}

const expenseFilterShape = {
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  categoryId: z.number().optional(),
  costCenterId: z.number().optional(),
  supplierId: z.number().optional(),
  status: z.enum(["pending", "justified", "accounted", "conciliado"]).optional(),
  paymentMethod: z.enum(["cash", "card", "transfer", "direct_debit", "tpv_cash"]).optional(),
  // Filtro por imputación contable.
  //   "all"          ? ambos tipos (default, comportamiento histórico).
  //   "operational"  ? solo gastos que computan en P&L.
  //   "tax_only"     ? solo gastos "solo fiscales".
  treatment: z.enum(["all", "operational", "tax_only"]).default("all"),
  // Filtros de solo lectura añadidos con el resumen del filtro completo: búsqueda en servidor, origen y «sin adjunto».
  search: z.string().max(200).optional(),
  source: z.string().max(32).optional(),
  attachment: z.enum(["missing"]).optional(),
  siteId: z.string().max(63).optional(),
};

const expensesRouter = router({
  /** Sedes que la persona puede poner a un gasto. */
  siteOptions: adminProcedure.query(async ({ ctx }) => {
    const x = await expenseSites(asUser(ctx.user));
    return { multiSite: x.multiSite, canClassify: x.global, sites: x.sites.map((site) => ({ siteId: site.siteId, name: site.name })) };
  }),

  /** Administración clasifica por sede gastos ya registrados; no cambia ningún otro dato. */
  assignSite: companyManage
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), siteId: z.string().min(1).max(63) }))
    .mutation(async ({ input, ctx }) => {
      const siteId = await resolveExpenseSite(asUser(ctx.user), input.siteId);
      if (!siteId) throw new TRPCError({ code: "BAD_REQUEST", message: "Tu plan no incluye varias sedes" });
      // Solo los que no tienen sede: reclasificar uno que ya la tiene se hace editándolo
      const [res] = await db.update(expenses).set({ siteId }).where(and(inArray(expenses.id, input.ids), isNull(expenses.siteId)));
      return { ok: true, updated: (res as { affectedRows: number }).affectedRows };
    }),

  list: adminProcedure
    .input(z.object({
      ...expenseFilterShape,
      limit: z.number().default(100),
      offset: z.number().default(0),
    }))
    .query(async ({ input, ctx }) => listExpenses(db, input, await expenseSiteFilter(asUser(ctx.user)))),

  /** Totales del filtro COMPLETO (no de la página): solo lectura, mismos filtros que `list`. */
  filterSummary: adminProcedure
    .input(z.object(expenseFilterShape))
    .query(async ({ input, ctx }) => summarizeExpenses(db, input, await expenseSiteFilter(asUser(ctx.user)))),

  getById: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      await assertOwnExpense(asUser(ctx.user), input.id);
      const [row] = await db.select().from(expenses).where(eq(expenses.id, input.id));
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const files = await db.select().from(expenseFiles).where(eq(expenseFiles.expenseId, input.id));
      return { ...row, files };
    }),

  create: manageProcedure
    .input(expenseInputSchema)
    .mutation(async ({ input, ctx }) => {
      if (input.reservationId) await assertOwnReservation(asUser(ctx.user), input.reservationId);
      const [res] = await db.insert(expenses).values({
        ...input,
        supplierId: input.supplierId ?? null,
        reservationId: input.reservationId ?? null,
        productId: input.productId ?? null,
        ...computeExpenseFiscal(input),
        createdBy: ctx.user.id,
        siteId: await resolveExpenseSite(asUser(ctx.user), input.siteId),
      });
      const expenseId = (res as { insertId: number }).insertId;
      if (input.paymentMethod === "cash" || input.paymentMethod === "tpv_cash") {
        try {
          const cashAccountId = await getDefaultCashAccountId();
          if (cashAccountId) {
            await createCashMovementIfNotExists({
              accountId: cashAccountId,
              date: input.date.slice(0, 10),
              type: "expense",
              amount: parseFloat(input.amount),
              concept: `Pago en efectivo — ${input.concept}`,
              relatedEntityType: "expense",
              relatedEntityId: expenseId,
              createdBy: ctx.user.id,
            });
          }
        } catch (e) {
          console.error("[expenses.create] Error creando movimiento de caja:", e);
        }
      }
      return { id: expenseId };
    }),

  update: manageProcedure
    .input(expenseInputSchema.extend({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const { id, siteId, ...data } = input;
      await assertOwnExpense(asUser(ctx.user), id);
      if (data.reservationId) await assertOwnReservation(asUser(ctx.user), data.reservationId);
      // Sin cambio de sede no se toca; cambiarla exige que la nueva sea de la persona
      const [current] = await db.select({ siteId: expenses.siteId }).from(expenses).where(eq(expenses.id, id));
      const moved = siteId && siteId !== current?.siteId ? { siteId: await resolveExpenseSite(asUser(ctx.user), siteId) } : {};
      await db.update(expenses).set({
        ...data,
        ...moved,
        supplierId: data.supplierId ?? null,
        reservationId: data.reservationId ?? null,
        productId: data.productId ?? null,
        ...computeExpenseFiscal(data),
      }).where(eq(expenses.id, id));
      if (data.paymentMethod === "cash" || data.paymentMethod === "tpv_cash") {
        try {
          const cashAccountId = await getDefaultCashAccountId();
          if (cashAccountId) {
            await createCashMovementIfNotExists({
              accountId: cashAccountId,
              date: data.date.slice(0, 10),
              type: "expense",
              amount: parseFloat(data.amount),
              concept: `Pago en efectivo — ${data.concept}`,
              relatedEntityType: "expense",
              relatedEntityId: id,
              createdBy: ctx.user.id,
            });
          }
        } catch (e) {
          console.error("[expenses.update] Error creando movimiento de caja:", e);
        }
      }
      return { ok: true };
    }),

  delete: manageProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnExpense(asUser(ctx.user), input.id);
      await db.delete(expenseFiles).where(eq(expenseFiles.expenseId, input.id));
      await db.delete(expenses).where(eq(expenses.id, input.id));
      return { ok: true };
    }),

  /**
   * Gestoría e Impuestos (Fase 0) — backfill del desglose fiscal.
   * Para los gastos antiguos sin `taxBase`, estima base/IVA al 21 % y los deja
   * en `fiscalReviewStatus = "pendiente"` para que se revisen manualmente.
   */
  backfillFiscal: companyManage
    .mutation(async () => {
      const rows = await db
        .select({ id: expenses.id, amount: expenses.amount })
        .from(expenses)
        .where(isNull(expenses.taxBase));
      let updated = 0;
      for (const r of rows) {
        const { taxBase, taxAmount } = calcGeneralTax(parseFloat(r.amount) || 0, 21);
        await db.update(expenses).set({
          taxRate: "21",
          taxBase: String(taxBase),
          taxAmount: String(taxAmount),
          deductiblePercent: "100",
          fiscalReviewStatus: "pendiente",
        }).where(eq(expenses.id, r.id));
        updated++;
      }
      return { ok: true, updated };
    }),

  // Upload file attachment (base64 encoded)
  uploadFile: manageProcedure
    .input(z.object({
      expenseId: z.number(),
      fileName: z.string(),
      mimeType: z.string(),
      base64: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnExpense(asUser(ctx.user), input.expenseId);
      const buffer = Buffer.from(input.base64, "base64");
      const key = `expenses/${input.expenseId}/${input.fileName}-${randomSuffix()}`;
      const { url } = await storagePut(key, buffer, input.mimeType, { category: "expense", originalName: input.fileName, owner: { type: "expense", id: input.expenseId } });
      await db.insert(expenseFiles).values({
        expenseId: input.expenseId,
        filePath: url,
        fileName: input.fileName,
        mimeType: input.mimeType,
      });
      return { url };
    }),

  deleteFile: manageProcedure
    .input(z.object({ fileId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const [file] = await db.select({ filePath: expenseFiles.filePath, expenseId: expenseFiles.expenseId }).from(expenseFiles).where(eq(expenseFiles.id, input.fileId)).limit(1);
      if (file) await assertOwnExpense(asUser(ctx.user), file.expenseId);
      await db.delete(expenseFiles).where(eq(expenseFiles.id, input.fileId));
      // Borrado autorizado (adminProcedure) del objeto almacenado, si es del servicio de ficheros
      const objectId = objectIdFromUrl(file?.filePath);
      if (objectId && objectStorageEnabled()) await fileService().delete(objectId).catch(() => undefined);
      return { ok: true };
    }),

  /** Devuelve el vínculo bancario confirmado de un gasto (si existe). */
  getExpenseBankLink: adminProcedure
    .input(z.object({ expenseId: z.number() }))
    .query(async ({ input, ctx }) => {
      await assertOwnExpense(asUser(ctx.user), input.expenseId);
      const [link] = await db
        .select()
        .from(bankMovementLinks)
        .where(and(
          eq(bankMovementLinks.entityType, "expense"),
          eq(bankMovementLinks.entityId, input.expenseId),
          eq(bankMovementLinks.status, "confirmed"),
        ))
        .limit(1);
      if (!link) return null;
      const [movement] = await db
        .select({ id: bankMovements.id, fecha: bankMovements.fecha, importe: bankMovements.importe, movimiento: bankMovements.movimiento, masDatos: bankMovements.masDatos })
        .from(bankMovements)
        .where(eq(bankMovements.id, link.bankMovementId));
      return { link, movement: movement ?? null };
    }),

  /** Encuentra movimientos bancarios negativos candidatos para vincular a un gasto. */
  suggestBankMovements: companyView
    .input(z.object({ expenseId: z.number() }))
    .query(async ({ input }) => {
      const [expense] = await db.select().from(expenses).where(eq(expenses.id, input.expenseId));
      if (!expense) return { matches: [] };

      const expAmt = parseFloat(expense.amount);
      const tolerance = parseFloat(process.env.EXPENSE_BANK_MATCH_TOLERANCE ?? "0.01");
      const dateFrom = new Date(new Date(expense.date).getTime() - 30 * 86400000).toISOString().slice(0, 10);
      const dateTo = new Date(new Date(expense.date).getTime() + 30 * 86400000).toISOString().slice(0, 10);

      const alreadyLinked = await db
        .select({ bmId: bankMovementLinks.bankMovementId })
        .from(bankMovementLinks)
        .where(and(eq(bankMovementLinks.entityType, "expense"), inArray(bankMovementLinks.status, ["confirmed"])));
      const linkedIds = new Set(alreadyLinked.map(l => l.bmId));

      const candidates = await db
        .select()
        .from(bankMovements)
        .where(and(
          eq(bankMovements.status, "pendiente"),
          sql`CAST(${bankMovements.importe} AS DECIMAL(12,2)) < 0`,
          gte(bankMovements.fecha, dateFrom),
          lte(bankMovements.fecha, dateTo),
        ))
        .limit(100);

      const matches = candidates
        .filter(m => !linkedIds.has(m.id))
        .map(m => {
          const movAmt = Math.abs(parseFloat(m.importe));
          const diff = Math.abs(movAmt - expAmt);
          let score = 0;
          if (diff <= tolerance) score += 60;
          else if (diff / Math.max(movAmt, 1) < 0.05) score += 20;
          else return null;
          const diffDays = Math.abs((new Date(m.fecha).getTime() - new Date(expense.date).getTime()) / 86400000);
          if (diffDays <= 3) score += 20;
          else if (diffDays <= 7) score += 10;
          return { ...m, confidenceScore: score };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null && m.confidenceScore > 0)
        .sort((a, b) => b.confidenceScore - a.confidenceScore)
        .slice(0, 5);

      return { matches };
    }),

  // Summary for a date range (used by Profit & Loss).
  // Por defecto solo agrega gastos operativos para que los KPIs y dashboards
  // que consuman este endpoint no incluyan "solo fiscales". Pasa
  // includeTaxOnly=true para sumar ambos (ej. vistas fiscales/contables).
  summary: adminProcedure
    .input(z.object({
      dateFrom: z.string(),
      dateTo: z.string(),
      groupBy: z.enum(["category", "costCenter", "paymentMethod", "month"]).default("category"),
      includeTaxOnly: z.boolean().default(false),
    }))
    .query(async ({ input, ctx }) => {
      const conds = [gte(expenses.date, input.dateFrom), lte(expenses.date, input.dateTo)];
      if (!input.includeTaxOnly) conds.push(eq(expenses.isOperational, true));
      const rows = await db.select().from(expenses).where(and(...conds, await expenseSiteFilter(asUser(ctx.user))));

      const total = rows.reduce((sum: number, r: typeof rows[number]) => sum + parseFloat(r.amount), 0);

      if (input.groupBy === "month") {
        const byMonth: Record<string, number> = {};
        for (const r of rows) {
          const month = r.date.slice(0, 7);
          byMonth[month] = (byMonth[month] ?? 0) + parseFloat(r.amount);
        }
        return { total, groups: Object.entries(byMonth).map(([key, amount]) => ({ key, amount })) };
      }

      if (input.groupBy === "category") {
        const byCategory: Record<number, number> = {};
        for (const r of rows) {
          byCategory[r.categoryId] = (byCategory[r.categoryId] ?? 0) + parseFloat(r.amount);
        }
        return { total, groups: Object.entries(byCategory).map(([key, amount]) => ({ key, amount })) };
      }

      if (input.groupBy === "costCenter") {
        const byCostCenter: Record<number, number> = {};
        for (const r of rows) {
          byCostCenter[r.costCenterId] = (byCostCenter[r.costCenterId] ?? 0) + parseFloat(r.amount);
        }
        return { total, groups: Object.entries(byCostCenter).map(([key, amount]) => ({ key, amount })) };
      }

      // paymentMethod
      const byMethod: Record<string, number> = {};
      for (const r of rows) {
        byMethod[r.paymentMethod] = (byMethod[r.paymentMethod] ?? 0) + parseFloat(r.amount);
      }
      return { total, groups: Object.entries(byMethod).map(([key, amount]) => ({ key, amount })) };
    }),

  /**
   * KPI de DISTORSIÓN FISCAL.
   *
   * Devuelve el volumen de gastos marcados como "solo fiscales" del mes y del
   * año en curso, junto con su peso relativo sobre el gasto operativo del
   * ejercicio. Pensado para alimentar dashboards (admin, contabilidad, P&L,
   * gastos): permite detectar abuso, controlar gastos híbridos y entender
   * cuánto "ruido fiscal" existe frente a la operación real del negocio.
   *
   * Si no se pasa year/month se usan el año y mes en curso.
   */
  distortionKpi: adminProcedure
    .input(z.object({
      year: z.number().int().min(2000).max(2100).optional(),
      month: z.number().int().min(1).max(12).optional(),
    }).default({}))
    .query(async ({ input, ctx }) => {
      const visible = await expenseSiteFilter(asUser(ctx.user));
      const now = new Date();
      const year = input.year ?? now.getFullYear();
      const month = input.month ?? (now.getMonth() + 1);

      const yStart = `${year}-01-01`;
      const yEnd = `${year}-12-31`;
      const mStart = `${year}-${String(month).padStart(2, "0")}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const mEnd = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

      const [yearTaxOnly, monthTaxOnly, yearOperational] = await Promise.all([
        db.select({ amount: expenses.amount }).from(expenses).where(and(
          eq(expenses.isOperational, false),
          gte(expenses.date, yStart),
          lte(expenses.date, yEnd),
          visible,
        )),
        db.select({ amount: expenses.amount }).from(expenses).where(and(
          eq(expenses.isOperational, false),
          gte(expenses.date, mStart),
          lte(expenses.date, mEnd),
          visible,
        )),
        db.select({ amount: expenses.amount }).from(expenses).where(and(
          eq(expenses.isOperational, true),
          gte(expenses.date, yStart),
          lte(expenses.date, yEnd),
          visible,
        )),
      ]);

      const sum = (rows: { amount: string }[]) =>
        rows.reduce((s, r) => s + parseFloat(r.amount), 0);

      const monthAmount = sum(monthTaxOnly);
      const yearAmount = sum(yearTaxOnly);
      const yearOperationalAmount = sum(yearOperational);
      const pctOfOperational = yearOperationalAmount > 0
        ? (yearAmount / yearOperationalAmount) * 100
        : 0;

      return {
        year, month,
        month_: { amount: monthAmount, count: monthTaxOnly.length },
        year_: { amount: yearAmount, count: yearTaxOnly.length },
        operationalYearAmount: yearOperationalAmount,
        pctOfOperational,
      };
    }),
});

// --- Recurring Expenses -------------------------------------------------------
const recurringExpensesRouter = router({
  list: companyView.query(async () => {
    return db.select().from(recurringExpenses).orderBy(recurringExpenses.nextExecutionDate);
  }),

  create: companyManage
    .input(z.object({
      concept: z.string().min(1),
      amount: z.string().min(1),
      categoryId: z.number(),
      costCenterId: z.number(),
      supplierId: z.number().nullable().optional(),
      recurrenceType: z.enum(["monthly", "weekly", "yearly"]).default("monthly"),
      nextExecutionDate: z.string().min(1),
      // Heredado por cada gasto que dispare este recurrente. Ver expenses.isOperational.
      isOperational: z.boolean().default(true),
    }))
    .mutation(async ({ input }) => {
      const [res] = await db.insert(recurringExpenses).values({
        ...input,
        supplierId: input.supplierId ?? null,
      });
      return { id: res.insertId };
    }),

  update: companyManage
    .input(z.object({
      id: z.number(),
      concept: z.string().min(1),
      amount: z.string().min(1),
      categoryId: z.number(),
      costCenterId: z.number(),
      supplierId: z.number().nullable().optional(),
      recurrenceType: z.enum(["monthly", "weekly", "yearly"]).default("monthly"),
      nextExecutionDate: z.string().min(1),
      active: z.boolean().optional(),
      isOperational: z.boolean().optional(),
    }))
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      await db.update(recurringExpenses).set({ ...data, supplierId: data.supplierId ?? null }).where(eq(recurringExpenses.id, id));
      return { ok: true };
    }),

  delete: companyManage
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await db.delete(recurringExpenses).where(eq(recurringExpenses.id, input.id));
      return { ok: true };
    }),

  // Manually trigger a recurring expense (creates an expense and advances next date)
  trigger: companyManage
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const [rec] = await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, input.id));
      if (!rec) throw new TRPCError({ code: "NOT_FOUND" });

      const [res] = await db.insert(expenses).values({
        date: rec.nextExecutionDate,
        concept: rec.concept,
        amount: rec.amount,
        categoryId: rec.categoryId,
        costCenterId: rec.costCenterId,
        supplierId: rec.supplierId,
        paymentMethod: "transfer",
        status: "pending",
        isOperational: rec.isOperational,
        createdBy: ctx.user.id,
      });

      // Advance next execution date
      let nextDate = rec.nextExecutionDate;
      if (rec.recurrenceType === "monthly") nextDate = addMonths(nextDate, 1);
      else if (rec.recurrenceType === "weekly") nextDate = addWeeks(nextDate, 1);
      else nextDate = addYears(nextDate, 1);

      await db.update(recurringExpenses).set({ nextExecutionDate: nextDate }).where(eq(recurringExpenses.id, input.id));

      return { expenseId: res.insertId, nextExecutionDate: nextDate };
    }),
});

// --- helpers for profitLoss ---------------------------------------------------
async function _profitLossForPeriod(
  dateFrom: string,
  dateTo: string,
  conciliatedOnly: boolean,
  view: "operational" | "fiscal" = "operational",
) {
  // Filtro base del periodo (compartido por gastos operativos y solo fiscales).
  const baseExpenseConditions = [gte(expenses.date, dateFrom), lte(expenses.date, dateTo)];
  if (conciliatedOnly) baseExpenseConditions.push(eq(expenses.status, "conciliado"));

  // Dos vistas posibles:
  //   - "operational": excluye gastos isOperational=false (default — usado por
  //     KPIs, EBITDA, márgenes, dashboards de explotación).
  //   - "fiscal": incluye TODOS los gastos (vista contable/fiscal completa,
  //     coherente con el cálculo del Impuesto de Sociedades).
  // Los gastos "solo fiscales" se contabilizan aparte (`excludedTaxOnly`) para
  // que el frontend pueda dar transparencia incluso en la vista operativa.
  const expenseConditions = view === "operational"
    ? [...baseExpenseConditions, eq(expenses.isOperational, true)]
    : [...baseExpenseConditions];
  const taxOnlyConditions = [...baseExpenseConditions, eq(expenses.isOperational, false)];

  const [paidReservations, expenseRows, taxOnlyRows] = await Promise.all([
    db.select().from(reservations).where(
      and(
        eq(reservations.status, "paid"),
        gte(sql`DATE(FROM_UNIXTIME(${reservations.paidAt} / 1000))`, dateFrom),
        lte(sql`DATE(FROM_UNIXTIME(${reservations.paidAt} / 1000))`, dateTo),
      )
    ),
    db.select().from(expenses).where(and(...expenseConditions)),
    db.select({ amount: expenses.amount }).from(expenses).where(and(...taxOnlyConditions)),
  ]);

  const totalRevenue = paidReservations.reduce((s, r) => s + r.amountTotal / 100, 0);
  const totalExpenses = expenseRows.reduce((s, r) => s + parseFloat(r.amount), 0);
  const grossProfit = totalRevenue - totalExpenses;
  const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

  // Aviso de transparencia: cuántos gastos solo fiscales se han excluido del cálculo.
  const excludedTaxOnly = {
    count: taxOnlyRows.length,
    amount: taxOnlyRows.reduce((s, r) => s + parseFloat(r.amount), 0),
  };

  const revenueByChannel: Record<string, number> = {};
  const revenueByProduct: Record<string, number> = {};
  const revenueByChannelCount: Record<string, number> = {};
  for (const r of paidReservations) {
    const ch = r.channel ?? "web";
    revenueByChannel[ch] = (revenueByChannel[ch] ?? 0) + r.amountTotal / 100;
    revenueByChannelCount[ch] = (revenueByChannelCount[ch] ?? 0) + 1;
    revenueByProduct[r.productName] = (revenueByProduct[r.productName] ?? 0) + r.amountTotal / 100;
  }

  const expensesByCategory: Record<number, number> = {};
  const expensesByCostCenter: Record<number, number> = {};
  const monthlyRevenue: Record<string, number> = {};
  const monthlyExpenses: Record<string, number> = {};
  for (const r of expenseRows) {
    expensesByCategory[r.categoryId] = (expensesByCategory[r.categoryId] ?? 0) + parseFloat(r.amount);
    expensesByCostCenter[r.costCenterId] = (expensesByCostCenter[r.costCenterId] ?? 0) + parseFloat(r.amount);
    const month = r.date.slice(0, 7);
    monthlyExpenses[month] = (monthlyExpenses[month] ?? 0) + parseFloat(r.amount);
  }
  for (const r of paidReservations) {
    const month = new Date(r.paidAt!).toISOString().slice(0, 7);
    monthlyRevenue[month] = (monthlyRevenue[month] ?? 0) + r.amountTotal / 100;
  }

  return {
    summary: { totalRevenue, totalExpenses, grossProfit, grossMargin, reservationCount: paidReservations.length, excludedTaxOnly },
    revenueByChannel: Object.entries(revenueByChannel).map(([channel, amount]) => ({
      channel, amount, count: revenueByChannelCount[channel] ?? 0,
      ticketMedio: revenueByChannelCount[channel] > 0 ? amount / revenueByChannelCount[channel] : 0,
    })),
    revenueByProduct: Object.entries(revenueByProduct).sort((a, b) => b[1] - a[1]).slice(0, 20)
      .map(([product, amount]) => ({ product, amount })),
    expensesByCategory: Object.entries(expensesByCategory).map(([categoryId, amount]) => ({ categoryId: Number(categoryId), amount })),
    expensesByCostCenter: Object.entries(expensesByCostCenter).map(([costCenterId, amount]) => ({ costCenterId: Number(costCenterId), amount })),
    monthly: (() => {
      const allMonths = new Set([...Object.keys(monthlyRevenue), ...Object.keys(monthlyExpenses)]);
      return Array.from(allMonths).sort().map((month) => ({
        month,
        revenue: monthlyRevenue[month] ?? 0,
        expenses: monthlyExpenses[month] ?? 0,
        profit: (monthlyRevenue[month] ?? 0) - (monthlyExpenses[month] ?? 0),
      }));
    })(),
  };
}

// --- Profit & Loss (Cuenta de Resultados) ------------------------------------
const profitLossRouter = router({
  /**
   * Cuenta de Resultados. Soporta dos vistas:
   *   - "operational" (default): excluye gastos solo fiscales ? P&L del negocio.
   *   - "fiscal": incluye todos los gastos ? vista contable/fiscal completa.
   * La comparativa con el período anterior usa la MISMA vista para que las
   * cifras sean comparables.
   */
  report: companyView
    .input(z.object({
      dateFrom: z.string(),
      dateTo: z.string(),
      conciliatedOnly: z.boolean().default(false),
      view: z.enum(["operational", "fiscal"]).default("operational"),
    }))
    .query(async ({ input }) => {
      // Compute previous period (same duration, immediately before)
      const fromMs = new Date(input.dateFrom).getTime();
      const toMs = new Date(input.dateTo).getTime();
      const duration = toMs - fromMs;
      const prevDateTo = new Date(fromMs - 86400000).toISOString().slice(0, 10);
      const prevDateFrom = new Date(fromMs - 86400000 - duration).toISOString().slice(0, 10);

      const [current, prev] = await Promise.all([
        _profitLossForPeriod(input.dateFrom, input.dateTo, input.conciliatedOnly, input.view),
        _profitLossForPeriod(prevDateFrom, prevDateTo, input.conciliatedOnly, input.view),
      ]);

      return {
        ...current,
        view: input.view,
        prevSummary: prev.summary,
        prevPeriod: { dateFrom: prevDateFrom, dateTo: prevDateTo },
      };
    }),
});

// --- Email Ingestion sub-router ----------------------------------------------
const emailIngestionRouter = router({
  triggerSync: companyManage
    .mutation(async () => {
      const { runExpenseEmailIngestion } = await import("../services/expenseEmailIngestionService");
      const result = await runExpenseEmailIngestion();
      return result;
    }),

  listLogs: companyView
    .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }))
    .query(async ({ input }) => {
      return db
        .select()
        .from(expenseEmailIngestionLogs)
        .orderBy(desc(expenseEmailIngestionLogs.processedAt))
        .limit(input.limit);
    }),
});

// --- Main export --------------------------------------------------------------
export const expensesModuleRouter = router({
  costCenters: costCentersRouter,
  categories: expenseCategoriesRouter,
  suppliers: expenseSuppliersRouter,
  expenses: expensesRouter,
  recurring: recurringExpensesRouter,
  profitLoss: profitLossRouter,
  emailIngestion: emailIngestionRouter,
});

