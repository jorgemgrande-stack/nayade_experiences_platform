import { randomBytes } from "node:crypto";
import { z } from "zod";
import { companyName } from "../tenantBrand";
import { publicBaseUrl } from "../_core/productIdentity";
import { permissionProcedure, router } from "../_core/trpc";
import { buildReservationConfirmHtml, buildTpvTicketHtml, buildCashOpenHtml, buildCashCloseHtml, type ChannelSummary } from "../emailTemplates";
import { sendEmail } from "../mailer";
import { sendManagedEmail } from "../emailManager";
import { getBusinessEmail, getFeatureFlag, getSystemSetting } from "../config";
import { madridDateKey } from "../utils/timezone";
import { createReavExpedient, attachReavDocument, upsertClientFromReservation, postConfirmOperation, logActivity, getGHLCredentials } from "../db";
import { createGHLContact, triggerGHLWorkflow, syncLeadUrlsToGHL } from "../ghl";
import { createCashMovementIfNotExists, getDefaultCashAccountId, recordCashTransferToCentral } from "./cashRegisterHelper";
import { CASH_IN_KINDS, CASH_OUT_KINDS, cashKindsInUse, explicitCashMoveKind, linkCashMovementExpense, recordCashMovementKind } from "../cashMovementKindsDb";
import { calcularREAVSimple } from "../reav";
import { getDailyControlCenter } from "./dailyControl";
import {
  cashRegisters,
  cashSessions,
  cashMovements,
  tpvSales,
  tpvSaleItems,
  tpvSalePayments,
  experiences,
  experienceVariants,
  categories,
  clients,
  packs,
  spaTreatments,
  roomTypes,
  reservations,
  transactions,
  legoPacks,
  legoPackSnapshots,
  finCashAccounts,
  finCashMovements,
  finCashClosures,
  finCashAlerts,
  expenses,
  expenseCategories,
  costCenters,
  invoices,
  leads,
  users,
} from "../../drizzle/schema";
import { eq, and, or, like, desc, sql, gte, lte, inArray, ne, isNull } from "drizzle-orm";
import { notForSaleMessage } from "../../shared/offerMode";
import { TRPCError } from "@trpc/server";
import { generateDocumentNumber } from "../documentNumbers";
import { currentTpvScope } from "../tpvCatalogScope";
import { IDEMPOTENCY_KEY_RE, withSaleKeyLock, withTenantLock, findSaleByIdempotencyKey, resolveExistingSale, isIdempotencyKeyConflict } from "../tpvSaleIdempotency";
import { computeSessionPaymentTotals, receivedSaleCondition } from "../tpvSessionTotals";
import { tpvReportsRouter } from "./tpvReports";
import { addRegisterOperator, assertRegisterOperator, assertSessionOperator, canAuthorizeReturns, decideReturn, listRegisterOperators, returnRequestsFor, OPERATOR_ROLES, removeRegisterOperator, requestReturn, RETURN_ACTIONS, setRegisterOperatorRole, supervisionOverview } from "../tpvBusinessDb";
import { acquiredRights, assertTpvFeature, postCorrectionToTreasury, tpvAdvancedAllowed, tpvFeatureEnabled } from "../tpvRulesDb";
import { tpvSeedMarker } from "../tpvSeedMarker";
import { checkRequirement, consumeAuthorization } from "../tpvAdvancedDb";
import { checkPermission } from "../customRolesAccess";
import { addCorrection, CORRECTION_KINDS, companyCutoff, correctionsCashDelta, countActiveRegisters, currentTpvPlan, ensureClosureSnapshot, getClosureSnapshot, isDuplicateKeyError, listCorrections, recordClosureSnapshot, registerOperationalDay, setCompanyCutoff, tpvAdvancedContracted, withRegisterSlot } from "../tpvRulesDb";
import { CUTOFF_RE, DEFAULT_CUTOFF } from "../../shared/tpvPlan";
import { applySaleStock, assertStockAvailable, type StockSaleLine } from "../inventoryDb";
import { issuePurchasePoints, issueTpvSalePointsAfterLink, type IssueResult } from "../loyaltyDb";

const _pool = legacyPool();
const db = legacyDb();

// --- RBAC-AWARE PROCEDURES ----------------------------------------------------
// Fallback: legacy staff roles (admin + agente) for all TPV access.
// RBAC expands access to commercial_agent / sales_cashier without touching fallback.
const tpvAccessProc    = permissionProcedure("tpv.access",     ["admin", "agente"]);
const tpvSellProc      = permissionProcedure("tpv.sell",       ["admin", "agente"]);
const tpvOpenCloseProc = permissionProcedure("tpv.open_close", ["admin", "agente"]);
const tpvBackofficeProc= permissionProcedure("tpv.backoffice", ["admin"]);

// --- HELPERS -----------------------------------------------------------------
/**
 * Autorizaciones especiales de TPV Advanced: si la empresa tiene activa la regla de esa operación (por defecto, ninguna)
 * y quien opera no puede autorizar, la operación exige una autorización aprobada de un supervisor, que se consume una
 * sola vez para esta operación (`usedRef`). Sin TPV Advanced no cambia nada.
 */
async function requireSpecialAuthorization(o: { kind: "cash_out" | "closed_correction"; amount: number; sessionId: number; authorizationId?: number; usedRef: string; user: { id: number; role: unknown } }): Promise<number | null> {
  if (!(await tpvAdvancedAllowed(true))) return null;
  let required = false;
  try {
    required = (await checkRequirement(o.kind, o.amount)).required;
  } catch (e) {
    // Empresa sin la migración de TPV Advanced (0065) en su esquema: sin reglas, como siempre
    if (/ER_NO_SUCH_TABLE|doesn't exist/.test(`${(e as any)?.code ?? ""} ${(e as any)?.message ?? ""} ${(e as any)?.cause?.message ?? ""}`)) return null;
    throw e;
  }
  if (!required) return null;
  const role = String(o.user.role);
  if (await checkPermission(o.user.id, role, "tpv.authorize", ["admin"])) return null;
  if (!o.authorizationId) throw new TRPCError({ code: "FORBIDDEN", message: "Esta operación necesita la autorización de un supervisor: pídela en TPV Advanced › Autorizaciones e indica su número." });
  await consumeAuthorization({ id: o.authorizationId, kind: o.kind, amount: o.amount, sessionId: o.sessionId, usedRef: o.usedRef, requestedBy: o.user.id });
  return o.authorizationId;
}

/** Devuelve a «aprobada» una autorización consumida para una operación que al final no se grabó. */
async function releaseSpecialAuthorization(id: number | null, usedRef: string): Promise<void> {
  if (!id) return;
  await db.execute(sql`UPDATE tpv_adv_authorizations SET status = 'approved', used_at = NULL, used_ref = NULL WHERE id = ${id} AND status = 'used' AND used_ref = ${usedRef}`).catch(() => null);
}

// generateTicketNumber y generateReservationRef reemplazadas por el helper centralizado
async function generateTicketNumber(userId?: string): Promise<string> {
  return generateDocumentNumber("tpv", "tpv:createSale", userId ?? "system");
}
async function generateReservationRef(userId?: string): Promise<string> {
  return generateDocumentNumber("reserva", "tpv:createSale", userId ?? "system");
}

/** Venta con sus líneas y cobros (respuesta de createSale, también al repetir un cobro ya grabado). */
async function loadSaleResult(saleId: number) {
  const [row] = await db.select().from(tpvSales).where(eq(tpvSales.id, saleId));
  const items = await db.select().from(tpvSaleItems).where(eq(tpvSaleItems.saleId, saleId));
  const payments = await db.select().from(tpvSalePayments).where(eq(tpvSalePayments.saleId, saleId));
  // Desglose por tipo de IVA de lo cobrado (con el descuento del ticket repartido), para el ticket
  const sale = row
    ? { ...row, taxBreakdown: tpvSaleTax(items.map((i) => ({ lineSubtotal: Number(i.subtotal), fiscalRegime: i.fiscalRegime, taxRate: i.taxRate })), Number(row.total)).taxBreakdown }
    : row;
  // Factura completa emitida con la venta (cliente identificado): para mencionarla junto al ticket
  const invoiceId = row?.invoiceId;
  const [invoice] = invoiceId
    ? await db.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, clientName: invoices.clientName, pdfUrl: invoices.pdfUrl }).from(invoices).where(eq(invoices.id, invoiceId))
    : [];
  // Sin PDF guardado (empresa sin almacenamiento de ficheros), la vista de la factura
  return { sale, items, payments, invoice: invoice ? { ...invoice, pdfUrl: invoice.pdfUrl || invoicePreviewPath(invoice.invoiceNumber) } : null };
}

/**
 * El número es único en `transactions` y un choque deshace la venta entera. Con 5 cifras al azar chocaba
 * (con 100 ventas en un día, cerca de un 5 % de probabilidad): 48 bits al azar lo hacen despreciable.
 */
function generateTransactionNumber(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `TXN-${date}-${randomBytes(6).toString("hex").toUpperCase()}`;
}

import { normalizeRegime, calcGeneralTax } from "../taxUtils";
import { tpvSaleTax } from "../tpvSaleTax";
import { chargedInvoiceAmounts } from "../invoiceCalc";
import { invoicePreviewPath } from "../_core/signedLinks";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { integrationEnv } from "../_core/tenantConfig";
import { issuerSnapshotForNewInvoice } from "../issuerSnapshot";
import { cashSaleDocument, formatRecipientAddress, invoicePaymentMethodFromTicket, proposeTicketInvoiceRecipient } from "../../shared/ticketInvoice";
import { applyTpvPricingRules, tpvLinePrices } from "../pricingRulesDb";
import { resolveSiteFilter, resolveSiteForWrite, siteCondition, userSiteScope, companySites, assertAllSites, assertUserSite, siteRestrictionSql, userSiteRestriction } from "../sitesDb";
import { expenseSiteOfSession, assertRegisterSiteAccess, assertSaleSiteAccess, assertSessionSiteAccess } from "../tpvSiteAccess";
import { siteOfStored } from "../../shared/sites";

type FiscalData = { fiscalRegime: "reav" | "general" | "mixed"; taxRate: number; providerPercent: number; agencyMarginPercent: number };

/**
 * Obtiene el régimen fiscal y porcentajes REAV de un producto consultando la BD.
 * Coerciona valores legacy "general_21" automáticamente.
 */
async function getProductFiscalData(
  productType: string,
  productId: number
): Promise<FiscalData> {
  const fallback: FiscalData = { fiscalRegime: "general", taxRate: 21, providerPercent: 60, agencyMarginPercent: 40 };
  try {
    const toFiscalData = (row: { fiscalRegime: string | null; taxRate?: unknown; providerPercent: unknown; agencyMarginPercent: unknown }): FiscalData => {
      const { regime, taxRate: legacyRate } = normalizeRegime(row.fiscalRegime);
      return {
        fiscalRegime: regime,
        taxRate: row.taxRate != null ? parseFloat(String(row.taxRate)) : legacyRate,
        providerPercent: parseFloat(String(row.providerPercent ?? 60)),
        agencyMarginPercent: parseFloat(String(row.agencyMarginPercent ?? 40)),
      };
    };
    if (productType === "experience") {
      const [row] = await db.select({ fiscalRegime: experiences.fiscalRegime, taxRate: experiences.taxRate, providerPercent: experiences.providerPercent, agencyMarginPercent: experiences.agencyMarginPercent }).from(experiences).where(eq(experiences.id, productId));
      if (row) return toFiscalData(row);
    } else if (productType === "pack") {
      const [row] = await db.select({ fiscalRegime: packs.fiscalRegime, taxRate: packs.taxRate, providerPercent: packs.providerPercent, agencyMarginPercent: packs.agencyMarginPercent }).from(packs).where(eq(packs.id, productId));
      if (row) return toFiscalData(row);
    } else if (productType === "spa") {
      const [row] = await db.select({ fiscalRegime: spaTreatments.fiscalRegime, taxRate: spaTreatments.taxRate, providerPercent: spaTreatments.providerPercent, agencyMarginPercent: spaTreatments.agencyMarginPercent }).from(spaTreatments).where(eq(spaTreatments.id, productId));
      if (row) return toFiscalData(row);
    } else if (productType === "hotel") {
      const [row] = await db.select({ fiscalRegime: roomTypes.fiscalRegime, taxRate: roomTypes.taxRate, providerPercent: roomTypes.providerPercent, agencyMarginPercent: roomTypes.agencyMarginPercent }).from(roomTypes).where(eq(roomTypes.id, productId));
      if (row) return toFiscalData(row);
    } else if (productType === "restaurant") {
      // Plato de la carta de Restaurant Net (migración 0033): IVA general con el tipo del plato
      const [rows] = (await db.execute(sql`SELECT tax_rate FROM restaurant_menu_items WHERE id = ${productId}`)) as unknown as [Array<{ tax_rate: unknown }>];
      if (rows?.[0]) return { fiscalRegime: "general", taxRate: parseFloat(String(rows[0].tax_rate)), providerPercent: 0, agencyMarginPercent: 0 };
    }
  } catch { /* fallback */ }
  return fallback;
}

/**
 * Calcula la fiscalidad de una línea de venta.
 * Para régimen "general": base = precio / (1 + taxRate/100) — soporta 21%, 10%, etc.
 * Para REAV: usa calcularREAVSimple() — lógica separada, sin IVA repercutido.
 */
function calcLineFiscal(
  lineTotal: number,
  fiscalRegime: "reav" | "general" | "mixed",
  taxRate = 21,
  providerPercent = 60,
  agencyMarginPercent = 40
): { taxBase: number; taxAmount: number; taxRate: number; reavCost: number; reavMargin: number; reavTax: number } {
  if (fiscalRegime === "reav") {
    const { costeProveedor, margenAgencia, iva } = calcularREAVSimple(lineTotal, providerPercent, agencyMarginPercent);
    return { taxBase: 0, taxAmount: 0, taxRate: 0, reavCost: costeProveedor, reavMargin: margenAgencia, reavTax: iva };
  }
  const { taxBase, taxAmount } = calcGeneralTax(lineTotal, taxRate);
  return { taxBase, taxAmount, taxRate, reavCost: 0, reavMargin: 0, reavTax: 0 };
}

// --- EMAIL DE CIERRE DE CAJA -------------------------------------------------

/**
 * Concepto de un cobro de caja en contabilidad («Venta en caja T-… — producto»). Solo para los cobros nuevos: los
 * asientos ya escritos conservan el suyo.
 */
export function cashSaleConcept(ticketNumber: string, productName?: string | null): string {
  return `Venta en caja ${ticketNumber}${productName ? ` — ${productName}` : ""}`;
}

/**
 * Compone y envía el email de cierre de caja para una sesión TPV ya cerrada.
 *
 * Reutilizable desde:
 *   - El handler `closeSession` (envío automático al cerrar).
 *   - Scripts de re-envío manual (p.ej. para QA o reenviar a otro destinatario).
 *
 * Enriquece el email con el snapshot del Centro de Control Diario
 * (`getDailyControlCenter`) para incluir resumen ejecutivo del día y desglose
 * por canal con cobrado/pendiente/personas/ticket medio.
 *
 * No lanza si falla la llamada al Control Diario: degrada elegantemente al
 * formato clásico del email para no bloquear el aviso del cierre.
 *
 * @param sessionId  ID de la sesión TPV cerrada.
 * @param opts.toOverride  Destinatario alternativo (anula `admin_alerts`).
 *                         Útil para re-envíos de prueba.
 * @param opts.subjectPrefix Prefijo opcional al subject (p.ej. "[REENVÍO] ").
 */
export async function sendCashCloseEmailForSession(
  sessionId: number,
  opts: { toOverride?: string; subjectPrefix?: string } = {},
): Promise<{ to: string; subject: string }> {
  const closeEmailEnabled = await getFeatureFlag("tpv_email_notifications_enabled", true);
  if (!closeEmailEnabled && !opts.toOverride) {
    throw new Error("tpv_email_notifications_enabled=false");
  }

  const [session] = await db.select().from(cashSessions).where(eq(cashSessions.id, sessionId));
  if (!session) throw new Error(`Sesión ${sessionId} no encontrada`);
  if (session.status !== "closed") {
    throw new Error(`Sesión ${sessionId} no está cerrada (status=${session.status})`);
  }

  const [register] = await db
    .select({ name: cashRegisters.name })
    .from(cashRegisters)
    .where(eq(cashRegisters.id, session.registerId));

  // Derivar fecha del día desde openedAt (clave para snapshot del Control Diario).
  const sessionDate = new Date(Number(session.openedAt)).toISOString().slice(0, 10);

  // Reservas del día (excluyendo TPV físico) para el desglose por canal LEGACY,
  // que se usa como fallback si no llega snapshot del Control Diario.
  const dayReservations = await db
    .select({
      channel: reservations.channel,
      paymentMethod: reservations.paymentMethod,
      amountTotal: reservations.amountTotal,
    })
    .from(reservations)
    .where(and(
      gte(reservations.bookingDate, sessionDate),
      lte(reservations.bookingDate, sessionDate),
      eq(reservations.status, "paid"),
    ));

  const channelMap: Record<string, ChannelSummary> = {};
  const CHANNEL_LABELS: Record<string, string> = {
    WEB: "Online / Redsys",
    CRM: "CRM / Manual",
    EMAIL: "CRM / Manual",
    TRANSFERENCIA: "Transferencia",
    CUPON: "Cupón / Descuento",
  };
  for (const r of dayReservations) {
    const ch = (r.channel ?? "OTRO").toUpperCase();
    if (ch === "TPV_FISICO") continue;
    const pm = (r.paymentMethod ?? "otro").toLowerCase();
    const amt = (r.amountTotal ?? 0) / 100;
    if (!channelMap[ch]) {
      channelMap[ch] = {
        channel: ch,
        label: CHANNEL_LABELS[ch] ?? ch,
        totalEfectivo: 0,
        totalTarjeta: 0,
        totalBizum: 0,
        totalOtro: 0,
        totalVentas: 0,
        numVentas: 0,
      };
    }
    channelMap[ch].numVentas++;
    channelMap[ch].totalVentas += amt;
    if (pm === "efectivo") channelMap[ch].totalEfectivo += amt;
    else if (pm === "redsys" || pm === "tarjeta") channelMap[ch].totalTarjeta += amt;
    else if (pm === "bizum") channelMap[ch].totalBizum += amt;
    else channelMap[ch].totalOtro += amt;
  }

  // Snapshot operativo del día — alimenta el resumen ejecutivo y el desglose
  // enriquecido por canal. Degradación elegante si falla (email sin extras).
  let dailyControl = null as null | {
    kpis: {
      facturacionTotal: number; cobradoHoy: number; pendienteCobro: number;
      nReservasEjecutadas: number; nOperacionesTPV: number;
      nPersonasAtendidas: number; ticketMedio: number;
    };
    channels: Array<{
      label: string; count: number; people: number; paid: number;
      pending: number; total: number; ticketMedio: number;
    }>;
  };
  try {
    const dc = await getDailyControlCenter(sessionDate, null);
    dailyControl = {
      kpis: {
        facturacionTotal: dc.kpis.facturacionTotal,
        cobradoHoy: dc.kpis.cobradoHoy,
        pendienteCobro: dc.kpis.pendienteCobro,
        nReservasEjecutadas: dc.kpis.nReservasEjecutadas,
        nOperacionesTPV: dc.kpis.nOperacionesTPV,
        nPersonasAtendidas: dc.kpis.nPersonasAtendidas,
        ticketMedio: dc.kpis.ticketMedio,
      },
      channels: dc.channels.map((c) => ({
        label: c.label,
        count: c.count,
        people: c.people,
        paid: c.paid,
        pending: c.pending,
        total: c.total,
        ticketMedio: c.ticketMedio,
      })),
    };
  } catch (e) {
    console.warn("[TPV] sendCashCloseEmailForSession: no se pudo cargar Control Diario, email sin extras:", e);
  }

  const html = buildCashCloseHtml({
    sessionId,
    cashierName: session.cashierName ?? "Cajero",
    registerName: register?.name ?? `Caja #${session.registerId}`,
    openedAt: new Date(Number(session.openedAt)),
    closedAt: session.closedAt ? new Date(Number(session.closedAt)) : new Date(),
    openingAmount: parseFloat(String(session.openingAmount)),
    totalCash: parseFloat(String(session.totalCash ?? "0")),
    totalCard: parseFloat(String(session.totalCard ?? "0")),
    totalBizum: parseFloat(String(session.totalBizum ?? "0")),
    totalMixed: parseFloat(String(session.totalMixed ?? "0")),
    totalManualIn: parseFloat(String(session.totalManualIn ?? "0")),
    totalManualOut: parseFloat(String(session.totalManualOut ?? "0")),
    closingAmount: parseFloat(String(session.closingAmount ?? "0")),
    countedCash: parseFloat(String(session.countedCash ?? "0")),
    cashDifference: parseFloat(String(session.cashDifference ?? "0")),
    channels: Object.values(channelMap),
    notes: session.notes,
    dailyControl,
  });

  const to = opts.toOverride || (await getBusinessEmail("admin_alerts"));
  const subject = `${opts.subjectPrefix ?? ""}?? Cierre de caja — ${register?.name ?? "Caja"} — ${sessionDate} — ${companyName()}`;
  await sendEmail({ to, subject, html, category: "operational" });
  return { to, subject };
}

// --- ROUTER ------------------------------------------------------------------

export const tpvRouter = router({
  // -- REGISTERS --------------------------------------------------------------
  getRegisters: tpvAccessProc.query(async ({ ctx }) => {
    const sites = await userSiteRestriction(ctx.user);
    return await db.select().from(cashRegisters).where(and(eq(cashRegisters.isActive, true), sites ? siteRestrictionSql(cashRegisters.siteId, sites) : undefined));
  }),

  // Cajas activas con su sesión abierta (si la hay): selector de caja de la pantalla de venta
  getRegisterStatus: tpvAccessProc.query(async ({ ctx }) => {
    let regs = await db.select().from(cashRegisters).where(eq(cashRegisters.isActive, true));
    const open = await db
      .select({ id: cashSessions.id, registerId: cashSessions.registerId, cashierName: cashSessions.cashierName, openedAt: cashSessions.openedAt, siteId: cashSessions.siteId })
      .from(cashSessions)
      .where(eq(cashSessions.status, "open"));
    // Varias sedes (Business): quien tiene sedes asignadas solo ve las cajas de sus sedes. Con la caja abierta manda
    // la sede de la sesión (la caja puede haber cambiado de sede después)
    const scope = await userSiteScope(ctx.user);
    if (scope) {
      const primary = (await companySites()).primarySiteId;
      regs = regs.filter((r) => {
        const s = open.find((o) => o.registerId === r.id);
        return scope.includes(siteOfStored(s ? s.siteId : r.siteId, primary));
      });
    }
    return regs.map((r) => {
      const s = open.find((o) => o.registerId === r.id);
      return { id: r.id, name: r.name, location: r.location ?? null, siteId: r.siteId ?? null, openSession: s ? { id: s.id, cashierName: s.cashierName, openedAt: s.openedAt } : null };
    });
  }),

  // Búsqueda de un cliente ya existente de la empresa al cobrar (nombre, email o teléfono). Al elegirlo, la venta usa
  // su email, que es la clave única del cliente en el CRM: upsertClientFromReservation lo vincula sin duplicarlo.
  // Adaptado de Skicenter (TpvScreen.tsx, commits e76da6d4 y 21a6f223).
  searchClients: tpvSellProc
    .input(z.object({ q: z.string().trim().min(3).max(100) }))
    .query(async ({ input }) => {
      const term = `%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      return await db
        .select({ id: clients.id, name: clients.name, email: clients.email, phone: clients.phone, company: clients.company, nif: clients.nif, address: clients.address, postalCode: clients.postalCode, city: clients.city })
        .from(clients)
        .where(or(like(clients.name, term), like(clients.email, term), like(clients.phone, term)))
        .orderBy(desc(clients.updatedAt))
        .limit(8)
        // Con los datos de factura que ya tiene: la caja sabe si puede emitir la completa a su nombre
        .then((rows) => rows.map(({ company, nif, address, postalCode, city, ...c }) => {
          const { fromClient: _f, ...invoiceRecipient } = proposeTicketInvoiceRecipient({ name: c.name, company, nif, address, postalCode, city }, null);
          return { ...c, invoiceRecipient };
        }));
    }),

  // Alta de caja: una empresa nueva no trae ninguna y sin caja no se puede abrir sesión
  createRegister: tpvBackofficeProc
    .input(z.object({ name: z.string().trim().min(1).max(100), location: z.string().trim().max(200).optional(), siteId: z.string().max(63).optional() }))
    .mutation(async ({ input, ctx }) => {
      // Sede de la caja (Business, multi-site): sin indicarla, la principal
      const siteId = await resolveSiteForWrite(input.siteId);
      await assertUserSite(ctx.user, siteId);
      // Límite de cajas activas del plan (Essential 1, Business 3, Enterprise uso razonable), comprobado aquí y con
      // el bloqueo de cajas de la empresa: dos altas a la vez no lo superan. Las cajas que ya hay no se tocan.
      const id = await withRegisterSlot(async () => {
        const [result] = await db.insert(cashRegisters).values({ name: input.name, location: input.location || null, isActive: true, createdAt: Date.now(), siteId });
        return (result as any).insertId as number;
      });
      const [register] = await db.select().from(cashRegisters).where(eq(cashRegisters.id, id));
      return register;
    }),

  // Desactivar o volver a activar una caja. Desactivarla conserva todo su histórico (sesiones, ventas, cierres) y
  // libera su plaza; activarla ocupa una plaza del plan. Con una sesión abierta no se desactiva.
  setRegisterActive: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive(), active: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      await assertRegisterSiteAccess(ctx.user, input.registerId);
      const [register] = await db.select({ id: cashRegisters.id, isActive: cashRegisters.isActive }).from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
      if (!register) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe" });
      if (register.isActive !== input.active) {
        if (input.active) {
          await withRegisterSlot(async () => {
            await db.update(cashRegisters).set({ isActive: true }).where(eq(cashRegisters.id, input.registerId));
          });
        } else {
          // Con el bloqueo de la caja: una apertura simultánea espera y después ve la caja desactivada
          await withTenantLock("tpv_session", `r${input.registerId}`, 10, "La caja está ocupada con otra operación. Inténtalo de nuevo en unos segundos.", async () => {
            const [open] = await db.select({ id: cashSessions.id }).from(cashSessions).where(and(eq(cashSessions.registerId, input.registerId), eq(cashSessions.status, "open"))).limit(1);
            if (open) throw new TRPCError({ code: "CONFLICT", message: "Cierra la caja antes de desactivarla" });
            await db.update(cashRegisters).set({ isActive: false }).where(eq(cashRegisters.id, input.registerId));
          });
        }
      }
      const [updated] = await db.select().from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
      return updated;
    }),

  // Todas las cajas (también las desactivadas, con su histórico) para la administración del TPV
  listAllRegisters: tpvBackofficeProc.query(async ({ ctx }) => {
    const sites = await userSiteRestriction(ctx.user);
    return await db.select().from(cashRegisters).where(sites ? siteRestrictionSql(cashRegisters.siteId, sites) : undefined).orderBy(desc(cashRegisters.isActive), cashRegisters.id);
  }),

  // Lo que incluye el plan en la caja y el uso actual: lo pinta el panel; quien decide es el servidor
  planInfo: tpvAccessProc.query(async () => {
    const [plan, activeRegisters, advanced, cutoff, rights] = await Promise.all([
      currentTpvPlan().catch(() => null),
      countActiveRegisters(),
      tpvAdvancedContracted(),
      companyCutoff(),
      acquiredRights(),
    ]);
    // Derecho adquirido: lo que la empresa conserva aunque su plan ya no lo incluya (solo se muestra en Essential)
    const acquired = plan?.tier === "essential" ? { features: rights.features, cutoff: rights.cutoff, grant: rights.grant } : { features: [], cutoff: rights.cutoff, grant: rights.grant };
    const seeded = !!(await tpvSeedMarker());
    return { plan, activeRegisters, advanced, cutoff, acquired, seeded };
  }),

  // Hora de corte operativo: de la empresa (registerId ausente) o de una caja (null = la de la empresa)
  setCutoffTime: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive().optional(), cutoff: z.string().regex(CUTOFF_RE).nullable() }))
    .mutation(async ({ input, ctx }) => {
      if (input.registerId) await assertRegisterSiteAccess(ctx.user, input.registerId);
      else await assertAllSites(ctx.user);
      if (input.registerId) {
        const [register] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
        if (!register) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe" });
        await db.update(cashRegisters).set({ cutoffTime: input.cutoff }).where(eq(cashRegisters.id, input.registerId));
      } else {
        await setCompanyCutoff(input.cutoff ?? DEFAULT_CUTOFF);
      }
      return { ok: true };
    }),

  // Cambiar la caja de sede (Business, multi-site). Las sesiones ya abiertas o cerradas conservan la sede que tenían.
  setRegisterSite: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive(), siteId: z.string().max(63) }))
    .mutation(async ({ input, ctx }) => {
      const [register] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
      if (!register) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe" });
      const siteId = await resolveSiteForWrite(input.siteId);
      // Ni la sede que deja ni la que recibe pueden ser ajenas
      await assertRegisterSiteAccess(ctx.user, input.registerId);
      await assertUserSite(ctx.user, siteId);
      await db.update(cashRegisters).set({ siteId }).where(eq(cashRegisters.id, input.registerId));
      const [updated] = await db.select().from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
      return updated;
    }),

  // -- SESSIONS ---------------------------------------------------------------
  /** ¿El modal de caja pide el tipo de cada movimiento? Solo con la contabilidad general en uso (cashKindsInUse). */
  cashMovementMode: tpvAccessProc.query(async () => ({ typed: await cashKindsInUse() })),

  getActiveSession: tpvAccessProc
    .input(z.object({ registerId: z.number() }))
    .query(async ({ input, ctx }) => {
      const sessions = await db
        .select()
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.registerId, input.registerId),
            eq(cashSessions.status, "open")
          )
        )
        .limit(1);
      if (sessions[0]) await assertUserSite(ctx.user, sessions[0].siteId);
      else await assertRegisterSiteAccess(ctx.user, input.registerId);
      return sessions[0] ?? null;
    }),

  openSession: tpvOpenCloseProc
    .input(
      z.object({
        registerId: z.number(),
        openingAmount: z.number().min(0),
        notes: z.string().optional(),
        // Clave del intento (la genera el TPV): un doble clic o un reintento no abre dos veces
        idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [register] = await db.select({ id: cashRegisters.id, siteId: cashRegisters.siteId }).from(cashRegisters).where(and(eq(cashRegisters.id, input.registerId), eq(cashRegisters.isActive, true)));
      if (!register) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe o está desactivada" });
      // Varias sedes (Business): solo se abre una caja de una sede en la que trabaja el usuario
      await assertUserSite(ctx.user, register.siteId ?? null);
      // Operadores por caja (Business): con operadores asignados, solo ellos y la administración del TPV
      await assertRegisterOperator(input.registerId, ctx.user);
      // Apertura idempotente: repetir con la misma clave devuelve la sesión ya abierta (sin otro correo)
      if (input.idempotencyKey) {
        const [same] = await db.select().from(cashSessions).where(eq(cashSessions.openKey, input.idempotencyKey));
        if (same) {
          if (same.registerId !== input.registerId) throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para abrir otra caja" });
          return same;
        }
      }
      // Una sola sesión abierta por caja, también con dos aperturas a la vez: comprobación e inserción con el bloqueo
      // de la caja
      const opened = await withTenantLock("tpv_session", `r${input.registerId}`, 10, "La caja está ocupada con otra operación. Inténtalo de nuevo en unos segundos.", async () => {
        if (input.idempotencyKey) {
          const [same] = await db.select().from(cashSessions).where(eq(cashSessions.openKey, input.idempotencyKey));
          if (same) {
            if (same.registerId !== input.registerId) throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para abrir otra caja" });
            return { session: same, replay: true };
          }
        }
        // Puede haberse desactivado mientras se esperaba el bloqueo
        const [still] = await db.select({ isActive: cashRegisters.isActive }).from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
        if (!still?.isActive) throw new TRPCError({ code: "NOT_FOUND", message: "La caja no existe o está desactivada" });
        const existing = await db
          .select({ id: cashSessions.id })
          .from(cashSessions)
          .where(and(eq(cashSessions.registerId, input.registerId), eq(cashSessions.status, "open")))
          .limit(1);
        if (existing.length > 0) {
          throw new TRPCError({ code: "CONFLICT", message: "Ya existe una sesión abierta para esta caja" });
        }
        const [result] = await db.insert(cashSessions).values({
          registerId: input.registerId,
          cashierUserId: ctx.user.id,
          cashierName: ctx.user.name ?? ctx.user.email ?? "Cajero",
          openingAmount: String(input.openingAmount),
          status: "open",
          notes: input.notes,
          openedAt: Date.now(),
          siteId: register.siteId ?? null,
          openKey: input.idempotencyKey ?? null,
        }).catch((e) => {
          if (isDuplicateKeyError(e)) throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para abrir otra caja" });
          throw e;
        });
        const newId = (result as any).insertId as number;
        const [row] = await db.select().from(cashSessions).where(eq(cashSessions.id, newId));
        return { session: row, replay: false };
      });
      if (opened.replay) return opened.session;
      const session = opened.session;
      const id = session.id;

      // Email de apertura (no bloquea si falla)
      try {
        const emailEnabled = await getFeatureFlag('tpv_email_notifications_enabled', true);
        if (emailEnabled) {
          const [register] = await db.select({ name: cashRegisters.name }).from(cashRegisters).where(eq(cashRegisters.id, input.registerId));
          const html = buildCashOpenHtml({
            sessionId: id,
            cashierName: ctx.user.name ?? ctx.user.email ?? "Cajero",
            registerName: register?.name ?? `Caja #${input.registerId}`,
            openingAmount: input.openingAmount,
            openedAt: new Date(),
          });
          const toEmail = await getBusinessEmail('admin_alerts');
          await sendEmail({
            to: toEmail,
            subject: `?? Apertura de caja — ${register?.name ?? "Caja"} — ${companyName()}`,
            html,
            category: "operational",
          });
        }
      } catch (e) {
        console.error("[TPV] Error enviando email apertura caja:", e);
      }

      return session;
    }),

  closeSession: tpvOpenCloseProc
    .input(
      z.object({
        sessionId: z.number(),
        countedCash: z.number(),
        notes: z.string().optional(),
        // Clave del intento (la genera el TPV): repetir el mismo cierre devuelve la sesión ya cerrada
        idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [session] = await db
        .select()
        .from(cashSessions)
        .where(eq(cashSessions.id, input.sessionId));
      if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión no encontrada" });
      await assertUserSite(ctx.user, session.siteId);
      await assertRegisterOperator(session.registerId, ctx.user);
      const replayOf = (s: typeof session) => (input.idempotencyKey && s.closeKey === input.idempotencyKey ? s : null);
      if (session.status === "closed") {
        const replay = replayOf(session);
        if (replay) {
          // Si el primer intento cayó antes de guardar la foto del cierre, se rehace con lo que guardó la sesión
          await ensureClosureSnapshot(replay).catch((e) => console.error("[TPV] Error reparando la foto del cierre:", e));
          return replay;
        }
        throw new TRPCError({ code: "CONFLICT", message: "La sesión ya está cerrada" });
      }

      // Cierre atómico: se RECLAMA la sesión (open → closed) antes de calcular. Dos cierres a la vez no duplican el
      // cierre contable, la alerta ni el correo, y createSale (que bloquea la fila de la sesión) ya no puede grabar
      // ventas en una sesión cerrada. Adaptado de Skicenter (server/routers/tpv.ts, commit 3cdc678f).
      const claimedAt = Date.now();
      const [claim] = await db.update(cashSessions)
        .set({ status: "closed", closedAt: claimedAt, closeKey: input.idempotencyKey ?? null })
        .where(and(eq(cashSessions.id, input.sessionId), eq(cashSessions.status, "open")))
        .catch((e) => {
          if (isDuplicateKeyError(e)) throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para cerrar otra caja" });
          throw e;
        });
      if (Number((claim as any)?.affectedRows ?? 0) !== 1) {
        // Otro intento con la misma clave lo ha cerrado a la vez: es el mismo cierre
        const [now] = await db.select().from(cashSessions).where(eq(cashSessions.id, input.sessionId));
        const replay = now ? replayOf(now) : null;
        if (replay) return replay;
        throw new TRPCError({ code: "CONFLICT", message: "La sesión ya está cerrada" });
      }

      // Cobros de todas las ventas cobradas de la sesión (también las anuladas o devueltas después: su devolución en
      // efectivo resta como salida manual). Ver server/tpvSessionTotals.ts.
      const { totalCash, totalCard, totalBizum, totalMixed } = await computeSessionPaymentTotals(input.sessionId);

      // Manual movements
      const movements = await db
        .select()
        .from(cashMovements)
        .where(eq(cashMovements.sessionId, input.sessionId));
      let totalManualOut = 0, totalManualIn = 0;
      for (const m of movements) {
        if (m.type === "out") totalManualOut += parseFloat(String(m.amount));
        else totalManualIn += parseFloat(String(m.amount));
      }

      const openingAmt = parseFloat(String(session.openingAmount));
      const closingAmount = openingAmt + totalCash + totalManualIn - totalManualOut;
      const cashDifference = input.countedCash - closingAmount;

      // Día operativo del cierre (hora de corte de la caja o de la empresa; por defecto 00:00 en su zona: la fecha de
      // siempre) y foto inmutable del cierre: se escribe una vez y nunca se modifica (los ajustes van aparte). Los
      // totales y la foto se guardan en la misma transacción.
      const [regCutoff] = await db.select({ cutoffTime: cashRegisters.cutoffTime }).from(cashRegisters).where(eq(cashRegisters.id, session.registerId));
      const sessionDay = await registerOperationalDay(Number(session.openedAt), regCutoff?.cutoffTime ?? null).catch(() => madridDateKey(new Date(Number(session.openedAt))));
      await db.transaction(async (tx) => {
        await tx.update(cashSessions).set({
          countedCash: String(input.countedCash),
          closingAmount: String(closingAmount),
          cashDifference: String(cashDifference),
          totalCash: String(totalCash),
          totalCard: String(totalCard),
          totalBizum: String(totalBizum),
          totalMixed: String(totalMixed),
          totalManualOut: String(totalManualOut),
          totalManualIn: String(totalManualIn),
          notes: input.notes ?? session.notes,
        }).where(eq(cashSessions.id, input.sessionId));
        await recordClosureSnapshot({
          sessionId: session.id,
          registerId: session.registerId,
          siteId: session.siteId ?? null,
          operationalDay: sessionDay,
          openingAmount: openingAmt,
          totalCash, totalCard, totalBizum, totalMixed,
          manualIn: totalManualIn,
          manualOut: totalManualOut,
          expectedCash: closingAmount,
          countedCash: input.countedCash,
          difference: cashDifference,
          closedBy: typeof ctx.user.id === "number" ? ctx.user.id : null,
          closedByName: ctx.user.name ?? ctx.user.email ?? null,
          openedAt: Number(session.openedAt),
          closedAt: claimedAt,
        }, tx);
      });

      const [updated] = await db.select().from(cashSessions).where(eq(cashSessions.id, input.sessionId));

      // Crear cierre contable en fin_cash_closures (idempotente, no bloquea si falla)
      try {
        const [defaultAcc] = await db
          .select({ id: finCashAccounts.id })
          .from(finCashAccounts)
          .where(and(eq(finCashAccounts.type, "principal"), eq(finCashAccounts.isActive, true)))
          .limit(1);

        if (defaultAcc) {
          const [existingClosure] = await db
            .select({ id: finCashClosures.id })
            .from(finCashClosures)
            .where(and(
              eq(finCashClosures.sourceEntityType, "tpv_session"),
              eq(finCashClosures.sourceEntityId, input.sessionId),
            ))
            .limit(1);

          if (!existingClosure) {
            const closureDate = sessionDay;
            const cashTolerance = parseFloat(await getSystemSetting('cash_register_tolerance', '0.01')) || 0.01;
            const alertThreshold = parseFloat(await getSystemSetting('cash_alert_threshold', '20')) || 20;
            const closureStatus = Math.abs(cashDifference) < cashTolerance ? "balanced" : "difference";
            const [closureResult] = await db.insert(finCashClosures).values({
              accountId: defaultAcc.id,
              date: closureDate,
              openingBalance: String(openingAmt.toFixed(2)),
              totalIncome: String((totalCash + totalManualIn).toFixed(2)),
              totalExpenses: String(totalManualOut.toFixed(2)),
              closingBalance: String(closingAmount.toFixed(2)),
              countedAmount: String(input.countedCash.toFixed(2)),
              difference: String(cashDifference.toFixed(2)),
              status: closureStatus as "balanced" | "difference",
              sourceEntityType: "tpv_session",
              sourceEntityId: input.sessionId,
              notes: input.notes,
              closedBy: typeof session.cashierUserId === "number" ? session.cashierUserId : undefined,
              closedAt: new Date(),
            });
            const closureId = (closureResult as any).insertId as number;

            if (Math.abs(cashDifference) >= cashTolerance) {
              const severity: "warning" | "critical" = Math.abs(cashDifference) < alertThreshold ? "warning" : "critical";
              await db.insert(finCashAlerts).values({
                type: "cash_difference",
                severity,
                amount: String(Math.abs(cashDifference).toFixed(2)),
                closureId,
                sessionId: input.sessionId,
                message: `Diferencia de ${cashDifference >= 0 ? "+" : ""}${cashDifference.toFixed(2)} € en cierre de sesión TPV #${input.sessionId}${cashDifference < 0 ? " (faltante)" : " (sobrante)"}`,
              });
            }
          }
        }
      } catch (e) {
        console.error("[TPV] Error creando cierre contable:", e);
      }

      // Email de cierre con desglose multicanal y resumen operativo del día
      // (no bloquea si falla).
      try {
        await sendCashCloseEmailForSession(input.sessionId);
      } catch (e) {
        console.error("[TPV] Error enviando email cierre caja:", e);
      }

      return updated;
    }),

  getSessionSummary: tpvOpenCloseProc
    .input(z.object({ sessionId: z.number() }))
    .query(async ({ input, ctx }) => {
      const [session] = await db.select().from(cashSessions).where(eq(cashSessions.id, input.sessionId));
      if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión no encontrada" });
      await assertUserSite(ctx.user, session.siteId);

      // Ventas cobradas de la sesión (también las anuladas o devueltas después) — mismo criterio que closeSession.
      const sales = await db.select().from(tpvSales).where(and(
        eq(tpvSales.sessionId, input.sessionId),
        receivedSaleCondition(),
      ));
      const movements = await db.select().from(cashMovements).where(eq(cashMovements.sessionId, input.sessionId));

      const totalSales = sales.reduce((acc, s) => acc + parseFloat(String(s.total)), 0);
      const totalOut = movements.filter(m => m.type === "out").reduce((acc, m) => acc + parseFloat(String(m.amount)), 0);
      const totalIn = movements.filter(m => m.type === "in").reduce((acc, m) => acc + parseFloat(String(m.amount)), 0);

      // Desglose por método de pago — MISMA lógica que closeSession (línea ~242)
      // para que el modal de cierre muestre el "Efectivo esperado" correcto
      // ANTES de cerrar. Sin esto, el frontend mostraba 0,00€ aunque hubiera
      // cobros en cash y el cajero se confundía (caso real: sesión #18, 40€
      // cobrados en efectivo aparecían como 0€ esperado).
      const { totalCash, totalCard, totalBizum, totalMixed } = await computeSessionPaymentTotals(input.sessionId);

      // Cierre inmutable y correcciones posteriores (aparte: nunca cambian el cierre)
      const [closure, corrections] = await Promise.all([getClosureSnapshot(input.sessionId), listCorrections(input.sessionId)]);

      return {
        session, sales, movements,
        totalSales, totalOut, totalIn,
        totalCash, totalCard, totalBizum, totalMixed,
        closure, corrections, correctionsCashDelta: correctionsCashDelta(corrections),
      };
    }),

  // Resumen diario (todos los planes): por caja, las sesiones del día operativo (hora de corte de la caja o de la
  // empresa), lo cobrado por método, los movimientos, las correcciones y la diferencia de los cierres
  dailySummary: tpvOpenCloseProc
    .input(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
    .query(async ({ input, ctx }) => {
      const base = Date.parse(`${input.day}T00:00:00Z`);
      if (!Number.isFinite(base)) throw new TRPCError({ code: "BAD_REQUEST", message: "Fecha no válida" });
      // Margen de un día a cada lado (zona horaria y hora de corte); después se filtra por el día operativo exacto
      // Varias sedes: cuenta la sede de cada sesión, no la que hoy tenga su caja
      const sites = await userSiteRestriction(ctx.user);
      const candidates = await db.select().from(cashSessions).where(and(gte(cashSessions.openedAt, base - 86_400_000), lte(cashSessions.openedAt, base + 2 * 86_400_000), sites ? siteRestrictionSql(cashSessions.siteId, sites) : undefined));
      const registers = await db.select().from(cashRegisters);
      const regById = new Map(registers.map((r) => [r.id, r]));
      const company = await companyCutoff();
      // Sesiones cerradas: el día operativo que quedó en la foto del cierre (no cambia si después cambia la hora de corte)
      const closedIds = candidates.filter((s) => s.status === "closed").map((s) => s.id);
      const snapDays = new Map<number, string>();
      if (closedIds.length) {
        const [snapRows] = (await db.execute(sql`SELECT session_id, operational_day FROM tpv_session_closures WHERE session_id IN (${sql.join(closedIds.map((i) => sql`${i}`), sql`, `)})`)) as unknown as [Array<{ session_id: number; operational_day: string }>];
        for (const r of snapRows ?? []) snapDays.set(Number(r.session_id), String(r.operational_day));
      }
      const rowsOut = new Map<number, { registerId: number; registerName: string; sessions: number; open: number; salesCount: number; salesTotal: number; totalCash: number; totalCard: number; totalBizum: number; totalOther: number; manualIn: number; manualOut: number; corrections: number; difference: number }>();
      for (const s of candidates) {
        const reg = regById.get(s.registerId);
        if (!reg) continue;
        const sDay = snapDays.get(s.id) ?? (await registerOperationalDay(Number(s.openedAt), reg.cutoffTime ?? null, company));
        if (sDay !== input.day) continue;
        const acc = rowsOut.get(reg.id) ?? { registerId: reg.id, registerName: reg.name, sessions: 0, open: 0, salesCount: 0, salesTotal: 0, totalCash: 0, totalCard: 0, totalBizum: 0, totalOther: 0, manualIn: 0, manualOut: 0, corrections: 0, difference: 0 };
        acc.sessions += 1;
        if (s.status === "open") acc.open += 1;
        const t = await computeSessionPaymentTotals(s.id);
        acc.totalCash += t.totalCash; acc.totalCard += t.totalCard; acc.totalBizum += t.totalBizum; acc.totalOther += t.totalMixed;
        const sales = await db.select({ total: tpvSales.total }).from(tpvSales).where(and(eq(tpvSales.sessionId, s.id), receivedSaleCondition()));
        acc.salesCount += sales.length;
        acc.salesTotal += sales.reduce((a, x) => a + Number(x.total), 0);
        const moves = await db.select({ type: cashMovements.type, amount: cashMovements.amount }).from(cashMovements).where(eq(cashMovements.sessionId, s.id));
        for (const m of moves) { if (m.type === "in") acc.manualIn += Number(m.amount); else acc.manualOut += Number(m.amount); }
        acc.corrections += correctionsCashDelta(await listCorrections(s.id));
        if (s.status === "closed") acc.difference += Number(s.cashDifference ?? 0);
        rowsOut.set(reg.id, acc);
      }
      const round = (n: number) => Math.round(n * 100) / 100;
      const list = Array.from(rowsOut.values()).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" && !["registerId", "sessions", "open", "salesCount"].includes(k) ? round(v) : v])) as typeof r);
      return { day: input.day, registers: list };
    }),

  // -- BUSINESS: OPERADORES POR CAJA ---------------------------------------------
  registerOperators: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const operators = await listRegisterOperators(input?.registerId);
      const sites = await userSiteRestriction(ctx.user);
      if (!sites) return operators;
      const own = new Set((await db.select({ id: cashRegisters.id }).from(cashRegisters).where(siteRestrictionSql(cashRegisters.siteId, sites))).map((r) => r.id));
      return operators.filter((o) => own.has(o.registerId));
    }),

  addRegisterOperator: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive(), userId: z.number().int().positive(), role: z.enum(OPERATOR_ROLES).default("operator") }))
    .mutation(async ({ input, ctx }) => {
      await assertRegisterSiteAccess(ctx.user, input.registerId);
      return addRegisterOperator(input.registerId, input.userId, input.role, ctx.user);
    }),

  setRegisterOperatorRole: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive(), userId: z.number().int().positive(), role: z.enum(OPERATOR_ROLES) }))
    .mutation(async ({ input, ctx }) => {
      await assertRegisterSiteAccess(ctx.user, input.registerId);
      return setRegisterOperatorRole(input.registerId, input.userId, input.role);
    }),

  removeRegisterOperator: tpvBackofficeProc
    .input(z.object({ registerId: z.number().int().positive(), userId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      await assertRegisterSiteAccess(ctx.user, input.registerId);
      return removeRegisterOperator(input.registerId, input.userId, ctx.user);
    }),

  // Usuarios que se pueden asignar a una caja (personal con acceso al TPV)
  assignableOperators: tpvBackofficeProc.query(async () => {
    return await db.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users)
      .where(and(eq(users.isActive, true), inArray(users.role, ["admin", "agente", "monitor", "adminrest", "controler"])));
  }),

  // -- BUSINESS: DEVOLUCIONES Y ANULACIONES AUTORIZADAS ----------------------------
  requestReturn: tpvSellProc
    .input(z.object({ saleId: z.number().int().positive(), action: z.enum(RETURN_ACTIONS), reason: z.string().trim().min(5).max(500), idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE) }))
    .mutation(async ({ input, ctx }) => requestReturn({ saleId: input.saleId, action: input.action, reason: input.reason, key: input.idempotencyKey }, ctx.user)),

  // Quien autoriza ve las de las cajas a las que tiene acceso; el resto, las suyas
  listReturnRequests: tpvAccessProc
    .input(z.object({ status: z.enum(["pending", "approved", "rejected"]).optional() }).optional())
    .query(async ({ input, ctx }) => {
      if (!(await tpvFeatureEnabled("authorizedReturns"))) return { enabled: false, canAuthorize: false, requests: [] };
      const requests = await returnRequestsFor(ctx.user, input?.status);
      const canAuthorize = (await canAuthorizeReturns(0, ctx.user)) || requests.some((r) => r.canDecide);
      return { enabled: true, canAuthorize, requests };
    }),

  decideReturn: tpvAccessProc
    .input(z.object({ id: z.number().int().positive(), approve: z.boolean(), notes: z.string().trim().max(500).optional() }))
    .mutation(async ({ input, ctx }) => decideReturn(input, ctx.user)),

  // -- ENTERPRISE: SUPERVISIÓN CENTRALIZADA ----------------------------------------
  supervision: tpvBackofficeProc.query(async ({ ctx }) => {
    await assertTpvFeature("centralSupervision");
    return supervisionOverview(await userSiteRestriction(ctx.user));
  }),

  // Corrección trazable de una caja YA cerrada (entrada, salida o ajuste del recuento): con motivo, autor y clave;
  // se registra aparte y el cierre no cambia. La caja abierta usa los movimientos ordinarios.
  addClosedSessionCorrection: tpvBackofficeProc
    .input(z.object({
      sessionId: z.number().int().positive(),
      kind: z.enum(CORRECTION_KINDS),
      amount: z.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) < 1e7, "Importe no válido"),
      reason: z.string().trim().min(5).max(500),
      idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE),
      authorizationId: z.number().int().positive().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [session] = await db.select({ status: cashSessions.status }).from(cashSessions).where(eq(cashSessions.id, input.sessionId));
      if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión no encontrada" });
      await assertSessionSiteAccess(ctx.user, input.sessionId);
      if (session.status !== "closed") throw new TRPCError({ code: "BAD_REQUEST", message: "La caja está abierta: registra un movimiento de caja normal" });
      if (input.kind !== "count_adjustment" && input.amount < 0) throw new TRPCError({ code: "BAD_REQUEST", message: "El importe de una entrada o salida es positivo" });
      // Repetición de una corrección ya grabada: se devuelve sin pedir otra autorización
      const [already] = (await db.execute(sql`SELECT id FROM tpv_session_corrections WHERE idempotency_key = ${input.idempotencyKey}`)) as unknown as [Array<{ id: number }>];
      const corrRef = `corr-${input.idempotencyKey}`;
      const usedAuth = already?.length ? null : await requireSpecialAuthorization({ kind: "closed_correction", amount: input.amount, sessionId: input.sessionId, authorizationId: input.authorizationId, usedRef: corrRef, user: ctx.user });
      const correction = await addCorrection({ ...input, key: input.idempotencyKey, userId: typeof ctx.user.id === "number" ? ctx.user.id : null, userName: ctx.user.name ?? ctx.user.email ?? null }).catch(async (e) => {
        await releaseSpecialAuthorization(usedAuth, corrRef);
        throw e;
      });
      // Ajuste aparte en la caja contable (una sola vez; también al repetir si aún no se había reflejado)
      try {
        await postCorrectionToTreasury(correction);
      } catch (e) {
        console.error("[TPV] Error reflejando la corrección en la caja contable:", e);
      }
      return correction;
    }),

  // -- CASH MOVEMENTS ---------------------------------------------------------
  addCashMovement: tpvOpenCloseProc
    .input(
      z.object({
        sessionId: z.number(),
        type: z.enum(["out", "in"]),
        amount: z.number().positive(),
        reason: z.string().min(1),
        // Para salidas: "gasto" (compra/proveedor ? gasto real; por defecto, como siempre), "traspaso"
        // (llevar el efectivo a la Caja Central ? movimiento interno, NO gasto) o "devolucion" (devolución de
        // efectivo a un cliente, elegida por el cajero: NO es gasto).
        outKind: z.enum(CASH_OUT_KINDS).optional(),
        // Para entradas: "fondo" (desde la Caja Central) o "cobro" (cobro pendiente). Solo lo usa la contabilidad.
        inKind: z.enum(CASH_IN_KINDS).optional(),
        // Clave del intento (la genera el TPV): un reintento no duplica el movimiento ni su apunte contable
        idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
        // TPV Advanced: autorización aprobada de un supervisor, si la regla de la empresa la exige
        authorizationId: z.number().int().positive().optional(),
      })
    )
    .mutation(async ({ input: raw, ctx }) => {
      await assertSessionSiteAccess(ctx.user, raw.sessionId);
      // Operadores por caja (Business)
      await assertSessionOperator(raw.sessionId, ctx.user);
      // Sin la contabilidad general en uso (licencia y acc_settings iniciado; ver cashKindsInUse), el TPV es el de siempre: solo «gasto» (por defecto) o
      // «traspaso», y no se guarda ningún tipo. Con ella, además «devolucion» y el tipo explícito para contabilizarlo.
      const accounting = await cashKindsInUse();
      if (!accounting && raw.outKind === "devolucion") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Tipo de salida no válido" });
      }
      // Importe en céntimos (lo que guarda DECIMAL(10,2)): la repetición se compara con lo guardado
      const amountCents = Math.round(raw.amount * 100);
      if (amountCents <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Importe no válido" });
      const input = { ...raw, amount: amountCents / 100, outKind: raw.outKind ?? ("gasto" as const) };
      // Idempotencia: repetir con la misma clave devuelve el movimiento ya grabado, sin volver a contabilizarlo
      const replayed = async () => {
        if (!raw.idempotencyKey) return null;
        const [same] = await db.select().from(cashMovements).where(eq(cashMovements.idempotencyKey, raw.idempotencyKey));
        if (!same) return null;
        if (same.sessionId !== raw.sessionId || same.type !== raw.type || Math.round(Number(same.amount) * 100) !== amountCents) {
          throw new TRPCError({ code: "CONFLICT", message: "Esa clave ya se usó para otro movimiento de caja" });
        }
        return same;
      };
      const previous = await replayed();
      if (previous) return previous;
      // TPV Advanced: salida de efectivo por encima del umbral (si la empresa tiene la regla activa)
      if (raw.authorizationId && !raw.idempotencyKey) throw new TRPCError({ code: "BAD_REQUEST", message: "Falta la clave del intento para aplicar la autorización" });
      const movRef = `mov-${raw.idempotencyKey ?? `${input.sessionId}-${Date.now()}`}`;
      const usedAuth = input.type === "out" ? await requireSpecialAuthorization({ kind: "cash_out", amount: input.amount, sessionId: input.sessionId, authorizationId: raw.authorizationId, usedRef: movRef, user: ctx.user }) : null;
      const values = {
        sessionId: input.sessionId,
        type: input.type,
        amount: String(input.amount),
        reason: input.reason,
        cashierName: ctx.user.name ?? ctx.user.email ?? "Cajero",
        createdAt: Date.now(),
        idempotencyKey: raw.idempotencyKey ?? null,
      };
      let id: number;
      try {
        // Una caja cerrada no admite movimientos ordinarios: la sesión se bloquea (como al cobrar) y un cierre
        // simultáneo espera o lo rechaza. Para corregir una caja ya cerrada: tpv.addClosedSessionCorrection.
        // El tipo del movimiento solo se guarda con la contabilidad general en uso, en la misma transacción.
        id = await db.transaction(async (tx) => {
          const [locked] = await tx.select({ status: cashSessions.status }).from(cashSessions).where(eq(cashSessions.id, input.sessionId)).for("update");
          if (!locked) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión de caja no encontrada" });
          if (locked.status !== "open") throw new TRPCError({ code: "CONFLICT", message: "La caja está cerrada. Para corregir una caja ya cerrada, usa «Corrección de caja cerrada» en la administración del TPV." });
          const [result] = await tx.insert(cashMovements).values(values);
          const movementId = (result as any).insertId as number;
          if (accounting) await recordCashMovementKind(tx, movementId, explicitCashMoveKind(raw));
          return movementId;
        });
      } catch (e) {
        // Dos intentos a la vez con la misma clave: el segundo devuelve el del primero
        const again = raw.idempotencyKey && isDuplicateKeyError(e) ? await replayed() : null;
        if (again) return again;
        // La salida no se grabó (p. ej. la caja se cerró entretanto): la autorización vuelve a estar disponible
        await releaseSpecialAuthorization(usedAuth, movRef);
        throw e;
      }
      const [movement] = await db.select().from(cashMovements).where(eq(cashMovements.id, id));

      // Propagación a Contabilidad ? Caja (fire-and-forget, no bloquea TPV).
      //
      // Retirada (out) ? apunte 'expense' + gasto conciliado en expenses
      //                  (la retirada es coste contable real).
      // Entrada  (in)  ? apunte 'income' en fin_cash_movements.
      //                  NO genera ningún ingreso comercial: una entrada
      //                  manual ("regularización", "cambio de billete",
      //                  "aporte de socio") es un ajuste de saldo, no una
      //                  venta. Antes este branch no existía y las entradas
      //                  quedaban huérfanas (solo en cash_movements TPV) sin
      //                  reflejo en /admin/contabilidad/caja.
      if (input.type === "out") {
        (async () => {
          try {
            const today = new Date().toISOString().slice(0, 10);
            const cashAccountId = await getDefaultCashAccountId();

            if (input.outKind === "traspaso") {
              // TRASPASO a Caja Central: NO es gasto. El efectivo sale del cajón
              // del TPV pero se conserva en la Caja Central (transfer_out + transfer_in).
              // No se crea ninguna fila en `expenses`.
              if (cashAccountId) {
                await recordCashTransferToCentral({
                  fromAccountId: cashAccountId,
                  amount: input.amount,
                  concept: `Traspaso a Caja Central — ${input.reason}`,
                  notes: `Traspaso desde TPV sesión #${input.sessionId} por ${ctx.user.name ?? ctx.user.email}`,
                  createdBy: ctx.user.id ? Number(ctx.user.id) : undefined,
                });
              }
              return;
            }

            // DEVOLUCIÓN de efectivo a un cliente (elegida por el cajero): sale de la caja, pero NO es gasto.
            if (input.outKind === "devolucion") {
              if (cashAccountId) {
                await db.insert(finCashMovements).values({
                  accountId: cashAccountId,
                  date: today,
                  type: "expense",
                  amount: String(input.amount),
                  concept: `Devolución de efectivo TPV — ${input.reason}`,
                  relatedEntityType: "manual",
                  notes: `Devolución registrada en TPV sesión #${input.sessionId} por ${ctx.user.name ?? ctx.user.email}`,
                  createdBy: ctx.user.id ? Number(ctx.user.id) : undefined,
                });
                await db.update(finCashAccounts)
                  .set({ currentBalance: sql`current_balance - ${input.amount}` })
                  .where(eq(finCashAccounts.id, cashAccountId));
              }
              return;
            }

            // GASTO real: apunte 'expense' en caja + gasto conciliado en /gastos.
            const concept = `Retirada de caja TPV — ${input.reason}`;

            // 1. Movimiento en /contabilidad/caja
            if (cashAccountId) {
              await db.insert(finCashMovements).values({
                accountId: cashAccountId,
                date: today,
                type: "expense",
                amount: String(input.amount),
                concept,
                relatedEntityType: "manual",
                notes: `Retirada registrada en TPV sesión #${input.sessionId} por ${ctx.user.name ?? ctx.user.email}`,
                createdBy: ctx.user.id ? Number(ctx.user.id) : undefined,
              });
              await db.update(finCashAccounts)
                .set({ currentBalance: sql`current_balance - ${input.amount}` })
                .where(eq(finCashAccounts.id, cashAccountId));
            }

            // 2. Gasto en /contabilidad/gastos (conciliado)
            const [cat] = await db.select({ id: expenseCategories.id })
              .from(expenseCategories)
              .where(sql`TRIM(${expenseCategories.name}) = 'Salidas de caja'`)
              .limit(1)
              .then(async (rows) => rows.length ? rows : db.select({ id: expenseCategories.id }).from(expenseCategories).limit(1));
            const [cc] = await db.select({ id: costCenters.id })
              .from(costCenters).where(eq(costCenters.active, true)).limit(1);

            if (cat && cc) {
              const [expRes] = await db.insert(expenses).values({
                date: today,
                concept,
                amount: String(input.amount),
                categoryId: cat.id,
                costCenterId: cc.id,
                paymentMethod: "cash",
                status: "conciliado",
                notes: `Retirada de caja TPV — sesión #${input.sessionId}. Cajero: ${ctx.user.name ?? ctx.user.email}. Motivo: ${input.reason}`,
                source: "tpv",
                siteId: await expenseSiteOfSession(input.sessionId),
                createdBy: ctx.user.id ? Number(ctx.user.id) : undefined,
              });
              // Contabilidad general: el gasto de esta salida (para contabilizarla una sola vez)
              if (accounting) await linkCashMovementExpense(id, Number((expRes as any).insertId));
            }
          } catch (e) {
            console.error("[TPV] Error registrando retirada en contabilidad:", e);
          }
        })();
      } else if (input.type === "in") {
        (async () => {
          try {
            const today = new Date().toISOString().slice(0, 10);
            const concept = `Entrada de caja TPV — ${input.reason}`;
            const cashAccountId = await getDefaultCashAccountId();
            if (cashAccountId) {
              await db.insert(finCashMovements).values({
                accountId: cashAccountId,
                date: today,
                type: "income",
                amount: String(input.amount),
                concept,
                relatedEntityType: "manual",
                notes: `Entrada registrada en TPV sesión #${input.sessionId} por ${ctx.user.name ?? ctx.user.email}. Motivo: ${input.reason}`,
                createdBy: ctx.user.id ? Number(ctx.user.id) : undefined,
              });
              await db.update(finCashAccounts)
                .set({ currentBalance: sql`current_balance + ${input.amount}` })
                .where(eq(finCashAccounts.id, cashAccountId));
            }
          } catch (e) {
            console.error("[TPV] Error registrando entrada en contabilidad:", e);
          }
        })();
      }

      return movement;
    }),

  // -- CATALOG ----------------------------------------------------------------
  getCatalog: tpvAccessProc.query(async () => {
    const [exps, pkgs, spas, rooms, legoPkgs] = await Promise.all([
      db.select({
        id: experiences.id,
        title: experiences.title,
        basePrice: experiences.basePrice,
        coverImageUrl: experiences.coverImageUrl,
        discountPercent: experiences.discountPercent,
        discountExpiresAt: experiences.discountExpiresAt,
        categoryId: experiences.categoryId,
        isActive: experiences.isActive,
        hasTimeSlots: experiences.hasTimeSlots,
      }).from(experiences).where(and(eq(experiences.isActive, true), eq(experiences.isPresentialSale, true), eq(experiences.offerMode, "fixed"))),

      db.select({
        id: packs.id,
        title: packs.title,
        basePrice: packs.basePrice,
        coverImageUrl: packs.image1,
        discountPercent: packs.discountPercent,
        discountExpiresAt: packs.discountExpiresAt,
        isActive: packs.isActive,
      }).from(packs).where(and(eq(packs.isActive, true), eq(packs.isPresentialSale, true))),

      db.select({
        id: spaTreatments.id,
        title: spaTreatments.name,
        basePrice: spaTreatments.price,
        coverImageUrl: spaTreatments.coverImageUrl,
        discountPercent: spaTreatments.discountPercent,
        discountExpiresAt: spaTreatments.discountExpiresAt,
        isActive: spaTreatments.isActive,
      }).from(spaTreatments).where(and(eq(spaTreatments.isActive, true), eq(spaTreatments.isPresentialSale, true))),

      db.select({
        id: roomTypes.id,
        title: roomTypes.name,
        basePrice: roomTypes.basePrice,
        coverImageUrl: roomTypes.coverImageUrl,
        discountPercent: roomTypes.discountPercent,
        discountExpiresAt: roomTypes.discountExpiresAt,
        isActive: roomTypes.isActive,
      }).from(roomTypes).where(and(eq(roomTypes.isActive, true), eq(roomTypes.isPresentialSale, true))),

      db.select({
        id: legoPacks.id,
        title: legoPacks.title,
        coverImageUrl: legoPacks.coverImageUrl,
        isActive: legoPacks.isActive,
      }).from(legoPacks).where(and(eq(legoPacks.isActive, true), eq(legoPacks.isPresentialSale, true))),
    ]);

    // Variantes de experiencias
    const expIds = exps.map(e => e.id);
    const allVariants = expIds.length > 0
      ? await db.select({
          id: experienceVariants.id,
          experienceId: experienceVariants.experienceId,
          name: experienceVariants.name,
          priceModifier: experienceVariants.priceModifier,
          priceType: experienceVariants.priceType,
          sortOrder: experienceVariants.sortOrder,
        }).from(experienceVariants)
          .where(and(inArray(experienceVariants.experienceId, expIds), isNull(experienceVariants.supplementGroup)))
      : [];

    const varsByExp: Record<number, typeof allVariants> = {};
    for (const v of allVariants) {
      if (!varsByExp[v.experienceId]) varsByExp[v.experienceId] = [];
      varsByExp[v.experienceId].push(v);
    }

    // Pyme: sus productos por sus categorías y, de lo sectorial, solo lo contratado (tpvCatalogScope)
    const scope = await currentTpvScope();
    const cats = await db.select({ id: categories.id, name: categories.name })
      .from(categories).where(eq(categories.isActive, true)).orderBy(categories.sortOrder);
    const usedCats = new Set(exps.map(e => e.categoryId).filter((x): x is number => x != null));

    return {
      licensed: scope.licensed,
      // Solo las categorías con algo a la venta en el TPV
      categories: cats.filter(c => usedCats.has(c.id)),
      experiences: exps.map(p => ({
        ...p,
        productType: "experience" as const,
        variants: (varsByExp[p.id] ?? []).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
      })),
      packs: scope.packs ? pkgs.map(p => ({ ...p, productType: "pack" as const })) : [],
      spa: scope.spa ? spas.map(p => ({ ...p, productType: "spa" as const })) : [],
      hotel: scope.hotel ? rooms.map(p => ({ ...p, productType: "hotel" as const })) : [],
      legoPacks: scope.legoPacks ? legoPkgs.map(p => ({ ...p, basePrice: null, discountPercent: null, discountExpiresAt: null, productType: "legoPack" as const })) : [],
    };
  }),

  /**
   * Precio por unidad de las líneas del carrito con las reglas de precios de la empresa (Business), para que la caja
   * enseñe el total que cobrará createSale (que lo recalcula siempre). Sin reglas, ninguna línea cambia.
   */
  pricingPreview: tpvAccessProc
    .input(z.object({
      serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      items: z.array(z.object({
        productType: z.string().max(32),
        productId: z.number().min(0),
        unitPrice: z.number().min(0).max(10000),
        quantity: z.number().int().positive(),
        participants: z.number().int().positive().default(1),
        eventDate: z.string().optional(),
        isManual: z.boolean().optional(),
      })).max(200),
    }))
    .query(async ({ input }) => {
      const priced = await tpvLinePrices(input.items, input.serviceDate ?? null);
      return priced.map((p) => (p && p.applied.length ? { unitPrice: p.unitPrice, baseUnitPrice: p.baseUnitPrice, rules: p.applied.map((r) => r.name) } : null));
    }),

  // -- SALES ------------------------------------------------------------------
  createSale: tpvSellProc
    .input(
      z.object({
        sessionId: z.number(),
        customerName: z.string().optional(),
        customerEmail: z.string().email().optional(),
        customerPhone: z.string().optional(),
        discountAmount: z.number().min(0).default(0),
        discountReason: z.string().optional(),
        discountCodeId: z.number().optional(),
        notes: z.string().optional(),
        serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // YYYY-MM-DD fecha de la actividad
        // Clave del intento de cobro (la genera el TPV): un reintento con la misma clave devuelve la venta ya grabada
        idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
        // Cliente del CRM elegido por el cajero (tpv.searchClients)
        clientId: z.number().int().positive().optional(),
        // Destinatario de la factura completa, si el cliente la pide en la caja (o la venta supera el límite del ticket)
        invoiceRecipient: z.object({
          name: z.string().max(256),
          nif: z.string().max(32),
          address: z.string().max(512),
          postalCode: z.string().max(16),
          city: z.string().max(128),
        }).optional(),
        items: z.array(
          z.object({
            productType: z.enum(["experience", "pack", "spa", "hotel", "restaurant", "extra", "legoPack"]),
            productId: z.number().min(0),
            productName: z.string(),
            quantity: z.number().int().positive(),
            unitPrice: z.number().min(0.01).max(10000),
            discountPercent: z.number().min(0).max(100).default(0),
            eventDate: z.string().optional(),
            eventTime: z.string().optional(),
            participants: z.number().int().positive().default(1),
            notes: z.string().optional(),
            isManual: z.boolean().optional().default(false),
            // Concepto libre que NO es un servicio de viaje (p. ej. cargo por daños de Ski Net): IVA general de la
            // empresa aunque la instalación trabaje en REAV
            forceGeneralVat: z.boolean().optional(),
            conceptText: z.string().max(500).optional(),
            legoPackLineIds: z.array(z.number()).optional(), // Para Lego Packs personalizados
            legoPackLinePeople: z.record(z.string(), z.number()).optional(), // Personas por línea (claves = lineId serializado como string en JSON)
            // Variante elegida (inventario por variante, Business); sin ella se descuenta el producto entero
            variantId: z.number().int().positive().optional(),
          })
        ).min(1),
        payments: z.array(
          z.object({
            payerName: z.string().optional(),
            method: z.enum(["cash", "card", "bizum", "other"]),
            amount: z.number().positive(),
            amountTendered: z.number().optional(),
          })
        ).min(1),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Antes que nada (también antes de repetir un cobro ya grabado): solo en sesiones de sus sedes
      await assertSessionSiteAccess(ctx.user, input.sessionId);
      // Operadores por caja (Business): con operadores asignados, solo ellos y la administración del TPV cobran
      await assertSessionOperator(input.sessionId, ctx.user);
      // -- 0. Reglas de precios (Business): ajustan el precio por unidad de los productos del catálogo antes de los
      // descuentos de siempre; la línea guarda el precio resultante y la nota de la regla. Sin reglas, nada cambia.
      input.items = await applyTpvPricingRules(input.items, input.serviceDate ?? null);

      // -- 1. Calcular totales básicos ----------------------------------------
      const subtotal = input.items.reduce((acc, item) => {
        const lineTotal = item.unitPrice * item.quantity * (1 - item.discountPercent / 100);
        return acc + lineTotal;
      }, 0);
      const total = Math.max(0, subtotal - input.discountAmount);

      // Validate payments sum
      const paymentsTotal = input.payments.reduce((acc, p) => acc + p.amount, 0);
      if (Math.abs(paymentsTotal - total) > 0.01) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Los pagos (${paymentsTotal.toFixed(2)}€) no coinciden con el total (${total.toFixed(2)}€)`,
        });
      }

      // Manual items require admin role
      const hasManual = input.items.some(i => i.isManual);
      if (hasManual && (ctx as any).user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Solo los administradores pueden añadir conceptos libres" });
      }

      // -- 2. Calcular fiscalidad por línea ------------------------------------
      const linesFiscal: Array<{
        fiscalRegime: "reav" | "general" | "mixed";
        taxBase: number; taxAmount: number; taxRate: number;
        reavCost: number; reavMargin: number; reavTax: number;
        lineSubtotal: number;
      }> = [];

      // Concepto libre: REAV en la instalación original (o con Travel Net); en una pyme, IVA general de la empresa
      const scope = await currentTpvScope();
      // Lo sectorial solo se vende si la empresa lo tiene contratado (el menú y el catálogo ya lo ocultan)
      const allowedType: Record<string, boolean> = { pack: scope.packs, legoPack: scope.legoPacks, spa: scope.spa, hotel: scope.hotel };
      if (input.items.some(i => !i.isManual && allowedType[i.productType] === false)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Ese producto no está disponible en tu plan" });
      }
      // E-6: lo que se ofrece «bajo petición» o «próximamente» no se cobra en caja (no tiene precio; se pide información)
      const catalogIds = input.items.filter(i => !i.isManual && i.productType === "experience" && i.productId > 0).map(i => i.productId);
      if (catalogIds.length) {
        const notForSale = await db.select({ title: experiences.title }).from(experiences).where(and(inArray(experiences.id, catalogIds), ne(experiences.offerMode, "fixed")));
        if (notForSale.length) throw new TRPCError({ code: "BAD_REQUEST", message: notForSaleMessage(notForSale[0].title, "on_request") });
      }
      const manualFiscal: FiscalData | null = hasManual
        ? (scope.reav
            ? { fiscalRegime: "reav", taxRate: 0, providerPercent: 60, agencyMarginPercent: 40 }
            : { fiscalRegime: "general", taxRate: parseFloat(await getSystemSetting("tax_rate_general", "21")) || 21, providerPercent: 0, agencyMarginPercent: 0 })
        : null;
      const generalFiscal: FiscalData | null = input.items.some(i => i.isManual && i.forceGeneralVat)
        ? { fiscalRegime: "general", taxRate: parseFloat(await getSystemSetting("tax_rate_general", "21")) || 21, providerPercent: 0, agencyMarginPercent: 0 }
        : null;
      for (const item of input.items) {
        const lineSubtotal = item.unitPrice * item.quantity * (1 - item.discountPercent / 100);
        const fiscalData = item.isManual && item.forceGeneralVat && generalFiscal
          ? generalFiscal
          : item.isManual && manualFiscal
          ? manualFiscal
          : await getProductFiscalData(item.productType, item.productId);
        const fiscal = calcLineFiscal(lineSubtotal, fiscalData.fiscalRegime, fiscalData.taxRate, fiscalData.providerPercent, fiscalData.agencyMarginPercent);
        linesFiscal.push({ fiscalRegime: fiscalData.fiscalRegime, ...fiscal, lineSubtotal });
      }

      // Totales fiscales de lo cobrado: el descuento global se reparte por tipo de IVA antes de desglosar
      // (mismo criterio que las facturas de presupuestos); las líneas conservan su fiscalidad sin descontar.
      const saleTax = tpvSaleTax(linesFiscal, total);
      const totalTaxBase   = saleTax.taxBase;
      const totalTaxAmount = saleTax.taxAmount;
      const totalReavMargin= linesFiscal.reduce((s, l) => s + l.reavMargin,0) * saleTax.ratio;
      const totalReavCost  = linesFiscal.reduce((s, l) => s + l.reavCost,  0) * saleTax.ratio;
      const totalReavTax   = linesFiscal.reduce((s, l) => s + l.reavTax,   0) * saleTax.ratio;
      const hasReav = linesFiscal.some(l => l.fiscalRegime === "reav");
      const hasIva  = linesFiscal.some(l => l.fiscalRegime === "general");
      const fiscalSummary = hasReav && hasIva ? "mixed" : hasReav ? "reav_only" : "iva_only";
      const effectiveTaxRatePct = saleTax.taxBreakdown.length > 0 ? saleTax.taxRate : 0;

      // Cliente del CRM elegido por el cajero: tiene que existir en esta empresa
      let linkedClientId: number | null = null;
      let linkedClient: Parameters<typeof proposeTicketInvoiceRecipient>[0] = null;
      if (input.clientId) {
        const [chosen] = await db.select({ id: clients.id, name: clients.name, company: clients.company, nif: clients.nif, address: clients.address, postalCode: clients.postalCode, city: clients.city })
          .from(clients).where(eq(clients.id, input.clientId)).limit(1);
        if (!chosen) throw new TRPCError({ code: "NOT_FOUND", message: "El cliente elegido ya no existe. Búscalo de nuevo o cobra sin cliente." });
        linkedClientId = chosen.id;
        linkedClient = chosen;
      }

      // Documento fiscal de la venta (antes de numerar: un rechazo no deja hueco). Sin destinatario identificado,
      // solo ticket (factura simplificada); nunca una factura completa a nombre de «Cliente TPV». Ver cashSaleDocument.
      const saleDocument = cashSaleDocument({ total, requested: input.invoiceRecipient ?? null, client: linkedClient });
      if (saleDocument.kind === "rechazo") throw new TRPCError({ code: "BAD_REQUEST", message: saleDocument.message });

      const sellerName = (ctx as any).user?.name ?? null;
      const sellerUserId = (ctx as any).user?.id ?? null;
      const mainItemForDate = input.items[0]; // usado para serviceDate fallback
      const idempotencyKey = input.idempotencyKey ?? null;
      // Inventario (Business): productos del catálogo de la venta; lo no inventariable se vende como siempre
      const stockLines: StockSaleLine[] = input.items.flatMap((it, i) => (it.productType === "experience" && !it.isManual && it.productId > 0
        ? [{ key: String(i + 1), productId: it.productId, variantId: it.variantId ?? null, quantity: it.quantity, name: it.productName }]
        : []));
      let stockWarnings: string[] = [];
      // Tokens internos (Social Token Net): puntos de la venta para el cliente del CRM, si la empresa tiene el programa
      const lineGross = input.items.map((it) => it.unitPrice * it.quantity * (1 - it.discountPercent / 100));
      const grossSum = lineGross.reduce((a, b) => a + b, 0);
      const loyaltyLines = input.items.map((it, i) => ({
        productId: it.productType === "experience" && !it.isManual && it.productId > 0 ? it.productId : null,
        categoryId: null,
        amount: grossSum > 0 ? lineGross[i] * (total / grossSum) : 0,
      }));
      let loyalty: IssueResult | null = null;

      // -- 3. Numerar e insertar la venta con datos fiscales ----------------------
      // Se inserta 'pending' y pasa a 'paid' DENTRO de la transacción del núcleo (pasos 4–7). Si el núcleo falla, la
      // venta queda anulada con motivo (ticket documentado, sin hueco de numeración) y el cajero recibe un error.
      const claimSale = async () => {
      // Solo se cobra en una sesión abierta (antes de numerar: un rechazo no deja hueco en la numeración)
      const [saleSession] = await db.select({ status: cashSessions.status, siteId: cashSessions.siteId }).from(cashSessions).where(eq(cashSessions.id, input.sessionId));
      if (!saleSession) throw new TRPCError({ code: "NOT_FOUND", message: "Sesión de caja no encontrada" });
      if (saleSession.status !== "open") throw new TRPCError({ code: "CONFLICT", message: "La caja está cerrada. Ábrela de nuevo para cobrar." });
      // Sin existencias con la política «bloquear»: se rechaza antes de numerar (sin hueco en la numeración)
      await assertStockAvailable(stockLines, saleSession.siteId ?? null);

      const ticketNumber = await generateTicketNumber(String((ctx as any).user?.id ?? "system"));
      // Numeración y consultas se resuelven antes de la transacción: dentro solo hay escrituras
      const preReservationNumber = input.items[0]
        ? await generateReservationRef(String((ctx as any).user?.id ?? "system"))
        : null;

      let saleResult: unknown;
      try {
      [saleResult] = await db.insert(tpvSales).values({
        ticketNumber,
        sessionId: input.sessionId,
        customerName: input.customerName,
        customerEmail: input.customerEmail,
        customerPhone: input.customerPhone,
        subtotal: String(subtotal.toFixed(2)),
        discountAmount: String(input.discountAmount.toFixed(2)),
        discountReason: input.discountReason,
        discountCodeId: input.discountCodeId ?? null,
        total: String(total.toFixed(2)),
        status: "pending",
        notes: input.notes,
        serviceDate: input.serviceDate ?? mainItemForDate?.eventDate ?? new Date().toISOString().slice(0, 10),
        createdAt: Date.now(),
        taxBase:        String(totalTaxBase.toFixed(2)),
        taxAmount:      String(totalTaxAmount.toFixed(2)),
        taxRate:        String(effectiveTaxRatePct.toFixed(2)),
        reavMargin:     String(totalReavMargin.toFixed(2)),
        reavCost:       String(totalReavCost.toFixed(2)),
        reavTax:        String(totalReavTax.toFixed(2)),
        fiscalSummary,
        saleChannel:    "tpv",
        sellerUserId,
        sellerName,
        idempotencyKey,
        clientId: linkedClientId,
        // Sede de la venta: la de su sesión de caja (NULL = principal)
        siteId: saleSession.siteId ?? null,
      } as any);
      } catch (e) {
        // Última barrera (índice único) si dos intentos con la misma clave llegaran sin bloqueo
        if (isIdempotencyKeyConflict(e)) {
          throw new TRPCError({ code: "CONFLICT", message: "Este cobro ya se ha registrado. Revisa las ventas de la caja antes de repetirlo." });
        }
        throw e;
      }
      return { saleId: (saleResult as any).insertId as number, ticketNumber, preReservationNumber, saleSiteId: saleSession.siteId ?? null };
      };

      let claimed: Awaited<ReturnType<typeof claimSale>>;
      if (idempotencyKey) {
        // Intentos con la misma clave en serie: el segundo ve la venta del primero antes de numerar nada
        const outcome = await withSaleKeyLock(idempotencyKey, async () => {
          const existing = await findSaleByIdempotencyKey(idempotencyKey);
          const replayId = existing ? await resolveExistingSale(idempotencyKey, existing, input.sessionId) : null;
          return replayId != null ? { replayId, claimed: null } : { replayId: null, claimed: await claimSale() };
        });
        if (outcome.replayId != null) {
          const prev = await loadSaleResult(outcome.replayId);
          return { ...prev, reservationId: prev.sale?.reservationId ?? null, reavExpedientId: undefined as number | undefined, reavExpedientNumber: undefined as string | undefined, replayed: true, stockWarnings: [] as string[], loyalty: null as IssueResult | null };
        }
        claimed = outcome.claimed!;
      } else {
        claimed = await claimSale();
      }
      const { saleId, ticketNumber, preReservationNumber, saleSiteId } = claimed;

      // -- 4–7. NÚCLEO ATÓMICO ---------------------------------------------------
      // Líneas, cobros, reserva y asiento contable se graban en UNA transacción junto con el estado 'paid': o queda
      // la venta entera o no queda nada a medias (antes cada paso tragaba su error y la venta podía quedar 'paid' sin
      // reserva o sin asiento). Adaptado de Skicenter (server/routers/tpv.ts, commit 0d3c0d4c).
      const primaryPaymentMethod = input.payments[0]?.method ?? "other";
      // Total de personas = S(quantity × participants). Esta fórmula es la única
      // fuente de verdad en TODO el flujo TPV (reserva, calendario, REAV, email, GHL).
      // - Pase individual:     quantity=N, participants=1 ? N personas
      // - Pack para K personas: quantity=N, participants=K ? N×K personas
      const totalPeople = input.items.reduce((sum, it) => sum + (it.quantity * (it.participants ?? 1)), 0);
      const mainItem = mainItemForDate;
      let reservationId: number | null = null;
      try {
        reservationId = await db.transaction(async (tx) => {
      let coreReservationId: number | null = null;
      // La sesión se bloquea: un cierre de caja simultáneo espera a esta venta o la rechaza
      const [lockedSession] = await tx.select({ status: cashSessions.status }).from(cashSessions)
        .where(eq(cashSessions.id, input.sessionId)).for("update");
      if (lockedSession?.status !== "open") {
        throw new TRPCError({ code: "CONFLICT", message: "La caja se ha cerrado mientras se cobraba. Ábrela de nuevo y repite el cobro." });
      }

      // -- 4. Insertar líneas con fiscalidad -----------------------------------
      for (let i = 0; i < input.items.length; i++) {
        const item = input.items[i];
        const lf   = linesFiscal[i];
        await tx.insert(tpvSaleItems).values({
          saleId,
          productType: item.productType,
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: String(item.unitPrice.toFixed(2)),
          discountPercent: String(item.discountPercent.toFixed(2)),
          subtotal: String(lf.lineSubtotal.toFixed(2)),
          eventDate: item.eventDate,
          eventTime: item.eventTime,
          participants: item.participants,
          notes: item.notes,
          fiscalRegime: lf.fiscalRegime,
          taxBase:    String(lf.taxBase.toFixed(2)),
          taxAmount:  String(lf.taxAmount.toFixed(2)),
          taxRate:    String(lf.taxRate.toFixed(2)),
          reavCost:   String(lf.reavCost.toFixed(2)),
          reavMargin: String(lf.reavMargin.toFixed(2)),
          reavTax:    String(lf.reavTax.toFixed(2)),
          isManual:   item.isManual ? 1 : 0,
          conceptText: item.conceptText ?? null,
        } as any);
      }

      // -- 5. Insertar pagos ----------------------------------------------------
      for (const payment of input.payments) {
        const changeGiven = payment.method === "cash" && payment.amountTendered
          ? Math.max(0, payment.amountTendered - payment.amount)
          : 0;
        await tx.insert(tpvSalePayments).values({
          saleId,
          payerName: payment.payerName,
          method: payment.method,
          amount: String(payment.amount.toFixed(2)),
          amountTendered: payment.amountTendered ? String(payment.amountTendered.toFixed(2)) : null,
          changeGiven: String(changeGiven.toFixed(2)),
          status: "completed",
          createdAt: Date.now(),
        });
      }

      // -- 6. Generar reserva automática siempre que haya producto principal ----
      if (mainItem && preReservationNumber) {
        {
          const reservationNumber = preReservationNumber;
          const merchantOrder = reservationNumber; // reutilizamos el mismo número correlativo
          const amountCents = Math.round(total * 100);
          // Resumen de actividades ADICIONALES (extras) — NO incluye el item principal.
          // El principal queda representado por productId/productName a nivel raíz de la reserva.
          const extrasForReservation = input.items.slice(1).map(it => ({
            productId: it.productId,
            productName: it.productName,
            productType: it.productType,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            participants: it.participants,
            eventDate: it.eventDate,
            eventTime: it.eventTime,
          }));
          const productSummary = input.items.length > 1
            ? `${mainItem.productName} (+${input.items.length - 1} más)`
            : mainItem.productName;
          // Dentro de la transacción: si falla un paso posterior, la reserva también se deshace
          const [resResult] = await tx.insert(reservations).values({
            productId: mainItem.productId,
            productName: productSummary,
            bookingDate: mainItem.eventDate ?? new Date().toISOString().slice(0, 10),
            people: totalPeople,
            extrasJson: JSON.stringify(extrasForReservation),
            amountTotal: amountCents,
            amountPaid: amountCents,
            discountAmount: String(input.discountAmount.toFixed(2)),
            discountReason: input.discountReason ?? null,
            status: "paid",
            customerName: input.customerName || "Cliente TPV",
            customerEmail: input.customerEmail || null,
            customerPhone: input.customerPhone || null,
            clientId: linkedClientId,
            merchantOrder,
            reservationNumber,
            notes: [
              `[ORIGEN_TPV] Ticket: ${ticketNumber}`,
              input.customerName ? `Cliente: ${input.customerName}` : null,
              input.customerEmail ? `Email: ${input.customerEmail}` : null,
              input.customerPhone ? `Teléfono: ${input.customerPhone}` : null,
              input.items.length > 1 ? `Productos: ${input.items.map(i => i.productName).join(', ')}` : null,
              input.notes ? `Notas: ${input.notes}` : null,
            ].filter(Boolean).join(' · '),
            paymentMethod: primaryPaymentMethod === "card" ? "tarjeta_fisica" :
                           primaryPaymentMethod === "cash" ? "efectivo" : "otro",
            channel: "TPV_FISICO",
            statusReservation: "CONFIRMADA",
            statusPayment: "PAGADO",
            createdAt: Date.now(),
            updatedAt: Date.now(),
            paidAt: Date.now(),
          } as any);
          coreReservationId = (resResult as any).insertId as number;
          // Actualizar la venta con el ID de reserva
          await tx.update(tpvSales).set({ reservationId: coreReservationId } as any).where(eq(tpvSales.id, saleId));
          // El cliente del CRM se crea o vincula tras el commit (ver más abajo)
        }
      }

      // -- 7. Registrar transacción unificada en el libro maestro ---------------
      {
        const methodMap: Record<string, string> = {
          cash: "efectivo", card: "tarjeta_fisica", bizum: "otro", other: "otro"
        };
        const txMethod = methodMap[primaryPaymentMethod] ?? "otro";
        const txNumber = generateTransactionNumber();
        await tx.insert(transactions).values({
          transactionNumber: txNumber,
          type: "ingreso",
          amount: String(total.toFixed(2)),
          currency: "EUR",
          paymentMethod: txMethod as any,
          status: "completado",
          description: cashSaleConcept(ticketNumber, mainItem?.productName),
          processedAt: new Date(),
          clientName: input.customerName ?? null,
          clientEmail: input.customerEmail ?? null,
          clientPhone: input.customerPhone ?? null,
          productName: mainItem?.productName ?? null,
          saleChannel: "tpv",
          sellerUserId,
          sellerName,
          taxBase:    String(totalTaxBase.toFixed(2)),
          taxAmount:  String(totalTaxAmount.toFixed(2)),
          reavMargin: String(totalReavMargin.toFixed(2)),
          fiscalRegime: (fiscalSummary === "iva_only" ? "general" : fiscalSummary === "reav_only" ? "reav" : "mixed") as any,
          tpvSaleId: saleId,
          reservationId: coreReservationId ?? undefined,
          reservationRef: coreReservationId ? `TPV-RES-${saleId}` : undefined,
          operationStatus: "confirmada",
        } as any);
      }

      // -- 7b. Inventario (Business): descuento atómico en la sede de la caja, una vez por línea de esta venta. Si otra
      // venta se ha llevado las últimas unidades (política «bloquear»), se deshace el cobro entero.
      stockWarnings = (await applySaleStock({ sourceType: "tpv_sale", sourceId: String(saleId), sourceRef: ticketNumber, site: saleSiteId, actor: { id: sellerUserId, name: sellerName }, onShortage: "reject" }, stockLines, tx)).shortfalls;

      // -- 7c. Tokens internos: emisión en la misma transacción del cobro (idempotente por venta; sin cliente, sin
      // licencia o sin programa activo no hace nada). Si el cobro se deshace, los puntos también.
      loyalty = await issuePurchasePoints({ sourceType: "tpv_sale", sourceId: String(saleId), sourceRef: ticketNumber, clientId: linkedClientId, lines: loyaltyLines, actor: { id: sellerUserId, name: sellerName } }, tx);

      // Venta confirmada: el estado 'paid' se escribe dentro de la misma transacción
      await tx.update(tpvSales)
        .set({ status: "paid", paidAt: Date.now() } as any)
        .where(eq(tpvSales.id, saleId));
          return coreReservationId;
        });
      } catch (e) {
        console.error("[TPV_CREATE_SALE_ROLLBACK]", { saleId, ticketNumber, error: e instanceof Error ? e.message : String(e) });
        try {
          await db.update(tpvSales).set({
            status: "cancelled",
            // La clave se libera: repetir el cobro con ella crea una venta nueva
            idempotencyKey: null,
            notes: [input.notes, `[VENTA NO REGISTRADA] ${ticketNumber}: error al grabarla; se deshizo por completo (sin líneas, cobros, reservas ni asientos).`].filter(Boolean).join(" · "),
          } as any).where(and(eq(tpvSales.id, saleId), eq(tpvSales.status, "pending")));
        } catch (markErr) {
          console.error("[TPV_CREATE_SALE_ROLLBACK_MARK_FAILED]", { saleId, error: String(markErr) });
        }
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: `La venta ${ticketNumber} no se ha registrado: ha fallado al grabarla y se ha deshecho por completo (no queda ningún cobro, reserva ni asiento a medias). Vuelve a cobrarla; si se repite, avisa a administración con este número de ticket.`,
        });
      }

      // -- Efectos posteriores al commit (nunca deshacen la venta ya grabada) -----
      // Crear/actualizar cliente en el CRM
      if (input.customerName && input.customerName !== "Cliente TPV") {
        try {
          await upsertClientFromReservation({
            name: input.customerName,
            email: input.customerEmail ?? null,
            phone: input.customerPhone ?? null,
            source: "tpv",
          });
        } catch (e) {
          console.error("[TPV] Error vinculando el cliente CRM a la venta:", e);
        }
      }
      // Sin cliente elegido, el del CRM con ese correo (recién creado o existente) queda enlazado a la venta
      if (!linkedClientId && input.customerEmail) {
        try {
          const [byEmail] = await db.select({ id: clients.id }).from(clients).where(eq(clients.email, input.customerEmail)).limit(1);
          if (byEmail) {
            await db.update(tpvSales).set({ clientId: byEmail.id } as any).where(eq(tpvSales.id, saleId));
            if (reservationId) await db.update(reservations).set({ clientId: byEmail.id } as any).where(eq(reservations.id, reservationId));
            // Tokens internos: el cliente se identifica por su correo tras el cobro (misma clave: nunca dos veces)
            loyalty = await issueTpvSalePointsAfterLink(saleId, { id: sellerUserId, name: sellerName });
          }
        } catch (e) {
          console.error("[TPV] Error enlazando el cliente CRM a la venta:", e);
        }
      }

      // -- 8. Crear expediente REAV automáticamente si hay líneas REAV ----------
      let reavExpedientId: number | undefined;
      let reavExpedientNumber: string | undefined;
      if (hasReav) {
        try {
          const reavLines = linesFiscal.filter(l => l.fiscalRegime === "reav");
          const reavSaleAmount = reavLines.reduce((s, l) => s + l.lineSubtotal, 0);
          const reavResult = await createReavExpedient({
            reservationId: reservationId ?? undefined,
            tpvSaleId: saleId,
            serviceDescription: input.items
              .filter((_, idx) => linesFiscal[idx]?.fiscalRegime === "reav")
              .map(i => i.productName)
              .join(" | "),
            serviceDate: mainItem?.eventDate ?? new Date().toISOString().split("T")[0],
            // Personas REAV = S(quantity × participants) de las líneas con fiscalRegime='reav'
            numberOfPax: input.items
              .filter((_, idx) => linesFiscal[idx]?.fiscalRegime === "reav")
              .reduce((sum, it) => sum + (it.quantity * (it.participants ?? 1)), 0),
            saleAmountTotal: String(reavSaleAmount.toFixed(2)),
            providerCostEstimated: String((reavSaleAmount * 0.6).toFixed(2)),
            agencyMarginEstimated: String((reavSaleAmount * 0.4).toFixed(2)),
            // Datos del cliente
            clientName: input.customerName ?? undefined,
            clientEmail: input.customerEmail ?? undefined,
            clientPhone: input.customerPhone ?? undefined,
            // Canal y referencia
            channel: "tpv",
            sourceRef: ticketNumber,
            internalNotes: [
              `Expediente creado automáticamente desde TPV.`,
              `Ticket: ${ticketNumber}`,
              input.customerName ? `Cliente: ${input.customerName}` : null,
              input.customerEmail ? `Email: ${input.customerEmail}` : null,
              input.customerPhone ? `Teléfono: ${input.customerPhone}` : null,
              `Importe REAV: ${reavSaleAmount.toFixed(2)}€`,
              `Cajero: ${sellerName}`,
            ].filter(Boolean).join(" · "),
          });
          reavExpedientId = reavResult.id;
          reavExpedientNumber = reavResult.expedientNumber;
          // Vincular el expediente a la venta TPV
          await db.update(tpvSales).set({ reavExpedientId } as any).where(eq(tpvSales.id, saleId));
          // Adjuntar el ticket como documento del cliente en el expediente
          // El ticket PDF se genera en el frontend; guardamos la URL de acceso al ticket
          const ticketViewUrl = `/admin/tpv/ticket/${saleId}`;
          await attachReavDocument({
            expedientId: reavExpedientId!,
            side: "client",
            docType: "otro",
            title: `Ticket TPV ${ticketNumber}`,
            fileUrl: ticketViewUrl,
            mimeType: "text/html",
            notes: `Ticket de venta TPV generado automáticamente. Fecha: ${new Date().toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" })}. Cajero: ${sellerName}.`,
          });
          console.log(`[TPV] Expediente REAV ${reavExpedientNumber} creado para venta ${ticketNumber}`);
        } catch (e) {
          console.error("[TPV] Error creando expediente REAV:", e);
        }
      }

      // -- 8b. Registrar en calendario de operaciones (reservation_operational) ------
      // Esto permite que las ventas TPV aparezcan en el calendario del día y en
      // las órdenes del día de los monitores, igual que las ventas CRM y Redsys.
      try {
        const serviceDate = mainItem?.eventDate ?? new Date().toISOString().split("T")[0];
        const people = totalPeople;
        const fiscalRegimeForOp = fiscalSummary === "iva_only" ? "general"
          : fiscalSummary === "reav_only" ? "reav" : "mixed";
        const paymentMethodForOp = primaryPaymentMethod === "cash" ? "efectivo"
          : primaryPaymentMethod === "card" ? "tarjeta_fisica" : "otro";
        // Mapear método de pago TPV al enum de postConfirmOperation
        const opPaymentMethod: "efectivo" | "tarjeta_fisica" | "otro" =
          primaryPaymentMethod === "cash" ? "efectivo" :
          primaryPaymentMethod === "card" ? "tarjeta_fisica" : "otro";
        await postConfirmOperation({
          reservationId: reservationId ?? 0,
          productId: mainItem?.productId ?? 0,
          productName: mainItem?.productName ?? input.items.map(i => i.productName).join(", "),
          serviceDate,
          people,
          amountCents: Math.round(total * 100),
          customerName: input.customerName || "Cliente TPV",
          customerEmail: input.customerEmail || "",
          customerPhone: input.customerPhone || "",
          totalAmount: total,
          paymentMethod: opPaymentMethod,
          saleChannel: "tpv",
          invoiceNumber: ticketNumber,
          reservationRef: reservationId ? `TPV-RES-${saleId}` : ticketNumber,
          sellerUserId: sellerUserId ?? undefined,
          sellerName: sellerName ?? undefined,
          taxBase: totalTaxBase,
          taxAmount: totalTaxAmount,
          reavMargin: totalReavMargin,
          fiscalRegime: fiscalRegimeForOp,
          description: cashSaleConcept(ticketNumber, mainItem?.productName),
          quoteId: null,
          sourceChannel: opPaymentMethod,
        });
      } catch (e) {
        console.error("[TPV] Error registrando en operaciones:", e);
      }

      // -- 8b-bis. Movimiento de caja automático para ventas en efectivo ---------
      if (primaryPaymentMethod === "cash" && reservationId) {
        try {
          const cashAccountId = await getDefaultCashAccountId();
          if (cashAccountId) {
            await createCashMovementIfNotExists({
              accountId: cashAccountId,
              date: madridDateKey().slice(0, 10),
              type: "income",
              amount: total,
              concept: `Cobro efectivo ${ticketNumber} — ${input.customerName || "Cliente TPV"}`,
              relatedEntityType: "reservation",
              relatedEntityId: reservationId,
              createdBy: sellerUserId ?? undefined,
            });
          }
        } catch (e) {
          console.error("[TPV] Error registrando movimiento de caja automático:", e);
        }
      }

      // -- 8c. Factura completa automática: solo con destinatario identificado (nombre o razón social, NIF y
      // domicilio, art. 6 RD 1619/2012), sea cual sea la forma de pago. Sin él, el ticket es la factura
      // simplificada (art. 4) y el cobro ya consta en contabilidad (paso 7); la completa se pide después
      // canjeando el ticket. Antes se emitía con tarjeta a nombre de «Cliente TPV», un documento no válido.
      if (saleDocument.kind === "factura") {
        const recipient = saleDocument.recipient;
        try {
          const invoiceNumber = await generateDocumentNumber("factura", "tpv:createSale", "system");
          const invoicePayMethod = invoicePaymentMethodFromTicket(input.payments);

          const invoiceItems = input.items.map((item, idx) => ({
            description: item.productName,
            quantity:    item.quantity,
            unitPrice:   item.unitPrice,
            total:       linesFiscal[idx]?.lineSubtotal ?? item.unitPrice * item.quantity,
            fiscalRegime: linesFiscal[idx]?.fiscalRegime ?? "reav",
            taxRate:     linesFiscal[idx]?.taxRate ?? 0,
            productId:   item.productId,
          }));

          // La factura es lo cobrado: base e IVA de cada tipo ya con el descuento del ticket, y su desglose
          const invAmounts = chargedInvoiceAmounts(invoiceItems, total);
          const now = new Date();
          const [invResult] = await db.insert(invoices).values({
            issuerSnapshot: await issuerSnapshotForNewInvoice(),
            invoiceNumber,
            reservationId:  reservationId ?? undefined,
            clientName:     recipient.name,
            clientNif:      recipient.nif,
            clientAddress:  formatRecipientAddress(recipient),
            clientEmail:    input.customerEmail || "",
            clientPhone:    input.customerPhone || null,
            itemsJson:      invoiceItems,
            subtotal:       String(invAmounts.subtotal.toFixed(2)),
            discount:       String(input.discountAmount.toFixed(2)),
            discountReason: input.discountReason ?? null,
            taxRate:        String(invAmounts.taxRate.toFixed(2)),
            taxAmount:      String(invAmounts.taxAmount.toFixed(2)),
            taxBreakdown:   invAmounts.taxBreakdown.length > 0 ? invAmounts.taxBreakdown : undefined,
            total:          String(invAmounts.total.toFixed(2)),
            status:         "cobrada",
            paymentMethod:  invoicePayMethod,
            paymentValidatedAt: now,
            issuedAt:       now,
            createdAt:      now,
            updatedAt:      now,
          } as any);
          const invoiceId = (invResult as any).insertId as number;

          await db.update(tpvSales).set({ invoiceId } as any).where(eq(tpvSales.id, saleId));
          if (reservationId) {
            await db.update(reservations)
              .set({ invoiceId, invoiceNumber } as any)
              .where(eq(reservations.id, reservationId));
          }
        } catch (e) {
          console.error("[TPV] Error generando factura:", e);
        }
      }

      // La venta ya quedó 'paid' dentro de la transacción del núcleo; lo que sigue son efectos posteriores.

      // -- 9. Email de confirmación (cliente si hay email + siempre a reservas@) -
      try {
        // Recuperar publicToken de la reserva auto-generada para el botón "Ver tu reserva"
        let reservationUrl: string | undefined;
        if (reservationId) {
          const [resForUrl] = await db.select({ publicToken: reservations.publicToken })
            .from(reservations).where(eq(reservations.id, reservationId)).limit(1);
          if (resForUrl?.publicToken) {
            const baseUrl = publicBaseUrl();
            reservationUrl = `${baseUrl}/presupuesto/${resForUrl.publicToken}`;
          }
        }
        // Desglose para el email — solo si hay UN único producto (caso típico TPV).
        // Con múltiples productos no tiene sentido un único "qty × unitPrice".
        const singleItem = input.items.length === 1 ? input.items[0] : null;
        const emailHtml = buildReservationConfirmHtml({
          merchantOrder: ticketNumber,
          productName: mainItem?.productName ?? input.items.map(i => i.productName).join(", "),
          customerName: input.customerName || "Cliente TPV",
          date: new Date().toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" }),
          people: totalPeople,
          amount: `${total.toFixed(2).replace(".", ",")} €`,
          reservationUrl,
          quantity:       singleItem?.quantity,
          unitPrice:      singleItem?.unitPrice,
          subtotal:       singleItem ? subtotal : undefined,
          discount:       input.discountAmount > 0 ? input.discountAmount : undefined,
          discountReason: input.discountReason,
        });
        const subject = `[TPV] Compra confirmada ${ticketNumber} — ${companyName()}`;
        const saleNotifyEmail = await getBusinessEmail('reservations');
        await sendEmail({ to: saleNotifyEmail, subject, html: emailHtml, category: "operational" });
        if (input.customerEmail) {
          await sendEmail({ to: input.customerEmail, cc: saleNotifyEmail, subject, html: emailHtml, category: "operational" });
          // Trazabilidad: marca confirmationEmailSentAt para que sea una señal
          // fiable en todos los canales y evitar un segundo envío si más tarde
          // se toca esta reserva desde el editor genérico de CRM.
          if (reservationId) {
            await db.update(reservations)
              .set({ confirmationEmailSentAt: new Date() } as any)
              .where(eq(reservations.id, reservationId));
          }
        }
      } catch (e) {
        console.error("[TPV] Error enviando email de confirmación:", e);
      }

      // -- 9. Registrar en el log de actividad del dashboard ---------------------------------
      await logActivity(
        "reservation",
        reservationId ?? saleId,
        "tpv_sale_created",
        sellerUserId,
        sellerName,
        {
          ticketNumber,
          total,
          customerName: input.customerName ?? "Cliente TPV",
          items: input.items.map(i => i.productName).join(", "),
          paymentMethod: input.payments.map(p => p.method).join("+"),
        }
      ).catch(() => {});

      // -- 9b. GHL: contacto + workflow para ventas TPV con email del cliente -----
      // Solo si hay email — sin email no podemos identificar al contacto en GHL.
      if (input.customerEmail) {
        try {
          const ghlCreds = await getGHLCredentials();
          if (ghlCreds) {
            const [existingLead] = await db
              .select({ ghlContactId: leads.ghlContactId })
              .from(leads)
              .where(eq(leads.email, input.customerEmail))
              .limit(1);

            const ghlContactId = existingLead?.ghlContactId
              ?? await createGHLContact({
                name: input.customerName || "Cliente TPV",
                email: input.customerEmail,
                phone: input.customerPhone ?? undefined,
                tags: ["reserva_confirmada", "venta_tpv"],
              }, ghlCreds);

            if (ghlContactId) {
              // Sincronizar presupuesto_url al contacto (WhatsApp lee este campo).
              // Solo si la venta creó reserva (cuando hay producto principal).
              if (reservationId) {
                const [resForUrl] = await db.select({ publicToken: reservations.publicToken })
                  .from(reservations).where(eq(reservations.id, reservationId)).limit(1);
                if (resForUrl?.publicToken) {
                  const base = publicBaseUrl();
                  syncLeadUrlsToGHL({
                    ghlContactId,
                    quoteUrl: `${base}/presupuesto/${resForUrl.publicToken}`,
                    email: input.customerEmail,
                    phone: input.customerPhone ?? undefined,
                    credentials: ghlCreds,
                  });
                }
              }
              const webhookUrl = integrationEnv("GHL_RESERVATION_WEBHOOK_URL");
              if (webhookUrl) {
                await triggerGHLWorkflow(webhookUrl, {
                  contactId: ghlContactId,
                  reservationId: reservationId ?? null,
                  ticketNumber,
                  productName: mainItem?.productName ?? input.items.map(i => i.productName).join(", "),
                  bookingDate: input.serviceDate ?? mainItemForDate?.eventDate ?? new Date().toISOString().slice(0, 10),
                  people: totalPeople,
                  amountPaid: Math.round(total * 100),
                  customerName: input.customerName || "Cliente TPV",
                  customerEmail: input.customerEmail,
                  customerPhone: input.customerPhone ?? null,
                  source: "venta_tpv",
                });
              }
            }
          }
        } catch (ghlErr: any) {
          console.error("[TPV] Error en integración GHL:", ghlErr.message);
        }
      }

      // -- 9b. Guardar snapshots de Lego Packs -----------------------------------
      // Se guarda contra la RESERVA (no contra la venta TPV): es lo que consume
      // el módulo de Operaciones (`buildPackExpansions`) para saber qué líneas
      // opcionales del pack se seleccionaron de verdad, en vez de expandir el
      // catálogo completo del pack como si todo estuviera incluido.
      const { calculateLegoPackPrice } = await import("./legoPacks.ts");
      for (let i = 0; i < input.items.length; i++) {
        const item = input.items[i];
        if (item.productType === "legoPack" && item.legoPackLineIds && item.legoPackLineIds.length > 0 && reservationId) {
          try {
            const pricing = await calculateLegoPackPrice(item.productId, item.legoPackLineIds);
            await db.insert(legoPackSnapshots).values({
              legoPackId: item.productId,
              legoPackTitle: item.productName,
              operationType: "reservation",
              operationId: reservationId,
              linesSnapshot: pricing.lines as any,
              totalOriginal: String(pricing.totalOriginal.toFixed(2)),
              totalDiscount: String(pricing.totalDiscount.toFixed(2)),
              totalFinal: String(pricing.totalFinal.toFixed(2)),
            });
          } catch (err) {
            console.error(`[TPV] Error saving Lego Pack snapshot: ${err}`);
            // No fallar la venta si el snapshot falla
          }
        }
      }

      // -- 10. Devolver venta completa -----------------------------------------------------------
      return { ...(await loadSaleResult(saleId)), reservationId, reavExpedientId, reavExpedientNumber, replayed: false, stockWarnings, loyalty };
    }),

  getSale: tpvAccessProc
    .input(z.object({ saleId: z.number() }))
    .query(async ({ input, ctx }) => {
      await assertSaleSiteAccess(ctx.user, input.saleId);
      const result = await loadSaleResult(input.saleId);
      if (!result.sale) throw new TRPCError({ code: "NOT_FOUND", message: "Venta no encontrada" });
      return result;
    }),

  getSessionSales: tpvAccessProc
    .input(z.object({ sessionId: z.number() }))
    .query(async ({ input, ctx }) => {
      await assertSessionSiteAccess(ctx.user, input.sessionId);
      return await db
        .select()
        .from(tpvSales)
        .where(eq(tpvSales.sessionId, input.sessionId))
        .orderBy(desc(tpvSales.createdAt));
    }),

  // -- BACKOFFICE -------------------------------------------------------------
  getBackoffice: tpvBackofficeProc
    .input(
      z.object({
        page: z.number().int().positive().default(1),
        limit: z.number().int().positive().max(100).default(20),
        // Varias sedes (Business, multi-site): solo las sesiones de esa sede (la principal incluye las que no tienen)
        siteId: z.string().max(63).optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      const offset = (input.page - 1) * input.limit;
      const site = await resolveSiteFilter(input.siteId);
      if (site) await assertUserSite(ctx.user, site.isPrimary ? null : site.siteId, "No trabajas en esa sede");
      const own = await userSiteRestriction(ctx.user);
      const sessions = await db
        .select()
        .from(cashSessions)
        .where(and(site ? siteCondition(cashSessions.siteId, site) : undefined, own ? siteRestrictionSql(cashSessions.siteId, own) : undefined))
        .orderBy(desc(cashSessions.openedAt))
        .limit(input.limit)
        .offset(offset);

      // Enrich with register names
      const registers = await db.select().from(cashRegisters);
      const registerMap = Object.fromEntries(registers.map(r => [r.id, r.name]));

      // Ventas cobradas por sesión en una sola consulta — mismo criterio que el cierre de caja
      // (también las anuladas o devueltas después; ver server/tpvSessionTotals.ts).
      const sessionIds = sessions.map(s => s.id);
      const salesRows = sessionIds.length > 0
        ? await db
            .select({ sessionId: tpvSales.sessionId, total: tpvSales.total })
            .from(tpvSales)
            .where(and(
              inArray(tpvSales.sessionId, sessionIds),
              receivedSaleCondition(),
            ))
        : [];

      const salesBySession = new Map<number, { count: number; total: number }>();
      for (const row of salesRows) {
        const acc = salesBySession.get(row.sessionId) ?? { count: 0, total: 0 };
        acc.count += 1;
        acc.total += parseFloat(String(row.total));
        salesBySession.set(row.sessionId, acc);
      }

      return sessions.map(s => ({
        ...s,
        registerName: registerMap[s.registerId] ?? "Caja",
        salesCount: salesBySession.get(s.id)?.count ?? 0,
        totalSales: salesBySession.get(s.id)?.total ?? 0,
      }));
    }),

  // Informes del periodo (ventas por día, producto, pago, cajero, anulaciones y cierres): routers/tpvReports.ts
  reports: tpvReportsRouter,

  getBackofficeSalesByProduct: tpvBackofficeProc
    .input(z.object({ sessionId: z.number().optional() }))
    .query(async ({ ctx }) => {
      const own = await userSiteRestriction(ctx.user);
      const items = await db.select().from(tpvSaleItems).where(own ? sql`${tpvSaleItems.saleId} IN (SELECT id FROM tpv_sales WHERE ${siteRestrictionSql(sql`site_id`, own)})` : undefined);
      // Group by product name
      const grouped: Record<string, { productName: string; productType: string; totalQty: number; totalRevenue: number }> = {};
      for (const item of items) {
        const key = `${item.productType}:${item.productId}`;
        if (!grouped[key]) {
          grouped[key] = {
            productName: item.productName,
            productType: item.productType,
            totalQty: 0,
            totalRevenue: 0,
          };
        }
        grouped[key].totalQty += item.quantity;
        grouped[key].totalRevenue += parseFloat(String(item.subtotal));
      }
      return Object.values(grouped).sort((a, b) => b.totalRevenue - a.totalRevenue);
    }),

  // -- SEND TICKET EMAIL -----------------------------------------------------
  sendTicketEmail: tpvSellProc
    .input(
      z.object({
        ticketNumber: z.string(),
        email: z.string().email(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [sale] = await db
        .select()
        .from(tpvSales)
        .where(eq(tpvSales.ticketNumber, input.ticketNumber))
        .limit(1);
      if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "Venta no encontrada" });
      await assertSessionSiteAccess(ctx.user, sale.sessionId);

      const items = await db.select().from(tpvSaleItems).where(eq(tpvSaleItems.saleId, sale.id));
      const payments = await db.select().from(tpvSalePayments).where(eq(tpvSalePayments.saleId, sale.id));

      const METHOD_LABELS: Record<string, string> = {
        cash: "Efectivo", card: "Tarjeta", bizum: "Bizum", other: "Otro",
      };

      const emailHtml = buildTpvTicketHtml({
        ticketNumber: sale.ticketNumber,
        customerName: sale.customerName ?? undefined,
        createdAt: Number(sale.createdAt),
        items: items.map(item => ({
          name: item.productName,
          quantity: item.quantity,
          unitPrice: parseFloat(String(item.unitPrice)),
          total: parseFloat(String(item.subtotal)),
        })),
        payments: payments.map(p => ({
          method: p.method,
          amount: parseFloat(String(p.amount)),
        })),
        total: parseFloat(String(sale.total)),
      });
      await sendManagedEmail({
        templateKey: "tpv_ticket",
        triggerEvent: "tpv_ticket",
        recipientEmail: input.email,
        subject: `Tu ticket de compra ${sale.ticketNumber} — ${companyName()}`,
        html: emailHtml,
        relatedEntityType: "tpv_sale",
        relatedEntityId: sale.id,
        forceCustomer: true,
      });

      return { ok: true };
    }),
});

